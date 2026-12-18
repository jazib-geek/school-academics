using System.Data;
using System.Security.Cryptography;
using System.Text.Json;
using Amazon.Runtime;
using Amazon.S3;
using Amazon.S3.Model;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.SqlServer.Dac;
using School.API.Services.Backups;

internal static class DatabaseBackupPilot
{
    public static async Task RunAsync(string backend)
    {
        var started = DateTime.UtcNow;
        var config = new ConfigurationBuilder().AddJsonFile(Path.Combine(backend, "School.API", "appsettings.json"))
            .AddJsonFile(Path.Combine(backend, "School.API", "appsettings.Development.json")).Build();
        var options = config.GetSection("DatabaseBackups").Get<DatabaseBackupOptions>()!;
        if (!options.IsConfigured()) throw new Exception("Private backup storage and encryption configuration are required.");
        var directory = Path.Combine(backend, ".codex-build", "azure-sql-evaluation", "backup-pilot");
        Directory.CreateDirectory(directory);
        var suffix = Guid.NewGuid().ToString("N");
        var bacpac = Path.Combine(directory, "dc-" + suffix + ".bacpac");
        var encrypted = bacpac + ".enc"; var downloaded = bacpac + ".downloaded"; var decrypted = bacpac + ".decrypted.bacpac";
        const string source = "Server=DESKTOP-2FS5TD4\\SQLEXPRESS;Database=dbSBS_DC_AzureStage;Integrated Security=True;TrustServerCertificate=True";
        var master = new SqlConnectionStringBuilder(source) { InitialCatalog = "master", Pooling = false };
        var restoreName = "dbSBS_BackupRestore_" + suffix;
        var restore = new SqlConnectionStringBuilder(source) { InitialCatalog = restoreName, Pooling = false }.ConnectionString;
        var storage = new DatabaseBackupStorage(config, Options.Create(options), NullLogger<DatabaseBackupStorage>.Instance);
        using var s3 = new AmazonS3Client(new BasicAWSCredentials(options.KeyId, options.ApplicationKey), new AmazonS3Config
        {
            ServiceURL = config["Backblaze:ServiceUrl"], AuthenticationRegion = config["Backblaze:Region"], ForcePathStyle = true
        });
        var key = options.EncryptionKey(); var objectKey = ""; var restoredOwned = false;
        try
        {
            var exportClock = System.Diagnostics.Stopwatch.StartNew();
            await new DatabaseBackupExporter().ExportAsync(source, bacpac, default); exportClock.Stop();
            Console.WriteLine($"Verified DC staging export: {exportClock.Elapsed.TotalSeconds:F2} seconds.");
            await DatabaseBackupCrypto.EncryptAsync(bacpac, encrypted, key, default);
            objectKey = await storage.UploadVerifiedAsync("verification-dc", encrypted, default);
            Console.WriteLine("Encrypted export uploaded and verified in private Backblaze storage.");
            // Repeat publication to exercise replacement and permanent old-version cleanup.
            await storage.UploadVerifiedAsync("verification-dc", encrypted, default);
            var versions = await s3.ListVersionsAsync(new ListVersionsRequest { BucketName = options.BucketName, Prefix = objectKey });
            var remaining = versions.Versions.Count(v => v.Key == objectKey);
            if (remaining != 1) throw new Exception($"Expected one backup version, found {remaining}.");
            Console.WriteLine("Replacement verified: exactly one stored version remains.");
            using (var remote = await s3.GetObjectAsync(options.BucketName, objectKey))
            {
                await using var destination = File.Create(downloaded); await remote.ResponseStream.CopyToAsync(destination);
            }
            await DatabaseBackupCrypto.DecryptAsync(downloaded, decrypted, key, default);
            await using (var left = File.OpenRead(bacpac))
            await using (var right = File.OpenRead(decrypted))
                if (!(await SHA256.HashDataAsync(left)).SequenceEqual(await SHA256.HashDataAsync(right))) throw new Exception("Downloaded/decrypted BACPAC differs from the exported file.");
            Console.WriteLine("Downloaded export decrypted and matched the original BACPAC SHA-256.");
            using (var package = BacPackage.Load(decrypted))
            {
                restoredOwned = true; // This uniquely named fixture did not exist before this invocation.
                new DacServices(master.ConnectionString).ImportBacpac(package, restoreName, new DacImportOptions(), default);
            }
            var expected = await TableSignatures(source); var actual = await TableSignatures(restore);
            if (expected.Count != actual.Count || expected.Any(x => !actual.TryGetValue(x.Key, out var other) || other != x.Value))
                throw new Exception("Restored database table counts/checksums differ from DC staging.");
            var totalRows = expected.Values.Sum(x => x.Rows);
            var report = new { success = true, source = "Local dbSBS_DC_AzureStage; no production writes", tables = expected.Count,
                rows = totalRows, exportSeconds = exportClock.Elapsed.TotalSeconds, storedVersionsAfterReplacement = remaining,
                encryptedFile = encrypted, privateBucket = options.BucketName, startedUtc = started, finishedUtc = DateTime.UtcNow,
                downloadedAndDecryptedHashMatched = true, restoredTableCountsAndBusinessColumnChecksumsMatched = true,
                excludedFromChecksums = "Regenerated rowversion values", verificationObjectRemovedAfterTest = true };
            await File.WriteAllTextAsync(Path.Combine(directory, "result.json"), JsonSerializer.Serialize(report, new JsonSerializerOptions { WriteIndented = true }));
            Console.WriteLine($"PASS End-to-end restore: {expected.Count} tables, {totalRows} rows; all business-column checksums match.");
        }
        finally
        {
            CryptographicOperations.ZeroMemory(key);
            foreach (var file in new[] { bacpac, downloaded, decrypted }) if (File.Exists(file)) File.Delete(file);
            if (!string.IsNullOrEmpty(objectKey))
            {
                var versions = await s3.ListVersionsAsync(new ListVersionsRequest { BucketName = options.BucketName, Prefix = objectKey });
                foreach (var version in versions.Versions.Where(v => v.Key == objectKey))
                    await s3.DeleteObjectAsync(new DeleteObjectRequest { BucketName = options.BucketName, Key = objectKey, VersionId = version.VersionId });
            }
            if (restoredOwned && restoreName == "dbSBS_BackupRestore_" + suffix)
            {
                await using var c = new SqlConnection(master.ConnectionString); await c.OpenAsync();
                await using var q = c.CreateCommand();
                q.CommandText = $"IF DB_ID(N'{restoreName}') IS NOT NULL BEGIN ALTER DATABASE [{restoreName}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{restoreName}]; END";
                await q.ExecuteNonQueryAsync();
            }
        }
    }

    private static async Task<Dictionary<string, (long Rows, string Checksum)>> TableSignatures(string connection)
    {
        await using var c = new SqlConnection(connection); await c.OpenAsync();
        await using var metadata = c.CreateCommand();
        metadata.CommandText = """
            SELECT QUOTENAME(SCHEMA_NAME(t.schema_id))+'.'+QUOTENAME(t.name),
            STUFF((SELECT ','+QUOTENAME(c.name) FROM sys.columns c WHERE c.object_id=t.object_id AND c.system_type_id<>189 ORDER BY c.column_id FOR XML PATH(''),TYPE).value('.','nvarchar(max)'),1,1,'')
            FROM sys.tables t WHERE is_ms_shipped=0
            """;
        var definitions = new List<(string Name, string Columns)>();
        await using (var reader = await metadata.ExecuteReaderAsync()) while (await reader.ReadAsync()) definitions.Add((reader.GetString(0), reader.GetString(1)));
        var result = new Dictionary<string, (long, string)>();
        foreach (var (name, columns) in definitions)
        {
            await using var cmd = c.CreateCommand(); cmd.CommandText = $"SELECT COUNT_BIG(*),CHECKSUM_AGG(BINARY_CHECKSUM({columns})) FROM {name}";
            await using var reader = await cmd.ExecuteReaderAsync(); await reader.ReadAsync();
            result.Add(name, (reader.GetInt64(0), reader.IsDBNull(1) ? "NULL" : reader.GetInt32(1).ToString()));
        }
        return result;
    }
}
