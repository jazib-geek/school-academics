using System.Data;
using System.Globalization;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;

internal static class DatabaseAlignmentAudit
{
    internal sealed record Entry(string Database, string Campus, string Archive, string ArchiveSha256, string Stage, string SnapshotPath, string ObjectsPath, long Rows, int Tables, DateTime? BackupFinish);
    internal sealed record Manifest(string ReportDirectory, string PrivateDirectory, DateTime CreatedUtc, List<Entry> Databases);
    private static readonly JsonSerializerOptions Json = new() { WriteIndented = true };
    private static readonly Dictionary<string, string> Known = new(StringComparer.OrdinalIgnoreCase)
    { ["dbSBS_Academics"]="academics", ["dbSBS_Citi"]="citi", ["dbSBS_DC"]="dc", ["dbSBS_GT"]="gt", ["dbSBS_Main"]="main", ["dbSBS_MC"]="mc", ["dbSBS_MT"]="mt", ["dbSBS_NC"]="nc", ["dbSBS_PC"]="pc", ["dbSBS_WTL"]="wtl" };
    private const string LocalMaster = "Server=DESKTOP-2FS5TD4\\SQLEXPRESS;Database=master;Integrated Security=True;TrustServerCertificate=True;Pooling=False";
    private static string Local(string database) => new SqlConnectionStringBuilder(LocalMaster) { InitialCatalog = database }.ConnectionString;
    private static string Q(string s) => "[" + s.Replace("]", "]]") + "]";
    private static string S(string s) => "N'" + s.Replace("'", "''") + "'";
    private static string Hash(string text) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text)));
    private static Task Save(string path, object value) => File.WriteAllTextAsync(path, JsonSerializer.Serialize(value, Json));
    private static async Task<T> Load<T>(string path) => JsonSerializer.Deserialize<T>(await File.ReadAllTextAsync(path))!;

    public static async Task PrepareAsync(string backend, string folder)
    {
        var suffix = DateTime.Now.ToString("yyyyMMdd_HHmmss") + "_" + Guid.NewGuid().ToString("N")[..4];
        var reports = Path.Combine(Directory.GetParent(backend)!.FullName, "artifacts", "database-alignment-" + suffix);
        var privateDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".school-secrets", "database-alignment-" + suffix);
        Directory.CreateDirectory(reports); Directory.CreateDirectory(privateDir);
        var manifest = new Manifest(reports, privateDir, DateTime.UtcNow, []);
        var manifestPath = Path.Combine(reports, "manifest.json");
        await Save(Path.Combine(Directory.GetParent(backend)!.FullName, "artifacts", "database-alignment-current.json"), new { manifestPath });
        var files = Directory.GetFiles(folder, "*.zip").OrderBy(x => x).ToArray();
        foreach (var file in files)
        {
            var known = Known.Keys.Where(db => Path.GetFileName(file).StartsWith(db + "_", StringComparison.OrdinalIgnoreCase)).ToArray();
            if (known.Length != 1) throw new Exception("Unrecognized backup archive name; preserve and review: " + Path.GetFileName(file));
            var database = known[0]; var campus = Known[database];
            if (manifest.Databases.Any(e => e.Database.Equals(database, StringComparison.OrdinalIgnoreCase))) throw new Exception("Multiple backups for one database; select the intended export before comparison.");
            var stage = "dbSBS_Audit_" + campus + "_" + suffix;
            var bak = Path.Combine(@"C:\Program Files\Microsoft SQL Server\MSSQL16.SQLEXPRESS\MSSQL\Backup", stage + ".bak");
            using (var zip = ZipFile.OpenRead(file))
            {
                if (zip.Entries.Count != 1) throw new Exception("Expected exactly one SQL backup entry.");
                zip.Entries[0].ExtractToFile(bak, false);
            }
            DateTime? backupFinish;
            await using (var c = new SqlConnection(LocalMaster))
            {
                await c.OpenAsync(); await using var q = c.CreateCommand(); q.CommandTimeout = 240;
                q.CommandText = $"RESTORE VERIFYONLY FROM DISK={S(bak)}"; await q.ExecuteNonQueryAsync();
                q.CommandText = $"RESTORE HEADERONLY FROM DISK={S(bak)}";
                await using (var r = await q.ExecuteReaderAsync())
                {
                    if (!await r.ReadAsync() || !string.Equals(r["DatabaseName"].ToString(), database, StringComparison.OrdinalIgnoreCase)) throw new Exception("Backup header database does not match filename.");
                    backupFinish = r["BackupFinishDate"] is DBNull ? null : Convert.ToDateTime(r["BackupFinishDate"]);
                    if (await r.ReadAsync()) throw new Exception("Multiple backup sets require explicit selection.");
                }
                q.CommandText = $"RESTORE FILELISTONLY FROM DISK={S(bak)}";
                var moves = new List<string>(); long bytes = 0;
                await using (var r = await q.ExecuteReaderAsync())
                    while (await r.ReadAsync())
                    {
                        if (r["Type"].ToString() is not ("D" or "L")) throw new Exception("Unexpected SQL backup file type.");
                        bytes += Convert.ToInt64(r["Size"]);
                        var target = Path.Combine(@"C:\Program Files\Microsoft SQL Server\MSSQL16.SQLEXPRESS\MSSQL\DATA", stage + "_" + r["FileId"] + (r["Type"].ToString()=="L" ? ".ldf" : ".mdf"));
                        if (File.Exists(target)) throw new Exception("Restore target file already exists.");
                        moves.Add($"MOVE {S(r["LogicalName"].ToString()!)} TO {S(target)}");
                    }
                if (new DriveInfo("C").AvailableFreeSpace - bytes < 2L*1024*1024*1024) throw new Exception("Insufficient safe free space for separate restore.");
                q.CommandText = $"IF DB_ID({S(stage)}) IS NOT NULL THROW 51000,'Audit database already exists',1; RESTORE DATABASE {Q(stage)} FROM DISK={S(bak)} WITH {string.Join(',', moves)},RECOVERY";
                await q.ExecuteNonQueryAsync();
            }
            await using (var c = new SqlConnection(Local(stage)))
            {
                await c.OpenAsync(); await using var q = c.CreateCommand(); q.CommandText = "DBCC CHECKDB WITH NO_INFOMSGS,ALL_ERRORMSGS"; q.CommandTimeout=240; await q.ExecuteNonQueryAsync();
            }
            var snapshot = await DownloadedBackupRestore.Capture(Local(stage));
            var snapshotPath = Path.Combine(privateDir, campus + "-backup-snapshot.json"); await Save(snapshotPath, snapshot);
            var objectsPath = Path.Combine(privateDir, campus + "-backup-objects.json"); await Save(objectsPath, await Objects(Local(stage)));
            await using var source = File.OpenRead(file); var archiveHash=Convert.ToHexString(await SHA256.HashDataAsync(source));
            var entry = new Entry(database, campus, file, archiveHash, stage, snapshotPath, objectsPath, snapshot.Tables.Values.Sum(t=>t.Rows),snapshot.Tables.Count,backupFinish);
            manifest.Databases.Add(entry); await Save(manifestPath,manifest);
            Console.WriteLine($"BASELINE {database}: integrity passed; {entry.Tables} tables, {entry.Rows:N0} rows.");
        }
        await Save(Path.Combine(reports,"coverage.json"),new { supplied=manifest.Databases.Select(x=>x.Database),missing=Known.Keys.Except(manifest.Databases.Select(x=>x.Database),StringComparer.OrdinalIgnoreCase),excludedByUser=new[]{"dbSoftelligentSchoolDemo"},note="Backup-header timestamps use the source server clock; no timezone is assumed." });
        Console.WriteLine("MANIFEST " + manifestPath);
    }

    private static async Task<Dictionary<string,string>> Objects(string connection)
    {
        await using var c=new SqlConnection(connection);await c.OpenAsync();await using var q=c.CreateCommand();q.CommandTimeout=90;
        q.CommandText="SELECT SCHEMA_NAME(o.schema_id)+N'.'+o.name,o.type,COALESCE(m.definition,N'<encrypted>') FROM sys.objects o JOIN sys.sql_modules m ON m.object_id=o.object_id WHERE o.is_ms_shipped=0 ORDER BY 1";
        var result=new Dictionary<string,string>();await using var r=await q.ExecuteReaderAsync();while(await r.ReadAsync())result.Add(r.GetString(0),Hash(r.GetString(1)+"\n"+r.GetString(2).Replace("\r\n","\n").Trim()));return result;
    }

    private static async Task<object> Compare(Manifest manifest,Entry entry,DownloadedBackupRestore.Snapshot target,Dictionary<string,string> objects,string label,string targetConnection)
    {
        var source=await Load<DownloadedBackupRestore.Snapshot>(entry.SnapshotPath);var sourceObjects=await Load<Dictionary<string,string>>(entry.ObjectsPath);
        var tables=new List<object>();var keyDetails=new List<object>();var businessMatch=true;var allMatch=true;
        foreach(var name in source.Tables.Keys.Union(target.Tables.Keys).OrderBy(x=>x))
        {
            source.Tables.TryGetValue(name,out var a);target.Tables.TryGetValue(name,out var b);
            long Extra(DownloadedBackupRestore.Signature? left,DownloadedBackupRestore.Signature? right)=>left?.Hashes.Sum(h=>Math.Max(0,h.Value-(right?.Hashes.GetValueOrDefault(h.Key)??0)))??0;
            var leftOnly=Extra(a,b);var rightOnly=Extra(b,a);var columnsMatch=a is not null&&b is not null&&a.Schema==b.Schema;
            var same=columnsMatch&&leftOnly==0&&rightOnly==0;var infrastructure=name is "dbo.CampusDatabaseBackupJob" or "dbo.CampusDatabaseBackupSettings";
            allMatch&=same;if(!infrastructure)businessMatch&=same;
            tables.Add(new{table=name,backupRows=a?.Rows,targetRows=b?.Rows,columnDefinitionsMatch=columnsMatch,backupOnlyOrChangedRows=leftOnly,targetOnlyOrChangedRows=rightOnly,matches=same,backupInfrastructure=infrastructure});
            if(!same&&a is not null&&b is not null&&columnsMatch)
            {
                var leftKeys=await KeyRows(Local(entry.Stage),name);var rightKeys=await KeyRows(targetConnection,name);
                if(leftKeys is not null&&rightKeys is not null)
                    keyDetails.Add(new{table=name,backupOnlyKeys=leftKeys.Keys.Except(rightKeys.Keys).ToArray(),targetOnlyKeys=rightKeys.Keys.Except(leftKeys.Keys).ToArray(),changedKeys=leftKeys.Keys.Intersect(rightKeys.Keys).Where(k=>leftKeys[k]!=rightKeys[k]).ToArray(),note="Keys were read after the snapshot; an actively changing database can change again between reads."});
            }
        }
        var moduleDifferences=sourceObjects.Keys.Union(objects.Keys).Where(k=>sourceObjects.GetValueOrDefault(k)!=objects.GetValueOrDefault(k)).ToArray();
        var details=Path.Combine(manifest.PrivateDirectory,entry.Campus+"-"+label+"-key-differences.json");await Save(details,keyDetails);
        return new{database=entry.Database,target=label,backupTables=source.Tables.Count,targetTables=target.Tables.Count,backupRows=source.Tables.Values.Sum(t=>t.Rows),targetRows=target.Tables.Values.Sum(t=>t.Rows),businessTablesMatch=businessMatch,allTablesMatch=allMatch,moduleDefinitionsMatch=moduleDifferences.Length==0,moduleDifferences,targetSnapshotIsolation=target.SnapshotIsolation,targetReadStartedUtc=target.StartedUtc,targetReadFinishedUtc=target.FinishedUtc,privateKeyDifferences=details,tables};
    }

    public static async Task AzureAsync(string manifestPath)
    {
        var manifest=await Load<Manifest>(manifestPath);var results=new List<object>();
        foreach(var entry in manifest.Databases.Where(e=>e.Campus is "dc" or "mt" or "academics"))
        {
            var b=new SqlConnectionStringBuilder((await File.ReadAllTextAsync(@"C:\Dev\azure-tetsdb-constr.txt")).Trim()){InitialCatalog=entry.Campus=="dc"?"dbSBS_DC_Eval":entry.Database,ConnectTimeout=20,ConnectRetryCount=0,Encrypt=true,TrustServerCertificate=false};
            try{var snap=await DownloadedBackupRestore.Capture(b.ConnectionString);await Save(Path.Combine(manifest.PrivateDirectory,entry.Campus+"-azure-snapshot.json"),snap);var comparison=await Compare(manifest,entry,snap,await Objects(b.ConnectionString),"azure",b.ConnectionString);results.Add(comparison);await Save(Path.Combine(manifest.ReportDirectory,"azure-comparison.json"),results);Console.WriteLine("AUDITED Azure "+entry.Database);}
            catch(Exception ex){results.Add(new{database=entry.Database,target="azure",errorType=ex.GetType().Name,error=SafeError(ex)});await Save(Path.Combine(manifest.ReportDirectory,"azure-comparison.json"),results);Console.WriteLine("FAILED Azure "+entry.Database+": "+ex.GetType().Name);}
        }
    }

    public static async Task LiveAsync(string manifestPath,string configPath)
    {
        var manifest=await Load<Manifest>(manifestPath);var config=new ConfigurationBuilder().AddJsonFile(configPath).Build();var results=new List<object>();
        foreach(var entry in manifest.Databases)
        {
            var source=entry.Campus=="academics"?config["ConnectionStrings:AcademicContext"]:config["CampusSettings:Campuses:"+entry.Campus];
            var derived=false;var b=new SqlConnectionStringBuilder(source);
            if(b.DataSource.Contains(".database.windows.net",StringComparison.OrdinalIgnoreCase)){b=new SqlConnectionStringBuilder(config["CampusSettings:Campuses:main"]);derived=true;}
            if(b.DataSource.Contains(".database.windows.net",StringComparison.OrdinalIgnoreCase))throw new Exception("Expected prior hosting SQL endpoint for this comparison.");
            b.InitialCatalog=entry.Database;b.ConnectTimeout=8;b.ConnectRetryCount=0;if(!b.DataSource.StartsWith("tcp:",StringComparison.OrdinalIgnoreCase))b.DataSource="tcp:"+b.DataSource;if(!b.DataSource.Contains(',')&&!b.DataSource.Contains('\\'))b.DataSource+=",1433";
            try{var snap=await DownloadedBackupRestore.Capture(b.ConnectionString);await Save(Path.Combine(manifest.PrivateDirectory,entry.Campus+"-hosting-snapshot.json"),snap);var comparison=await Compare(manifest,entry,snap,await Objects(b.ConnectionString),"hosting",b.ConnectionString);results.Add(new{database=entry.Database,server=b.DataSource,derivedFromMainConnection=derived,comparison});Console.WriteLine("AUDITED hosting "+entry.Database);}
            catch(Exception ex){results.Add(new{database=entry.Database,server=b.DataSource,derivedFromMainConnection=derived,errorType=ex.GetType().Name,error=SafeError(ex)});Console.WriteLine("FAILED hosting "+entry.Database+": "+ex.GetType().Name);}
            await Save(Path.Combine(manifest.ReportDirectory,"hosting-comparison.json"),results);
        }
    }

    public static async Task FolderCompareAsync(string olderManifest,string newerManifest)
    {
        var old=await Load<Manifest>(olderManifest);var fresh=await Load<Manifest>(newerManifest);var results=new List<object>();
        foreach(var entry in old.Databases)
        {
            var target=fresh.Databases.SingleOrDefault(x=>x.Database.Equals(entry.Database,StringComparison.OrdinalIgnoreCase));
            if(target is null){results.Add(new{database=entry.Database,error="No fresh export supplied"});continue;}
            results.Add(await Compare(old,entry,await Load<DownloadedBackupRestore.Snapshot>(target.SnapshotPath),await Load<Dictionary<string,string>>(target.ObjectsPath),"fresh-export",Local(target.Stage)));
            await Save(Path.Combine(old.ReportDirectory,"fresh-export-comparison.json"),results);Console.WriteLine("COMPARED fresh export "+entry.Database);
        }
    }

    private static string SafeError(Exception ex)=>ex is SqlException sql?$"SQL {sql.Number}: {sql.Message}":ex.GetType().Name;
    private static async Task<Dictionary<string,string>?> KeyRows(string connection,string label)
    {
        var split=label.IndexOf('.');var schema=label[..split];var table=label[(split+1)..];
        await using var c=new SqlConnection(connection);await c.OpenAsync();await using var q=c.CreateCommand();q.CommandTimeout=120;
        q.CommandText="SELECT c.name FROM sys.columns c WHERE c.object_id=OBJECT_ID(@table) AND c.system_type_id<>189 ORDER BY c.column_id; SELECT c.name FROM sys.indexes i JOIN sys.index_columns ic ON ic.object_id=i.object_id AND ic.index_id=i.index_id JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id WHERE i.object_id=OBJECT_ID(@table) AND i.is_primary_key=1 ORDER BY ic.key_ordinal";q.Parameters.AddWithValue("@table",Q(schema)+"."+Q(table));
        var columns=new List<string>();var keys=new List<string>();await using(var r=await q.ExecuteReaderAsync()){while(await r.ReadAsync())columns.Add(r.GetString(0));await r.NextResultAsync();while(await r.ReadAsync())keys.Add(r.GetString(0));}
        if(keys.Count==0){var id=columns.FirstOrDefault(x=>x.Equals("ID",StringComparison.OrdinalIgnoreCase));if(id is null)return null;keys.Add(id);}
        q.Parameters.Clear();q.CommandText=$"SELECT {string.Join(',',columns.Select(Q))} FROM {Q(schema)}.{Q(table)}";var result=new Dictionary<string,string>();
        await using(var r=await q.ExecuteReaderAsync())while(await r.ReadAsync())
        {
            var key=JsonSerializer.Serialize(keys.ToDictionary(k=>k,k=>ValueText(r.GetValue(columns.IndexOf(k)))));
            using var stream=new MemoryStream();using var writer=new BinaryWriter(stream,Encoding.UTF8,true);
            for(var i=0;i<r.FieldCount;i++){var value=r.GetValue(i);writer.Write(value is not DBNull);if(value is DBNull)continue;writer.Write(value.GetType().FullName??"");if(value is byte[] bytes){writer.Write(bytes.Length);writer.Write(bytes);}else writer.Write(value switch{DateTime time=>time.Ticks.ToString(CultureInfo.InvariantCulture),DateTimeOffset time=>time.ToString("O",CultureInfo.InvariantCulture),double n=>n.ToString("R",CultureInfo.InvariantCulture),float n=>n.ToString("R",CultureInfo.InvariantCulture),IFormattable f=>f.ToString(null,CultureInfo.InvariantCulture)??"",_=>value.ToString()??""});}
            writer.Flush();if(!result.TryAdd(key,Convert.ToHexString(SHA256.HashData(stream.GetBuffer().AsSpan(0,(int)stream.Length)))))return null;
        }
        return result;
    }
    private static string? ValueText(object value)=>value switch{DBNull=>null,byte[] b=>Convert.ToHexString(b),DateTime d=>d.ToString("O",CultureInfo.InvariantCulture),IFormattable f=>f.ToString(null,CultureInfo.InvariantCulture),_=>value.ToString()};
}
