using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using School.Application.Common;
using School.Application.Services;

namespace School.API.Controllers;

[ApiController, Authorize, Route("api/parent/portal")]
public class ParentPortalController(ParentPortalService service) : ControllerBase
{
    [HttpGet("profile")]
    public Task<IActionResult> Profile(CancellationToken ct) => Run((db, family) => service.ProfileAsync(db, family, ct));

    [HttpGet("students/{studentId:int}/date-sheets")]
    public Task<IActionResult> DateSheets(int studentId, CancellationToken ct) => Run((db, family) => service.DateSheetsAsync(db, family, studentId, ct));

    [HttpGet("notifications")]
    public Task<IActionResult> Notifications(CancellationToken ct) => Run((db, family) => service.InboxAsync(db, family, ct));

    [HttpPost("change-password")]
    public Task<IActionResult> Password(ParentPasswordChange request, CancellationToken ct) => Run(async (db, family) => {
        await service.ChangePasswordAsync(db, family, request, ct); return new { changed = true };
    });

    private async Task<IActionResult> Run<T>(Func<int, int, Task<T>> action)
    {
        if (User.HasClaim(c => c.Type == "AuthSource")
            || !int.TryParse(User.FindFirst("FamilyDbId")?.Value, out var dbId) || dbId <= 0
            || !int.TryParse(User.FindFirst("FamilyID")?.Value, out var familyId) || familyId <= 0)
            return Unauthorized(ApiResponse<object>.FailureResponse("Family sign-in is required."));
        try { return Ok(ApiResponse<T>.SuccessResponse(await action(dbId, familyId))); }
        catch (UnauthorizedAccessException ex) { return Unauthorized(ApiResponse<object>.FailureResponse(ex.Message)); }
        catch (ArgumentException ex) { return BadRequest(ApiResponse<object>.FailureResponse(ex.Message)); }
    }
}
