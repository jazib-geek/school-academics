using System.Data;
using System.Data.Common;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Options;
using School.Application.Common;
using School.Application.Interfaces;
using School.Infrastructure.Data;

namespace School.API.Services.Backups;

public sealed record BackupJob(long Id, DateOnly? ClosingDate, int Attempts);
public sealed record CampusBackupStatus(bool Eligible, bool Enabled, bool WorkerReady, string? Status,
    DateOnly? ClosingDate, DateTime? CompletedAtUtc, DateTime? LastSucceededAtUtc, string? LastError,
    long? JobId = null, string? Stage = null);

public sealed class CampusBackupStore(AppDbContext context, TenantContext tenant, IOptions<DatabaseBackupOptions> options)
    : IDayClosingBackup
{
    public bool Eligible => options.Value.IsEligible(tenant.Campus, tenant.ConnectionString);
    private bool DefaultEnabled => options.Value.Campuses.Any(x => x.Value && string.Equals(x.Key, tenant.Campus, StringComparison.OrdinalIgnoreCase));

    private async Task EnsureAsync(CancellationToken ct)
    {
        await ExecuteAsync("""
            SET XACT_ABORT ON;
            BEGIN TRAN;
            DECLARE @lock int;
            EXEC @lock=sys.sp_getapplock @Resource=N'SBS.DatabaseBackup.Schema.v1',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=10000;
            IF @lock<0 THROW 51000,'Backup settings are busy. Retry shortly.',1;
            IF OBJECT_ID(N'dbo.CampusDatabaseBackupSettings',N'U') IS NULL
                CREATE TABLE dbo.CampusDatabaseBackupSettings(Id tinyint NOT NULL CONSTRAINT PK_CampusDatabaseBackupSettings PRIMARY KEY CONSTRAINT CK_CampusDatabaseBackupSettings_Id CHECK(Id=1), Enabled bit NOT NULL);
            IF NOT EXISTS(SELECT 1 FROM dbo.CampusDatabaseBackupSettings WHERE Id=1)
                INSERT dbo.CampusDatabaseBackupSettings(Id,Enabled) VALUES(1,@enabled);
            IF OBJECT_ID(N'dbo.CampusDatabaseBackupJob',N'U') IS NULL
                CREATE TABLE dbo.CampusDatabaseBackupJob(
                    Id bigint IDENTITY NOT NULL CONSTRAINT PK_CampusDatabaseBackupJob PRIMARY KEY,
                    ClosingDate date NOT NULL CONSTRAINT UQ_CampusDatabaseBackupJob_Date UNIQUE,
                    Status varchar(16) NOT NULL, Attempts int NOT NULL CONSTRAINT DF_CampusDatabaseBackupJob_Attempts DEFAULT(0),
                    CreatedAtUtc datetime2 NOT NULL CONSTRAINT DF_CampusDatabaseBackupJob_Created DEFAULT(SYSUTCDATETIME()),
                    LeaseUntilUtc datetime2 NULL, NextAttemptUtc datetime2 NULL, CompletedAtUtc datetime2 NULL,
                    LastError nvarchar(300) NULL, ObjectKey nvarchar(300) NULL, Sha256 varchar(64) NULL);
            IF EXISTS(SELECT 1 FROM sys.key_constraints WHERE parent_object_id=OBJECT_ID(N'dbo.CampusDatabaseBackupJob') AND name=N'UQ_CampusDatabaseBackupJob_Date')
                ALTER TABLE dbo.CampusDatabaseBackupJob DROP CONSTRAINT UQ_CampusDatabaseBackupJob_Date;
            IF EXISTS(SELECT 1 FROM sys.columns WHERE object_id=OBJECT_ID(N'dbo.CampusDatabaseBackupJob') AND name=N'ClosingDate' AND is_nullable=0)
                ALTER TABLE dbo.CampusDatabaseBackupJob ALTER COLUMN ClosingDate date NULL;
            IF NOT EXISTS(SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'dbo.CampusDatabaseBackupJob') AND name=N'UX_CampusDatabaseBackupJob_ClosingDate')
                CREATE UNIQUE INDEX UX_CampusDatabaseBackupJob_ClosingDate ON dbo.CampusDatabaseBackupJob(ClosingDate) WHERE ClosingDate IS NOT NULL;
            IF COL_LENGTH(N'dbo.CampusDatabaseBackupJob',N'ProgressStage') IS NULL
                ALTER TABLE dbo.CampusDatabaseBackupJob ADD ProgressStage varchar(32) NULL;
            COMMIT;
            """, ct, new SqlParameter("@enabled", DefaultEnabled));
    }

    public async Task<bool> ShouldQueueAsync(CancellationToken ct)
    {
        if (!Eligible) return false;
        await EnsureAsync(ct);
        var rows = await ReadAsync("SELECT Enabled FROM dbo.CampusDatabaseBackupSettings WHERE Id=1", ct);
        return (bool)rows.Rows[0][0];
    }

    public Task QueueAsync(DateOnly date, CancellationToken ct) => ExecuteAsync("""
        IF NOT EXISTS(SELECT 1 FROM dbo.CampusDatabaseBackupJob WITH(UPDLOCK,HOLDLOCK) WHERE ClosingDate=@date)
            INSERT dbo.CampusDatabaseBackupJob(ClosingDate,Status) VALUES(@date,'Pending');
        """, ct, new SqlParameter("@date", date.ToDateTime(TimeOnly.MinValue)));

    public async Task<CampusBackupStatus> StatusAsync(CancellationToken ct)
    {
        if (!Eligible) return new(false, false, false, null, null, null, null, null);
        var enabled = await ShouldQueueAsync(ct);
        var rows = await ReadAsync("""
            SELECT TOP(1) Status,ClosingDate,CompletedAtUtc,LastError,Id,ProgressStage,
                (SELECT MAX(CompletedAtUtc) FROM dbo.CampusDatabaseBackupJob WHERE Status='Succeeded') AS LastSucceededAtUtc
            FROM dbo.CampusDatabaseBackupJob
            ORDER BY CASE WHEN Status='Running' THEN 0 WHEN Status='Pending' AND (@enabled=1 OR ClosingDate IS NULL) THEN 1 ELSE 2 END,Id DESC
            """, ct, new SqlParameter("@enabled", enabled));
        var ready = options.Value.WorkerEnabled && options.Value.IsConfigured();
        if (rows.Rows.Count == 0) return new(true, enabled, ready, null, null, null, null, null);
        var r = rows.Rows[0];
        DateTime? Time(string name) => r[name] is DBNull ? null : DateTime.SpecifyKind((DateTime)r[name], DateTimeKind.Utc);
        return new(true, enabled, ready, (string)r["Status"], r["ClosingDate"] is DBNull ? null : DateOnly.FromDateTime((DateTime)r["ClosingDate"]),
            Time("CompletedAtUtc"), Time("LastSucceededAtUtc"), r["LastError"] as string, (long)r["Id"], r["ProgressStage"] as string);
    }

    public async Task SetEnabledAsync(bool enabled, CancellationToken ct)
    {
        if (!Eligible) throw new InvalidOperationException("Backups are available only for server-approved Azure SQL campuses.");
        await EnsureAsync(ct);
        await ExecuteAsync("UPDATE dbo.CampusDatabaseBackupSettings SET Enabled=@enabled WHERE Id=1", ct, new SqlParameter("@enabled", enabled));
    }

    public async Task<bool> HasWorkAsync(CancellationToken ct, bool includeAutomatic)
    {
        var rows = await ReadAsync("""
            SELECT CAST(CASE WHEN EXISTS(SELECT 1 FROM dbo.CampusDatabaseBackupJob
              WHERE (Status='Running' AND LeaseUntilUtc<SYSUTCDATETIME())
                OR ((@automatic=1 OR ClosingDate IS NULL) AND Attempts<3 AND Status IN('Pending','Failed')
                  AND (NextAttemptUtc IS NULL OR NextAttemptUtc<=SYSUTCDATETIME()))) THEN 1 ELSE 0 END AS bit)
            """, ct, new SqlParameter("@automatic", includeAutomatic));
        return (bool)rows.Rows[0][0];
    }

    public async Task<BackupJob?> ClaimAsync(CancellationToken ct, bool includeAutomatic = true)
    {
        var rows = await ReadAsync("""
            UPDATE dbo.CampusDatabaseBackupJob SET Status='Failed',LeaseUntilUtc=NULL,LastError=N'Backup was interrupted repeatedly. Retry or contact an administrator.'
            WHERE Status='Running' AND Attempts>=3 AND LeaseUntilUtc<SYSUTCDATETIME();
            ;WITH candidate AS (
              SELECT TOP(1) * FROM dbo.CampusDatabaseBackupJob WITH(UPDLOCK)
              WHERE (@automatic=1 OR ClosingDate IS NULL OR Status='Running') AND Attempts<3 AND ((Status IN('Pending','Failed') AND (NextAttemptUtc IS NULL OR NextAttemptUtc<=SYSUTCDATETIME()))
                OR (Status='Running' AND LeaseUntilUtc<SYSUTCDATETIME())) ORDER BY Id)
            UPDATE candidate SET Status='Running',ProgressStage='preparation',Attempts=Attempts+1,LeaseUntilUtc=DATEADD(minute,30,SYSUTCDATETIME()),LastError=NULL
            OUTPUT inserted.Id,inserted.ClosingDate,inserted.Attempts;
            """, ct, new SqlParameter("@automatic", includeAutomatic));
        if (rows.Rows.Count == 0) return null;
        var r = rows.Rows[0]; return new((long)r[0], r[1] is DBNull ? null : DateOnly.FromDateTime((DateTime)r[1]), (int)r[2]);
    }

    public Task SetStageAsync(BackupJob job, string stage, CancellationToken ct) => ExecuteAsync(
        "UPDATE dbo.CampusDatabaseBackupJob SET ProgressStage=@stage WHERE Id=@id AND Status='Running'", ct,
        new SqlParameter("@id", job.Id), new SqlParameter("@stage", stage));

    public Task CompleteAsync(BackupJob job, string key, string hash, CancellationToken ct) => ExecuteAsync("""
        UPDATE dbo.CampusDatabaseBackupJob SET Status='Succeeded',CompletedAtUtc=SYSUTCDATETIME(),LeaseUntilUtc=NULL,NextAttemptUtc=NULL,LastError=NULL,ObjectKey=@key,Sha256=@hash WHERE Id=@id AND Status='Running';
        """, ct, new SqlParameter("@id", job.Id), new SqlParameter("@key", key), new SqlParameter("@hash", hash));

    public Task FailAsync(BackupJob job, string stage, CancellationToken ct) => ExecuteAsync("""
        UPDATE dbo.CampusDatabaseBackupJob SET Status='Failed',LeaseUntilUtc=NULL,NextAttemptUtc=DATEADD(minute,5,SYSUTCDATETIME()),LastError=@error WHERE Id=@id;
        """, ct, new SqlParameter("@id", job.Id), new SqlParameter("@error", $"Backup failed during {stage}. The previous backup is retained. Retry or contact an administrator."));

    public async Task RetryAsync(CancellationToken ct)
    {
        if (!Eligible) throw new InvalidOperationException("This campus is not eligible.");
        await EnsureAsync(ct);
        await ExecuteAsync("""
            UPDATE dbo.CampusDatabaseBackupJob SET Status='Pending',ProgressStage=NULL,Attempts=0,NextAttemptUtc=NULL,LastError=NULL
            WHERE Id=(SELECT MAX(Id) FROM dbo.CampusDatabaseBackupJob) AND Status='Failed';
            """, ct);
    }

    public async Task QueueManualAsync(CancellationToken ct)
    {
        if (!Eligible) throw new InvalidOperationException("Backups are available only for server-approved Azure SQL campuses.");
        if (!options.Value.WorkerEnabled || !options.Value.IsConfigured())
            throw new InvalidOperationException("The server backup worker is not ready yet.");
        var automaticEnabled = await ShouldQueueAsync(ct);
        await using var tx = await context.Database.BeginTransactionAsync(ct);
        await ExecuteAsync("""
            DECLARE @lock int;
            EXEC @lock=sys.sp_getapplock @Resource=N'SBS.DatabaseBackup.ManualQueue.v1',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=10000;
            IF @lock<0 THROW 51000,'Backup requests are busy. Retry shortly.',1;
            IF NOT EXISTS(SELECT 1 FROM dbo.CampusDatabaseBackupJob WITH(UPDLOCK,HOLDLOCK)
                WHERE Status='Running' OR (Status='Pending' AND (@automatic=1 OR ClosingDate IS NULL)))
                INSERT dbo.CampusDatabaseBackupJob(ClosingDate,Status) VALUES(NULL,'Pending');
            """, ct, new SqlParameter("@automatic", automaticEnabled));
        await tx.CommitAsync(ct);
    }

    private async Task<T> RunAsync<T>(string sql, CancellationToken ct, Func<DbCommand, Task<T>> run, SqlParameter[] parameters)
    {
        var c = context.Database.GetDbConnection(); var opened = c.State != ConnectionState.Open;
        if (opened) await c.OpenAsync(ct);
        try
        {
            await using var cmd = c.CreateCommand(); cmd.CommandText = sql; cmd.CommandTimeout = 30;
            cmd.Transaction = context.Database.CurrentTransaction?.GetDbTransaction();
            foreach (var p in parameters) cmd.Parameters.Add(p);
            return await run(cmd);
        }
        finally { if (opened) await c.CloseAsync(); }
    }
    private Task<int> ExecuteAsync(string sql, CancellationToken ct, params SqlParameter[] p) => RunAsync(sql, ct, cmd => cmd.ExecuteNonQueryAsync(ct), p);
    private Task<DataTable> ReadAsync(string sql, CancellationToken ct, params SqlParameter[] p) => RunAsync(sql, ct, async cmd =>
    { await using var reader = await cmd.ExecuteReaderAsync(ct); var table = new DataTable(); table.Load(reader); return table; }, p);
}
