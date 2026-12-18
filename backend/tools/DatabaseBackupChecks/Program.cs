using System.Security.Cryptography;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using School.API.Services.Backups;
using School.Application.Common;
using School.Infrastructure.Data;

if (args.Length == 2 && args[0] == "retire-academics-prepare") { await AcademicsRetirement.PrepareAsync(Path.GetFullPath(args[1])); return; }
if (args.Length == 3 && args[0] is "fresh-prepare" or "fresh-import" or "fresh-verify") { await FreshCampusMigration.RunAsync(args[0],Path.GetFullPath(args[1]),args[2]); return; }
if (args.Length == 2 && args[0] == "align-fresh-mt") { await MtFreshAlignment.RunAsync(Path.GetFullPath(args[1])); return; }
if (args.Length == 2 && args[0] == "pilot") { await DatabaseBackupPilot.RunAsync(Path.GetFullPath(args[1])); return; }
if (args.Length == 2 && args[0] == "http") { await DatabaseBackupHttpChecks.RunAsync(Path.GetFullPath(args[1])); return; }
if (args.Length == 3 && args[0] == "audit-folder") { await DatabaseAlignmentAudit.PrepareAsync(Path.GetFullPath(args[1]),Path.GetFullPath(args[2])); return; }
if (args.Length == 2 && args[0] == "audit-azure") { await DatabaseAlignmentAudit.AzureAsync(Path.GetFullPath(args[1])); return; }
if (args.Length == 3 && args[0] == "audit-live") { await DatabaseAlignmentAudit.LiveAsync(Path.GetFullPath(args[1]),Path.GetFullPath(args[2])); return; }
if (args.Length == 3 && args[0] == "audit-compare") { await DatabaseAlignmentAudit.FolderCompareAsync(Path.GetFullPath(args[1]),Path.GetFullPath(args[2])); return; }
if (args.Length == 3 && args[0] == "restore-downloaded") { await DownloadedBackupRestore.RunAsync(Path.GetFullPath(args[1]), Path.GetFullPath(args[2])); return; }
if (args.Length == 2 && args[0] is "academics-prepare" or "academics-import" or "academics-verify")
{ await AcademicsMigrationCommands.RunAsync(args[0], Path.GetFullPath(args[1])); return; }
if (args.Length == 3 && args[0] is "migration-prepare" or "migration-import" or "migration-verify" or "migration-smoke")
{ await CampusMigrationCommands.RunAsync(args[0], Path.GetFullPath(args[1]), args[2]); return; }

if (args.Length == 4 && args[0] == "decrypt")
{
    var keyText = await File.ReadAllTextAsync(args[3]);
    // The recovery key file is a base64 string, not a database/server password.
    var key = Convert.FromBase64String(keyText.Trim());
    try { await DatabaseBackupCrypto.DecryptAsync(args[1], args[2], key, default); }
    finally { CryptographicOperations.ZeroMemory(key); }
    Console.WriteLine("Authenticated backup decrypted to the requested BACPAC file."); return;
}
if (args.Length != 0) throw new ArgumentException("Unknown backup tool command or argument count.");
void Check(bool value, string message) { if (!value) throw new Exception(message); Console.WriteLine("PASS " + message); }
var settings = new DatabaseBackupOptions { Campuses = new() { ["dc"] = true }, WorkerEnabled = true,
    BucketName = "fixture", KeyId = "fixture", ApplicationKey = "fixture", EncryptionKeyBase64 = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)) };
const string azure = "Server=tcp:unit.database.windows.net,1433;Database=unit;User ID=unit;Password=not-a-real-credential";
Check(settings.IsEligible("dc", azure), "explicitly approved Azure DC is eligible");
Check(!settings.IsEligible("main", azure), "unapproved Azure campus is excluded");
Check(!settings.IsEligible("dc", "Server=plesk7100.is.cc;Database=unit"), "Plesk campus is excluded even if configured");
Check(!DatabaseBackupOptions.IsAzureSql("Server=unit.database.windows.net.evil.example;Database=x"), "Azure-looking suffix cannot bypass eligibility");
var temporary = Path.Combine(Path.GetTempPath(), "SbsBackupChecks-" + Guid.NewGuid().ToString("N"));
Directory.CreateDirectory(temporary);
var keyBytes = RandomNumberGenerator.GetBytes(32);
try
{
    var source = Path.Combine(temporary, "source"); var encrypted = Path.Combine(temporary, "encrypted"); var restored = Path.Combine(temporary, "restored");
    var bytes = RandomNumberGenerator.GetBytes(1024 * 1024 + 19); await File.WriteAllBytesAsync(source, bytes);
    await DatabaseBackupCrypto.EncryptAsync(source, encrypted, keyBytes, default);
    await DatabaseBackupCrypto.DecryptAsync(encrypted, restored, keyBytes, default);
    Check(bytes.SequenceEqual(await File.ReadAllBytesAsync(restored)), "streaming encryption round-trip preserves all bytes");
    var wrong = Path.Combine(temporary, "wrong"); var rejected = false;
    try { await DatabaseBackupCrypto.DecryptAsync(encrypted, wrong, RandomNumberGenerator.GetBytes(32), default); }
    catch (CryptographicException) { rejected = true; }
    Check(rejected && !File.Exists(wrong), "wrong key is rejected before creating output");
    var damaged = await File.ReadAllBytesAsync(encrypted); damaged[40] ^= 0x80; await File.WriteAllBytesAsync(encrypted, damaged);
    rejected = false;
    try { await DatabaseBackupCrypto.DecryptAsync(encrypted, wrong, keyBytes, default); }
    catch (CryptographicException) { rejected = true; }
    Check(rejected && !File.Exists(wrong), "tampering is rejected before creating output");
}
finally
{
    CryptographicOperations.ZeroMemory(keyBytes);
    if (Path.GetFullPath(temporary).StartsWith(Path.GetFullPath(Path.GetTempPath()), StringComparison.OrdinalIgnoreCase)
        && Path.GetFileName(temporary).StartsWith("SbsBackupChecks-", StringComparison.Ordinal)) Directory.Delete(temporary, true);
}

var fixture = "dbSBS_BackupChecks_" + Guid.NewGuid().ToString("N");
const string master = "Server=DESKTOP-2FS5TD4\\SQLEXPRESS;Database=master;Integrated Security=True;TrustServerCertificate=True;Pooling=False";
async Task Admin(string sql) { await using var c = new SqlConnection(master); await c.OpenAsync(); await using var q = c.CreateCommand(); q.CommandText = sql; await q.ExecuteNonQueryAsync(); }
var owned = false;
try
{
    await Admin($"CREATE DATABASE [{fixture}]"); owned = true;
    await Admin($"ALTER DATABASE [{fixture}] SET READ_COMMITTED_SNAPSHOT ON");
    var cs = new SqlConnectionStringBuilder(master) { InitialCatalog = fixture }.ConnectionString;
    AppDbContext Context() => new(new DbContextOptionsBuilder<AppDbContext>().UseSqlServer(cs).Options);
    var tenant = new TenantContext { Campus = "dc", ConnectionString = "Server=plesk7100.is.cc;Database=unit" };
    await using var context = Context();
    var store = new CampusBackupStore(context, tenant, Options.Create(settings));
    Check(!await store.ShouldQueueAsync(default), "unsupported campus never initializes or queues backups");
    tenant.ConnectionString = azure; // Policy fixture only: the actual DbContext remains the uniquely created local database.
    Check(await store.ShouldQueueAsync(default), "approved campus initializes enabled setting");
    Check(!await store.HasWorkAsync(default, true), "idle worker does not request an export maintenance lock");
    await context.Database.ExecuteSqlRawAsync("CREATE TABLE dbo.ClosingFixture(Id int NOT NULL PRIMARY KEY)");
    var day = new DateOnly(2026, 1, 1);
    await using (var tx = await context.Database.BeginTransactionAsync())
    {
        await context.Database.ExecuteSqlRawAsync("INSERT dbo.ClosingFixture VALUES(1)");
        await store.QueueAsync(day, default);
        await tx.RollbackAsync();
    }
    await context.Database.ExecuteSqlRawAsync("IF EXISTS(SELECT 1 FROM dbo.ClosingFixture) OR EXISTS(SELECT 1 FROM dbo.CampusDatabaseBackupJob) THROW 51000,'Rollback failed',1");
    Check(true, "closing and backup intent roll back together");
    await store.QueueAsync(day, default); await store.QueueAsync(day, default);
    await context.Database.ExecuteSqlRawAsync("IF (SELECT COUNT(*) FROM dbo.CampusDatabaseBackupJob)<>1 THROW 51000,'Duplicate job',1");
    Check(true, "same closing date cannot enqueue duplicate backups");
    var job = await store.ClaimAsync(default) ?? throw new Exception("Expected pending job");
    await using (var other = Context())
    {
        var second = new CampusBackupStore(other, tenant, Options.Create(settings));
        Check(await second.ClaimAsync(default) is null, "a running job cannot be claimed by another worker");
    }
    await store.FailAsync(job, "test upload", default);
    var failed = await store.StatusAsync(default);
    Check(failed.Status == "Failed" && failed.LastSucceededAtUtc is null, "failure is visible and never reports success");
    await store.RetryAsync(default);
    var retried = await store.ClaimAsync(default) ?? throw new Exception("Retry missing");
    await context.Database.ExecuteSqlRawAsync("UPDATE dbo.CampusDatabaseBackupJob SET LeaseUntilUtc=DATEADD(minute,-1,SYSUTCDATETIME()) WHERE Status='Running'");
    var recovered = await store.ClaimAsync(default) ?? throw new Exception("Stale lease not recovered");
    Check(recovered.Attempts == 2, "interrupted worker lease is recovered with bounded attempts");
    await store.CompleteAsync(recovered, "database-backups/dc-latest.bacpac.enc", new string('A', 64), default);
    Check((await store.StatusAsync(default)).Status == "Succeeded" && await store.ClaimAsync(default) is null, "verified success is persisted and not repeated");
    await store.SetEnabledAsync(false, default); Check(!await store.ShouldQueueAsync(default), "campus setting disables subsequent backup requests");
    await store.QueueAsync(day.AddDays(1), default);
    Check(!await store.HasWorkAsync(default, false), "disabled automatic jobs do not cause maintenance pauses");
    Check(await store.ClaimAsync(default, false) is null, "disabled automatic backup jobs wait without blocking manual backup processing");
    await store.QueueManualAsync(default); await store.QueueManualAsync(default);
    Check(await store.HasWorkAsync(default, false), "manual requests wake processing with automatic backups disabled");
    var pendingManual = await store.StatusAsync(default);
    Check(pendingManual.Status == "Pending" && pendingManual.ClosingDate is null, "manual backup needs no Day Closing and works with automatic backups off");
    await context.Database.ExecuteSqlRawAsync("IF (SELECT COUNT(*) FROM dbo.CampusDatabaseBackupJob WHERE ClosingDate IS NULL)<>1 THROW 51000,'Duplicate manual requests',1");
    var manual = await store.ClaimAsync(default, false) ?? throw new Exception("Manual backup was not claimed");
    await store.SetStageAsync(manual, "encryption", default);
    Check((await store.StatusAsync(default)).Stage == "encryption", "real backup progress is persisted for polling clients");
    await store.QueueManualAsync(default);
    await store.CompleteAsync(manual, "database-backups/dc-latest.bacpac.enc", new string('B', 64), default);
    await store.QueueManualAsync(default);
    var another = await store.ClaimAsync(default, false) ?? throw new Exception("Second manual backup was not claimed");
    Check(another.Id != manual.Id && another.ClosingDate is null, "manual backups can run again after success on the same day");
    await store.CompleteAsync(another, "database-backups/dc-latest.bacpac.enc", new string('C', 64), default);
    tenant.ConnectionString = "Server=plesk7100.is.cc;Database=unit";
    var denied = false;
    try { await store.QueueManualAsync(default); } catch (InvalidOperationException) { denied = true; }
    Check(denied, "manual requests cannot bypass the Azure campus policy");
    tenant.ConnectionString = azure;
    await using (var firstContext = Context())
    await using (var secondContext = Context())
    {
        var lease = await CampusBackupLock.TryAcquireAsync(firstContext, true, default) ?? throw new Exception("Expected exclusive lease");
        Check(await CampusBackupLock.TryAcquireAsync(secondContext, true, default) is null, "database export lock excludes concurrent exporters");
        await lease.DisposeAsync();
        await using var after = await CampusBackupLock.TryAcquireAsync(secondContext, true, default);
        Check(after is not null, "export lock is released after completion");
    }
}
finally
{
    SqlConnection.ClearAllPools();
    if (owned && fixture.StartsWith("dbSBS_BackupChecks_", StringComparison.Ordinal)
        && Guid.TryParseExact(fixture["dbSBS_BackupChecks_".Length..], "N", out _))
        await Admin($"ALTER DATABASE [{fixture}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{fixture}]");
}
Console.WriteLine("All backup checks passed. No Azure or production data was changed.");
