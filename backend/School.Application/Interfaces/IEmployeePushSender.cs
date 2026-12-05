using School.Infrastructure.Entities;

namespace School.Application.Interfaces;

public enum EmployeePushSendResult { Sent, InvalidDevice, Rejected, Retry }

public interface IEmployeePushSender
{
    Task<EmployeePushSendResult> SendAsync(string fid, string campus, EmployeeNotice notice, CancellationToken ct);
}
