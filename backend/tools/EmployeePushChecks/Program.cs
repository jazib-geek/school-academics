using System.Reflection;
using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using School.API.Controllers;
using School.API.Services;
using School.API.Middleware;
using School.Application.Common;
using School.Application.DTOs;
using School.Application.Interfaces;
using School.Application.Services;
using School.Infrastructure.Data;
using School.Infrastructure.Entities;
using School.Infrastructure.Repositories;

// Only ephemeral SQLite databases and a fake sender; no configuration,
// credentials, production connections, Firebase calls or external mutations.
var contentRoot = Path.Combine(Path.GetTempPath(), "sbs-path-fixture");
Check(EmployeePushCredentialPath.Resolve("App_Data/sbs-employee-firebase-admin.json", contentRoot)
    == Path.Combine(contentRoot, "App_Data", "sbs-employee-firebase-admin.json"), "relative credential path uses API content root");
var absoluteCredential = Path.Combine(Path.GetTempPath(), "external-key.json");
Check(EmployeePushCredentialPath.Resolve(absoluteCredential, contentRoot) == absoluteCredential,
    "external absolute credential paths remain supported");
Check(EmployeePushCredentialPath.Resolve("", contentRoot) == "", "empty credential path stays invalid");
foreach (var privatePath in new[] { "/App_Data/key.json", "/app_data", "/APP_DATA/nested/key.json" })
{
    var privateRequest = new DefaultHttpContext();
    privateRequest.Request.Path = privatePath;
    var forwarded = false;
    await new PrivateAppDataMiddleware(_ => { forwarded = true; return Task.CompletedTask; }).InvokeAsync(privateRequest);
    Check(!forwarded && privateRequest.Response.StatusCode == 404, "private folder request blocked: " + privatePath);
}
var publicRequest = new DefaultHttpContext();
publicRequest.Request.Path = "/api/employee/push/register";
var apiForwarded = false;
await new PrivateAppDataMiddleware(_ => { apiForwarded = true; return Task.CompletedTask; }).InvokeAsync(publicRequest);
Check(apiForwarded, "employee API routes pass the private-folder guard");
var ct = CancellationToken.None;
await using var connection = new SqliteConnection("Data Source=:memory:");
await connection.OpenAsync();
var sqlOptions = new DbContextOptionsBuilder<AppDbContext>().UseSqlite(connection).Options;
await using var db = new AppDbContext(sqlOptions);
await db.Database.ExecuteSqlRawAsync("""
    CREATE TABLE tblEmployee (ID INTEGER PRIMARY KEY, EmployeeName TEXT, IsActive INTEGER);
    INSERT INTO tblEmployee VALUES (1,'Teacher One',1),(2,'Teacher Two',1),(3,'Inactive',0);
    CREATE TABLE EmployeePushDevice (Id TEXT PRIMARY KEY, InstallationId TEXT UNIQUE, Fid TEXT, FidHash TEXT UNIQUE,
      Campus TEXT, EmployeeId INTEGER, RegistrationVersion TEXT, IsActive INTEGER, UpdatedAtUtc TEXT);
    CREATE TABLE EmployeeNotice (Id TEXT PRIMARY KEY, EmployeeId INTEGER, EventKey TEXT UNIQUE, Type TEXT,
      Title TEXT, Body TEXT, Link TEXT, CreatedAtUtc TEXT, ReadAtUtc TEXT);
    CREATE TABLE EmployeeAnnouncement (Id TEXT PRIMARY KEY, Title TEXT, Message TEXT, EmployeeId INTEGER,
      SenderUserId INTEGER, SenderName TEXT, RecipientCount INTEGER, QueuedDeviceCount INTEGER, CreatedAtUtc TEXT);
    CREATE TABLE EmployeePushDelivery (Id INTEGER PRIMARY KEY AUTOINCREMENT, NoticeId TEXT, DeviceId TEXT,
      RegistrationVersion TEXT, Attempts INTEGER, NextAttemptUtc TEXT, CompletedAtUtc TEXT,
      LeaseUntilUtc TEXT, LeaseId TEXT, Outcome TEXT, UNIQUE(NoticeId, DeviceId));
    """);
var registry = new EmployeePushRegistry(() => new AppDbContext(sqlOptions));
var options = Options.Create(new EmployeePushOptions { Enabled = true });
var tenant = new TenantContext { Campus = "dc" };
var push = new EmployeePushService(db, tenant, registry, options);
var announcements = new EmployeeAnnouncementService(db, push);
var install = Guid.NewGuid();
const string fid = "c-test-device-installation";
await registry.RegisterAsync("dc", 1, install, fid, ct);
var first = await db.Set<EmployeePushDevice>().AsNoTracking().SingleAsync();
await registry.RegisterAsync("dc", 1, install, fid, ct);
Check(await db.Set<EmployeePushDevice>().CountAsync() == 1
    && (await db.Set<EmployeePushDevice>().AsNoTracking().SingleAsync()).RegistrationVersion == first.RegistrationVersion,
    "repeated registration preserves ownership/version");

var request = new EmployeeAnnouncementRequest(Guid.NewGuid(), "Staff meeting", "Meet at 2 PM.", "all", null);
var publication = await announcements.PublishAsync(request, 10, "Admin", ct);
Check(publication.RecipientCount == 2 && publication.QueuedDeviceCount == 1, "all audience includes active employees only; devices are optional");
Check(await db.Set<EmployeeNotice>().CountAsync() == 2, "announcement creates an inbox entry for each recipient");
await announcements.PublishAsync(request, 10, "Admin", ct);
Check(await db.Set<EmployeeNotice>().CountAsync() == 2 && await db.Set<EmployeePushDelivery>().CountAsync() == 1,
    "publication retry is idempotent");
await Throws<InvalidOperationException>(() => announcements.PublishAsync(request with { Message = "Changed" }, 10, "Admin", ct), "reused request cannot change published content");
await Throws<ArgumentException>(() => announcements.PublishAsync(request with { Id = Guid.NewGuid(), Audience = "employee", EmployeeId = 3 }, 10, "Admin", ct), "inactive single audience rejected");
await Throws<ArgumentException>(() => announcements.PublishAsync(request with { Id = Guid.NewGuid(), EmployeeId = 1 }, 10, "Admin", ct), "ambiguous all/single audience rejected");
var single = await announcements.PublishAsync(request with { Id = Guid.NewGuid(), Audience = "employee", EmployeeId = 2 }, 10, "Admin", ct);
Check(single.RecipientCount == 1 && single.QueuedDeviceCount == 0, "single audience targets exactly one employee");

var sender = new FakeSender();
var dispatcher = new EmployeePushDispatcher(db, registry, sender);
await dispatcher.DispatchAsync("dc", ct);
Check(sender.Sent.Count == 1 && sender.Sent[0].EmployeeId == 1, "dispatcher sends only to the selected owner");
await dispatcher.DispatchAsync("dc", ct);
Check(sender.Sent.Count == 1, "completed deliveries do not resend");
await push.QueueAsync(1, EmployeePushTypes.TeacherConduct, "Conduct", "Private detail", "/employee/my-conduct", ct);
await db.SaveChangesAsync(ct);
await registry.RegisterAsync("mt", 2, install, fid, ct);
await dispatcher.DispatchAsync("dc", ct);
Check(sender.Sent.Count == 1, "switching campus invalidates queued old-campus delivery");
Check(await registry.ResolveAsync(first.Id, first.RegistrationVersion, "dc", 1, ct) == null, "old account/version cannot resolve a device");
await registry.UnregisterAsync("dc", 1, install, ct);
Check((await registry.ForEmployeesAsync("mt", [2], ct)).Count == 1, "old account logout cannot unregister the new owner");
await registry.RegisterAsync("dc", 1, install, fid, ct);

await push.QueueAsync(1, EmployeePushTypes.BiometricLate, "Late", "Late detail", "/employee/my-attendance", ct, "same-punch");
await db.SaveChangesAsync(ct);
await push.QueueAsync(1, EmployeePushTypes.BiometricLate, "Late", "Late detail", "/employee/my-attendance", ct, "same-punch");
await db.SaveChangesAsync(ct);
Check(await db.Set<EmployeeNotice>().CountAsync(n => n.Type == EmployeePushTypes.BiometricLate) == 1, "biometric event key suppresses duplicate queueing");
sender.Result = EmployeePushSendResult.Retry;
await dispatcher.DispatchAsync("dc", ct);
var retry = await db.Set<EmployeePushDelivery>().AsNoTracking().SingleAsync(d => d.CompletedAtUtc == null);
Check(retry.Attempts == 1 && retry.NextAttemptUtc > DateTime.UtcNow && retry.LeaseId == null, "transient failure backs off and releases its lease");
await dispatcher.DispatchAsync("dc", ct);
Check(sender.Sent.Count == 2, "backoff prevents immediate resend");
await db.Set<EmployeePushDelivery>().Where(d => d.Id == retry.Id).ExecuteUpdateAsync(s => s.SetProperty(d => d.NextAttemptUtc, DateTime.UtcNow.AddSeconds(-1)));
sender.Result = EmployeePushSendResult.InvalidDevice;
await dispatcher.DispatchAsync("dc", ct);
Check((await registry.ForEmployeesAsync("dc", [1], ct)).Count == 0, "unregistered Firebase device is deactivated");

await registry.RegisterAsync("dc", 1, install, fid, ct);
await push.QueueAsync(1, EmployeePushTypes.AttendanceCorrected, "Corrected", "Detail", "/employee/my-attendance", ct);
await db.SaveChangesAsync(ct);
var queued = await db.Set<EmployeePushDelivery>().AsNoTracking().SingleAsync(d => d.CompletedAtUtc == null);
await db.Set<EmployeePushDelivery>().Where(d => d.Id == queued.Id).ExecuteUpdateAsync(s => s.SetProperty(d => d.LeaseUntilUtc, DateTime.UtcNow.AddMinutes(2)));
sender.Result = EmployeePushSendResult.Sent;
var sentBefore = sender.Sent.Count;
await dispatcher.DispatchAsync("dc", ct);
Check(sender.Sent.Count == sentBefore, "another worker's live lease prevents sending");
await db.Set<EmployeePushDelivery>().Where(d => d.Id == queued.Id).ExecuteUpdateAsync(s => s.SetProperty(d => d.LeaseUntilUtc, DateTime.UtcNow.AddSeconds(-1)));
await dispatcher.DispatchAsync("dc", ct);
Check(sender.Sent.Count == sentBefore + 1, "expired worker lease is recovered");

// A failing announcement insert must also roll back its inbox and deliveries.
await db.Database.ExecuteSqlRawAsync("CREATE TRIGGER FailPublication BEFORE INSERT ON EmployeeAnnouncement WHEN NEW.Title = 'fail' BEGIN SELECT RAISE(ABORT, 'fixture failure'); END;");
var noticeCount = await db.Set<EmployeeNotice>().CountAsync();
await Throws<DbUpdateException>(() => announcements.PublishAsync(request with { Id = Guid.NewGuid(), Title = "fail" }, 10, "Admin", ct), "publication write failure surfaces");
db.ChangeTracker.Clear();
Check(await db.Set<EmployeeNotice>().CountAsync() == noticeCount, "failed publication atomically rolls back recipients and delivery queue");

var controller = new EmployeePushController(db, tenant, registry, options)
{ ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() } };
controller.HttpContext.User = Principal("dc", 1, source: null, family: "101");
Check(await controller.Register(new(install, fid), ct) is ForbidResult, "parent token cannot register employee push");
controller.HttpContext.User = Principal("dc", 1, AuthSourceClaims.Employee);
Check(await controller.Register(new(install, fid), ct) is OkObjectResult, "employee token registers its own device");
controller.HttpContext.User = Principal("mt", 1, AuthSourceClaims.Employee);
Check(await controller.Recent(ct: ct) is ForbidResult, "JWT campus must match the tenant");
controller.HttpContext.User = Principal("dc", 2, AuthSourceClaims.Employee);
var otherNotice = await db.Set<EmployeeNotice>().FirstAsync(n => n.EmployeeId == 1);
Check(await controller.Read(otherNotice.Id, ct) is NotFoundResult, "employee cannot mark another employee's notice read");
Check(await controller.GetNotice(otherNotice.Id, ct) is NotFoundResult, "employee cannot open another employee's notice");
controller.HttpContext.User = Principal("dc", 1, AuthSourceClaims.Employee);
Check(await controller.GetNotice(otherNotice.Id, ct) is OkObjectResult, "notification tap can retrieve an older owned notice directly");
controller.HttpContext.User = Principal("dc", 3, AuthSourceClaims.Employee);
Check(await controller.Register(new(Guid.NewGuid(), fid), ct) is ForbidResult, "inactive employee rejected");
var message = FirebaseEmployeePushSender.BuildMessage(fid, "dc", otherNotice);
Check(message.Fid == fid && message.Android.Notification.ChannelId == "sbs_employee_updates",
    "FCM uses FID targeting and the employee Android channel");
var privateNotice = new EmployeeNotice { EmployeeId = 1, Type = EmployeePushTypes.TeacherConduct, Title = "Conduct", Body = "private employee detail" };
Check(!FirebaseEmployeePushSender.BuildMessage(fid, "dc", privateNotice).Notification.Body.Contains("private"), "sensitive detail stays out of lock-screen body");
await Throws<ArgumentException>(() => push.QueueAsync(1, "proforma_approved", "excluded", "excluded", "", ct), "excluded coordinator event cannot enter employee push pipeline");

// Exercise the real four business-event services using a reduced SQLite model.
await using var domainConnection = new SqliteConnection("Data Source=:memory:");
await domainConnection.OpenAsync();
await using var domain = new DomainDb(new DbContextOptionsBuilder<AppDbContext>().UseSqlite(domainConnection).Options);
await domain.Database.EnsureCreatedAsync();
var domainPush = new EmployeePushService(domain, tenant, registry, options);
var day = PakistanTime.Now.Date;
var designation = new Designation { ID = 1, MustCheckinTime = day.AddMinutes(1), LeavingTime = day.AddHours(23), MustCheckinMinutesDifference = 0 };
domain.Add(designation);
domain.Add(new User { ID = 10, Username = "FixtureAdmin", IsActive = true, IsSuperAdmin = true });
domain.Add(new Employee { ID = 1, EmployeeName = "Teacher", IsActive = true, Thumb_ID = "001", DesignationID = 1, Salary = 30000 });
await domain.SaveChangesAsync();
var attendance = new EmployeeAttendanceService(Stub<IEmployeeAttendanceRepository>(), domain, tenant,
    Stub<IEmployeeAttendanceLiveUpdateSink>(), Stub<ICampusNotificationService>(), Stub<IActivityLogService>(), domainPush);
await attendance.MarkBiometricAttendanceAsync(new BiometricMarkAttendanceRequestDto { EmployeeCode = "001" }, ct);
Check(await domain.Set<EmployeeNotice>().CountAsync(n => n.Type == EmployeePushTypes.BiometricLate) == 1, "real late biometric check-in queues an employee notice");
await Throws<InvalidOperationException>(() => attendance.MarkBiometricAttendanceAsync(new BiometricMarkAttendanceRequestDto { EmployeeCode = "001" }, ct), "repeated scan rejected without another notification");
var row = await domain.EmployeeAttendances.SingleAsync();
await attendance.EditAttendanceAsync(row.ID, new EditEmployeeAttendanceRequestDto { CheckInTime = "07:00", CheckOutTime = "14:00" }, 10, ct);
Check(await domain.Set<EmployeeNotice>().CountAsync(n => n.Type == EmployeePushTypes.AttendanceCorrected) == 1, "manual attendance correction queues an employee notice");
var conduct = new TeacherConductService(domain, Stub<ICampusNotificationService>(), domainPush);
var noteRequest = new TeacherConductNoteUpsertDto { SubjectEmployeeId = 1, ConductTypeId = 1, NoteDate = DateOnly.FromDateTime(day), Remarks = "A note" };
await conduct.UpsertNoteAsync(noteRequest, null, "Campus", ct);
await conduct.UpsertNoteAsync(noteRequest, null, "Campus", ct);
Check(await domain.Set<EmployeeNotice>().CountAsync(n => n.Type == EmployeePushTypes.TeacherConduct) == 1, "teacher conduct records notify once; unchanged resave does not");
var salary = new EmployeeSalaryComponentService(domain, Stub<IEmployeeSalaryService>(), Stub<IActivityLogService>(), domainPush);
var adjustment = new UpsertEmployeeSalaryComponentDto { EmployeeId = 1, Month = day.Month, Year = day.Year, ComponentType = SalaryComponentTypes.Loan, Amount = 500 };
await salary.UpsertAsync(adjustment, cancellationToken: ct);
await salary.UpsertAsync(adjustment, cancellationToken: ct);
await salary.UpsertAsync(new UpsertEmployeeSalaryComponentDto { EmployeeId = 1, Month = day.Month, Year = day.Year, ComponentType = SalaryComponentTypes.SecurityCharges, Amount = 100 }, cancellationToken: ct);
Check(await domain.Set<EmployeeNotice>().CountAsync(n => n.Type == EmployeePushTypes.LoanSecurity) == 2, "loan/security changes notify; unchanged loan resave does not");
var announcementController = new EmployeeAnnouncementsController(domain, tenant,
    new EmployeeAnnouncementService(domain, domainPush), options)
{ ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() } };
announcementController.HttpContext.User = Principal("dc", 1, AuthSourceClaims.Employee);
Check(await announcementController.List(ct) is ForbidResult, "employee token cannot access campus announcement management");
announcementController.HttpContext.User = Principal("dc", 10, null, "101");
Check(await announcementController.List(ct) is ForbidResult, "parent ID collision cannot access campus announcements");
announcementController.HttpContext.User = Principal("dc", 10, null);
Check(await announcementController.Employees(ct) is OkObjectResult, "active superadmin can use the announcement audience picker");
domain.Add(new User { ID = 11, Username = "Unprivileged", IsActive = true });
await domain.SaveChangesAsync(ct);
announcementController.HttpContext.User = Principal("dc", 11, null);
Check(await announcementController.List(ct) is ForbidResult, "campus user needs announcement permission");
domain.Add(new UserRight { UserName = "Unprivileged", ModuleCode = EmployeeAnnouncementsController.Permission, HasAccess = true });
await domain.SaveChangesAsync(ct);
Check(await announcementController.Employees(ct) is OkObjectResult, "explicit announcement permission grants access");
var disabled = new EmployeePushService(domain, tenant, registry, Options.Create(new EmployeePushOptions()));
var noticesBeforeDisabled = await domain.Set<EmployeeNotice>().CountAsync(ct);
await disabled.QueueAsync(1, EmployeePushTypes.BiometricLate, "Disabled", "Test", "", ct);
await domain.SaveChangesAsync(ct);
Check(await domain.Set<EmployeeNotice>().CountAsync(ct) == noticesBeforeDisabled, "disabled business-event pipeline does not enqueue");
var disabledPublication = await new EmployeeAnnouncementService(domain, disabled).PublishAsync(
    new(Guid.NewGuid(), "Stored announcement", "Stored until viewed", "all", null), 10, "Admin", ct);
Check(disabledPublication.RecipientCount == 1 && disabledPublication.QueuedDeviceCount == 0,
    "announcements retain inbox history while phone delivery is disabled");
Console.WriteLine("All employee push checks passed.");

static void Check(bool passed, string name) { if (!passed) throw new Exception(name); Console.WriteLine($"PASS: {name}"); }
static async Task Throws<T>(Func<Task> action, string name) where T : Exception
{ try { await action(); } catch (T) { Check(true, name); return; } throw new Exception(name); }
static ClaimsPrincipal Principal(string campus, int id, string? source, string family = "")
{
    var claims = new List<Claim> { new("Campus", campus), new("FamilyDbId", id.ToString()), new("FamilyID", family) };
    if (source != null) claims.Add(new(AuthSourceClaims.ClaimType, source));
    return new(new ClaimsIdentity(claims, "fixture"));
}
static T Stub<T>() where T : class => DispatchProxy.Create<T, NoOpProxy>();

public class NoOpProxy : DispatchProxy
{
    protected override object? Invoke(MethodInfo? method, object?[]? args) => method!.ReturnType == typeof(Task)
        ? Task.CompletedTask : method.ReturnType == typeof(ValueTask)
        ? ValueTask.CompletedTask : throw new NotSupportedException(method.Name);
}
public class FakeSender : IEmployeePushSender
{
    public List<EmployeeNotice> Sent { get; } = [];
    public EmployeePushSendResult Result { get; set; } = EmployeePushSendResult.Sent;
    public Task<EmployeePushSendResult> SendAsync(string fid, string campus, EmployeeNotice notice, CancellationToken ct)
    { Sent.Add(notice); return Task.FromResult(Result); }
}

public class DomainDb(DbContextOptions<AppDbContext> options) : AppDbContext(options)
{
    protected override void OnModelCreating(ModelBuilder model)
    {
        base.OnModelCreating(model);
        var keep = new HashSet<Type> { typeof(Employee), typeof(Designation), typeof(EmployeeAttendance),
            typeof(TeacherConductType), typeof(TeacherConductTag), typeof(TeacherConductNote), typeof(TeacherConductNoteTag),
            typeof(EmployeeSalaryComponent), typeof(EmployeeSalary), typeof(User), typeof(UserRight), typeof(EmployeeAnnouncement), typeof(EmployeeNotice), typeof(EmployeePushDelivery) };
        foreach (var entity in model.Model.GetEntityTypes().ToArray())
            if (!keep.Contains(entity.ClrType)) model.Ignore(entity.ClrType);
        foreach (var entity in model.Model.GetEntityTypes())
            foreach (var property in entity.GetProperties())
            {
                if (property.GetColumnType()?.Contains("(max)") == true) property.SetColumnType("TEXT");
                property.SetDefaultValueSql(null);
            }
    }
}
