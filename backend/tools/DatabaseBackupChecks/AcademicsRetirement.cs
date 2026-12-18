using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Data.SqlClient;
using Microsoft.SqlServer.Dac;
using Microsoft.Extensions.Configuration;
using School.API.Services.Backups;

internal static class AcademicsRetirement
{
    public static async Task PrepareAsync(string manifestPath)
    {
        var json=new JsonSerializerOptions{WriteIndented=true};
        var manifest=JsonSerializer.Deserialize<DatabaseAlignmentAudit.Manifest>(await File.ReadAllTextAsync(manifestPath))!;
        var stamp=DateTime.Now.ToString("yyyyMMdd_HHmmss");
        var report=Path.Combine(manifest.ReportDirectory,"academics-retirement-"+stamp);Directory.CreateDirectory(report);
        var privateDir=Path.Combine(manifest.PrivateDirectory,"academics-retirement-"+stamp);Directory.CreateDirectory(privateDir);
        await File.WriteAllTextAsync(Path.Combine(manifest.ReportDirectory,"academics-retirement-current.json"),JsonSerializer.Serialize(new{report,privateDir},json));
        var prior=new ConfigurationBuilder().AddJsonFile(@"C:\Users\Lenovo\.school-secrets\azure-migrations\live-before-MT-2026-12-18T12-45-06-016Z-appsettings.json").Build();
        var plesk=prior["ConnectionStrings:AcademicContext"]??throw new Exception("Original live Academics connection not found.");
        var pleskBuilder=new SqlConnectionStringBuilder(plesk);
        if(!pleskBuilder.DataSource.Equals("plesk7100.is.cc",StringComparison.OrdinalIgnoreCase)||pleskBuilder.InitialCatalog!="dbSBS_Academics")throw new Exception("Review original live Academics endpoint before changing settings.");
        await File.WriteAllTextAsync(Path.Combine(privateDir,"academic-plesk-connection.txt"),plesk);
        Console.WriteLine("Original live Plesk Academics connection recovered privately.");
        var azure=new SqlConnectionStringBuilder((await File.ReadAllTextAsync(@"C:\Dev\azure-tetsdb-constr.txt")).Trim()){InitialCatalog="dbSBS_Academics",Encrypt=true,TrustServerCertificate=false,ConnectTimeout=30,ConnectRetryCount=0,MultipleActiveResultSets=false};
        if(!azure.DataSource.Replace("tcp:","",StringComparison.OrdinalIgnoreCase).Split(',')[0].Equals("jazib-sql-central.database.windows.net",StringComparison.OrdinalIgnoreCase))throw new Exception("Unexpected Academics server.");
        for(var attempt=0;;attempt++)
        {
            try{await using var c=new SqlConnection(azure.ConnectionString);await c.OpenAsync();break;}
            catch(SqlException e)when(e.Number==40613&&attempt<5){Console.WriteLine("Waiting for Academics to resume.");await Task.Delay(5000);}
        }
        Console.WriteLine("Comparing SQL-generated row hashes without transferring large columns.");
        var initial=await DownloadedBackupRestore.Capture(azure.ConnectionString,true,true);
        var local=new SqlConnectionStringBuilder{DataSource=@"DESKTOP-2FS5TD4\SQLEXPRESS",InitialCatalog="dbSBS_Academics",IntegratedSecurity=true,TrustServerCertificate=true};
        var localSnapshot=await DownloadedBackupRestore.Capture(local.ConnectionString,true,true);
        var localMatches=Equal(initial,localSnapshot);
        if(!localMatches)
        {
            local.InitialCatalog=manifest.Databases.Single(e=>e.Campus=="academics").Stage;
            if(!Equal(initial,await DownloadedBackupRestore.Capture(local.ConnectionString,true,true)))throw new Exception("Neither preserved Plesk local copy matches Azure; do not delete Azure.");
        }
        await DownloadedBackupRestore.VerifyMigrationAsync(azure.ConnectionString,local.ConnectionString,Path.Combine(report,"local-verification.json"),true,true);
        if(!Equal(initial,await DownloadedBackupRestore.Capture(azure.ConnectionString,true,true)))throw new Exception("Azure Academics changed during preservation; do not delete.");
        var nativeBackup=Path.Combine(@"C:\Program Files\Microsoft SQL Server\MSSQL16.SQLEXPRESS\MSSQL\Backup","Academics-preserved-"+stamp+".bak");
        await using(var c=new SqlConnection(local.ConnectionString))
        {
            await c.OpenAsync();await using var q=c.CreateCommand();q.CommandTimeout=180;q.CommandText="DBCC CHECKDB WITH NO_INFOMSGS,ALL_ERRORMSGS";await q.ExecuteNonQueryAsync();
            q.CommandText=$"BACKUP DATABASE [{local.InitialCatalog}] TO DISK=@path WITH COPY_ONLY,CHECKSUM";q.Parameters.AddWithValue("@path",nativeBackup);await q.ExecuteNonQueryAsync();
            q.CommandText="RESTORE VERIFYONLY FROM DISK=@path WITH CHECKSUM";await q.ExecuteNonQueryAsync();
        }
        string backupHash;using(var f=File.OpenRead(nativeBackup))backupHash=Convert.ToHexString(await SHA256.HashDataAsync(f));
        var result=new{readyForRemoval=true,azureServer="jazib-sql-central.database.windows.net",azureDatabase="dbSBS_Academics",localServer=local.DataSource,localDatabase=local.InitialCatalog,existingLocalMatched=localMatches,tables=initial.Tables.Count,rows=initial.Tables.Values.Sum(t=>t.Rows),nativeBackup,nativeBackupSha256=backupHash,verifiedAtUtc=DateTime.UtcNow};
        await File.WriteAllTextAsync(Path.Combine(report,"preservation.json"),JsonSerializer.Serialize(result,json));
        Console.WriteLine($"PASS Academics preserved locally: {initial.Tables.Count} tables, {initial.Tables.Values.Sum(t=>t.Rows):N0} rows. Azure has not been deleted.");
    }
    private static bool Equal(DownloadedBackupRestore.Snapshot a,DownloadedBackupRestore.Snapshot b)=>a.Tables.Keys.Union(b.Tables.Keys).All(name=>a.Tables.TryGetValue(name,out var x)&&b.Tables.TryGetValue(name,out var y)&&x.Schema==y.Schema&&x.Rows==y.Rows&&x.Hashes.Count==y.Hashes.Count&&x.Hashes.All(h=>y.Hashes.GetValueOrDefault(h.Key)==h.Value));
}
