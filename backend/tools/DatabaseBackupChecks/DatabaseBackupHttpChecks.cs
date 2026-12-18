using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using School.API.Controllers;
using School.API.Middleware;
using School.API.Services.Backups;
using School.Application.Common;
using School.Infrastructure.Data;

internal static class DatabaseBackupHttpChecks
{
    public static async Task RunAsync(string backend)
    {
        var config = new ConfigurationBuilder().AddJsonFile(Path.Combine(backend, "School.API", "appsettings.Development.json")).Build();
        var connection = config["CampusSettings:Campuses:dc"]!;
        if (!DatabaseBackupOptions.IsAzureSql(connection) || new SqlConnectionStringBuilder(connection).InitialCatalog != "dbSBS_DC_Eval")
            throw new Exception("This read-only/backup-infrastructure HTTP check requires the known DC Azure evaluation database.");
        await using (var c = new SqlConnection(connection))
        {
            await c.OpenAsync(); await using var q = c.CreateCommand(); q.CommandText = "SELECT TOP(1) ID FROM dbo.tblUser WHERE IsActive=1 AND IsSuperAdmin=1 ORDER BY ID";
            BackupCheckAuth.ActorId = Convert.ToInt32(await q.ExecuteScalarAsync());
            if (BackupCheckAuth.ActorId <= 0) throw new Exception("No existing active super administrator available for the authorization fixture.");
        }
        var builder = WebApplication.CreateBuilder(); builder.Logging.ClearProviders(); builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Services.AddAuthentication("BackupChecks").AddScheme<AuthenticationSchemeOptions, BackupCheckAuth>("BackupChecks", _ => { });
        builder.Services.AddAuthorization();
        builder.Services.AddControllers().AddApplicationPart(typeof(CampusDatabaseBackupController).Assembly);
        builder.Services.AddScoped(_ => new TenantContext { Campus = "dc", ConnectionString = connection });
        builder.Services.AddDbContext<AppDbContext>(o => o.UseSqlServer(connection));
        builder.Services.Configure<DatabaseBackupOptions>(o => { o.Campuses["dc"] = true; o.WorkerEnabled = false; });
        builder.Services.AddScoped<CampusBackupStore>();
        // No application workers, startup migrations, notifications or actual account logins are started by this test host.
        await using var app = builder.Build(); app.UseAuthentication(); app.UseMiddleware<CampusBackupMiddleware>(); app.UseAuthorization();
        app.MapControllers(); app.MapGet("/api/backup-check", () => Results.Ok(new { success = true }));
        await app.StartAsync();
        var address = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
        using var client = new HttpClient { BaseAddress = new Uri(address) };
        var checks = new List<string>();
        void Check(bool value, string name) { if (!value) throw new Exception(name); checks.Add(name); Console.WriteLine("PASS " + name); }
        async Task<HttpResponseMessage> PostWhenReady(string path, object payload)
        {
            for (var attempt = 0; attempt < 40; attempt++)
            {
                var response = await client.PostAsJsonAsync(path, payload);
                if (response.StatusCode != HttpStatusCode.ServiceUnavailable) return response;
                response.Dispose(); await Task.Delay(250);
            }
            throw new Exception("Campus remained in maintenance during the authorization check.");
        }
        try
        {
            using (var response = await client.GetAsync("/api/campus/database-backup"))
            {
                var json = await response.Content.ReadFromJsonAsync<JsonElement>();
                Check(response.StatusCode == HttpStatusCode.OK && json.GetProperty("data").GetProperty("backup").GetProperty("eligible").GetBoolean()
                    && json.GetProperty("data").GetProperty("canManage").GetBoolean(), "DC backup settings are available to an existing super administrator");
                Check(!json.GetProperty("data").GetProperty("backup").GetProperty("workerReady").GetBoolean(), "worker remains explicitly inactive during HTTP verification");
            }
            foreach (var role in new[] { "parent", "employee" })
            {
                client.DefaultRequestHeaders.Remove("X-Backup-Test-Role"); client.DefaultRequestHeaders.Add("X-Backup-Test-Role", role);
                using var response = await PostWhenReady("/api/campus/database-backup/settings", new { enabled = false });
                Check(response.StatusCode == HttpStatusCode.Forbidden, role + " identities cannot change backup settings");
                using var manualResponse = await PostWhenReady("/api/campus/database-backup/request", new { });
                Check(manualResponse.StatusCode == HttpStatusCode.Forbidden, role + " identities cannot request a manual backup");
            }
            client.DefaultRequestHeaders.Remove("X-Backup-Test-Role");
            await using (var context = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlServer(connection).Options))
            {
                // A real local API may be serving requests. Wait for a quiet gap rather than failing on one collision.
                IAsyncDisposable? acquired = null;
                for (var attempt = 0; attempt < 40 && acquired is null; attempt++)
                {
                    acquired = await CampusBackupLock.TryAcquireAsync(context, true, default);
                    if (acquired is null) await Task.Delay(250);
                }
                await using var lease = acquired ?? throw new Exception("DC remained busy; retry the maintenance-lock check when requests have drained.");
                using var response = await client.GetAsync("/api/backup-check");
                Check(response.StatusCode == HttpStatusCode.ServiceUnavailable && response.Headers.RetryAfter?.Delta == TimeSpan.FromSeconds(30),
                    "requests pause with HTTP 503 and Retry-After while export lock is held");
                using var status = await client.GetAsync("/api/campus/database-backup");
                Check(status.StatusCode == HttpStatusCode.OK, "backup status stays readable during the export pause");
            }
            using (var response = await client.GetAsync("/api/backup-check")) Check(response.StatusCode == HttpStatusCode.OK, "requests resume after the export lock is released");
            var report = new { success = true, checks, checkedAtUtc = DateTime.UtcNow,
                changes = "Only backup-infrastructure tables/default setting can be initialized. No business records, closing, queued job or real-account login is created." };
            await File.WriteAllTextAsync(Path.Combine(backend, ".codex-build", "azure-sql-evaluation", "backup-http-checks.json"), JsonSerializer.Serialize(report, new JsonSerializerOptions { WriteIndented = true }));
        }
        finally { await app.StopAsync(); }
    }
}

internal sealed class BackupCheckAuth(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    internal static int ActorId;
    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var claims = new List<Claim> { new("FamilyDbId", ActorId.ToString()), new("Campus", "dc") };
        if (Request.Headers["X-Backup-Test-Role"] == "parent") claims.Add(new("FamilyID", "1"));
        if (Request.Headers["X-Backup-Test-Role"] == "employee") claims.Add(new("AuthSource", "Employee"));
        return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(new ClaimsIdentity(claims, Scheme.Name)), Scheme.Name)));
    }
}
