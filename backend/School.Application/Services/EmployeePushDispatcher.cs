using Microsoft.EntityFrameworkCore;
using School.Application.Common;
using School.Application.Interfaces;
using School.Infrastructure.Data;
using School.Infrastructure.Entities;

namespace School.Application.Services;

public class EmployeePushDispatcher(AppDbContext db, EmployeePushRegistry registry, IEmployeePushSender sender)
{
    public async Task<int> DispatchAsync(string campus, CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        var ids = await db.Set<EmployeePushDelivery>().AsNoTracking()
            .Where(d => d.CompletedAtUtc == null && d.NextAttemptUtc <= now
                && (d.LeaseUntilUtc == null || d.LeaseUntilUtc < now))
            .OrderBy(d => d.Id).Select(d => d.Id).Take(50).ToListAsync(ct);
        foreach (var id in ids)
        {
            now = DateTime.UtcNow;
            var leaseId = Guid.NewGuid();
            var claimed = await db.Set<EmployeePushDelivery>()
                .Where(d => d.Id == id && d.CompletedAtUtc == null && d.NextAttemptUtc <= now
                    && (d.LeaseUntilUtc == null || d.LeaseUntilUtc < now))
                .ExecuteUpdateAsync(s => s.SetProperty(d => d.LeaseId, leaseId)
                    .SetProperty(d => d.LeaseUntilUtc, now.AddMinutes(5)), ct);
            if (claimed == 0) continue;
            var delivery = await db.Set<EmployeePushDelivery>().AsNoTracking().Include(d => d.Notice)
                .SingleAsync(d => d.Id == id, ct);
            var notice = delivery.Notice;
            var fid = await registry.ResolveAsync(delivery.DeviceId, delivery.RegistrationVersion,
                campus, notice.EmployeeId, ct);
            var employeeActive = await db.Employees.AnyAsync(e => e.ID == notice.EmployeeId && e.IsActive == true, ct);
            if (fid == null || !employeeActive || !EmployeePushTypes.IsAllowed(notice.Type)
                || notice.CreatedAtUtc < now.AddDays(-1))
            {
                delivery.Outcome = "skipped";
                delivery.CompletedAtUtc = DateTime.UtcNow;
            }
            else
            {
                var result = await sender.SendAsync(fid, campus, notice, ct);
                delivery.Attempts++;
                delivery.Outcome = result.ToString();
                if (result != EmployeePushSendResult.Retry || delivery.Attempts >= 8)
                    delivery.CompletedAtUtc = DateTime.UtcNow;
                else
                    delivery.NextAttemptUtc = DateTime.UtcNow.AddSeconds(Math.Min(3600, 30 * Math.Pow(2, delivery.Attempts)));
                if (result == EmployeePushSendResult.InvalidDevice)
                    await registry.InvalidateAsync(delivery.DeviceId, delivery.RegistrationVersion, ct);
            }
            await db.Set<EmployeePushDelivery>().Where(d => d.Id == id && d.LeaseId == leaseId)
                .ExecuteUpdateAsync(s => s.SetProperty(d => d.Attempts, delivery.Attempts)
                    .SetProperty(d => d.Outcome, delivery.Outcome)
                    .SetProperty(d => d.CompletedAtUtc, delivery.CompletedAtUtc)
                    .SetProperty(d => d.NextAttemptUtc, delivery.NextAttemptUtc)
                    .SetProperty(d => d.LeaseUntilUtc, (DateTime?)null).SetProperty(d => d.LeaseId, (Guid?)null), ct);
        }
        return ids.Count;
    }
}
