using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using School.Application.Common;
using School.Infrastructure.Data;
using School.Infrastructure.Entities;

namespace School.Application.Services;

public class EmployeePushService(AppDbContext db, TenantContext tenant, EmployeePushRegistry registry,
    IOptions<EmployeePushOptions> options)
{
    // Does NOT save: event + inbox + device deliveries commit with the business mutation.
    public Task<int> QueueAsync(int employeeId, string type, string title, string body, string link,
        CancellationToken ct, string? eventKey = null) =>
        QueueManyAsync([employeeId], type, title, body, link, ct, eventKey);

    public async Task<int> QueueManyAsync(int[] employeeIds, string type, string title, string body, string link,
        CancellationToken ct, string? eventKey = null, bool alwaysStore = false)
    {
        if (!EmployeePushTypes.IsAllowed(type)) throw new ArgumentException("Unsupported employee notification type.");
        if (!options.Value.Enabled && !alwaysStore) return 0;
        var ids = employeeIds.Where(id => id > 0).Distinct().ToArray();
        var devices = options.Value.Enabled ? await registry.ForEmployeesAsync(tenant.Campus, ids, ct) : [];
        var now = DateTime.UtcNow;
        var count = 0;
        eventKey ??= Guid.NewGuid().ToString("N");
        foreach (var employeeId in ids)
        {
            var key = $"{type}:{eventKey}:{employeeId}";
            if (db.Set<EmployeeNotice>().Local.Any(n => n.EventKey == key)
                || await db.Set<EmployeeNotice>().AnyAsync(n => n.EventKey == key, ct)) continue;
            var notice = new EmployeeNotice
            {
                EmployeeId = employeeId, EventKey = key, Type = type,
                Title = title, Body = body, Link = link, CreatedAtUtc = now,
                Deliveries = devices.Where(d => d.EmployeeId == employeeId).Select(d => new EmployeePushDelivery
                {
                    DeviceId = d.Id, RegistrationVersion = d.RegistrationVersion, NextAttemptUtc = now
                }).ToList()
            };
            count += notice.Deliveries.Count;
            db.Add(notice);
        }
        return count;
    }

    public Task AttendanceCorrectedAsync(int employeeId, DateTime date, CancellationToken ct) =>
        QueueAsync(employeeId, EmployeePushTypes.AttendanceCorrected, "Attendance corrected",
            $"Your attendance for {date:dd MMM yyyy} was updated. Open My attendance to view it.",
            "/employee/my-attendance", ct);

    public Task LoanSecurityAsync(int employeeId, string? type, int? month, int? year, CancellationToken ct)
    {
        var loan = string.Equals(type, SalaryComponentTypes.Loan, StringComparison.OrdinalIgnoreCase);
        if (!loan && !string.Equals(type, SalaryComponentTypes.SecurityCharges, StringComparison.OrdinalIgnoreCase)) return Task.CompletedTask;
        return QueueAsync(employeeId, EmployeePushTypes.LoanSecurity, "Loan/security adjustment recorded",
            $"Your {(loan ? "loan" : "security")} adjustment for {month:00}/{year} was updated. Open the app to view details.",
            "/employee/my-salary-adjustments", ct);
    }
}
