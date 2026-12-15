namespace School.Infrastructure.Entities;

/// <summary>Append-only contact history. A null StudentId means a family-wide contact.</summary>
public class FeeFollowup
{
    public int Id { get; set; }
    public Guid RequestId { get; set; }
    public int? FamilyId { get; set; }
    public int? StudentId { get; set; }
    public DateOnly ContactDate { get; set; }
    public string Outcome { get; set; } = string.Empty;
    public string Notes { get; set; } = string.Empty;
    public DateOnly? CommitmentDate { get; set; }
    public decimal? CommittedAmount { get; set; }
    public int CreatedByUserId { get; set; }
    public string CreatedByName { get; set; } = string.Empty;
    public DateTime CreatedAtUtc { get; set; }
    public int? ReminderId { get; set; }
    public UserReminder? Reminder { get; set; }
}
