using Microsoft.Data.SqlClient;
using Microsoft.SqlServer.Dac;

namespace School.API.Services.Backups;

public interface IDatabaseBackupExporter
{
    Task ExportAsync(string connection, string output, CancellationToken ct);
}
public sealed class DatabaseBackupExporter : IDatabaseBackupExporter
{
    public Task ExportAsync(string connection, string output, CancellationToken ct) => Task.Run(() =>
    {
        var builder = new SqlConnectionStringBuilder(connection) { Encrypt = true, TrustServerCertificate = false };
        // Local SQL Server fixtures can keep their explicitly configured development certificate behavior.
        if (!DatabaseBackupOptions.IsAzureSql(connection)) builder.TrustServerCertificate = new SqlConnectionStringBuilder(connection).TrustServerCertificate;
        var service = new DacServices(builder.ConnectionString);
        service.ExportBacpac(output, builder.InitialCatalog,
            new DacExportOptions { VerifyExtraction = true, CommandTimeout = 120, TempDirectoryForTableData = Path.GetDirectoryName(output) }, null, ct);
    }, ct);
}
