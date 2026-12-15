namespace School.Application.DTOs;

public class SaveFeeFollowupDto
{
    public Guid RequestId { get; set; }
    public int? FamilyId { get; set; }
    public int? StudentId { get; set; }
    public DateOnly ContactDate { get; set; }
    public string Outcome { get; set; } = string.Empty;
    public string Notes { get; set; } = string.Empty;
    public DateOnly? CommitmentDate { get; set; }
    public decimal? CommittedAmount { get; set; }
}

public class FeeFollowupDto
{
    public int Id { get; set; }
    public int? FamilyId { get; set; }
    public int? StudentId { get; set; }
    public string? StudentName { get; set; }
    public DateOnly ContactDate { get; set; }
    public string Outcome { get; set; } = string.Empty;
    public string Notes { get; set; } = string.Empty;
    public DateOnly? CommitmentDate { get; set; }
    public decimal? CommittedAmount { get; set; }
    public string CreatedByName { get; set; } = string.Empty;
    public DateTime CreatedAtUtc { get; set; }
    public int? ReminderId { get; set; }
}

public class FeeFollowupStudentDto
{
    public int StudentId { get; set; }
    public int? FamilyId { get; set; }
    public string FullName { get; set; } = string.Empty;
    public string ClassName { get; set; } = string.Empty;
    public string? FatherName { get; set; }
    public string? FatherMobile { get; set; }
    public string? MotherPhone { get; set; }
    public decimal TuitionBalance { get; set; }
    public decimal FundsBalance { get; set; }
    public FeeFollowupDto? LastStudentFollowup { get; set; }
    public FeeFollowupDto? LastFamilyFollowup { get; set; }
}
