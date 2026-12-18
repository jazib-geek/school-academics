
using School.Application.Common;
using School.Application.Services;

namespace School.API.Services;

public class ComplaintNotificationWorker(IServiceScopeFactory scopes, IConfiguration configuration,
    IHostEnvironment environment,
    ILogger<ComplaintNotificationWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {

        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(20));
        try
        {
            do
            {
                foreach (var campus in configuration.GetSection("CampusSettings:Campuses").GetChildren()
                    .Where(c => !string.IsNullOrWhiteSpace(c.Value))
                    .Where(c => !environment.IsProduction() || c.Key != "local"))
                {
                    try
                    {
                        using var scope = scopes.CreateScope();
                        var tenant = scope.ServiceProvider.GetRequiredService<TenantContext>();
                        tenant.Campus = campus.Key.ToLowerInvariant();
                        tenant.ConnectionString = campus.Value!;
                        await using var backupLease = await School.Infrastructure.Data.CampusBackupLock.TryAcquireAsync(
                            scope.ServiceProvider.GetRequiredService<School.Infrastructure.Data.AppDbContext>(), false, stoppingToken);
                        if (backupLease is null) continue;
                        await scope.ServiceProvider.GetRequiredService<ComplaintNotificationDispatcher>()
                            .DispatchAsync(tenant.Campus, stoppingToken);
                    }
                    catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { throw; }
                    catch (Exception ex)
                    {
                        logger.LogWarning("Complaint notification worker failed on campus {Campus} ({ErrorType}).",
                            campus.Key, ex.GetType().Name);
                    }
                }
            } while (await timer.WaitForNextTickAsync(stoppingToken));
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
    }
}


