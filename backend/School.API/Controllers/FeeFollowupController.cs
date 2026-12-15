using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using School.API.Services;
using School.Application.Common;
using School.Application.DTOs;
using School.Application.Interfaces;
using School.Application.Services;
using School.Infrastructure.Data;

namespace School.API.Controllers;

[ApiController]
[Authorize]
[Route("api/fee-followup")]
public class FeeFollowupController(FeeFollowupService service, AppDbContext context, ICampusChatSink sink, TenantContext tenant) : ControllerBase
{
    [HttpGet]
    public Task<IActionResult> List(CancellationToken ct, [FromQuery] int? month = null, [FromQuery] int? year = null, [FromQuery] bool allTime = false) =>
        Run(_ => service.ListAsync(ct, month ?? PakistanTime.Today.Month, year ?? PakistanTime.Today.Year, allTime), ct);

    [HttpGet("history")]
    public Task<IActionResult> History([FromQuery] int? familyId, [FromQuery] int? studentId, CancellationToken ct) =>
        Run(_ => service.HistoryAsync(familyId, studentId, ct), ct);

    [HttpPost]
    public Task<IActionResult> Save([FromBody] SaveFeeFollowupDto request, CancellationToken ct) =>
        Run(async userId =>
        {
            var saved = await service.SaveAsync(userId, request, ct);
            var changes = await service.GetReminderChangesAsync(userId, ct);
            foreach (var target in changes.SelectMany(x => new[] { x.OwnerUserId, x.CreatedByUserId }).Distinct())
            {
                var targetChanges = target == userId ? changes : await service.GetReminderChangesAsync(target, ct);
                foreach (var reminder in targetChanges.Where(x => x.OwnerUserId == target || x.CreatedByUserId == target))
                    sink.Publish(tenant.Campus, target, new CampusChatEventDto { Type = "reminder-updated", Data = reminder });
            }
            return saved;
        }, ct);

    private async Task<IActionResult> Run<T>(Func<int, Task<T>> action, CancellationToken ct)
    {
        if (!CampusUserAccess.TryGetCampusUserId(User, out var userId)) return Unauthorized();
        if (User.FindFirst("App") != null || User.FindFirst("AuthSource") != null ||
            !string.IsNullOrEmpty(User.FindFirst("FamilyID")?.Value) || string.IsNullOrEmpty(User.FindFirst("Campus")?.Value)) return Forbid();
        if (!await CampusUserAccess.HasPermissionAsync(context, userId, "manage_fee_followup", ct)) return Forbid();
        try { return Ok(ApiResponse<T>.SuccessResponse(await action(userId))); }
        catch (ArgumentException ex) { return BadRequest(ApiResponse<object>.FailureResponse(ex.Message)); }
        catch (DbUpdateException) { return Conflict(ApiResponse<object>.FailureResponse("Unable to save. Retry the same followup or refresh to check history.")); }
    }
}
