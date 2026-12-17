namespace School.Infrastructure.Entities;

public class ParentComplaintSetting
{
    public int Id { get; set; } = 1;
    public bool Enabled { get; set; }
    public long Revision { get; set; }
    public string? UpdatedBy { get; set; }
    public DateTime? UpdatedAtPkt { get; set; }
}

public class ParentComplaint
{
    public int Id { get; set; }
    public int StudentId { get; set; }
    public int FamilyDbId { get; set; }
    public int FamilyId { get; set; }
    public Guid RequestId { get; set; }
    public string Subject { get; set; } = "";
    public string Category { get; set; } = "";
    public DateOnly? IncidentDate { get; set; }
    public string Status { get; set; } = "submitted";
    public bool IsOpen { get; set; } = true;
    public int? AssignedUserId { get; set; }
    public int Revision { get; set; }
    public long LastEventId { get; set; }
    public long ParentReadEventId { get; set; }
    public DateTime CreatedAtPkt { get; set; }
    public DateTime UpdatedAtPkt { get; set; }
    public List<ParentComplaintEvent> Events { get; set; } = [];
}

public class ParentComplaintEvent
{
    public long Id { get; set; }
    public int ComplaintId { get; set; }
    public ParentComplaint Complaint { get; set; } = null!;
    public Guid RequestId { get; set; }
    public string Kind { get; set; } = "";
    public string ActorSide { get; set; } = "";
    public string ActorName { get; set; } = "";
    public string Body { get; set; } = "";
    public string Status { get; set; } = "";
    public DateTime CreatedAtPkt { get; set; }
    public Guid NotificationId { get; set; }
    public DateTime? PublishedAtUtc { get; set; }
    public DateTime? LeaseUntilUtc { get; set; }
    public Guid? LeaseId { get; set; }
}

public class ParentComplaintRead
{
    public int ComplaintId { get; set; }
    public int UserId { get; set; }
    public long LastEventId { get; set; }
}

public class ParentComplaintDelivery
{
    public long Id { get; set; }
    public long EventId { get; set; }
    public ParentComplaintEvent Event { get; set; } = null!;
    public long DeviceId { get; set; }
    public ParentPushDevice Device { get; set; } = null!;
    public Guid RegistrationVersion { get; set; }
    public int Attempts { get; set; }
    public DateTime NextAttemptUtc { get; set; }
    public DateTime? CompletedAtUtc { get; set; }
    public DateTime? LeaseUntilUtc { get; set; }
    public Guid? LeaseId { get; set; }
    public string? Outcome { get; set; }
}
