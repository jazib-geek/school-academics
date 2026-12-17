using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using School.Application.Common;
using School.Application.DTOs;
using School.Application.Interfaces;
using School.Infrastructure.Data;
using School.Infrastructure.Entities;

namespace School.Application.Services;

public class ComplaintNotificationDispatcher(AppDbContext db, ICampusNotificationSink sink, IParentPushSender sender, IOptions<ParentPushOptions> options)
{
    public async Task DispatchAsync(string campus, CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        var enabled = await db.Set<ParentComplaintSetting>().AnyAsync(s => s.Id == 1 && s.Enabled, ct);
        var events = await db.Set<ParentComplaintEvent>().AsNoTracking().Where(e => e.PublishedAtUtc == null && (e.LeaseUntilUtc == null || e.LeaseUntilUtc < now))
            .OrderBy(e => e.Id).Select(e => e.Id).Take(100).ToListAsync(ct);
        foreach (var id in events) {
            var lease = Guid.NewGuid();
            if (await db.Set<ParentComplaintEvent>().Where(e => e.Id == id && e.PublishedAtUtc == null && (e.LeaseUntilUtc == null || e.LeaseUntilUtc < now))
                .ExecuteUpdateAsync(s => s.SetProperty(e => e.LeaseUntilUtc, now.AddMinutes(2)).SetProperty(e => e.LeaseId, lease), ct) == 0) continue;
            var e = await db.Set<ParentComplaintEvent>().AsNoTracking().SingleAsync(e => e.Id == id, ct);
            if (enabled) {
                var n = await db.CampusRealtimeNotifications.AsNoTracking().SingleOrDefaultAsync(n => n.Id == e.NotificationId, ct);
                if (n != null) await sink.PublishAsync(campus, new CampusNotificationDto {
                    Id = n.Id, Type = n.Type, Title = n.Title, Message = n.Message, Link = n.Link, Severity = n.Severity, OccurredAt = n.OccurredAtPkt,
                    Audience = JsonSerializer.Deserialize<CampusNotificationAudienceDto>(n.AudienceJson ?? "{}", new JsonSerializerOptions { PropertyNameCaseInsensitive = true }) ?? new CampusNotificationAudienceDto()
                }, ct);
            }
            await db.Set<ParentComplaintEvent>().Where(e => e.Id == id && e.LeaseId == lease).ExecuteUpdateAsync(s => s
                .SetProperty(e => e.PublishedAtUtc, DateTime.UtcNow).SetProperty(e => e.LeaseUntilUtc, (DateTime?)null).SetProperty(e => e.LeaseId, (Guid?)null), ct);
        }
        // Keep the generic alert history bounded; the permanent timeline remains.
        var keepIds = await db.CampusRealtimeNotifications.Where(n => n.Type == ParentComplaintService.NotificationType)
            .OrderByDescending(n => n.OccurredAtPkt).ThenByDescending(n => n.Id).Select(n => n.Id).Take(100).ToListAsync(ct);
        if (keepIds.Count == 100) await db.CampusRealtimeNotifications
            .Where(n => n.Type == ParentComplaintService.NotificationType && !keepIds.Contains(n.Id)
                && !db.Set<ParentComplaintEvent>().Any(e => e.NotificationId == n.Id && e.PublishedAtUtc == null))
            .ExecuteDeleteAsync(ct);
        // Do not deliver old alerts after a campus has disabled this feature.
        if (!enabled) {
            await db.Set<ParentComplaintDelivery>().Where(d => d.CompletedAtUtc == null).ExecuteUpdateAsync(s => s
                .SetProperty(d => d.CompletedAtUtc, now).SetProperty(d => d.Outcome, "disabled"), ct);
            return;
        }
        if (!options.Value.Enabled) return;
        var deliveries = await db.Set<ParentComplaintDelivery>().AsNoTracking().Where(d => d.CompletedAtUtc == null && d.NextAttemptUtc <= now && (d.LeaseUntilUtc == null || d.LeaseUntilUtc < now))
            .OrderBy(d => d.Id).Select(d => d.Id).Take(50).ToListAsync(ct);
        foreach (var id in deliveries) {
            var lease = Guid.NewGuid();
            if (await db.Set<ParentComplaintDelivery>().Where(d => d.Id == id && d.CompletedAtUtc == null && (d.LeaseUntilUtc == null || d.LeaseUntilUtc < now))
                .ExecuteUpdateAsync(s => s.SetProperty(d => d.LeaseId, lease).SetProperty(d => d.LeaseUntilUtc, now.AddMinutes(5)), ct) == 0) continue;
            var d = await db.Set<ParentComplaintDelivery>().AsNoTracking().Include(d => d.Device).Include(d => d.Event).ThenInclude(e => e.Complaint).SingleAsync(d => d.Id == id, ct);
            var c = d.Event.Complaint;
            var valid = d.Device.IsActive && d.Device.RegistrationVersion == d.RegistrationVersion && d.Device.FamilyDbId == c.FamilyDbId
                && PakistanTime.ToUtc(d.Event.CreatedAtPkt) > now.AddDays(-1)
                && await db.StudentFamilyDetails.AnyAsync(f => f.ID == c.FamilyDbId && f.FamilyID == c.FamilyId && f.IsActive != false, ct)
                && await db.Students.AnyAsync(s => s.Reg_Id == c.StudentId && s.Family_Code == c.FamilyId && s.IsActive == true, ct)
                && await db.Set<ParentComplaintSetting>().AnyAsync(s => s.Id == 1 && s.Enabled, ct);
            var result = valid ? await sender.SendComplaintAsync(d.Device.Token, campus, c.Id, d.EventId, c.StudentId, c.FamilyDbId, ct) : ParentPushSendResult.Rejected;
            var attempts = d.Attempts + 1;
            var completed = result != ParentPushSendResult.Retry || attempts >= 8 ? (DateTime?)DateTime.UtcNow : null;
            var next = DateTime.UtcNow.AddSeconds(Math.Min(3600, 30 * Math.Pow(2, attempts)));
            if (result == ParentPushSendResult.InvalidToken) await db.Set<ParentPushDevice>().Where(x => x.Id == d.DeviceId && x.RegistrationVersion == d.RegistrationVersion)
                .ExecuteUpdateAsync(s => s.SetProperty(x => x.IsActive, false), ct);
            await db.Set<ParentComplaintDelivery>().Where(x => x.Id == id && x.LeaseId == lease).ExecuteUpdateAsync(s => s
                .SetProperty(x => x.Attempts, attempts).SetProperty(x => x.Outcome, result.ToString()).SetProperty(x => x.CompletedAtUtc, completed)
                .SetProperty(x => x.NextAttemptUtc, next).SetProperty(x => x.LeaseId, (Guid?)null).SetProperty(x => x.LeaseUntilUtc, (DateTime?)null), ct);
        }
    }
}

