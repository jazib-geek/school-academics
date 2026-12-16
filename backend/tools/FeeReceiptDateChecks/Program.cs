using System.Reflection;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Configuration;
using School.API.Controllers;
using School.Application.Common;
using School.Application.DTOs;
using School.Application.Interfaces;
using School.Application.Services;
using School.Infrastructure.Data;
using School.Infrastructure.Entities;

// Run from backend. Creates and drops its OWN randomly named LOCAL database.
// Never starts the API, runs hosted services, or connects to a hosted campus.
var jsonOptions = new JsonSerializerOptions(JsonSerializerDefaults.Web);
foreach (var input in new[] { "2026-12-16T00:00:00Z", "2026-12-16T00:00:00+05:00", "2026-02-30", "12/16/2026", "", "2026-12-16T00:00:00" })
{
    try { JsonSerializer.Deserialize<ReceiveStudentFeeRequestDto>(JsonSerializer.Serialize(new { date = input }), jsonOptions); throw new Exception("Accepted timestamp/invalid date: " + input); }
    catch (JsonException) { }
}
var decoded = JsonSerializer.Deserialize<ReceiveStudentFeeRequestDto>("{\"date\":\"2026-12-16\"}", jsonOptions)!;
Check(decoded.Date == new DateTime(2026, 12, 16) && decoded.Date.Kind == DateTimeKind.Unspecified,
    "API accepts only a calendar date; timestamp offsets cannot change it");
Check(JsonSerializer.Serialize(decoded, jsonOptions).Contains("\"date\":\"2026-12-16\""), "shared request serializes date without an offset");

foreach (var (utc, day) in new[] {
    ("2026-12-15T18:59:59Z", 15), ("2026-12-15T19:00:00Z", 16),
    ("2026-12-16T03:11:52Z", 16), ("2026-12-16T18:59:59Z", 16), ("2026-12-16T19:00:00Z", 17) })
{
    var instant = DateTimeOffset.Parse(utc);
    var pakistanNow = PakistanTime.FromUtc(instant.UtcDateTime);
    var dayDate = new DateTime(2026, 12, day);
    Check(FeeReceiptDate.Validate(dayDate, pakistanNow, false) == dayDate, "Pakistan calendar boundary " + utc);
    // UTC-8 host still has yesterday at the reported 08:11 PKT incident.
    if (utc.Contains("03:11")) Check(instant.ToOffset(TimeSpan.FromHours(-8)).Day == 15 && pakistanNow.Hour == 8,
        "08:11 PKT is correct even when host-local day is yesterday in UTC-8");
}

var configuration = new ConfigurationBuilder().SetBasePath(Path.Combine(Directory.GetCurrentDirectory(), "School.API"))
    .AddJsonFile("appsettings.json").AddJsonFile("appsettings.Development.json", optional: true).AddEnvironmentVariables().Build();
var connection = new SqlConnectionStringBuilder(configuration["CampusSettings:Campuses:local"] ?? throw new Exception("No local SQL configured."));
Check(new[] { ".", "localhost", "127.0.0.1", Environment.MachineName }.Contains(connection.DataSource.Split('\\')[0], StringComparer.OrdinalIgnoreCase),
    "test database server is verified local");
connection.InitialCatalog = "SchoolFeeDateChecks_" + Guid.NewGuid().ToString("N");
connection.ApplicationName = "Isolated fee receipt date checks";
var interceptor = new RejectReceiptAudit();
var options = new DbContextOptionsBuilder<AppDbContext>().UseSqlServer(connection.ConnectionString).AddInterceptors(interceptor).Options;
await using var db = new AppDbContext(options);
var created = false;
try
{
    Check(!await db.Database.CanConnectAsync(), "random test database does not already exist");
    // Mark ownership before creation so a partial schema failure is cleaned up too.
    created = true;
    await db.Database.EnsureCreatedAsync();
    var clock = new FixedTimeProvider(DateTimeOffset.Parse("2026-12-16T03:11:52Z"));
    var notifications = DispatchProxy.Create<ICampusNotificationService, NotificationSpy>();
    var receiver = new User { Username = "cashier", IsActive = true, Password = "test-only" };
    var students = new[] { new Student { FullName = "Fee date A", Fee = 15000, IsActive = true }, new Student { FullName = "Fee date B", Fee = 15000, IsActive = true } };
    var fund = new FundType { FundTypeName = "Tuition Fee" };
    db.Users.Add(receiver); db.Students.AddRange(students); db.FundTypes.Add(fund);
    db.UserRights.Add(new UserRight { UserName = "cashier", ModuleCode = "submit_fee", HasAccess = true });
    var backdate = new UserRight { UserName = "cashier", ModuleCode = "submit_fee_prevdate", HasAccess = false };
    db.UserRights.Add(backdate);
    await db.SaveChangesAsync();
    db.FeeAndFundCollections.AddRange(students.Select(s => new FeeAndFundCollection {
        StudentID = s.Reg_Id, FundTypeID = fund.ID, Month = 12, Year = 2026, Date = new DateTime(2026, 12, 1), Payment = 15000
    }));
    await db.SaveChangesAsync();
    var service = new StudentService(db, new TenantContext { Campus = "local" }, new ActivityLogService(db), notifications,
        new StudentSecurityDepositService(db, null!, null!), null!, clock);
    ReceiveStudentFeeRequestDto Request(DateTime? date = null, bool manual = false) => new() {
        Date = date ?? new DateTime(2026, 12, 16), ManualRcptNo = manual ? "TEST-MANUAL" : null,
        ConfirmedPakistanToday = "2026-12-16",
        PaymentMode = "Cash", Items = (manual ? students.Take(1) : students).Select(s => new ReceiveStudentFeeItemDto {
            StudentId = s.Reg_Id, FundTypeId = fund.ID, Month = 12, Year = 2026, Amount = 100
        }).ToList()
    };
    async Task<int> PaidCount() => await db.FeeAndFundCollections.CountAsync(x => x.Recieved > 0);
    var controller = new StudentController(null!, service, null!);
    void Claims(params Claim[] extra) => controller.ControllerContext = new ControllerContext {
        HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(new ClaimsIdentity(new[] {
            new Claim("FamilyDbId", receiver.ID.ToString()), new Claim("Campus", "local") }.Concat(extra), "test")) }
    };
    Claims();
    var context = await service.GetFeeReceiveDateContextAsync(receiver.ID);
    Check(context.Today == "2026-12-16" && !context.CanReceivePreviousDate && context.MillisecondsUntilMidnight > 0,
        "cashier gets server Pakistan today and fresh disabled-backdate permission");
    Check(await controller.GetFeeReceiveDateContext() is OkObjectResult, "date context endpoint permits a campus cashier");
    foreach (var restricted in new[] { new Claim("FamilyID", "214"), new Claim("AuthSource", "employee"), new Claim("App", "Academics") })
    {
        Claims(restricted);
        Check(await controller.ReceiveFee(Request()) is ForbidResult && await controller.GetFeeReceiveDateContext() is ForbidResult,
            "non-campus token cannot borrow a cashier user ID: " + restricted.Type);
    }
    Claims();
    var outdatedForm = Request();
    outdatedForm.ConfirmedPakistanToday = null;
    Check(await controller.ReceiveFee(outdatedForm) is ConflictObjectResult && await PaidCount() == 0,
        "cached older web forms without verified Pakistan confirmation day must reload before collecting");
    foreach (var invalid in new[] { default(DateTime), new DateTime(2026, 12, 15), new DateTime(2026, 12, 17), new DateTime(2026, 12, 16, 8, 11, 0) })
    {
        Check(await controller.ReceiveFee(Request(invalid)) is ConflictObjectResult && await PaidCount() == 0,
            "invalid/stale date is rejected before any collection is saved: " + invalid.ToString("s"));
    }
    var result = await service.ReceiveFeeAsync(Request(), receiver.ID);
    var stored = await db.FeeAndFundCollections.AsNoTracking().Where(x => x.TransactionID == result.TransactionId && x.Recieved > 0).ToListAsync();
    Check(result.Receipts.Count == 2 && result.Date == decoded.Date && result.Receipts.All(r => r.Date == decoded.Date && r.Time == "8:11 AM") &&
        stored.Count == 2 && stored.All(r => r.Date == decoded.Date && r.Time == "8:11 AM") && stored.Sum(r => r.Recieved) == 200,
        "reported GT scenario saves/returns both family receipts on 16 Dec at 08:11 PKT with exact amounts");
    var logs = await db.ActivityLogs.AsNoTracking().Where(x => x.ActivityType == ActivityLogTypes.FeeReceiptReceive).ToListAsync();
    Check(logs.Count == 2 && logs.All(l => l.DetailsJson!.Contains("\"submittedDate\":\"2026-12-16\"") && l.DetailsJson.Contains("\"savedDate\":\"2026-12-16\"")),
        "creation audit records submitted/saved calendar dates and cashier");
    Check(((NotificationSpy)(object)notifications).Sent.Single().Link.Contains("date=2026-12-16"), "notification transaction link matches stored receipt date");

    backdate.HasAccess = true; await db.SaveChangesAsync();
    Check((await service.GetFeeReceiveDateContextAsync(receiver.ID)).CanReceivePreviousDate, "new backdating grant is read without relogin");
    var manual = await service.ReceiveFeeAsync(Request(new DateTime(2026, 12, 15), true), receiver.ID);
    Check(manual.Date == new DateTime(2026, 12, 15) && manual.Receipts.Single().ManualRcptNo == "TEST-MANUAL",
        "authorized manual receipt preserves explicitly chosen past calendar date");
    var expiredConfirmation = Request(new DateTime(2026, 12, 15), true);
    expiredConfirmation.ConfirmedPakistanToday = "2026-12-15";
    Check(await controller.ReceiveFee(expiredConfirmation) is ConflictObjectResult,
        "even authorized backdating requires reconfirmation if Pakistan day changed after the final date lookup");
    backdate.HasAccess = false; await db.SaveChangesAsync();
    Check(await controller.ReceiveFee(Request(new DateTime(2026, 12, 15))) is ConflictObjectResult,
        "revoked grant blocks stale browser permission on the next POST");

    var confirmedBeforeMidnight = Request();
    clock.Utc = DateTimeOffset.Parse("2026-12-16T18:59:59Z");
    Check((await service.GetFeeReceiveDateContextAsync(receiver.ID)).MillisecondsUntilMidnight == 1000, "API schedules refresh at Pakistan midnight");
    clock.Utc = DateTimeOffset.Parse("2026-12-16T19:00:00Z");
    var count = await PaidCount();
    Check(await controller.ReceiveFee(confirmedBeforeMidnight) is ConflictObjectResult && await PaidCount() == count,
        "midnight between confirmation and POST rejects yesterday without saving or silently changing date");
    clock.Utc = DateTimeOffset.Parse("2026-12-16T03:11:52Z");
    var sequenceBeforeMidnight = (await db.FeeReceiptSequences.AsNoTracking().SingleAsync()).LastIssuedRcptId;
    clock.NextUtc = DateTimeOffset.Parse("2026-12-16T19:00:00Z");
    try { await service.ReceiveFeeAsync(Request(), receiver.ID); throw new Exception("Expected midnight rejection during transaction"); }
    catch (FeeReceiptDateException) { }
    db.ChangeTracker.Clear();
    Check(await PaidCount() == count && (await db.FeeReceiptSequences.AsNoTracking().SingleAsync()).LastIssuedRcptId == sequenceBeforeMidnight,
        "midnight during balance/receipt allocation rolls back without saving or consuming receipt numbers");
    clock.Utc = DateTimeOffset.Parse("2026-12-16T03:11:52Z");
    interceptor.Reject = true;
    try { await service.ReceiveFeeAsync(Request(), receiver.ID); throw new Exception("Expected injected failure"); }
    catch (InvalidOperationException ex) when (ex.Message == "Injected receipt audit failure") { }
    db.ChangeTracker.Clear();
    Check(await PaidCount() == count && await db.ActivityLogs.CountAsync() == 3, "audit failure rolls receipt rows back atomically");
    await db.UserRights.Where(x => x.ModuleCode == "submit_fee").ExecuteUpdateAsync(x => x.SetProperty(r => r.HasAccess, false));
    Check(await controller.ReceiveFee(Request()) is ForbidResult && await controller.GetFeeReceiveDateContext() is ForbidResult,
        "revoked receiving grant immediately blocks POST and date context despite cached browser permissions");
    await db.UserRights.Where(x => x.ModuleCode == "submit_fee").ExecuteUpdateAsync(x => x.SetProperty(r => r.HasAccess, true));
    await db.Users.Where(x => x.ID == receiver.ID).ExecuteUpdateAsync(x => x.SetProperty(u => u.IsActive, false));
    Check(await controller.ReceiveFee(Request()) is ForbidResult, "inactive cashier is rejected even with cached browser rights");
    await db.Users.Where(x => x.ID == receiver.ID).ExecuteUpdateAsync(x => x.SetProperty(u => u.IsActive, true).SetProperty(u => u.IsSuperAdmin, true));
    await db.UserRights.ExecuteDeleteAsync();
    Check((await service.GetFeeReceiveDateContextAsync(receiver.ID)).CanReceivePreviousDate, "active superadmin retains backdating access");
    Console.WriteLine("PASS: all fee receipt date checks completed; production was never contacted.");
}
finally
{
    if (created)
    {
        SqlConnection.ClearAllPools();
        await db.Database.EnsureDeletedAsync();
        Console.WriteLine("Removed task-owned local test database " + connection.InitialCatalog);
    }
}

static void Check(bool ok, string message) { if (!ok) throw new Exception(message); Console.WriteLine("PASS: " + message); }
sealed class FixedTimeProvider(DateTimeOffset utc) : TimeProvider
{
    public DateTimeOffset Utc { get; set; } = utc;
    public DateTimeOffset? NextUtc { get; set; }
    public override DateTimeOffset GetUtcNow()
    {
        var current = Utc;
        if (NextUtc.HasValue) { Utc = NextUtc.Value; NextUtc = null; }
        return current;
    }
}
sealed class RejectReceiptAudit : SaveChangesInterceptor
{
    public bool Reject { get; set; }
    public override ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData eventData, InterceptionResult<int> result, CancellationToken ct = default)
    {
        if (Reject && eventData.Context!.ChangeTracker.Entries<ActivityLog>().Any(x => x.State == EntityState.Added && x.Entity.ActivityType == ActivityLogTypes.FeeReceiptReceive))
        { Reject = false; throw new InvalidOperationException("Injected receipt audit failure"); }
        return base.SavingChangesAsync(eventData, result, ct);
    }
}
public class NotificationSpy : DispatchProxy
{
    public List<CampusNotificationDto> Sent { get; } = [];
    protected override object? Invoke(MethodInfo? method, object?[]? args)
    {
        if (method?.Name == nameof(ICampusNotificationService.PublishAsync)) { Sent.Add((CampusNotificationDto)args![0]!); return Task.CompletedTask; }
        throw new NotSupportedException(method?.Name);
    }
}
