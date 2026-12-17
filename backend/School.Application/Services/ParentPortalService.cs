using Microsoft.EntityFrameworkCore;
using School.Application.DTOs;
using School.Application.Interfaces;
using School.Infrastructure.Data;
using School.Infrastructure.Entities;

namespace School.Application.Services;

public class ParentPortalService(AppDbContext db, ICampusDateSheetService dateSheets)
{
    public async Task<StudentFamilyDetail> RequireFamilyAsync(int dbId, int familyId, CancellationToken ct)
    {
        return await db.StudentFamilyDetails.AsNoTracking()
            .Include(f => f.Students.Where(s => s.IsActive == true)).ThenInclude(s => s.Section)
            .SingleOrDefaultAsync(f => f.ID == dbId && f.FamilyID == familyId && f.IsActive != false, ct)
            ?? throw new UnauthorizedAccessException("Family sign-in is required.");
    }

    public async Task<LoginResponseDto> ProfileAsync(int dbId, int familyId, CancellationToken ct)
    {
        var f = await RequireFamilyAsync(dbId, familyId, ct);
        return new LoginResponseDto {
            ID = f.ID, FamilyID = f.FamilyID, FatherName = f.FatherName, MotherName = f.MotherName,
            FatherContact = f.FatherMobileNo, MotherContact = f.MotherPhoneNo,
            FatherCNIC = f.FatherCNIC, MotherCNIC = f.MotherCNIC,
            HomeAddress = f.HomeAddress ?? f.Students.FirstOrDefault()?.Home_Address,
            Students = f.Students.OrderBy(s => s.Reg_Id).Select(s => new StudentDto {
                RegId = s.Reg_Id, FullName = s.FullName, Gender = s.Gender, DateOfBirth = s.Date_of_Brith,
                Family_Code = s.Family_Code, ClassCompositeID = s.ClassCompositeID, ClassName = s.Section?.ClassName,
                Fee = s.Fee, TutionFee = s.TutionFee, FeeConcession = s.FeeConcession, IsActive = s.IsActive
            }).ToList()
        };
    }

    public async Task<IReadOnlyList<CampusDateSheetDetailDto>> DateSheetsAsync(int dbId, int familyId, int studentId, CancellationToken ct)
    {
        var f = await RequireFamilyAsync(dbId, familyId, ct);
        var student = f.Students.SingleOrDefault(s => s.Reg_Id == studentId)
            ?? throw new UnauthorizedAccessException("This student is not part of your family.");
        var classId = student.Section?.Class_ID;
        if (classId == null) return [];
        var ids = await db.CampusDateSheets.AsNoTracking()
            .Where(d => d.IsActive && d.Classes.Any(c => c.ClassID == classId))
            .OrderByDescending(d => d.StartDate).Select(d => d.ID).ToListAsync(ct);
        var result = new List<CampusDateSheetDetailDto>();
        foreach (var id in ids)
        {
            var detail = await dateSheets.GetByIdAsync(id, ct);
            detail.Classes = detail.Classes.Where(c => c.ClassID == classId).ToList();
            detail.Entries = detail.Entries.Where(e => e.ClassID == classId).ToList();
            result.Add(detail);
        }
        return result;
    }

    public async Task<IReadOnlyList<ParentInboxItem>> InboxAsync(int dbId, int familyId, CancellationToken ct)
    {
        var f = await RequireFamilyAsync(dbId, familyId, ct);
        var result = new List<ParentInboxItem>();
        var news = await db.NewsAndEvents.AsNoTracking().Where(n => n.IsActive == true && n.ShowOnHome == true)
            .OrderByDescending(n => n.Date).ThenByDescending(n => n.ID).Take(100).ToListAsync(ct);
        result.AddRange(news.Select(n => new ParentInboxItem {
            Key = $"announcement:{n.ID}", Type = "announcement", AnnouncementId = n.ID,
            Title = n.Title ?? "School update", Date = n.Date?.ToString("yyyy-MM-dd") ?? ""
        }));
        foreach (var student in f.Students)
        {
            var classId = student.Section?.Class_ID;
            if (classId == null) continue;
            var diaries = await db.ClassDiaries.AsNoTracking().Where(d => d.ClassID == classId && d.Date != null && d.ImgURL != null && d.ImgURL != "")
                .Select(d => d.Date).Distinct().OrderByDescending(date => date).Take(60).ToListAsync(ct);
            result.AddRange(diaries.Select(date => new ParentInboxItem {
                Key = $"diary:{student.Reg_Id}:{date:yyyy-MM-dd}", Type = "diary", StudentId = student.Reg_Id,
                ClassId = classId, Date = date!.Value.ToString("yyyy-MM-dd"), Title = $"Diary: {student.FullName}"
            }));
        }
        var studentIds = f.Students.Select(s => s.Reg_Id).ToList();
        var leaves = await db.StudentLeaveApplications.AsNoTracking()
            .Where(l => l.FamilyId == familyId && studentIds.Contains(l.StudentId) && l.Status != "pending")
            .OrderByDescending(l => l.ReviewedAtPkt).Take(100).ToListAsync(ct);
        result.AddRange(leaves.Select(l => new ParentInboxItem {
            Key = $"leave:{l.Id}:{l.Status}", Type = "leave", StudentId = l.StudentId, LeaveId = l.Id,
            Date = l.ReviewedAtPkt?.ToString("yyyy-MM-ddTHH:mm:ss") ?? l.LeaveDate.ToString("yyyy-MM-dd"),
            Title = $"{f.Students.Single(s => s.Reg_Id == l.StudentId).FullName}: leave {l.Status}",
            Description = $"Leave for {l.LeaveDate:dd MMM yyyy}. {l.ReviewNote}"
        }));
        if (await db.Set<ParentComplaintSetting>().AnyAsync(s => s.Id == 1 && s.Enabled, ct)) {
            var events = await db.Set<ParentComplaintEvent>().AsNoTracking()
                .Where(e => e.Complaint.FamilyDbId == dbId && e.Complaint.FamilyId == familyId && studentIds.Contains(e.Complaint.StudentId))
                .OrderByDescending(e => e.Id).Take(100).Select(e => new ParentInboxItem {
                    Key = "complaint:" + e.Id, Type = "complaint", ComplaintId = e.ComplaintId, EventId = e.Id,
                    StudentId = e.Complaint.StudentId, Title = "Complaint #" + e.ComplaintId + ": " + e.Complaint.Subject,
                    Description = "New complaint activity. Open the thread to follow up.", Date = e.CreatedAtPkt.ToString("yyyy-MM-ddTHH:mm:ss")
                }).ToListAsync(ct);
            result.AddRange(events);
        }
        return result.OrderByDescending(n => n.Date, StringComparer.Ordinal).Take(200).ToList();
    }

    public async Task ChangePasswordAsync(int dbId, int familyId, ParentPasswordChange request, CancellationToken ct)
    {
        await RequireFamilyAsync(dbId, familyId, ct);
        if (string.IsNullOrWhiteSpace(request.NewPassword) || request.NewPassword.Length < 8 || request.NewPassword.Length > 50)
            throw new ArgumentException("Use a password between 8 and 50 characters.");
        if (request.CurrentPassword == request.NewPassword) throw new ArgumentException("Choose a different password.");
        var changed = await db.StudentFamilyDetails.Where(f => f.ID == dbId && f.FamilyID == familyId && f.Password == request.CurrentPassword)
            .ExecuteUpdateAsync(s => s.SetProperty(f => f.Password, request.NewPassword), ct);
        if (changed != 1) throw new ArgumentException("Current password is incorrect.");
    }
}

public class ParentPasswordChange
{
    public string CurrentPassword { get; set; } = "";
    public string NewPassword { get; set; } = "";
}

public class ParentInboxItem
{
    public int? ComplaintId { get; set; }
    public long? EventId { get; set; }
    public string Key { get; set; } = "";
    public string Type { get; set; } = "";
    public string Title { get; set; } = "";
    public string Description { get; set; } = "";
    public string Date { get; set; } = "";
    public int? AnnouncementId { get; set; }
    public int? StudentId { get; set; }
    public int? ClassId { get; set; }
    public int? LeaveId { get; set; }
}
