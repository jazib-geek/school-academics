using School.API.Services.Backups;
using School.Application.Common;
using School.Infrastructure.Data;

namespace School.API.Middleware;

public sealed class CampusBackupMiddleware(RequestDelegate next)
{
    public async Task InvokeAsync(HttpContext http, TenantContext tenant, AppDbContext context)
    {
        // These existing GET streams only deliver events; they must not hold a lock for their entire lifetime.
        var path = http.Request.Path.Value ?? "";
        if (!DatabaseBackupOptions.IsAzureSql(tenant.ConnectionString)
            || (HttpMethods.IsGet(http.Request.Method) && path.StartsWith("/api/campus/database-backup", StringComparison.OrdinalIgnoreCase))
            || (HttpMethods.IsGet(http.Request.Method) && (path.EndsWith("/stream", StringComparison.OrdinalIgnoreCase)
                || (path.StartsWith("/api/campus/employee-salary/calculate/", StringComparison.OrdinalIgnoreCase)
                    && path.EndsWith("/progress", StringComparison.OrdinalIgnoreCase)))))
        { await next(http); return; }
        await using var lease = await CampusBackupLock.TryAcquireAsync(context, false, http.RequestAborted);
        if (lease is null)
        {
            http.Response.StatusCode = 503;
            http.Response.Headers.RetryAfter = "30";
            await http.Response.WriteAsJsonAsync(new { success = false, message = "This campus is being backed up. Please retry shortly.", data = (object?)null }, http.RequestAborted);
            return;
        }
        await next(http);
    }
}
