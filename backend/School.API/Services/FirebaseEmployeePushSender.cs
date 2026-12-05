using FirebaseAdmin;
using FirebaseAdmin.Messaging;
using Google.Apis.Auth.OAuth2;
using Microsoft.Extensions.Options;
using School.Application.Common;
using School.Application.Interfaces;
using School.Infrastructure.Entities;

namespace School.API.Services;

public sealed class FirebaseEmployeePushSender(IOptions<EmployeePushOptions> options,
    ILogger<FirebaseEmployeePushSender> logger) : IEmployeePushSender, IDisposable
{
    private readonly object _sync = new();
    private FirebaseApp? _app;
    private FirebaseMessaging Messaging
    {
        get
        {
            lock (_sync)
            {
                var settings = options.Value;
                if (!settings.Enabled || string.IsNullOrWhiteSpace(settings.ProjectId)
                    || string.IsNullOrWhiteSpace(settings.ServiceAccountPath))
                    throw new InvalidOperationException("Employee push Firebase configuration is incomplete.");
                _app ??= FirebaseApp.Create(new AppOptions
                {
                    ProjectId = settings.ProjectId,
                    Credential = CredentialFactory.FromFile<ServiceAccountCredential>(settings.ServiceAccountPath).ToGoogleCredential()
                }, "sbs-employee-push");
                return FirebaseMessaging.GetMessaging(_app);
            }
        }
    }

    public static Message BuildMessage(string fid, string campus, EmployeeNotice notice) => new()
    {
        Fid = fid,
        // Conduct/financial details stay behind employee authentication.
        Notification = new FirebaseAdmin.Messaging.Notification
        {
            Title = notice.Title,
            Body = notice.Type == EmployeePushTypes.Announcement ? notice.Body
                : "An employee update is available. Open the app to view details."
        },
        Data = new Dictionary<string, string>
        {
            ["type"] = notice.Type, ["campus"] = campus, ["notificationId"] = notice.Id.ToString(),
            ["employeeId"] = notice.EmployeeId.ToString(System.Globalization.CultureInfo.InvariantCulture),
            ["link"] = notice.Link
        },
        Android = new AndroidConfig
        {
            Priority = Priority.High, TimeToLive = TimeSpan.FromHours(24),
            Notification = new AndroidNotification
            {
                ChannelId = "sbs_employee_updates", Tag = notice.Id.ToString(), Sound = "default"
            }
        }
    };

    public async Task<EmployeePushSendResult> SendAsync(string fid, string campus, EmployeeNotice notice, CancellationToken ct)
    {
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromSeconds(30));
            await Messaging.SendAsync(BuildMessage(fid, campus, notice), timeout.Token);
            return EmployeePushSendResult.Sent;
        }
        catch (FirebaseMessagingException ex)
        {
            logger.LogWarning("Employee push FCM returned {Code}.", ex.MessagingErrorCode);
            return ex.MessagingErrorCode switch
            {
                MessagingErrorCode.Unregistered => EmployeePushSendResult.InvalidDevice,
                MessagingErrorCode.InvalidArgument => EmployeePushSendResult.Rejected,
                _ => EmployeePushSendResult.Retry
            };
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
        catch (Exception ex)
        {
            // Never log credentials, FIDs, or message bodies.
            logger.LogWarning("Employee push send failed ({ErrorType}).", ex.GetType().Name);
            return EmployeePushSendResult.Retry;
        }
    }

    public void Dispose() { lock (_sync) { _app?.Delete(); } }
}
