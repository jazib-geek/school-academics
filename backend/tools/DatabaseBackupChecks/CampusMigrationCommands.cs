using System.Text.Json;
using Microsoft.Data.SqlClient;
using Microsoft.SqlServer.Dac;
using School.API.Services.Backups;

internal static class CampusMigrationCommands
{
    private static string Q(string name) => "[" + name.Replace("]", "]]") + "]";
    public static async Task RunAsync(string action, string backend, string campus)
    {
        if (campus != "mt") throw new Exception("Only the currently authorized MT migration is enabled in this command.");
        var reports = Path.Combine(Directory.GetParent(backend)!.FullName, "artifacts", "azure-campus-migrations");
        using var preflight = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(reports, "MT-preflight.json")));
        var stage = preflight.RootElement.GetProperty("stagingDatabase").GetString()!;
        if (!stage.StartsWith("dbSBS_MT_AzureStage_", StringComparison.Ordinal) || !stage.All(c => char.IsAsciiLetterOrDigit(c) || c == '_'))
            throw new Exception("Expected the separately restored MT staging database.");
        var local = new SqlConnectionStringBuilder { DataSource = "DESKTOP-2FS5TD4\\SQLEXPRESS", InitialCatalog = stage, IntegratedSecurity = true, TrustServerCertificate = true };
        var azure = new SqlConnectionStringBuilder((await File.ReadAllTextAsync("C:\\Dev\\azure-tetsdb-constr.txt")).Trim());
        if (!azure.DataSource.Replace("tcp:", "", StringComparison.OrdinalIgnoreCase).Split(',')[0].Equals("jazib-sql-central.database.windows.net", StringComparison.OrdinalIgnoreCase))
            throw new Exception("Unexpected Azure target server.");
        azure.InitialCatalog = "dbSBS_MT"; azure.Encrypt = true; azure.TrustServerCertificate = false; azure.ConnectTimeout = 90;
        var work = Path.Combine(backend, ".codex-build", "azure-migrations", "MT"); Directory.CreateDirectory(work);
        var bacpac = Path.Combine(work, "MT-verified.bacpac");
        if (action == "migration-prepare")
        {
            await using var c = new SqlConnection(local.ConnectionString); await c.OpenAsync();
            async Task Execute(string sql) { await using var q = c.CreateCommand(); q.CommandText = sql; q.CommandTimeout = 180; await q.ExecuteNonQueryAsync(); }
            await Execute("DBCC CHECKDB WITH NO_INFOMSGS,ALL_ERRORMSGS");
            var modules = new Dictionary<int, (string Schema, string Name, string Type, string Definition)>();
            var dependencies = new List<(int From, int? To)>();
            await using (var q = c.CreateCommand())
            {
                q.CommandText = """
                    SELECT o.object_id,SCHEMA_NAME(o.schema_id),o.name,o.type,m.definition FROM sys.objects o JOIN sys.sql_modules m ON m.object_id=o.object_id WHERE o.is_ms_shipped=0;
                    SELECT referencing_id,referenced_id FROM sys.sql_expression_dependencies WHERE referenced_database_name IS NULL AND referenced_server_name IS NULL;
                    """;
                await using var r = await q.ExecuteReaderAsync();
                while (await r.ReadAsync()) modules.Add(r.GetInt32(0), (r.GetString(1), r.GetString(2), r.GetString(3).Trim(), r.GetString(4)));
                await r.NextResultAsync(); while (await r.ReadAsync()) dependencies.Add((r.GetInt32(0), r.IsDBNull(1) ? null : r.GetInt32(1)));
            }
            var broken = dependencies.Where(d => d.To is null && modules.ContainsKey(d.From)).Select(d => d.From).ToHashSet();
            while (true)
            {
                var incoming = dependencies.Where(d => d.To.HasValue && broken.Contains(d.To.Value) && modules.ContainsKey(d.From)).Select(d => d.From).ToArray();
                var count = broken.Count; broken.UnionWith(incoming); if (count == broken.Count) break;
            }
            var known = new HashSet<string> { "v_StaffClass", "v_AssignmentMaster", "v_TimeTable", "v_AssignmentSubmission", "GetDaysPresent", "Fn_MonthlySalary" };
            if (broken.Any(id => !known.Contains(modules[id].Name))) throw new Exception("Unexpected broken module; review before excluding it.");
            var legacy = broken.Select(id => modules[id]).ToArray();
            var definitionPath = Path.Combine(reports, "MT-legacy-modules-original.sql");
            if (legacy.Length > 0 && File.Exists(definitionPath)) throw new Exception("Preserve the existing legacy-definition archive; investigate before preparing again.");
            if (legacy.Length > 0) await File.WriteAllTextAsync(definitionPath, string.Join("\nGO\n", legacy.Select(m => "-- Original schema: " + Q(m.Schema) + "\n" + m.Definition)));
            foreach (var module in legacy)
                await Execute($"DROP {(module.Type == "V" ? "VIEW" : module.Type is "FN" or "IF" or "TF" ? "FUNCTION" : throw new Exception("Unsupported legacy object type"))} {Q(module.Schema)}.{Q(module.Name)}");
            var removedUsers = new[] { "seico_admin", "softelligentadmin", "sbs_admin", "sbs_admin1", "BUILTIN\\Backup Operators" };
            foreach (var user in removedUsers)
            {
                var schemas = new List<string>();
                await using (var q = c.CreateCommand())
                {
                    q.CommandText = "SELECT name FROM sys.schemas WHERE principal_id=DATABASE_PRINCIPAL_ID(@user)"; q.Parameters.AddWithValue("@user", user);
                    await using var r = await q.ExecuteReaderAsync(); while (await r.ReadAsync()) schemas.Add(r.GetString(0));
                }
                foreach (var schema in schemas) await Execute($"ALTER AUTHORIZATION ON SCHEMA::{Q(schema)} TO dbo");
                await Execute($"IF DATABASE_PRINCIPAL_ID(N'{user.Replace("'", "''")}') IS NOT NULL DROP USER {Q(user)}");
            }
            var preparationReport = Path.Combine(reports, "MT-schema-preparation.json");
            if (!File.Exists(preparationReport)) await File.WriteAllTextAsync(preparationReport, JsonSerializer.Serialize(new { staging = stage, excludedLegacyModules = legacy.Select(m => m.Schema + "." + m.Name), originalDefinitions = definitionPath, sourceAndOriginalBackupUnchanged = true }, new JsonSerializerOptions { WriteIndented = true }));
            await File.WriteAllTextAsync(Path.Combine(reports, "MT-principal-preparation.json"), JsonSerializer.Serialize(new { staging = stage, excludedSqlPrincipals = removedUsers, reason = "Orphaned server logins and unsupported Windows group; originals retained in the supplied SQL backup. Schema ownership transferred to dbo. App users in tables unchanged." }, new JsonSerializerOptions { WriteIndented = true }));
            Console.WriteLine($"Staging integrity passed; {legacy.Length} broken legacy modules archived and excluded in staging only.");
            if (File.Exists(bacpac)) throw new Exception("BACPAC already exists; preserve it and verify its provenance.");
            await new DatabaseBackupExporter().ExportAsync(local.ConnectionString, bacpac, default);
            Console.WriteLine("PASS Verified MT BACPAC export: " + bacpac);
        }
        else if (action == "migration-import")
        {
            await using (var c = new SqlConnection(azure.ConnectionString))
            {
                await c.OpenAsync(); await using var q = c.CreateCommand(); q.CommandText = "SELECT COUNT(*) FROM sys.tables WHERE is_ms_shipped=0";
                if (Convert.ToInt32(await q.ExecuteScalarAsync()) != 0) throw new Exception("Azure target is not empty; refusing to import over existing data.");
            }
            using var package = BacPackage.Load(bacpac);
            var options = new DacImportOptions();
            var service = new DacServices(azure.ConnectionString);
            service.ProgressChanged += (_, progress) => Console.WriteLine(progress.Message);
            service.ImportBacpac(package, azure.InitialCatalog, options, default);
            Console.WriteLine("PASS Imported MT into jazib-sql-central.database.windows.net / dbSBS_MT.");
        }
        else if (action == "migration-verify") await DownloadedBackupRestore.VerifyMigrationAsync(local.ConnectionString, azure.ConnectionString, Path.Combine(reports, "MT-verification.json"));
        else await MtMigrationApiSmoke.RunAsync(backend, reports);
    }
}
