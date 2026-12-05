using Microsoft.EntityFrameworkCore;
using School.Application.Common;
using School.Application.DTOs;
using School.Infrastructure.Data;
using School.Infrastructure.Entities;

namespace School.Application.Services;

public class EmployeeAnnouncementService(AppDbContext db, EmployeePushService push)
{
    public async Task<EmployeeAnnouncement> PublishAsync(EmployeeAnnouncementRequest request,
        int senderUserId, string senderName, CancellationToken ct)
    {
        var title = request.Title.Trim();
        var message = request.Message.Trim();
        if (request.Id == Guid.Empty || title.Length is < 1 or > 160 || message.Length is < 1 or > 1000)
            throw new ArgumentException("A request ID, title (up to 160 characters) and message (up to 1000 characters) are required.");
        if (request.Audience is not ("all" or "employee")
            || (request.Audience == "employee" && request.EmployeeId is not > 0)
            || (request.Audience == "all" && request.EmployeeId != null))
            throw new ArgumentException("Choose all employees or one active employee.");
        var target = request.Audience == "all" ? null : request.EmployeeId;
        var previous = await db.Set<EmployeeAnnouncement>().AsNoTracking().SingleOrDefaultAsync(a => a.Id == request.Id, ct);
        if (previous != null)
        {
            if (previous.SenderUserId != senderUserId || previous.Title != title || previous.Message != message
                || previous.EmployeeId != target) throw new InvalidOperationException("This request ID has already been used.");
            return previous;
        }
        var employeeIds = await db.Employees.AsNoTracking()
            .Where(e => e.IsActive == true && (target == null || e.ID == target))
            .Select(e => e.ID).ToArrayAsync(ct);
        if (employeeIds.Length == 0) throw new ArgumentException("No active employees match this audience.");
        var queued = await push.QueueManyAsync(employeeIds, EmployeePushTypes.Announcement, title,
            message, "/employee/announcements", ct, request.Id.ToString("N"), alwaysStore: true);
        var row = new EmployeeAnnouncement
        {
            Id = request.Id, Title = title, Message = message, EmployeeId = target,
            SenderUserId = senderUserId, SenderName = senderName.Length > 100 ? senderName[..100] : senderName,
            RecipientCount = employeeIds.Length, QueuedDeviceCount = queued, CreatedAtUtc = DateTime.UtcNow
        };
        db.Add(row);
        // Publication, per-employee history and queued deliveries are atomic.
        await db.SaveChangesAsync(ct);
        return row;
    }
}
