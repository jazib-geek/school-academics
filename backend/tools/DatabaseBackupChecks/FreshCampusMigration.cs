using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.SqlClient;
using Microsoft.SqlServer.Dac;
using School.API.Services.Backups;

internal static class FreshCampusMigration
{
    private static string Q(string x)=>"["+x.Replace("]","]]")+"]";
    private static string S(string x)=>"N'"+x.Replace("'","''")+"'";
    private static readonly JsonSerializerOptions Json=new(){WriteIndented=true};
    public static async Task RunAsync(string action,string manifestPath,string campus)
    {
        if(campus is not ("citi" or "gt" or "main"))throw new Exception("This batch is limited to Citi, GT and Main.");
        var manifest=JsonSerializer.Deserialize<DatabaseAlignmentAudit.Manifest>(await File.ReadAllTextAsync(manifestPath))!;
        var entry=manifest.Databases.Single(x=>x.Campus==campus);
        using(var f=File.OpenRead(entry.Archive))if(Convert.ToHexString(await SHA256.HashDataAsync(f))!=entry.ArchiveSha256)throw new Exception("Archive changed since integrity audit.");
        var reports=Path.Combine(manifest.ReportDirectory,"migration-"+campus);Directory.CreateDirectory(reports);
        var privateDir=Path.Combine(manifest.PrivateDirectory,"migration-"+campus);Directory.CreateDirectory(privateDir);
        var statePath=Path.Combine(reports,"preparation.json");var bacpac=Path.Combine(privateDir,"verified.bacpac");
        var master=new SqlConnectionStringBuilder{DataSource=@"DESKTOP-2FS5TD4\SQLEXPRESS",InitialCatalog="master",IntegratedSecurity=true,TrustServerCertificate=true};
        var overridePath=Path.Combine(privateDir,"azure-connection.txt");
        var credentialPath=campus=="main"&&File.Exists(overridePath)?overridePath:@"C:\Dev\azure-tetsdb-constr.txt";
        var azure=new SqlConnectionStringBuilder((await File.ReadAllTextAsync(credentialPath)).Trim()){InitialCatalog=entry.Database,Encrypt=true,TrustServerCertificate=false,ConnectTimeout=90};
        var host=azure.DataSource.Replace("tcp:","",StringComparison.OrdinalIgnoreCase).Split(',')[0];
        if(!host.Equals("jazib-sql-central.database.windows.net",StringComparison.OrdinalIgnoreCase))throw new Exception("All free databases in this subscription must remain in Central US.");
        if(action=="fresh-prepare")
        {
            if(File.Exists(statePath)||File.Exists(bacpac))throw new Exception("Preparation evidence exists; refusing overwrite.");
            var stage=entry.Database+"_AzureStage_Fresh_"+DateTime.Now.ToString("yyyyMMdd_HHmmss");
            var bak=Path.Combine(@"C:\Program Files\Microsoft SQL Server\MSSQL16.SQLEXPRESS\MSSQL\Backup",entry.Stage+".bak");
            await using(var c=new SqlConnection(master.ConnectionString))
            {
                await c.OpenAsync();await using var q=c.CreateCommand();q.CommandTimeout=240;
                q.CommandText=$"RESTORE VERIFYONLY FROM DISK={S(bak)}";await q.ExecuteNonQueryAsync();
                q.CommandText=$"RESTORE HEADERONLY FROM DISK={S(bak)}";await using(var r=await q.ExecuteReaderAsync()){if(!await r.ReadAsync()||r["DatabaseName"].ToString()!=entry.Database||await r.ReadAsync())throw new Exception("Unexpected staging backup header.");}
                q.CommandText=$"RESTORE FILELISTONLY FROM DISK={S(bak)}";var moves=new List<string>();long bytes=0;
                await using(var r=await q.ExecuteReaderAsync())while(await r.ReadAsync())
                {
                    var type=r["Type"].ToString();if(type is not ("D" or "L"))throw new Exception("Unsupported backup file.");bytes+=Convert.ToInt64(r["Size"]);
                    var path=Path.Combine(@"C:\Program Files\Microsoft SQL Server\MSSQL16.SQLEXPRESS\MSSQL\DATA",stage+"_"+r["FileId"]+(type=="L"?".ldf":".mdf"));
                    if(File.Exists(path))throw new Exception("Restore file exists.");moves.Add($"MOVE {S(r["LogicalName"].ToString()!)} TO {S(path)}");
                }
                if(new DriveInfo("C").AvailableFreeSpace-bytes<2L*1024*1024*1024)throw new Exception("Insufficient safe staging space.");
                q.CommandText=$"IF DB_ID({S(stage)}) IS NOT NULL THROW 51000,'Staging exists',1; RESTORE DATABASE {Q(stage)} FROM DISK={S(bak)} WITH {string.Join(',',moves)},RECOVERY";await q.ExecuteNonQueryAsync();
            }
            var local=new SqlConnectionStringBuilder(master.ConnectionString){InitialCatalog=stage};
            await DownloadedBackupRestore.VerifyMigrationAsync(new SqlConnectionStringBuilder(master.ConnectionString){InitialCatalog=entry.Stage}.ConnectionString,local.ConnectionString,Path.Combine(reports,"clone-verification.json"));
            await using var sc=new SqlConnection(local.ConnectionString);await sc.OpenAsync();
            async Task Exec(string sql){await using var q=sc.CreateCommand();q.CommandText=sql;q.CommandTimeout=180;await q.ExecuteNonQueryAsync();}
            var modules=new Dictionary<int,(string Schema,string Name,string Type,string Definition)>();var dependencies=new List<(int From,int? To)>();
            await using(var q=sc.CreateCommand())
            {
                q.CommandText="SELECT o.object_id,SCHEMA_NAME(o.schema_id),o.name,o.type,m.definition FROM sys.objects o JOIN sys.sql_modules m ON m.object_id=o.object_id WHERE o.is_ms_shipped=0; SELECT referencing_id,referenced_id FROM sys.sql_expression_dependencies WHERE referenced_database_name IS NULL AND referenced_server_name IS NULL";
                await using var r=await q.ExecuteReaderAsync();while(await r.ReadAsync())modules.Add(r.GetInt32(0),(r.GetString(1),r.GetString(2),r.GetString(3).Trim(),r.GetString(4)));await r.NextResultAsync();while(await r.ReadAsync())dependencies.Add((r.GetInt32(0),r.IsDBNull(1)?null:r.GetInt32(1)));
            }
            var broken=dependencies.Where(x=>x.To is null&&modules.ContainsKey(x.From)).Select(x=>x.From).ToHashSet();
            while(true){var before=broken.Count;broken.UnionWith(dependencies.Where(x=>x.To.HasValue&&broken.Contains(x.To.Value)&&modules.ContainsKey(x.From)).Select(x=>x.From));if(before==broken.Count)break;}
            var known=new HashSet<string>{"v_StaffClass","v_AssignmentMaster","v_TimeTable","v_AssignmentSubmission","GetDaysPresent","Fn_MonthlySalary"};
            if(broken.Any(x=>!known.Contains(modules[x].Name)))throw new Exception("Unexpected legacy module requires review.");
            var excluded=broken.Select(x=>modules[x]).ToArray();await File.WriteAllTextAsync(Path.Combine(reports,"legacy-modules-original.sql"),string.Join("\nGO\n",excluded.Select(x=>"-- Schema: "+Q(x.Schema)+"\n"+x.Definition)));
            foreach(var m in excluded)await Exec($"DROP {(m.Type=="V"?"VIEW":m.Type is "FN" or "IF" or "TF"?"FUNCTION":throw new Exception("Unsupported module"))} {Q(m.Schema)}.{Q(m.Name)}");
            foreach(var user in new[]{"seico_admin","softelligentadmin","sbs_admin","sbs_admin1",@"BUILTIN\Backup Operators"})
            {
                var schemas=new List<string>();await using(var q=sc.CreateCommand()){q.CommandText="SELECT name FROM sys.schemas WHERE principal_id=DATABASE_PRINCIPAL_ID(@u)";q.Parameters.AddWithValue("@u",user);await using var r=await q.ExecuteReaderAsync();while(await r.ReadAsync())schemas.Add(r.GetString(0));}
                foreach(var schema in schemas)await Exec($"ALTER AUTHORIZATION ON SCHEMA::{Q(schema)} TO dbo");await Exec($"IF DATABASE_PRINCIPAL_ID({S(user)}) IS NOT NULL DROP USER {Q(user)}");
            }
            await Exec("DBCC CHECKDB WITH NO_INFOMSGS,ALL_ERRORMSGS");
            await File.WriteAllTextAsync(statePath,JsonSerializer.Serialize(new{stage,database=entry.Database,archive=entry.Archive,archiveSha256=entry.ArchiveSha256,bacpac,excludedLegacyModules=excluded.Select(x=>x.Schema+"."+x.Name),sourceUnchanged=true},Json));
            await new DatabaseBackupExporter().ExportAsync(local.ConnectionString,bacpac,default);
            Console.WriteLine("PASS Prepared verified fresh export for "+entry.Database);
        }
        else
        {
            using var state=JsonDocument.Parse(await File.ReadAllTextAsync(statePath));var stage=state.RootElement.GetProperty("stage").GetString()!;
            if(!stage.StartsWith(entry.Database+"_AzureStage_Fresh_",StringComparison.Ordinal))throw new Exception("Unexpected staging database.");
            var local=new SqlConnectionStringBuilder(master.ConnectionString){InitialCatalog=stage};
            if(action=="fresh-import")
            {
                await using(var c=new SqlConnection(azure.ConnectionString)){await c.OpenAsync();await using var q=c.CreateCommand();q.CommandText="SELECT COUNT(*) FROM sys.tables WHERE is_ms_shipped=0";if(Convert.ToInt32(await q.ExecuteScalarAsync())!=0)throw new Exception("Target not empty; refusing import.");}
                using var package=BacPackage.Load(bacpac);var dac=new DacServices(azure.ConnectionString);
                dac.ProgressChanged+=(_,progress)=>Console.WriteLine($"{DateTimeOffset.Now:O} {progress.Message}");
                dac.Message+=(_,message)=>Console.WriteLine($"{DateTimeOffset.Now:O} {message.Message}");
                try { dac.ImportBacpac(package,entry.Database,new DacImportOptions(),default); }
                catch(Exception error) { await File.WriteAllTextAsync(Path.Combine(privateDir,"last-import-error.txt"),error.ToString()); Console.WriteLine("Import failed; full diagnostic preserved privately."); throw; }
                Console.WriteLine("PASS Imported "+entry.Database);
            }
            else if(action!="fresh-verify")throw new Exception("Unknown migration action.");
            await DownloadedBackupRestore.VerifyMigrationAsync(new SqlConnectionStringBuilder(master.ConnectionString){InitialCatalog=entry.Stage}.ConnectionString,azure.ConnectionString,Path.Combine(reports,"verification.json"),campus=="main",campus=="main");
        }
    }
}
