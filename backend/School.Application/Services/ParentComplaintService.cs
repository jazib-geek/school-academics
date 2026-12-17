using System.Data;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using School.Application.Common;
using School.Application.DTOs;
using School.Infrastructure.Data;
using School.Infrastructure.Entities;

namespace School.Application.Services;

public sealed class ComplaintException(int status, string message) : Exception(message)
{
    public int Status { get; } = status;
}
public record ComplaintActor(int UserId, int FamilyDbId, int FamilyId, string Name, bool Manage, bool Settings)
{
    public bool IsParent => FamilyDbId > 0;
}
public record ComplaintCategory(string Code, string Label);
public class ComplaintCommand
{
    public Guid RequestId { get; set; }
    public int Revision { get; set; }
    public int StudentId { get; set; }
    public string Subject { get; set; } = "";
    public string Category { get; set; } = "";
    public string Body { get; set; } = "";
    public DateOnly? IncidentDate { get; set; }
    public string Action { get; set; } = "reply";
    public int? AssignedUserId { get; set; }
}
public class ComplaintFilter
{
    public string? Search { get; set; }
    public string? Status { get; set; }
    public string? Category { get; set; }
    public int? StudentId { get; set; }
    public int? ClassId { get; set; }
    public int? AssignedUserId { get; set; }
    public DateOnly? From { get; set; }
    public DateOnly? To { get; set; }
    public bool Unread { get; set; }
    public bool OpenOnly { get; set; }
    public int Page { get; set; } = 1;
}

public class ParentComplaintService(AppDbContext db, IOptions<ParentPushOptions> pushOptions)
{
    public const string NotificationType = "parent_complaint";
    public static readonly ComplaintCategory[] Categories = [
        new("academics", "General Academics"), new("class_test", "Class Tests"),
        new("exams", "Examinations"), new("facilities", "Cleanliness"),
        new("fees", "Fees & Financial Matters"), new("homework", "Homework"),
        new("syllabus", "Syllabus"), new("other", "Other")];
    // Older app sessions may still submit a category fetched before deployment.
    // Keep those codes valid without offering them for new selections.
    private static readonly HashSet<string> LegacyCategoryCodes = [
        "behaviour", "transport", "administration", "staff_communication", "student_welfare"];
    public static readonly string[] Statuses = ["submitted", "in_progress", "awaiting_parent", "resolved", "closed"];
    public Task<bool> EnabledAsync(CancellationToken ct) => db.Set<ParentComplaintSetting>().AnyAsync(x => x.Id == 1 && x.Enabled, ct);

    // Family and staff tokens use the same issuer. Never infer staff identity from FamilyDbId alone.
    public async Task<ComplaintActor> ActorAsync(ClaimsPrincipal user, bool parent, bool settings, CancellationToken ct)
    {
        if (user.HasClaim(c => c.Type == "AuthSource") || !int.TryParse(user.FindFirst("FamilyDbId")?.Value, out var id) || id <= 0)
            throw new ComplaintException(403, "This sign-in cannot access complaints.");
        if (parent)
        {
            if (!int.TryParse(user.FindFirst("FamilyID")?.Value, out var family) || family <= 0)
                throw new ComplaintException(403, "Family sign-in is required.");
            var f = await db.StudentFamilyDetails.AsNoTracking().SingleOrDefaultAsync(f => f.ID == id && f.FamilyID == family && f.IsActive != false, ct)
                ?? throw new ComplaintException(403, "Family sign-in is required.");
            return new(0, id, family, f.FatherName ?? "Parent", true, false);
        }
        // A blank FamilyID is the current campus-login token format, not a parent identity.
        if (user.HasClaim(c => c.Type == "FamilyID" && !string.IsNullOrWhiteSpace(c.Value)))
            throw new ComplaintException(403, "Campus staff sign-in is required.");
        var staff = await db.Users.AsNoTracking().SingleOrDefaultAsync(u => u.ID == id && u.IsActive == true, ct)
            ?? throw new ComplaintException(403, "Campus staff sign-in is required.");
        var rights = await db.UserRights.AsNoTracking().Where(r => r.UserName == staff.Username && r.HasAccess == true).Select(r => r.ModuleCode).ToListAsync(ct);
        var manage = staff.IsSuperAdmin || rights.Contains("manage_parent_complaints");
        var config = staff.IsSuperAdmin || rights.Contains("manage_campus_profile");
        if (settings ? !config : !(manage || staff.IsSuperAdmin || rights.Contains("view_parent_complaints")))
            throw new ComplaintException(403, "Complaint access is not permitted.");
        return new(id, 0, 0, staff.Username ?? "Campus staff", manage, config);
    }

    public async Task<object> AvailabilityAsync(ComplaintActor actor, CancellationToken ct)
    {
        var enabled = await EnabledAsync(ct);
        return new { enabled, categories = enabled ? Categories : [], statuses = enabled ? Statuses : [], canManage = actor.Manage };
    }
    public async Task<object> SettingsAsync(CancellationToken ct) => new {
        enabled = await EnabledAsync(ct), activeCount = await db.Set<ParentComplaint>().CountAsync(c => c.IsOpen, ct),
        setting = await db.Set<ParentComplaintSetting>().AsNoTracking().SingleOrDefaultAsync(c => c.Id == 1, ct)
    };
    public async Task<object> SetEnabledAsync(ComplaintActor actor, bool enabled, CancellationToken ct)
    {
        if (!actor.Settings) throw new ComplaintException(403, "Settings access is required.");
        await db.Set<ParentComplaintSetting>().Where(s => s.Id == 1).ExecuteUpdateAsync(s => s
            .SetProperty(x => x.Enabled, enabled).SetProperty(x => x.Revision, x => x.Revision + 1)
            .SetProperty(x => x.UpdatedBy, actor.Name).SetProperty(x => x.UpdatedAtPkt, PakistanTime.Now), ct);
        return await SettingsAsync(ct);
    }
    public async Task RequireEnabledAsync(CancellationToken ct)
    {
        if (!await EnabledAsync(ct)) throw new ComplaintException(404, "Complaints are not enabled for this campus.");
    }
    private IQueryable<ParentComplaint> Accessible(ComplaintActor a) => db.Set<ParentComplaint>().Where(c => !a.IsParent ||
        (c.FamilyDbId == a.FamilyDbId && c.FamilyId == a.FamilyId && db.Students.Any(s => s.Reg_Id == c.StudentId && s.Family_Code == a.FamilyId && s.IsActive == true)));
    private IQueryable<ParentComplaint> Unread(IQueryable<ParentComplaint> q, ComplaintActor a) => a.IsParent
        ? q.Where(c => c.LastEventId > c.ParentReadEventId)
        // Reception unread means a parent is waiting for a response, across all staff.
        // Viewing, assignment and a status-only transition cannot acknowledge it.
        : q.Where(c => c.IsOpen && db.Set<ParentComplaintEvent>().Any(parent => parent.ComplaintId == c.Id && parent.ActorSide == "parent"
            && !db.Set<ParentComplaintEvent>().Any(response => response.ComplaintId == c.Id && response.ActorSide == "campus" && response.Id > parent.Id
                && (response.Kind == "close" || (response.Kind != "assign" && response.Body != "")))));
    public async Task<object> SummaryAsync(ComplaintActor a, CancellationToken ct)
    {
        await RequireEnabledAsync(ct);
        var q = Accessible(a);
        var statuses = await q.GroupBy(c => c.Status).Select(g => new { status = g.Key, count = g.Count() }).ToListAsync(ct);
        return new { unreadCount = await Unread(q, a).CountAsync(ct), openCount = await q.CountAsync(c => c.IsOpen, ct), statuses };
    }
    public async Task<object> ListAsync(ComplaintActor a, ComplaintFilter f, CancellationToken ct, bool export = false)
    {
        await RequireEnabledAsync(ct);
        var q = Accessible(a);
        if (f.StudentId.HasValue) q = q.Where(c => c.StudentId == f.StudentId);
        if (f.OpenOnly) q = q.Where(c => c.IsOpen);
        if (!string.IsNullOrWhiteSpace(f.Status)) q = q.Where(c => c.Status == f.Status);
        if (!string.IsNullOrWhiteSpace(f.Category)) q = q.Where(c => c.Category == f.Category);
        if (f.AssignedUserId.HasValue) q = f.AssignedUserId == 0 ? q.Where(c => c.AssignedUserId == null) : q.Where(c => c.AssignedUserId == f.AssignedUserId);
        if (f.ClassId.HasValue) q = q.Where(c => db.Students.Any(s => s.Reg_Id == c.StudentId && s.ClassCompositeID == f.ClassId));
        if (f.From.HasValue) { var start = f.From.Value.ToDateTime(TimeOnly.MinValue); q = q.Where(c => c.CreatedAtPkt >= start); }
        if (f.To.HasValue) { var end = f.To.Value.AddDays(1).ToDateTime(TimeOnly.MinValue); q = q.Where(c => c.CreatedAtPkt < end); }
        if (f.Unread) q = Unread(q, a);
        if (!string.IsNullOrWhiteSpace(f.Search)) {
            var term = f.Search.Trim(); int.TryParse(term.TrimStart('#'), out var number);
            q = q.Where(c => c.Id == number || c.StudentId == number || c.FamilyId == number || c.Subject.Contains(term)
                || db.Students.Any(s => s.Reg_Id == c.StudentId && s.FullName != null && s.FullName.Contains(term)));
        }
        var total = await q.CountAsync(ct);
        var unreadIds = Unread(Accessible(a), a).Select(c => c.Id);
        if (export && total > 10000) throw new ComplaintException(400, "Narrow the filters to export at most 10,000 complaints.");
        var items = await q.OrderByDescending(c => c.UpdatedAtPkt).ThenByDescending(c => c.Id)
            .Skip(export ? 0 : (Math.Clamp(f.Page, 1, 100000) - 1) * 50).Take(export ? 10000 : 50)
            .Select(c => new {
                c.Id, c.Subject, c.Category, c.Status, c.StudentId, c.FamilyId, c.AssignedUserId, c.Revision, c.CreatedAtPkt, c.UpdatedAtPkt,
                studentName = db.Students.Where(s => s.Reg_Id == c.StudentId).Select(s => s.FullName).FirstOrDefault(),
                className = db.Students.Where(s => s.Reg_Id == c.StudentId).Select(s => s.Section == null ? null : s.Section.ClassName).FirstOrDefault(),
                assignee = a.IsParent ? (c.AssignedUserId == null ? null : "Administration") : db.Users.Where(u => u.ID == c.AssignedUserId).Select(u => u.Username).FirstOrDefault(),
                unread = unreadIds.Contains(c.Id)
            }).AsNoTracking().ToListAsync(ct);
        return new { total, page = f.Page, pageSize = 50, items };
    }
    public async Task<object> DetailAsync(ComplaintActor a, int id, CancellationToken ct)
    {
        await RequireEnabledAsync(ct);
        var c = await Accessible(a).AsNoTracking().SingleOrDefaultAsync(c => c.Id == id, ct)
            ?? throw new ComplaintException(404, "Complaint not found.");
        var child = await db.Students.AsNoTracking().Where(s => s.Reg_Id == c.StudentId).Select(s => new {
            s.Reg_Id, s.FullName, s.Family_Code, className = s.Section == null ? null : s.Section.ClassName,
            fatherName = s.Family == null ? null : s.Family.FatherName,
            contact = s.Family == null ? null : s.Family.FatherMobileNo
        }).SingleAsync(ct);
        var events = await db.Set<ParentComplaintEvent>().AsNoTracking().Where(e => e.ComplaintId == id).OrderBy(e => e.Id)
            .Select(e => new { e.Id, e.Kind, e.ActorSide,
                ActorName = a.IsParent && e.ActorSide == "campus" ? "Administration" : e.ActorName,
                Body = a.IsParent && e.Kind == "assign" ? "Assigned to Administration." : e.Body,
                e.Status, e.CreatedAtPkt }).ToListAsync(ct);
        return new { complaint = new { c.Id, c.Subject, c.Category, c.Status, c.IsOpen, c.IncidentDate, c.AssignedUserId, c.Revision, c.LastEventId, c.CreatedAtPkt, c.UpdatedAtPkt }, child, events, canManage = a.Manage };
    }
    public async Task<object> LookupsAsync(ComplaintActor a, CancellationToken ct)
    {
        await RequireEnabledAsync(ct);
        var users = await db.Users.AsNoTracking().Where(u => u.IsActive == true && (u.IsSuperAdmin || db.UserRights.Any(r => r.UserName == u.Username && r.HasAccess == true && (r.ModuleCode == "view_parent_complaints" || r.ModuleCode == "manage_parent_complaints"))))
            .OrderBy(u => u.Username).Select(u => new { id = u.ID, name = u.Username }).ToListAsync(ct);
        var classes = await db.Sections.AsNoTracking().OrderBy(s => s.ClassName).Select(s => new { id = s.ID, name = s.ClassName }).ToListAsync(ct);
        return new { users, classes, categories = Categories, statuses = Statuses };
    }
    private static string Text(string? value, int max, string label, bool required = true)
    {
        var text = (value ?? "").Trim();
        if ((required && text.Length == 0) || text.Length > max) throw new ComplaintException(400, $"{label} must contain {(required ? "1" : "0")} to {max} characters.");
        return text;
    }
    // One shared settings-row write serializes complaint mutations and switch changes.
    // This also makes idempotent retries safe across multiple API instances.
    private async Task<T> WriteAsync<T>(Func<Task<T>> action, CancellationToken ct) => await db.Database.CreateExecutionStrategy().ExecuteAsync(async () => {
        db.ChangeTracker.Clear();
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct);
        var enabled = await db.Set<ParentComplaintSetting>().Where(s => s.Id == 1 && s.Enabled)
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.Revision, x => x.Revision + 1), ct);
        if (enabled != 1) throw new ComplaintException(404, "Complaints are not enabled for this campus.");
        var result = await action();
        await tx.CommitAsync(ct); return result;
    });
    public async Task<object> CreateAsync(ComplaintActor a, ComplaintCommand r, CancellationToken ct)
    {
        if (!a.IsParent) throw new ComplaintException(403, "Only parents can submit complaints.");
        if (r.RequestId == Guid.Empty) throw new ComplaintException(400, "A request ID is required.");
        var id = await WriteAsync(async () => {
            var previous = await Accessible(a).SingleOrDefaultAsync(c => c.RequestId == r.RequestId, ct);
            if (previous != null) return previous.Id;
            if (!await db.Students.AnyAsync(s => s.Reg_Id == r.StudentId && s.Family_Code == a.FamilyId && s.IsActive == true, ct))
                throw new ComplaintException(403, "Choose a child from your family.");
            if (await db.Set<ParentComplaint>().AnyAsync(c => c.StudentId == r.StudentId && c.IsOpen, ct))
                throw new ComplaintException(409, "This child already has an active complaint. Please follow up in that thread.");
            if (!Categories.Any(c => c.Code == r.Category) && !LegacyCategoryCodes.Contains(r.Category)) throw new ComplaintException(400, "Choose an available category.");
            if (r.IncidentDate > PakistanTime.Today) throw new ComplaintException(400, "Incident date cannot be in the future.");
            var c = new ParentComplaint { StudentId = r.StudentId, FamilyDbId = a.FamilyDbId, FamilyId = a.FamilyId,
                RequestId = r.RequestId, Subject = Text(r.Subject, 120, "Subject"), Category = r.Category, IncidentDate = r.IncidentDate,
                CreatedAtPkt = PakistanTime.Now, UpdatedAtPkt = PakistanTime.Now };
            db.Add(c); await db.SaveChangesAsync(ct);
            await AddEventAsync(c, a, r.RequestId, "created", Text(r.Body, 2000, "Details"), ct);
            return c.Id;
        }, ct);
        return await DetailAsync(a, id, ct);
    }
    public async Task<object> UpdateAsync(ComplaintActor a, int id, ComplaintCommand r, CancellationToken ct)
    {
        if (!a.Manage) throw new ComplaintException(403, "Complaint management access is required.");
        if (r.RequestId == Guid.Empty) throw new ComplaintException(400, "A request ID is required.");
        await WriteAsync(async () => {
            var c = await Accessible(a).SingleOrDefaultAsync(c => c.Id == id, ct) ?? throw new ComplaintException(404, "Complaint not found.");
            if (await db.Set<ParentComplaintEvent>().AnyAsync(e => e.ComplaintId == id && e.RequestId == r.RequestId, ct)) return true;
            if (r.Revision != c.Revision) throw new ComplaintException(409, "This complaint changed. Refresh the thread before sending your update.");
            if (!c.IsOpen) throw new ComplaintException(409, "This complaint is closed and its thread is read-only.");
            var body = Text(r.Body, 2000, "Message", r.Action is "reply" or "resolve" or "close" or "reopen");
            switch (r.Action) {
                case "reply":
                    if (a.IsParent && c.Status == "resolved") throw new ComplaintException(409, "Confirm the resolution or choose Not resolved first.");
                    if (a.IsParent && c.Status == "awaiting_parent") c.Status = "in_progress";
                    break;
                case "start" when !a.IsParent && c.Status is "submitted" or "awaiting_parent": c.Status = "in_progress"; break;
                case "await_parent" when !a.IsParent && c.Status is "submitted" or "in_progress":
                    body = Text(r.Body, 2000, "Question for parent"); c.Status = "awaiting_parent"; break;
                case "resolve" when !a.IsParent && c.Status != "resolved": c.Status = "resolved"; break;
                case "close" when !a.IsParent || c.Status == "resolved": c.Status = "closed"; c.IsOpen = false; break;
                case "reopen" when a.IsParent && c.Status == "resolved": c.Status = "in_progress"; break;
                case "assign" when !a.IsParent:
                    if (r.AssignedUserId == c.AssignedUserId) throw new ComplaintException(400, "Choose a different assignee.");
                    string name = "Unassigned";
                    if (r.AssignedUserId.HasValue) {
                        var u = await db.Users.AsNoTracking().SingleOrDefaultAsync(u => u.ID == r.AssignedUserId && u.IsActive == true, ct);
                        if (u == null || !(u.IsSuperAdmin || await db.UserRights.AnyAsync(x => x.UserName == u.Username && x.HasAccess == true && (x.ModuleCode == "view_parent_complaints" || x.ModuleCode == "manage_parent_complaints"), ct)))
                            throw new ComplaintException(400, "Choose an active staff member with complaint access.");
                        name = u.Username ?? "Campus staff";
                    }
                    c.AssignedUserId = r.AssignedUserId; body = $"Assigned to {name}."; break;
                default: throw new ComplaintException(409, "This action is not available for the current complaint status.");
            }
            await AddEventAsync(c, a, r.RequestId, r.Action, body, ct); return true;
        }, ct);
        return await DetailAsync(a, id, ct);
    }
    private async Task AddEventAsync(ParentComplaint c, ComplaintActor a, Guid requestId, string kind, string body, CancellationToken ct)
    {
        var now = PakistanTime.Now;
        var e = new ParentComplaintEvent { Complaint = c, RequestId = requestId, Kind = kind, ActorSide = a.IsParent ? "parent" : "campus",
            ActorName = a.Name.Length <= 200 ? a.Name : a.Name[..200], Body = body, Status = c.Status, CreatedAtPkt = now, NotificationId = Guid.NewGuid() };
        db.Add(e); c.Revision++; c.UpdatedAtPkt = now;
        db.Add(new CampusRealtimeNotification { Id = e.NotificationId, Type = NotificationType,
            Title = "Complaint activity", Message = "A complaint has a new update. Open the thread to view it.", Severity = "info",
            Link = $"/campus/complaints?id={c.Id}", OccurredAtPkt = now,
            AudienceJson = JsonSerializer.Serialize(new CampusNotificationAudienceDto { Mode = CampusNotificationAudienceModes.Permission, PermissionCodes = ["view_parent_complaints", "manage_parent_complaints"] }) });
        await db.SaveChangesAsync(ct);
        c.LastEventId = e.Id;
        if (pushOptions.Value.Enabled) {
            var devices = await db.Set<ParentPushDevice>().AsNoTracking().Where(d => d.FamilyDbId == c.FamilyDbId && d.IsActive).ToListAsync(ct);
            db.AddRange(devices.Select(d => new ParentComplaintDelivery { EventId = e.Id, DeviceId = d.Id, RegistrationVersion = d.RegistrationVersion, NextAttemptUtc = DateTime.UtcNow }));
        }
        await db.SaveChangesAsync(ct);
    }
    public async Task ReadAsync(ComplaintActor a, int id, long throughEventId, CancellationToken ct)
    {
        await WriteAsync(async () => {
            var c = await Accessible(a).SingleOrDefaultAsync(c => c.Id == id, ct) ?? throw new ComplaintException(404, "Complaint not found.");
            if (throughEventId <= 0 || !await db.Set<ParentComplaintEvent>().AnyAsync(e => e.ComplaintId == id && e.Id == throughEventId, ct))
                throw new ComplaintException(400, "Read position must be an event displayed in this thread.");
            if (a.IsParent) c.ParentReadEventId = Math.Max(c.ParentReadEventId, throughEventId);
            else {
                var read = await db.Set<ParentComplaintRead>().FindAsync([id, a.UserId], ct);
                if (read == null) db.Add(new ParentComplaintRead { ComplaintId = id, UserId = a.UserId, LastEventId = throughEventId });
                else read.LastEventId = Math.Max(read.LastEventId, throughEventId);
            }
            await db.SaveChangesAsync(ct); return true;
        }, ct);
    }
}

