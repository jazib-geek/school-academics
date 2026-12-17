namespace School.Application.Interfaces;

public enum ParentPushSendResult { Sent, InvalidToken, Retry, Rejected }

public interface IParentPushSender
{
    Task<ParentPushSendResult> SendComplaintAsync(string token, string campus, int complaintId,
        long eventId, int studentId, int familyDbId, CancellationToken cancellationToken);
    Task<ParentPushSendResult> SendLeaveDecisionAsync(string token, string title, string campus,
        int leaveId, int studentId, int familyDbId, string status, DateOnly date, CancellationToken cancellationToken);
    Task<ParentPushSendResult> SendAsync(string token, string title, string campus,
        int announcementId, CancellationToken cancellationToken);
    Task<ParentPushSendResult> SendDiaryAsync(string token, string title, string campus,
        int classId, DateOnly date, int studentId, int familyDbId, CancellationToken cancellationToken);
}
