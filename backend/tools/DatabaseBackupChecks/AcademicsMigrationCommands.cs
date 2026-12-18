using System.Text.Json;
using Microsoft.Data.SqlClient;
using Microsoft.SqlServer.Dac;
using School.API.Services.Backups;

internal static class AcademicsMigrationCommands
{
    private static string Q(string value) => "[" + value.Replace("]", "]]") + "]";
    public static async Task RunAsync(string action, string backend)
    {
        var reports = Path.Combine(Directory.GetParent(backend)!.FullName, "artifacts", "azure-campus-migrations");
        using var preflight = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(reports, "Academics-preflight.json")));
        var stage = preflight.RootElement.GetProperty("stagingDatabase").GetString()!;
        if (!stage.StartsWith("dbSBS_Academics_AzureStage_", StringComparison.Ordinal) || !stage.All(c => char.IsAsciiLetterOrDigit(c) || c == '_'))
            throw new Exception("Expected the separately restored Academics staging database.");
        var local = new SqlConnectionStringBuilder { DataSource = "DESKTOP-2FS5TD4\\SQLEXPRESS", InitialCatalog = stage, IntegratedSecurity = true, TrustServerCertificate = true };
        var azure = new SqlConnectionStringBuilder((await File.ReadAllTextAsync("C:\\Dev\\azure-tetsdb-constr.txt")).Trim());
        if (!azure.DataSource.Replace("tcp:", "", StringComparison.OrdinalIgnoreCase).Split(',')[0].Equals("jazib-sql-central.database.windows.net", StringComparison.OrdinalIgnoreCase))
            throw new Exception("Unexpected Azure target server.");
        azure.InitialCatalog = "dbSBS_Academics"; azure.Encrypt = true; azure.TrustServerCertificate = false; azure.ConnectTimeout = 90;
        var work = Path.Combine(backend, ".codex-build", "azure-migrations", "Academics"); Directory.CreateDirectory(work);
        var bacpac = Path.Combine(work, "Academics-verified.bacpac");
        if (action == "academics-prepare")
        {
            await using var c = new SqlConnection(local.ConnectionString); await c.OpenAsync();
            async Task Execute(string sql) { await using var q = c.CreateCommand(); q.CommandText = sql; q.CommandTimeout = 180; await q.ExecuteNonQueryAsync(); }
            await Execute("DBCC CHECKDB WITH NO_INFOMSGS,ALL_ERRORMSGS");
            await using (var q = c.CreateCommand())
            {
                q.CommandText = "SELECT COUNT(*) FROM sys.sql_expression_dependencies WHERE referenced_id IS NULL AND referenced_database_name IS NULL AND referenced_server_name IS NULL";
                if (Convert.ToInt32(await q.ExecuteScalarAsync()) > 0) throw new Exception("Unresolved dependencies require review; nothing was excluded.");
            }
            var removed = new List<string>();
            foreach (var user in new[] { "seico_admin", "softelligentadmin" })
            {
                var schemas = new List<string>();
                await using (var q = c.CreateCommand())
                {
                    q.CommandText = "SELECT name FROM sys.schemas WHERE principal_id=DATABASE_PRINCIPAL_ID(@user)";
                    q.Parameters.AddWithValue("@user", user);
                    await using var r = await q.ExecuteReaderAsync(); while (await r.ReadAsync()) schemas.Add(r.GetString(0));
                }
                foreach (var schema in schemas) await Execute($"ALTER AUTHORIZATION ON SCHEMA::{Q(schema)} TO dbo");
                await Execute($"IF DATABASE_PRINCIPAL_ID(N'{user}') IS NOT NULL DROP USER {Q(user)}");
                removed.Add(user);
            }
            await File.WriteAllTextAsync(Path.Combine(reports, "Academics-preparation.json"), JsonSerializer.Serialize(new { stagingDatabase = stage, integrityPassed = true, excludedModules = Array.Empty<string>(), excludedSqlPrincipals = removed, note = "Orphaned server-login users excluded in staging only; schema ownership transferred to dbo. Original SQL backup preserved." }, new JsonSerializerOptions { WriteIndented = true }));
            if (File.Exists(bacpac)) throw new Exception("Verified export already exists; refusing to overwrite.");
            await new DatabaseBackupExporter().ExportAsync(local.ConnectionString, bacpac, default);
            Console.WriteLine("PASS Academics integrity check and verified BACPAC export.");
        }
        else if (action == "academics-import")
        {
            await using (var c = new SqlConnection(azure.ConnectionString))
            {
                await c.OpenAsync(); await using var q = c.CreateCommand(); q.CommandText = "SELECT COUNT(*) FROM sys.tables WHERE is_ms_shipped=0";
                if (Convert.ToInt32(await q.ExecuteScalarAsync()) != 0) throw new Exception("Azure target is not empty; refusing to import.");
            }
            using var package = BacPackage.Load(bacpac); var service = new DacServices(azure.ConnectionString);
            service.ProgressChanged += (_, progress) => Console.WriteLine(progress.Message);
            service.ImportBacpac(package, azure.InitialCatalog, new DacImportOptions(), default);
            Console.WriteLine("PASS Academics imported into Azure dbSBS_Academics.");
        }
        else if (action == "academics-verify")
            await DownloadedBackupRestore.VerifyMigrationAsync(local.ConnectionString, azure.ConnectionString, Path.Combine(reports, "Academics-verification.json"));
        else throw new ArgumentException("Unknown Academics migration action.");
    }
}
