using System.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Data.SqlClient;

namespace School.Infrastructure.Data;

/// <summary>Session-owned SQL locks coordinate requests and workers across API instances and campus aliases.</summary>
public static class CampusBackupLock
{
    public static async Task EnsureExportLockHeldAsync(AppDbContext context, CancellationToken ct)
    {
        await using var cmd = context.Database.GetDbConnection().CreateCommand();
        cmd.CommandText = "SELECT APPLOCK_MODE(N'public',N'SBS.DatabaseExport.v1',N'Session')";
        if (!string.Equals(await cmd.ExecuteScalarAsync(ct) as string, "Exclusive", StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("The export maintenance lock was lost. Discarding the export.");
    }
    public static bool IsAzureSql(string? connection)
    {
        try
        {
            var server = new SqlConnectionStringBuilder(connection).DataSource;
            if (server.StartsWith("tcp:", StringComparison.OrdinalIgnoreCase)) server = server[4..];
            server = server.Split(',')[0].Trim();
            return server.EndsWith(".database.windows.net", StringComparison.OrdinalIgnoreCase)
                && server.Length > ".database.windows.net".Length;
        }
        catch (ArgumentException) { return false; }
    }
    public static async Task<IAsyncDisposable?> TryAcquireAsync(AppDbContext context, bool exclusive, CancellationToken ct,
        string resource = "SBS.DatabaseExport.v1")
    {
        var connection = context.Database.GetDbConnection();
        if (!exclusive && !IsAzureSql(connection.ConnectionString)) return new Noop();
        var opened = connection.State != ConnectionState.Open;
        if (opened) await connection.OpenAsync(ct);
        try
        {
            await using var command = connection.CreateCommand();
            command.CommandText = "DECLARE @r int; EXEC @r=sys.sp_getapplock @Resource=@resource, @LockMode=@mode, @LockOwner=N'Session', @LockTimeout=0; SELECT @r;";
            var p = command.CreateParameter(); p.ParameterName = "@mode"; p.Value = exclusive ? "Exclusive" : "Shared"; command.Parameters.Add(p);
            var r = command.CreateParameter(); r.ParameterName = "@resource"; r.Value = resource; command.Parameters.Add(r);
            var result = Convert.ToInt32(await command.ExecuteScalarAsync(ct));
            if (result >= 0) return new Lease(context, opened, resource);
            if (opened) await connection.CloseAsync();
            if (result == -1) return null;
            throw new InvalidOperationException("Could not acquire the campus backup lock.");
        }
        catch { if (opened) await connection.CloseAsync(); throw; }
    }

    private sealed class Noop : IAsyncDisposable { public ValueTask DisposeAsync() => ValueTask.CompletedTask; }
    private sealed class Lease(AppDbContext context, bool close, string resource) : IAsyncDisposable
    {
        public async ValueTask DisposeAsync()
        {
            var c = context.Database.GetDbConnection();
            try
            {
                if (c.State == ConnectionState.Open)
                {
                    await using var cmd = c.CreateCommand();
                    cmd.CommandText = "EXEC sys.sp_releaseapplock @Resource=@resource,@LockOwner=N'Session';";
                    var p = cmd.CreateParameter(); p.ParameterName = "@resource"; p.Value = resource; cmd.Parameters.Add(p);
                    await cmd.ExecuteNonQueryAsync();
                }
            }
            finally { if (close) await c.CloseAsync(); }
        }
    }
}
