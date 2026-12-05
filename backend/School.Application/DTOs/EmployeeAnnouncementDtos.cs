using System.ComponentModel.DataAnnotations;

namespace School.Application.DTOs;

public record EmployeeAnnouncementRequest(Guid Id, [Required, MaxLength(160)] string Title,
    [Required, MaxLength(1000)] string Message, [Required] string Audience, int? EmployeeId);
