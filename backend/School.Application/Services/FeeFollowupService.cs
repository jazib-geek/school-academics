using System.Data;
using Microsoft.EntityFrameworkCore;
using School.Application.Common;
using School.Application.DTOs;
using School.Infrastructure.Data;
using School.Infrastructure.Entities;

namespace School.Application.Services;

public class FeeFollowupService(AppDbContext context)
{
    private readonly List<UserReminder> changedReminders = [];

    public Task<List<UserReminderDto>> GetReminderChangesAsync(int viewerId, CancellationToken ct) =>
        new UserReminderService(context).MapManyAsync(changedReminders, viewerId, ct);
    public static readonly string[] Outcomes = ["Contacted", "No answer", "Payment promised", "Financial difficulty", "Disputed balance", "Resolved", "Other"];

    private IQueryable<FeeFollowupDto> Map(IQueryable<FeeFollowup> query) => query.Select(x => new FeeFollowupDto
    {
        Id = x.Id, FamilyId = x.FamilyId, StudentId = x.StudentId,
        StudentName = context.Students.Where(s => s.Reg_Id == x.StudentId).Select(s => s.FullName).FirstOrDefault(),
        ContactDate = x.ContactDate, Outcome = x.Outcome, Notes = x.Notes,
        CommitmentDate = x.CommitmentDate, CommittedAmount = x.CommittedAmount,
        CreatedByName = x.CreatedByName, CreatedAtUtc = x.CreatedAtUtc, ReminderId = x.ReminderId,
    });

    public async Task<List<FeeFollowupStudentDto>> ListAsync(CancellationToken ct, int? month = null, int? year = null, bool allTime = true)
    {
        if (!allTime && (month is null or < 1 or > 12 || year is null or < 1900 or > 9999))
            throw new ArgumentException("Choose a valid tuition month and year.");
        var students = await context.Students.AsNoTracking().Where(s => s.IsActive == true)
            .Select(s => new FeeFollowupStudentDto
            {
                StudentId = s.Reg_Id, FamilyId = s.Family_Code > 0 ? s.Family_Code : null,
                FullName = s.FullName ?? "-",
                ClassName = s.Section == null ? "-" : (s.Section.ClassName ?? "") + " - " + (s.Section.SectionName ?? ""),
                FatherName = s.Family == null ? null : s.Family.FatherName,
                FatherMobile = s.Family == null ? null : s.Family.FatherMobileNo,
                MotherPhone = s.Family == null ? null : s.Family.MotherPhoneNo,
            }).ToListAsync(ct);

        var balances = await context.FeeAndFundCollections.AsNoTracking()
            .Where(x => x.StudentID != null && x.FundTypeID != null && (x.VoidAmount ?? 0) == 0)
            .Where(x => x.FundTypeID != 1 || allTime || (x.Month == month && x.Year == year))
            .GroupBy(x => x.StudentID!.Value)
            .Select(g => new
            {
                Id = g.Key,
                Tuition = g.Sum(x => x.FundTypeID == 1 ? (x.Payment ?? 0) - (x.Recieved ?? 0) - (x.Discount ?? 0) : 0),
                Funds = g.Sum(x => x.FundTypeID > 1 ? (x.Payment ?? 0) - (x.Recieved ?? 0) - (x.Discount ?? 0) : 0),
            }).ToDictionaryAsync(x => x.Id, ct);

        var latestIds = context.FeeFollowups.GroupBy(x => new { x.FamilyId, x.StudentId }).Select(g => g.Max(x => x.Id));
        var latest = await Map(context.FeeFollowups.AsNoTracking().Where(x => latestIds.Contains(x.Id))).ToListAsync(ct);
        var byStudent = latest.Where(x => x.StudentId != null).GroupBy(x => x.StudentId!.Value)
            .ToDictionary(g => g.Key, g => g.OrderByDescending(x => x.Id).First());
        var byFamily = latest.Where(x => x.StudentId == null && x.FamilyId != null).ToDictionary(x => x.FamilyId!.Value);
        foreach (var student in students)
        {
            if (balances.TryGetValue(student.StudentId, out var balance))
            {
                student.TuitionBalance = balance.Tuition;
                student.FundsBalance = balance.Funds;
            }
            student.LastStudentFollowup = byStudent.GetValueOrDefault(student.StudentId);
            student.LastFamilyFollowup = student.FamilyId.HasValue ? byFamily.GetValueOrDefault(student.FamilyId.Value) : null;
        }
        return students.OrderBy(x => x.FullName).ToList();
    }

    public async Task<List<FeeFollowupDto>> HistoryAsync(int? familyId, int? studentId, CancellationToken ct)
    {
        ValidateTarget(familyId, studentId);
        var query = context.FeeFollowups.AsNoTracking();
        query = familyId.HasValue ? query.Where(x => x.FamilyId == familyId) : query.Where(x => x.StudentId == studentId);
        return await Map(query.OrderByDescending(x => x.Id).Take(200)).ToListAsync(ct);
    }

    public async Task<FeeFollowupDto> SaveAsync(int userId, SaveFeeFollowupDto request, CancellationToken ct)
    {
        changedReminders.Clear();
        ValidateTarget(request.FamilyId, request.StudentId);
        if (request.RequestId == Guid.Empty) throw new ArgumentException("A request ID is required.");
        var existing = await context.FeeFollowups.AsNoTracking().FirstOrDefaultAsync(x => x.RequestId == request.RequestId, ct);
        if (existing != null)
        {
            if (existing.CreatedByUserId != userId) throw new ArgumentException("Request ID already used.");
            if (existing.StudentId != request.StudentId || (!request.StudentId.HasValue && existing.FamilyId != request.FamilyId) ||
                existing.ContactDate != request.ContactDate || existing.Outcome != request.Outcome || existing.Notes != (request.Notes ?? "").Trim() ||
                existing.CommitmentDate != request.CommitmentDate || existing.CommittedAmount != request.CommittedAmount)
                throw new ArgumentException("This request ID belongs to a different followup. Refresh before recording another contact.");
            return await Map(context.FeeFollowups.Where(x => x.Id == existing.Id)).SingleAsync(ct);
        }
        if (request.ContactDate == default || request.ContactDate > PakistanTime.Today)
            throw new ArgumentException("Contact date must be today or earlier.");
        if (!Outcomes.Contains(request.Outcome)) throw new ArgumentException("Choose a valid outcome.");
        var notes = (request.Notes ?? "").Trim();
        if (notes.Length == 0 || notes.Length > 2000) throw new ArgumentException("Enter followup notes (up to 2000 characters).");
        if (request.CommitmentDate.HasValue && (request.CommitmentDate < PakistanTime.Today || request.CommitmentDate < request.ContactDate))
            throw new ArgumentException("Commitment date must be today or later and cannot precede the contact.");
        if (request.Outcome == "Payment promised" && !request.CommitmentDate.HasValue)
            throw new ArgumentException("A payment promise needs a commitment date.");
        if (request.Outcome == "Resolved" && request.CommitmentDate.HasValue)
            throw new ArgumentException("A resolved followup cannot have an outstanding commitment.");
        if (request.CommittedAmount.HasValue && (request.CommittedAmount <= 0 || request.CommittedAmount > 999999999 || !request.CommitmentDate.HasValue || decimal.Round(request.CommittedAmount.Value, 2) != request.CommittedAmount))
            throw new ArgumentException("Committed amount requires a date and must be positive, with at most two decimal places.");

        int? familyId = request.FamilyId;
        string target;
        if (request.StudentId.HasValue)
        {
            var student = await context.Students.AsNoTracking().FirstOrDefaultAsync(s => s.Reg_Id == request.StudentId && s.IsActive == true, ct)
                ?? throw new ArgumentException("Active student not found.");
            familyId = student.Family_Code > 0 ? student.Family_Code : null;
            target = $"{student.FullName} (student #{student.Reg_Id})";
        }
        else
        {
            if (!await context.Students.AnyAsync(s => s.Family_Code == familyId && s.IsActive == true, ct))
                throw new ArgumentException("No active students found for this family.");
            target = $"family #{familyId}";
        }
        var user = await context.Users.AsNoTracking().SingleAsync(x => x.ID == userId, ct);
        var now = DateTime.UtcNow;
        var entry = new FeeFollowup
        {
            RequestId = request.RequestId, FamilyId = familyId, StudentId = request.StudentId,
            ContactDate = request.ContactDate, Outcome = request.Outcome, Notes = notes,
            CommitmentDate = request.CommitmentDate, CommittedAmount = request.CommittedAmount,
            CreatedByUserId = userId, CreatedByName = (user.Username ?? "Staff")[..Math.Min((user.Username ?? "Staff").Length, 150)], CreatedAtUtc = now,
        };
        // Serialize contacts for the same scope so only the newest commitment remains pending.
        await using var transaction = await context.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct);
        var latestContactDate = await context.FeeFollowups
            .Where(x => request.StudentId.HasValue ? x.StudentId == request.StudentId : x.FamilyId == familyId && x.StudentId == null)
            .MaxAsync(x => (DateOnly?)x.ContactDate, ct);
        if (latestContactDate.HasValue && request.ContactDate < latestContactDate.Value)
            throw new ArgumentException($"A newer contact exists for this scope. Choose a contact date on or after {latestContactDate:yyyy-MM-dd}.");
        var previous = await context.FeeFollowups
            .Where(x => (request.StudentId.HasValue ? x.StudentId == request.StudentId : x.FamilyId == familyId && x.StudentId == null) && x.ReminderId != null)
            .Select(x => x.Reminder!)
            .Where(x => !x.IsDeleted && x.Status == "Pending").ToListAsync(ct);
        foreach (var reminder in previous)
        {
            reminder.Status = "Done";
            reminder.CompletedAtUtc = now;
            reminder.UpdatedAtUtc = now;
        }
        if (request.CommitmentDate is DateOnly date)
        {
            var dueUtc = PakistanTime.ToUtc(date.ToDateTime(new TimeOnly(9, 0)));
            if (dueUtc < now) dueUtc = now; // Today's promise remains immediately actionable after 09:00 PKT.
            var title = $"Fee commitment: {target}";
            entry.Reminder = new UserReminder
            {
                OwnerUserId = userId, CreatedByUserId = userId, Kind = "Reminder",
                Title = title[..Math.Min(title.Length, 200)],
                Body = $"Payment commitment for {date:yyyy-MM-dd}. Amount: {request.CommittedAmount?.ToString("N2") ?? "not specified"}.\n{notes}\nOpen Fee Followup: /campus/fee/followup",
                RemindAtUtc = dueUtc, Status = "Pending", CreatedAtUtc = now, UpdatedAtUtc = now,
            };
        }
        context.FeeFollowups.Add(entry);
        await context.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        changedReminders.AddRange(previous);
        if (entry.Reminder != null) changedReminders.Add(entry.Reminder);
        return await Map(context.FeeFollowups.AsNoTracking().Where(x => x.Id == entry.Id)).SingleAsync(ct);
    }

    private static void ValidateTarget(int? familyId, int? studentId)
    {
        if ((familyId.HasValue == studentId.HasValue) || familyId is <= 0 || studentId is <= 0)
            throw new ArgumentException("Choose either a family or a student.");
    }
}
