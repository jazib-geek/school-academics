using System.Data;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.SqlClient;
using School.API.Services.Backups;

internal static class MtFreshAlignment
{
    public static async Task RunAsync(string manifestPath)
    {
        var json = new JsonSerializerOptions { WriteIndented = true };
        var manifest = JsonSerializer.Deserialize<DatabaseAlignmentAudit.Manifest>(await File.ReadAllTextAsync(manifestPath))!;
        var entry = manifest.Databases.Single(x => x.Campus == "mt");
        if (!entry.Stage.StartsWith("dbSBS_Audit_mt_", StringComparison.Ordinal)) throw new Exception("Expected separate fresh MT audit database.");
        using (var file = File.OpenRead(entry.Archive))
            if (Convert.ToHexString(await SHA256.HashDataAsync(file)) != entry.ArchiveSha256) throw new Exception("Fresh archive changed since audit.");
        var local = new SqlConnectionStringBuilder { DataSource = @"DESKTOP-2FS5TD4\SQLEXPRESS", InitialCatalog = entry.Stage, IntegratedSecurity = true, TrustServerCertificate = true };
        var azure = new SqlConnectionStringBuilder((await File.ReadAllTextAsync(@"C:\Dev\azure-tetsdb-constr.txt")).Trim()) { InitialCatalog = "dbSBS_MT", Encrypt = true, TrustServerCertificate = false, ConnectTimeout = 90 };
        if (!azure.DataSource.Replace("tcp:", "", StringComparison.OrdinalIgnoreCase).Split(',')[0].Equals("jazib-sql-central.database.windows.net", StringComparison.OrdinalIgnoreCase)) throw new Exception("Unexpected Azure server.");
        var source = await DownloadedBackupRestore.Capture(local.ConnectionString);
        var baseline = JsonSerializer.Deserialize<DownloadedBackupRestore.Snapshot>(await File.ReadAllTextAsync(entry.SnapshotPath))!;
        AssertEqual(baseline, source);
        var target = await DownloadedBackupRestore.Capture(azure.ConnectionString);
        var expected = new Dictionary<string, int> { ["dbo.tblTransactionMaster"] = 2, ["dbo.tblTransactionDetail"] = 2, ["dbo.tblCampusRealtimeNotificationRead"] = 11 };
        foreach (var name in source.Tables.Keys.Union(target.Tables.Keys))
        {
            if (Infrastructure(name)) continue;
            if (!source.Tables.TryGetValue(name, out var a) || !target.Tables.TryGetValue(name, out var b) || a.Schema != b.Schema) throw new Exception("Unexpected table/column difference: " + name);
            long Extra(DownloadedBackupRestore.Signature left, DownloadedBackupRestore.Signature right) => left.Hashes.Sum(h => Math.Max(0, h.Value - right.Hashes.GetValueOrDefault(h.Key)));
            if (Extra(b,a) != 0 || Extra(a,b) != expected.GetValueOrDefault(name)) throw new Exception("Data changed since approved MT plan: " + name);
        }
        var stamp = DateTime.Now.ToString("yyyyMMdd_HHmmss");
        var backup = Path.Combine(manifest.PrivateDirectory, "MT-Azure-before-alignment-" + stamp + ".bacpac");
        Console.WriteLine("Saving current Azure MT before alignment.");
        await new DatabaseBackupExporter().ExportAsync(azure.ConnectionString, backup, default);
        if (new FileInfo(backup).Length == 0) throw new Exception("Empty safety export.");
        string backupHash;
        using(var file=File.OpenRead(backup)) backupHash=Convert.ToHexString(await SHA256.HashDataAsync(file));
        var report = Path.Combine(manifest.ReportDirectory, "MT-alignment.json");
        await File.WriteAllTextAsync(report, JsonSerializer.Serialize(new { status="Safety export saved; alignment not yet committed", backup, backupHash }, json));
        await using var sourceConnection = new SqlConnection(local.ConnectionString); await sourceConnection.OpenAsync();
        await using var targetConnection = new SqlConnection(azure.ConnectionString); await targetConnection.OpenAsync();
        await using var tx = (SqlTransaction)await targetConnection.BeginTransactionAsync(IsolationLevel.Serializable);
        var inserted = new Dictionary<string,int>();
        foreach (var (name, count) in expected)
        {
            // Hold the complete affected tables until all inserts have been verified and committed.
            var quoted = string.Join('.', name.Split('.').Select(x => "[" + x + "]"));
            var a = await Read(sourceConnection, null, quoted, false);
            var b = await Read(targetConnection, tx, quoted, true);
            if (!a.Columns.Cast<DataColumn>().Select(x => (x.ColumnName,x.DataType)).SequenceEqual(b.Columns.Cast<DataColumn>().Select(x => (x.ColumnName,x.DataType)))) throw new Exception("Column mismatch: "+name);
            var remaining = a.Rows.Cast<DataRow>().GroupBy(Hash).ToDictionary(g=>g.Key,g=>new Queue<DataRow>(g));
            foreach(DataRow row in b.Rows)
            {
                if(!remaining.TryGetValue(Hash(row),out var matches)||matches.Count==0) throw new Exception("Azure MT changed before transaction: "+name);
                matches.Dequeue();
            }
            var missing=a.Clone(); foreach(var row in remaining.Values.SelectMany(x=>x)) missing.ImportRow(row);
            if(missing.Rows.Count!=count) throw new Exception("Unexpected missing-row count: "+name);
            using var bulk=new SqlBulkCopy(targetConnection,SqlBulkCopyOptions.KeepIdentity|SqlBulkCopyOptions.KeepNulls|SqlBulkCopyOptions.CheckConstraints,tx) { DestinationTableName=quoted,BulkCopyTimeout=120 };
            foreach(DataColumn column in missing.Columns) bulk.ColumnMappings.Add(column.ColumnName,column.ColumnName);
            await bulk.WriteToServerAsync(missing);
            var after=await Read(targetConnection,tx,quoted,true);
            if(!a.Rows.Cast<DataRow>().Select(Hash).Order().SequenceEqual(after.Rows.Cast<DataRow>().Select(Hash).Order())) throw new Exception("Transactional verification failed: "+name);
            inserted.Add(name,count);
        }
        await tx.CommitAsync();
        await File.WriteAllTextAsync(report,JsonSerializer.Serialize(new{status="Committed; final verification pending",backup,backupHash,inserted,committedUtc=DateTime.UtcNow},json));
        var final=await DownloadedBackupRestore.Capture(azure.ConnectionString); AssertEqual(source,final);
        await File.WriteAllTextAsync(report,JsonSerializer.Serialize(new{status="Succeeded",backup,backupHash,inserted,businessDataMatches=true,sourceArchive=entry.Archive,sourceArchiveSha256=entry.ArchiveSha256,sourceTables=source.Tables.Count,sourceRows=source.Tables.Values.Sum(x=>x.Rows),verifiedUtc=DateTime.UtcNow},json));
        Console.WriteLine("PASS MT aligned and all business-table rows verified against fresh export.");
    }
    private static bool Infrastructure(string name)=>name is "dbo.CampusDatabaseBackupJob" or "dbo.CampusDatabaseBackupSettings";
    private static void AssertEqual(DownloadedBackupRestore.Snapshot a,DownloadedBackupRestore.Snapshot b)
    {
        foreach(var name in a.Tables.Keys.Union(b.Tables.Keys).Where(x=>!Infrastructure(x)))
            if(!a.Tables.TryGetValue(name,out var x)||!b.Tables.TryGetValue(name,out var y)||x.Schema!=y.Schema||x.Rows!=y.Rows||x.Hashes.Count!=y.Hashes.Count||x.Hashes.Any(h=>y.Hashes.GetValueOrDefault(h.Key)!=h.Value)) throw new Exception("Business data mismatch: "+name);
    }
    private static async Task<DataTable> Read(SqlConnection c,SqlTransaction? tx,string table,bool locking)
    {
        await using var q=c.CreateCommand();q.Transaction=tx;q.CommandTimeout=120;q.CommandText="SELECT * FROM "+table+(locking?" WITH (TABLOCKX,HOLDLOCK)":"");
        await using var reader=await q.ExecuteReaderAsync();var data=new DataTable();data.Load(reader);return data;
    }
    private static string Hash(DataRow row)
    {
        using var stream=new MemoryStream();using var writer=new BinaryWriter(stream,Encoding.UTF8,true);
        foreach(var value in row.ItemArray){writer.Write(value is not DBNull);if(value is DBNull)continue;writer.Write(value!.GetType().FullName??"");if(value is byte[] bytes){writer.Write(bytes.Length);writer.Write(bytes);}else writer.Write(value switch{DateTime t=>t.Ticks.ToString(CultureInfo.InvariantCulture),DateTimeOffset t=>t.ToString("O",CultureInfo.InvariantCulture),double n=>n.ToString("R",CultureInfo.InvariantCulture),float n=>n.ToString("R",CultureInfo.InvariantCulture),IFormattable f=>f.ToString(null,CultureInfo.InvariantCulture)??"",_=>value.ToString()??""});}
        writer.Flush();return Convert.ToHexString(SHA256.HashData(stream.ToArray()));
    }
}
