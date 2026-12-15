using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Configuration;
using School.API.Controllers;
using School.API.Services;
using School.Application.Common;
using School.Application.DTOs;
using School.Application.Services;
using School.Infrastructure.Data;
using School.Infrastructure.Entities;

// Local-only SQL integration tests. Fixture rows are removed in finally.
var configuration = new ConfigurationBuilder().SetBasePath(Path.Combine(Directory.GetCurrentDirectory(), "School.API"))
    .AddJsonFile("appsettings.json").AddJsonFile("appsettings.Development.json", optional: true).AddEnvironmentVariables().Build();

if (args.Contains("--preflight") || args.Contains("--migrate-campuses"))
{
    const string migration = "20261215094154_AddFeeFollowup";
    var failed = false;
    var selectedCampus = Array.IndexOf(args, "--campus") is var campusIndex && campusIndex >= 0 ? args[campusIndex + 1] : null;
    foreach (var campus in configuration.GetSection("CampusSettings:Campuses").GetChildren().Where(x => !string.IsNullOrWhiteSpace(x.Value)))
    {
        if (selectedCampus != null && !string.Equals(campus.Key, selectedCampus, StringComparison.OrdinalIgnoreCase)) continue;
        try
        {
            await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
                .UseSqlServer(campus.Value, sql => sql.UseSchoolMigrationsHistory(typeof(AppDbContext).Assembly.FullName)).Options);
            var pending = (await db.Database.GetPendingMigrationsAsync()).ToArray();
            Console.WriteLine($"{campus.Key}: pending [{string.Join(", ", pending)}]");
            if (args.Contains("--migrate-campuses"))
            {
                var localServer = new SqlConnectionStringBuilder(campus.Value).DataSource.Split('\\')[0];
                var verifiedLocal = campus.Key == "local" && new[] { ".", "localhost", "127.0.0.1", Environment.MachineName }.Contains(localServer, StringComparer.OrdinalIgnoreCase);
                Assert(pending.All(x => x == migration || verifiedLocal && new[] { "20261205082415_AddSubjectMasterIsActive", "20261205090000_AddEmployeePush" }.Contains(x)), "Refusing to apply unrelated pending migrations.");
                await db.Database.MigrateAsync();
                var users = await db.Users.AsNoTracking().Where(x => x.Username != null && new[] { "admin", "jazib", "sajid" }.Contains(x.Username.Trim().ToLower())).ToListAsync();
                foreach (var account in users)
                    Assert(await db.UserRights.AnyAsync(x => x.UserName == account.Username && x.ModuleCode == "manage_fee_followup" && x.HasAccess == true && x.BranchCode == null), $"Missing fee followup grant for {account.Username}");
                Console.WriteLine($"{campus.Key}: migration applied; {users.Count} matching account grants verified ({string.Join(", ", users.Select(x => x.Username))}).");
            }
        }
        catch (Exception ex) { failed = true; Console.WriteLine($"{campus.Key}: FAILED ({ex.GetType().Name}): {ex.Message.Split('\n')[0]}"); }
    }
    if (failed) Environment.ExitCode = 1;
    return;
}
var cs = configuration["CampusSettings:Campuses:local"] ?? throw new Exception("No local campus configured.");
var server = new SqlConnectionStringBuilder(cs).DataSource.Split('\\')[0];
Assert(new[] { ".", "localhost", "127.0.0.1", Environment.MachineName }.Contains(server, StringComparer.OrdinalIgnoreCase), "Checks require local SQL Server.");
var interceptor = new FailAfterSaveInterceptor();
await using var context = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlServer(cs).AddInterceptors(interceptor).Options);
var service = new FeeFollowupService(context);
const int studentId = 2147482901;
const int siblingId = 2147482902;
Assert(!await context.Students.AnyAsync(x => x.Reg_Id == studentId || x.Reg_Id == siblingId), "Fixture IDs already exist.");
var user = new User { Username = "fee-followup-check-" + Guid.NewGuid().ToString("N"), Password = Guid.NewGuid().ToString("N"), IsActive = true };
const int familyCode = 2147482901;
Assert(!await context.StudentFamilyDetails.AnyAsync(x => x.FamilyID == familyCode), "Fixture family code already exists.");
var family = new StudentFamilyDetail { FamilyID = familyCode, FatherName = user.Username, IsActive = true };
try
{
    context.Users.Add(user);
    context.StudentFamilyDetails.Add(family);
    await context.SaveChangesAsync();
    context.Students.AddRange(
        new Student { Reg_Id = studentId, FullName = "Fee followup fixture", Family_Code = familyCode, IsActive = true },
        new Student { Reg_Id = siblingId, FullName = "Fee followup sibling", Family_Code = familyCode, IsActive = true });
    context.FeeAndFundCollections.AddRange(
        new FeeAndFundCollection { StudentID = studentId, FundTypeID = 1, Month = PakistanTime.Today.Month, Year = PakistanTime.Today.Year, Payment = 5000, Recieved = 1000, Discount = 200, Type = user.Username },
        new FeeAndFundCollection { StudentID = studentId, FundTypeID = 2, Payment = 300, Type = user.Username },
        new FeeAndFundCollection { StudentID = studentId, FundTypeID = 1, Payment = 900, VoidAmount = 900, Type = user.Username });
    await context.SaveChangesAsync();
    var stream = new CampusChatStream();
    using var subscription = new CancellationTokenSource();
    var events = stream.Subscribe("local", user.ID, subscription.Token);
    var controller = new FeeFollowupController(service, context, stream, new TenantContext { Campus = "local" });
    void SetClaims(params Claim[] extra) => controller.ControllerContext = new ControllerContext
    {
        HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(new ClaimsIdentity(new[] { new Claim("FamilyDbId", user.ID.ToString()), new Claim("Campus", "local") }.Concat(extra), "test")) }
    };
    SetClaims();
    Assert(await controller.List(default) is ForbidResult, "Permission must be enforced.");
    Assert(await controller.History(familyCode, null, default) is ForbidResult, "History must require permission.");
    Assert(await controller.Save(new(), default) is ForbidResult, "Writes must require permission.");
    context.UserRights.Add(new UserRight { UserName = user.Username, ModuleCode = "manage_fee_followup", HasAccess = true });
    await context.SaveChangesAsync();
    foreach (var claim in new[] { new Claim("FamilyID", "123"), new Claim("App", "Academics"), new Claim("AuthSource", "employee") })
    {
        SetClaims(claim);
        Assert(await controller.List(default) is ForbidResult or UnauthorizedResult, "Non-campus token was accepted.");
    }
    SetClaims();
    Assert(await controller.List(default) is OkObjectResult, "A permitted campus user must have access.");
    var rows = await service.ListAsync(default);
    var row = rows.Single(x => x.StudentId == studentId);
    Assert(row.FamilyId == familyCode && row.TuitionBalance == 3800 && row.FundsBalance == 300, "Ledger balances must exclude voids and include discounts.");
    var oldPeriod = PakistanTime.Today.AddMonths(-1);
    context.FeeAndFundCollections.Add(new FeeAndFundCollection { StudentID = studentId, FundTypeID = 1, Month = oldPeriod.Month, Year = oldPeriod.Year, Payment = 1500, Type = user.Username });
    await context.SaveChangesAsync();
    var monthly = (await service.ListAsync(default, PakistanTime.Today.Month, PakistanTime.Today.Year, false)).Single(x => x.StudentId == studentId);
    Assert(monthly.TuitionBalance == 3800 && monthly.FundsBalance == 300, "Monthly tuition must exclude older charges while funds stay all-time.");
    var previous = (await service.ListAsync(default, oldPeriod.Month, oldPeriod.Year, false)).Single(x => x.StudentId == studentId);
    Assert(previous.TuitionBalance == 1500, "Tuition must use the selected billing month/year.");
    var lifetime = (await service.ListAsync(default, allTime: true)).Single(x => x.StudentId == studentId);
    Assert(lifetime.TuitionBalance == 5300 && lifetime.FundsBalance == 300, "All-time tuition must include both billing periods without mixing funds.");
    Assert(await controller.List(default, 13, 2026, false) is BadRequestObjectResult, "Invalid months must be rejected.");
    var feeReports = new FeeReportService(context, new SystemAccountResolver(context));
    var smartReports = new SmartFeeReportService(context, feeReports);
    var reportParameters = new Dictionary<string, object?> { ["month"] = PakistanTime.Today.Month, ["year"] = PakistanTime.Today.Year, ["fundTypeId"] = 2 };
    var noContactReport = await smartReports.RunAsync("tuition-defaulters", reportParameters);
    Assert(noContactReport.Rows.Single(x => Convert.ToInt32(x["studentId"]) == studentId)["feeFollowup"] == null,
        "A student without either contact scope must have an empty report followup.");
    SaveFeeFollowupDto Request(bool student = false) => new()
    {
        RequestId = Guid.NewGuid(), FamilyId = student ? null : familyCode, StudentId = student ? studentId : null,
        ContactDate = PakistanTime.Today, Outcome = "Payment promised", Notes = "Parent promised payment", CommitmentDate = PakistanTime.Tomorrow, CommittedAmount = 2500,
    };
    async Task Reject(SaveFeeFollowupDto request)
    {
        try { await service.SaveAsync(user.ID, request, default); }
        catch (ArgumentException) { return; }
        throw new Exception("Invalid request accepted.");
    }
    var invalid = Request(); invalid.StudentId = studentId; await Reject(invalid);
    invalid = Request(); invalid.ContactDate = PakistanTime.Tomorrow; await Reject(invalid);
    invalid = Request(); invalid.CommitmentDate = PakistanTime.Yesterday; await Reject(invalid);
    invalid = Request(); invalid.CommitmentDate = null; await Reject(invalid);
    invalid = Request(); invalid.CommittedAmount = -1; await Reject(invalid);
    invalid = Request(); invalid.Notes = "  "; await Reject(invalid);
    invalid = Request(); invalid.Outcome = "Unknown"; await Reject(invalid);
    invalid = Request(); invalid.Outcome = "Resolved"; await Reject(invalid);

    var firstRequest = Request();
    var firstResponse = await controller.Save(firstRequest, default) as OkObjectResult ?? throw new Exception("Controller save failed.");
    var first = ((ApiResponse<FeeFollowupDto>)firstResponse.Value!).Data!;
    var notified = false;
    while (events.TryRead(out var evt))
        if (evt.Type == "reminder-updated" && evt.Data is UserReminderDto dto && dto.Id == first.ReminderId)
            notified = dto.Status == "Pending" && dto.RemindAtUtc?.Kind == DateTimeKind.Utc;
    Assert(notified, "New commitment must publish a reminder update with UTC timestamps.");
    var reminder = await context.UserReminders.AsNoTracking().SingleAsync(x => x.Id == first.ReminderId);
    Assert(reminder.OwnerUserId == user.ID && reminder.Status == "Pending" && reminder.RemindAtUtc == PakistanTime.ToUtc(PakistanTime.Tomorrow.ToDateTime(new TimeOnly(9, 0))), "Commitment must create a 9 AM PKT reminder for the author.");
    var retried = await service.SaveAsync(user.ID, firstRequest, default);
    Assert(retried.Id == first.Id && await context.FeeFollowups.CountAsync(x => x.RequestId == firstRequest.RequestId) == 1, "Retry must not duplicate the contact/reminder.");
    firstRequest.Notes = "Changed payload"; await Reject(firstRequest);
    invalid = Request(); invalid.ContactDate = PakistanTime.Yesterday; await Reject(invalid);
    var studentContact = await service.SaveAsync(user.ID, Request(true), default);
    var secondResponse = await controller.Save(Request(), default) as OkObjectResult ?? throw new Exception("Replacement controller save failed.");
    var second = ((ApiResponse<FeeFollowupDto>)secondResponse.Value!).Data!;
    notified = false;
    while (events.TryRead(out var evt))
        if (evt.Type == "reminder-updated" && evt.Data is UserReminderDto dto && dto.Id == first.ReminderId)
            notified = dto.Status == "Done";
    Assert(notified, "Superseded reminder must publish completion to its owner's live session.");
    context.ChangeTracker.Clear();
    Assert((await context.UserReminders.SingleAsync(x => x.Id == first.ReminderId)).Status == "Done", "New family contact must complete earlier family reminder.");
    Assert((await context.UserReminders.SingleAsync(x => x.Id == studentContact.ReminderId)).Status == "Pending", "Family contact must preserve independent student commitment.");
    rows = await service.ListAsync(default);
    Assert(rows.Single(x => x.StudentId == siblingId).LastFamilyFollowup?.Id == second.Id && rows.Single(x => x.StudentId == siblingId).LastStudentFollowup == null, "Family contacts must apply to siblings; student contacts must stay scoped.");
    Assert(rows.Single(x => x.StudentId == studentId).LastStudentFollowup?.Id == studentContact.Id, "Student contact must remain visible.");
    Assert((await service.HistoryAsync(familyCode, null, default)).Count == 3, "Family history must include student contacts without duplicates.");
    context.FeeAndFundCollections.AddRange(
        new FeeAndFundCollection { StudentID = siblingId, FundTypeID = 1, Month = PakistanTime.Today.Month, Year = PakistanTime.Today.Year, Payment = 1500, Type = user.Username },
        new FeeAndFundCollection { StudentID = siblingId, FundTypeID = 2, Payment = 300, Type = user.Username });
    await context.SaveChangesAsync();
    foreach (var reportId in new[] { "tuition-defaulters", "fund-defaulters", "overall-receivable", "overall-receivable-class-wise" })
    {
        var report = await smartReports.RunAsync(reportId, reportParameters);
        Assert(report.Columns.Any(x => x.Key == "feeFollowup" && x.Format == "text"), "Report must expose followup column metadata.");
        var studentText = (string)report.Rows.Single(x => Convert.ToInt32(x["studentId"]) == studentId)["feeFollowup"]!;
        var siblingText = (string)report.Rows.Single(x => Convert.ToInt32(x["studentId"]) == siblingId)["feeFollowup"]!;
        Assert(studentText.StartsWith("Student ·") && siblingText.StartsWith("Family ·"),
            "Student followup must override even a newer family entry; sibling must fall back to family.");
        Assert(studentText.Contains("Committed:") && studentText.Contains("Rs 2,500.00"), "Report must include commitment details.");
        if (reportId == "tuition-defaulters")
            Assert(Convert.ToDecimal(report.Rows.Single(x => Convert.ToInt32(x["studentId"]) == studentId)["outstandingAmount"]) == 3800,
                "Adding followup metadata must not change report balances.");
    }

    interceptor.RejectNextSave = true;
    var failed = Request();
    try { await service.SaveAsync(user.ID, failed, default); throw new Exception("Expected injected failure."); }
    catch (InvalidOperationException ex) when (ex.Message == "Injected failure after database save") { }
    context.ChangeTracker.Clear();
    Assert(!await context.FeeFollowups.AnyAsync(x => x.RequestId == failed.RequestId), "Failed transaction left a contact behind.");
    Assert((await context.UserReminders.AsNoTracking().SingleAsync(x => x.Id == second.ReminderId)).Status == "Pending", "Rollback must restore superseded reminder.");
    Assert(await context.UserReminders.CountAsync(x => x.CreatedByUserId == user.ID) == 3, "Rollback left an orphan reminder.");
    var resolved = Request(true); resolved.Outcome = "Resolved"; resolved.CommitmentDate = null; resolved.CommittedAmount = null;
    var resolvedEntry = await service.SaveAsync(user.ID, resolved, default);
    Assert(resolvedEntry.ReminderId == null && (await context.UserReminders.AsNoTracking().SingleAsync(x => x.Id == studentContact.ReminderId)).Status == "Done", "Resolution must close its scope without a new reminder.");
    var latestReport = await smartReports.RunAsync("tuition-defaulters", reportParameters);
    Assert(((string)latestReport.Rows.Single(x => Convert.ToInt32(x["studentId"]) == studentId)["feeFollowup"]!).Contains("Resolved"),
        "Reports must use the latest student contact, including resolution.");
    await context.Users.Where(x => x.ID == user.ID).ExecuteUpdateAsync(x => x.SetProperty(u => u.IsActive, false));
    Assert(await controller.List(default) is ForbidResult, "Inactive users must be denied.");
    Console.WriteLine("PASS: permissions and portal boundaries; family/student scoping and history; balance calculation; validation; PKT reminders and realtime events; idempotency; supersession; resolution; atomic rollback.");
}
finally
{
    interceptor.RejectNextSave = false;
    context.ChangeTracker.Clear();
    await using var tx = await context.Database.BeginTransactionAsync();
    await context.FeeFollowups.Where(x => x.CreatedByUserId == user.ID).ExecuteDeleteAsync();
    await context.UserReminders.Where(x => x.CreatedByUserId == user.ID).ExecuteDeleteAsync();
    await context.FeeAndFundCollections.Where(x => x.Type == user.Username).ExecuteDeleteAsync();
    await context.Students.Where(x => x.Reg_Id == studentId || x.Reg_Id == siblingId).ExecuteDeleteAsync();
    await context.StudentFamilyDetails.Where(x => x.ID == family.ID && x.FatherName == user.Username).ExecuteDeleteAsync();
    await context.UserRights.Where(x => x.UserName == user.Username).ExecuteDeleteAsync();
    await context.Users.Where(x => x.Username == user.Username).ExecuteDeleteAsync();
    await tx.CommitAsync();
    Console.WriteLine("Fixture records removed.");
}

static void Assert(bool condition, string message) { if (!condition) throw new Exception(message); }
sealed class FailAfterSaveInterceptor : SaveChangesInterceptor
{
    public bool RejectNextSave { get; set; }
    public override ValueTask<int> SavedChangesAsync(SaveChangesCompletedEventData eventData, int result, CancellationToken cancellationToken = default)
    {
        if (RejectNextSave) { RejectNextSave = false; throw new InvalidOperationException("Injected failure after database save"); }
        return ValueTask.FromResult(result);
    }
}
