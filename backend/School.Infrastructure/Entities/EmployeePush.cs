namespace School.Infrastructure.Entities;

// Only the configured registry campus's copy is used. Ownership is shared across
// campuses; deliveries in campus databases reference a versioned registry ID.
public class EmployeePushDevice
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid InstallationId { get; set; }
    public string Fid { get; set; } = "";
    public string FidHash { get; set; } = "";
    public string Campus { get; set; } = "";
    public int EmployeeId { get; set; }
    public Guid RegistrationVersion { get; set; } = Guid.NewGuid();
    public bool IsActive { get; set; }
    public DateTime UpdatedAtUtc { get; set; }
}

public class EmployeeNotice
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public int EmployeeId { get; set; }
    public string EventKey { get; set; } = "";
    public string Type { get; set; } = "";
    public string Title { get; set; } = "";
    public string Body { get; set; } = "";
    public string Link { get; set; } = "";
    public DateTime CreatedAtUtc { get; set; }
    public DateTime? ReadAtUtc { get; set; }
    public List<EmployeePushDelivery> Deliveries { get; set; } = [];
}

public class EmployeeAnnouncement
{
    public Guid Id { get; set; }
    public string Title { get; set; } = "";
    public string Message { get; set; } = "";
    // Null means all active employees in the authenticated campus at publication.
    public int? EmployeeId { get; set; }
    public int SenderUserId { get; set; }
    public string SenderName { get; set; } = "";
    public int RecipientCount { get; set; }
    public int QueuedDeviceCount { get; set; }
    public DateTime CreatedAtUtc { get; set; }
}

public class EmployeePushDelivery
{
    public long Id { get; set; }
    public Guid NoticeId { get; set; }
    public EmployeeNotice Notice { get; set; } = null!;
    public Guid DeviceId { get; set; }
    public Guid RegistrationVersion { get; set; }
    public int Attempts { get; set; }
    public DateTime NextAttemptUtc { get; set; }
    public DateTime? CompletedAtUtc { get; set; }
    public DateTime? LeaseUntilUtc { get; set; }
    public Guid? LeaseId { get; set; }
    public string? Outcome { get; set; }
}
