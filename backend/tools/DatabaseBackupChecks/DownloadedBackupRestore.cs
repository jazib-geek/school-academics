using System.Data;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;
using Microsoft.SqlServer.Dac;
using School.API.Services.Backups;

internal static class DownloadedBackupRestore
{
    private sealed record Column(string Name, string Definition);
    private sealed record Table(string Schema, string Name, List<Column> Columns)
    {
        public string Label => Schema + "." + Name;
        public string Quoted => Quote(Schema) + "." + Quote(Name);
    }
    internal sealed record Signature(long Rows, string Schema, Dictionary<string, long> Hashes);
    internal sealed record Snapshot(DateTime StartedUtc, DateTime FinishedUtc, bool SnapshotIsolation, Dictionary<string, Signature> Tables);
    private static string Quote(string value) => "[" + value.Replace("]", "]]") + "]";

    public static async Task VerifyMigrationAsync(string source, string target, string reportPath, bool synchronousRead = false, bool serverHashes = false)
    {
        var left = await Capture(source, synchronousRead, serverHashes); var right = await Capture(target, synchronousRead, serverHashes);
        var differences = left.Tables.Keys.Union(right.Tables.Keys).Where(name =>
            !left.Tables.TryGetValue(name, out var a) || !right.Tables.TryGetValue(name, out var b)
            || a.Schema != b.Schema || a.Rows != b.Rows || a.Hashes.Count != b.Hashes.Count
            || a.Hashes.Any(row => b.Hashes.GetValueOrDefault(row.Key) != row.Value)).ToArray();
        var report = new { success = differences.Length == 0, sourceDatabase = new SqlConnectionStringBuilder(source).InitialCatalog,
            targetDatabase = new SqlConnectionStringBuilder(target).InitialCatalog, sourceTables = left.Tables.Count, targetTables = right.Tables.Count,
            sourceRows = left.Tables.Values.Sum(x => x.Rows), targetRows = right.Tables.Values.Sum(x => x.Rows),
            differingTables = differences, comparison = serverHashes ? "Column definitions, row counts and SQL-generated SHA-256 over sorted per-row SHA-256 hashes of ordered FOR JSON values, preserving duplicates; regenerated rowversion excluded." : "Column definitions and SHA-256 row multisets, including duplicates; regenerated rowversion excluded.", verifiedAtUtc = DateTime.UtcNow };
        await File.WriteAllTextAsync(reportPath, JsonSerializer.Serialize(report, new JsonSerializerOptions { WriteIndented = true }));
        if (!report.success) throw new Exception("Migration verification failed for: " + string.Join(", ", differences));
        Console.WriteLine($"PASS Exact migration comparison: {report.sourceTables} tables, {report.sourceRows:N0} rows; all business-column row hashes match.");
    }

    public static async Task RunAsync(string backend, string encrypted)
    {
        var config = new ConfigurationBuilder().AddJsonFile(Path.Combine(backend, "School.API", "appsettings.json"))
            .AddJsonFile(Path.Combine(backend, "School.API", "appsettings.Development.json")).Build();
        var source = config["CampusSettings:Campuses:dc"]!;
        if (!DatabaseBackupOptions.IsAzureSql(source) || new SqlConnectionStringBuilder(source).InitialCatalog != "dbSBS_DC_Eval")
            throw new Exception("Expected the known DC Azure database. No import was attempted.");
        var suffix = DateTime.Now.ToString("yyyyMMdd_HHmmss") + "_" + Guid.NewGuid().ToString("N")[..8];
        var restoreName = "dbSBS_DC_BackupRestore_" + suffix;
        const string master = "Server=DESKTOP-2FS5TD4\\SQLEXPRESS;Database=master;Integrated Security=True;TrustServerCertificate=True;Pooling=False";
        var local = new SqlConnectionStringBuilder(master) { InitialCatalog = restoreName }.ConnectionString;
        var privateRoot = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".school-secrets", "database-backups");
        var work = Path.Combine(privateRoot, "restore-work-" + Guid.NewGuid().ToString("N"));
        var reportDir = Path.Combine(Directory.GetParent(backend)!.FullName, "artifacts", "database-backup-restore-" + suffix);
        Directory.CreateDirectory(work); Directory.CreateDirectory(reportDir);
        var bacpac = Path.Combine(work, "downloaded.bacpac");
        var key = Convert.FromBase64String((await File.ReadAllTextAsync(Path.Combine(privateRoot, "recovery-key.txt"))).Trim());
        string fileHash;
        await using (var encryptedStream = File.OpenRead(encrypted))
            fileHash = Convert.ToHexString(await SHA256.HashDataAsync(encryptedStream));
        try
        {
            await DatabaseBackupCrypto.DecryptAsync(encrypted, bacpac, key, default);
            Console.WriteLine($"PASS Download authenticated and decrypted: {new FileInfo(encrypted).Length:N0} encrypted bytes.");
            await using (var c = new SqlConnection(master))
            {
                await c.OpenAsync(); await using var q = c.CreateCommand();
                q.CommandText = "SELECT DB_ID(@name)"; q.Parameters.AddWithValue("@name", restoreName);
                if (await q.ExecuteScalarAsync() is not DBNull) throw new Exception("Restore target already exists; refusing to overwrite.");
            }
            using (var package = BacPackage.Load(bacpac))
                new DacServices(master).ImportBacpac(package, restoreName, new DacImportOptions(), default);
            Console.WriteLine("PASS Imported into NEW local database: " + restoreName);
            await using (var c = new SqlConnection(local))
            {
                await c.OpenAsync(); await using var q = c.CreateCommand(); q.CommandTimeout = 180;
                q.CommandText = "DBCC CHECKDB WITH NO_INFOMSGS, ALL_ERRORMSGS"; await q.ExecuteNonQueryAsync();
            }
            Console.WriteLine("PASS Local DBCC CHECKDB completed without errors.");
            var restored = await Capture(local);
            Console.WriteLine($"Restored database: {restored.Tables.Count} tables, {restored.Tables.Values.Sum(x => x.Rows):N0} rows. Reading Azure for comparison (read-only).");
            var azure = await Capture(source);
            var results = restored.Tables.Keys.Union(azure.Tables.Keys).OrderBy(x => x).Select(name =>
            {
                restored.Tables.TryGetValue(name, out var left); azure.Tables.TryGetValue(name, out var right);
                long Extra(Signature? a, Signature? b) => a?.Hashes.Sum(h => Math.Max(0, h.Value - (b?.Hashes.GetValueOrDefault(h.Key) ?? 0))) ?? 0;
                var backupOnly = Extra(left, right); var azureOnly = Extra(right, left);
                var schemaMatches = left is not null && right is not null && left.Schema == right.Schema;
                return new { table = name, restoredRows = left?.Rows, azureRows = right?.Rows, schemaMatches, backupOnlyRows = backupOnly, azureOnlyRows = azureOnly,
                    matches = schemaMatches && backupOnly == 0 && azureOnly == 0,
                    backupInfrastructure = name is "dbo.CampusDatabaseBackupJob" or "dbo.CampusDatabaseBackupSettings" };
            }).ToArray();
            var jobs = await BackupMetadata(source, fileHash);
            var markersRestored = await BusinessMarkers(local); var markersAzure = await BusinessMarkers(source);
            var report = new
            {
                authenticated = true, restored = true, integrityCheckPassed = true, restoreServer = "DESKTOP-2FS5TD4\\SQLEXPRESS", restoreDatabase = restoreName,
                downloadedFile = encrypted, encryptedBytes = new FileInfo(encrypted).Length, encryptedSha256 = fileHash,
                azureReadOnly = true, azureSnapshotIsolation = azure.SnapshotIsolation, comparisonStartedUtc = azure.StartedUtc, comparisonFinishedUtc = azure.FinishedUtc,
                restoredTables = restored.Tables.Count, restoredRows = restored.Tables.Values.Sum(x => x.Rows),
                azureTables = azure.Tables.Count, azureRows = azure.Tables.Values.Sum(x => x.Rows),
                businessTablesMatch = results.Where(x => !x.backupInfrastructure).All(x => x.matches),
                comparison = "Schema and unordered SHA-256 row multisets, preserving duplicate row counts; regenerated rowversion columns excluded.",
                note = "Live data can change after backup. Backup job metadata changes when an export completes, so those two infrastructure tables are reported separately. A changed row appears once in each side's differing-row count.",
                backupJobs = jobs, recentRestoredBusinessMarkers = markersRestored, recentAzureBusinessMarkers = markersAzure,
                tables = results,
            };
            await File.WriteAllTextAsync(Path.Combine(reportDir, "verification.json"), JsonSerializer.Serialize(report, new JsonSerializerOptions { WriteIndented = true }));
            foreach (var row in results.Where(x => !x.matches))
                Console.WriteLine($"DIFFERENCE {row.table}: backup={row.restoredRows}, Azure={row.azureRows}; backup-only/different={row.backupOnlyRows}, Azure-only/different={row.azureOnlyRows}; schemaMatch={row.schemaMatches}; infrastructure={row.backupInfrastructure}");
            Console.WriteLine($"Business tables matching Azure: {results.Count(x => !x.backupInfrastructure && x.matches)}/{results.Count(x => !x.backupInfrastructure)}.");
            Console.WriteLine("Verification report: " + Path.Combine(reportDir, "verification.json"));
            Console.WriteLine("The restored local database is retained for inspection. No existing database was overwritten.");
        }
        finally
        {
            CryptographicOperations.ZeroMemory(key);
            if (File.Exists(bacpac)) File.Delete(bacpac);
            Directory.Delete(work, recursive: false);
        }
    }

    internal static async Task<Snapshot> Capture(string connection, bool synchronousRead = false, bool serverHashes = false)
    {
        var started = DateTime.UtcNow;
        await using var c = new SqlConnection(connection); await c.OpenAsync();
        await using var isolation = c.CreateCommand(); isolation.CommandText = "SELECT snapshot_isolation_state FROM sys.databases WHERE name=DB_NAME()";
        var snapshot = Convert.ToInt32(await isolation.ExecuteScalarAsync()) == 1;
        await using var tx = (SqlTransaction)await c.BeginTransactionAsync(snapshot ? IsolationLevel.Snapshot : IsolationLevel.ReadCommitted);
        await using var metadata = c.CreateCommand(); metadata.Transaction = tx;
        metadata.CommandText = """
            SELECT SCHEMA_NAME(t.schema_id),t.name,c.name,CONCAT(TYPE_NAME(c.user_type_id),':',c.max_length,':',c.precision,':',c.scale,':',c.is_nullable)
            FROM sys.tables t JOIN sys.columns c ON c.object_id=t.object_id
            WHERE t.is_ms_shipped=0 AND c.system_type_id<>189 ORDER BY SCHEMA_NAME(t.schema_id),t.name,c.column_id
            """;
        var tables = new List<Table>();
        await using (var reader = await metadata.ExecuteReaderAsync())
            while (await reader.ReadAsync())
            {
                var schema = reader.GetString(0); var name = reader.GetString(1);
                if (tables.Count == 0 || tables[^1].Schema != schema || tables[^1].Name != name) tables.Add(new(schema, name, []));
                tables[^1].Columns.Add(new(reader.GetString(2), reader.GetString(3)));
            }
        await using var query = c.CreateCommand(); query.Transaction = tx; query.CommandTimeout = 240;
        query.CommandText = string.Join(";\n", tables.Select(t => serverHashes ? $"SELECT COUNT_BIG(*),CONVERT(varchar(64),HASHBYTES('SHA2_256',COALESCE(STRING_AGG(CAST(h.rowHash AS varchar(max)),'') WITHIN GROUP(ORDER BY h.rowHash),CAST('' AS varchar(max)))),2) FROM (SELECT CONVERT(varchar(64),HASHBYTES('SHA2_256',(SELECT {string.Join(',',t.Columns.Select(x=>"r."+Quote(x.Name)))} FOR JSON PATH,INCLUDE_NULL_VALUES,WITHOUT_ARRAY_WRAPPER)),2) rowHash FROM {t.Quoted} r) h" : $"SELECT {string.Join(',', t.Columns.Select(x => Quote(x.Name)))} FROM {t.Quoted}"));
        var result = new Dictionary<string, Signature>();
        await using (var reader = await query.ExecuteReaderAsync())
        {
            foreach (var table in tables)
            {
                var hashes = new Dictionary<string, long>(); long rows = 0;
                using var stream = new MemoryStream(); using var writer = new BinaryWriter(stream, Encoding.UTF8, leaveOpen: true);
                while (synchronousRead ? reader.Read() : await reader.ReadAsync())
                {
                    if(serverHashes){rows=reader.GetInt64(0);hashes[reader.GetString(1)]=1;continue;}
                    stream.SetLength(0); stream.Position = 0;
                    for (var i = 0; i < reader.FieldCount; i++)
                    {
                        var value = reader.GetValue(i); writer.Write(value is not DBNull);
                        if (value is DBNull) continue;
                        writer.Write(value.GetType().FullName ?? "");
                        if (value is byte[] bytes) { writer.Write(bytes.Length); writer.Write(bytes); }
                        else writer.Write(value switch
                        {
                            DateTime time => time.Ticks.ToString(CultureInfo.InvariantCulture),
                            DateTimeOffset time => time.ToString("O", CultureInfo.InvariantCulture),
                            double number => number.ToString("R", CultureInfo.InvariantCulture),
                            float number => number.ToString("R", CultureInfo.InvariantCulture),
                            IFormattable format => format.ToString(null, CultureInfo.InvariantCulture) ?? "",
                            _ => value.ToString() ?? "",
                        });
                    }
                    writer.Flush(); var hash = Convert.ToHexString(SHA256.HashData(stream.GetBuffer().AsSpan(0, (int)stream.Length)));
                    hashes[hash] = hashes.GetValueOrDefault(hash) + 1; rows++;
                }
                result.Add(table.Label, new(rows, string.Join('|', table.Columns.Select(x => x.Name + ":" + x.Definition)), hashes));
                if (synchronousRead) reader.NextResult(); else await reader.NextResultAsync();
            }
        }
        await tx.CommitAsync(); return new(started, DateTime.UtcNow, snapshot, result);
    }

    private static async Task<object> BackupMetadata(string source, string hash)
    {
        await using var c = new SqlConnection(source); await c.OpenAsync(); await using var q = c.CreateCommand();
        q.CommandText = """
            SELECT Id,CreatedAtUtc,CompletedAtUtc,CASE WHEN Sha256=@hash THEN 1 ELSE 0 END MatchesDownloadedFile
            FROM dbo.CampusDatabaseBackupJob WHERE Status='Succeeded' ORDER BY CompletedAtUtc DESC
            """; q.Parameters.AddWithValue("@hash", hash);
        var rows = new List<object>(); await using var r = await q.ExecuteReaderAsync();
        while (await r.ReadAsync()) rows.Add(new { jobId = r.GetInt64(0), requestedAtUtc = r.GetDateTime(1), completedAtUtc = r.GetDateTime(2), matchesDownloadedFile = r.GetInt32(3) == 1 });
        return rows;
    }

    private static async Task<object> BusinessMarkers(string connection)
    {
        await using var c = new SqlConnection(connection); await c.OpenAsync(); await using var q = c.CreateCommand();
        q.CommandText = "SELECT COUNT_BIG(*),MAX(ID),MAX([Date]),SUM(Recieved) FROM dbo.tblFeeAndFundCollection; SELECT COUNT_BIG(*),MAX(ID),MAX([Date]) FROM dbo.tblTransactionDetail";
        await using var r = await q.ExecuteReaderAsync(); await r.ReadAsync();
        var fees = new { rows = r.GetInt64(0), maxId = r.IsDBNull(1) ? (int?)null : r.GetInt32(1), latestDate = r.IsDBNull(2) ? (DateTime?)null : r.GetDateTime(2), totalReceived = r.IsDBNull(3) ? (decimal?)null : r.GetDecimal(3) };
        await r.NextResultAsync(); await r.ReadAsync();
        return new { fees, transactions = new { rows = r.GetInt64(0), maxId = r.IsDBNull(1) ? (int?)null : r.GetInt32(1), latestDate = r.IsDBNull(2) ? (DateTime?)null : r.GetDateTime(2) } };
    }
}
