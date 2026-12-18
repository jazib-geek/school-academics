using System.Security.Cryptography;
using Microsoft.Extensions.Options;
using School.Application.Common;
using School.Infrastructure.Data;

namespace School.API.Services.Backups;

public sealed class DatabaseBackupWorker(IServiceScopeFactory scopes, IConfiguration config,
    IOptions<DatabaseBackupOptions> options, IHostEnvironment environment, ILogger<DatabaseBackupWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!options.Value.WorkerEnabled) return;
        try
        {
            await Task.Delay(TimeSpan.FromSeconds(10), stoppingToken);
            using var timer = new PeriodicTimer(TimeSpan.FromSeconds(30));
            do
            {
                if (!options.Value.IsConfigured()) continue;
                foreach (var campus in config.GetSection("CampusSettings:Campuses").GetChildren()
                    .Where(c => options.Value.IsEligible(c.Key, c.Value ?? "")))
                {
                    try { await ProcessAsync(campus.Key, campus.Value!, stoppingToken); }
                    catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { throw; }
                    catch (Exception ex) { logger.LogWarning("Backup worker skipped campus {Campus} ({Type}).", campus.Key, ex.GetType().Name); }
                }
            } while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
    }

    private async Task ProcessAsync(string campus, string connection, CancellationToken stoppingToken)
    {
        using var scope = scopes.CreateScope();
        var tenant = scope.ServiceProvider.GetRequiredService<TenantContext>(); tenant.Campus = campus; tenant.ConnectionString = connection;
        var context = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var store = scope.ServiceProvider.GetRequiredService<CampusBackupStore>();
        // Serialize jobs for this database across all API instances; this lock does not block app requests.
        await using var workerLease = await CampusBackupLock.TryAcquireAsync(context, true, stoppingToken, "SBS.DatabaseBackup.Worker.v1");
        if (workerLease is null) return;
        var automaticEnabled = await store.ShouldQueueAsync(stoppingToken);
        if (!await store.HasWorkAsync(stoppingToken, automaticEnabled)) return;
        // Existing application requests/workers drain before export. If busy, leave the job pending for next poll.
        var exportLease = await CampusBackupLock.TryAcquireAsync(context, true, stoppingToken);
        if (exportLease is null) return;
        BackupJob? job = null; string? directory = null; var stage = "preparation";
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
        timeout.CancelAfter(TimeSpan.FromMinutes(Math.Clamp(options.Value.ExportTimeoutMinutes, 1, 20)));
        var ct = timeout.Token;
        try
        {
            job = await store.ClaimAsync(ct, automaticEnabled);
            if (job is null) return;
            var root = Path.GetFullPath(options.Value.WorkingDirectory ?? Path.Combine(environment.ContentRootPath, "App_Data", "database-backup-work"));
            directory = Path.Combine(root, "job-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(directory);
            await File.WriteAllTextAsync(Path.Combine(directory, ".sbs-backup-job"), "SBS backup temporary files", ct);
            var bacpac = Path.Combine(directory, "database.bacpac");
            var encrypted = Path.Combine(directory, "database.bacpac.enc");
            stage = "export";
            await store.SetStageAsync(job, stage, ct);
            await scope.ServiceProvider.GetRequiredService<IDatabaseBackupExporter>().ExportAsync(connection, bacpac, ct);
            await CampusBackupLock.EnsureExportLockHeldAsync(context, ct);
            // Resume requests immediately after extraction; encryption/upload don't require a write pause.
            await exportLease.DisposeAsync(); exportLease = null;
            stage = "encryption";
            await store.SetStageAsync(job, stage, ct);
            var key = options.Value.EncryptionKey();
            try { await DatabaseBackupCrypto.EncryptAsync(bacpac, encrypted, key, ct); }
            finally { CryptographicOperations.ZeroMemory(key); }
            File.Delete(bacpac);
            stage = "upload verification";
            await store.SetStageAsync(job, stage, ct);
            var objectKey = await scope.ServiceProvider.GetRequiredService<IDatabaseBackupStorage>().UploadVerifiedAsync(campus, encrypted, ct);
            await using var file = File.OpenRead(encrypted);
            var hash = Convert.ToHexString(await SHA256.HashDataAsync(file, ct));
            await store.CompleteAsync(job, objectKey, hash, ct);
            logger.LogInformation("Database backup completed for {Campus}, closing {Date}.", campus, job.ClosingDate);
        }
        catch (Exception ex)
        {
            if (job is not null)
            {
                using var finish = new CancellationTokenSource(TimeSpan.FromSeconds(20));
                await store.FailAsync(job, stage, finish.Token);
            }
            logger.LogWarning("Database backup failed for {Campus} during {Stage} ({Type}).", campus, stage, ex.GetType().Name);
        }
        finally
        {
            if (exportLease is not null) await exportLease.DisposeAsync();
            if (directory is not null && File.Exists(Path.Combine(directory, ".sbs-backup-job")))
            {
                // Only the uniquely named directory created by this invocation can be removed.
                var full = Path.GetFullPath(directory);
                var parent = Path.GetFullPath(options.Value.WorkingDirectory ?? Path.Combine(environment.ContentRootPath, "App_Data", "database-backup-work"));
                if (full.StartsWith(parent.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                    Directory.Delete(full, recursive: true);
            }
        }
    }
}
