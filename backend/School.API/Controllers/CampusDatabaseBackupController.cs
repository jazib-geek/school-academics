using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using School.API.Services;
using School.API.Services.Backups;
using School.Application.Common;
using School.Infrastructure.Data;

namespace School.API.Controllers;

[ApiController, Authorize, Route("api/campus/database-backup")]
public sealed class CampusDatabaseBackupController(CampusBackupStore store, AppDbContext context, TenantContext tenant) : ControllerBase
{
    private async Task<bool> CanManage(CancellationToken ct) => StaffId(out var id)
        && await context.Users.AsNoTracking().AnyAsync(u => u.ID == id && u.IsActive == true && u.IsSuperAdmin, ct);
    private bool StaffId(out int id)
    {
        id = 0;
        return User.FindFirst("App") is null && string.IsNullOrEmpty(User.FindFirst("FamilyID")?.Value)
            && CampusUserAccess.TryGetCampusUserId(User, out id);
    }
    [HttpGet]
    public async Task<IActionResult> Get(CancellationToken ct)
    {
        if (!StaffId(out var id) || !await CampusUserAccess.HasPermissionAsync(context, id, "day_closing", ct)) return Forbid();
        return Ok(ApiResponse<object>.SuccessResponse(new { campus = tenant.Campus, backup = await store.StatusAsync(ct), canManage = await CanManage(ct) }));
    }
    public sealed record SettingsRequest(bool Enabled);
    [HttpPost("settings")]
    public async Task<IActionResult> Settings(SettingsRequest request, CancellationToken ct)
    {
        if (!await CanManage(ct)) return Forbid();
        try { await store.SetEnabledAsync(request.Enabled, ct); return Ok(ApiResponse<object>.SuccessResponse(await store.StatusAsync(ct))); }
        catch (InvalidOperationException ex) { return BadRequest(ApiResponse<object>.FailureResponse(ex.Message)); }
    }
    [HttpPost("retry")]
    public async Task<IActionResult> Retry(CancellationToken ct)
    {
        if (!await CanManage(ct)) return Forbid();
        try { await store.RetryAsync(ct); return Ok(ApiResponse<object>.SuccessResponse(await store.StatusAsync(ct))); }
        catch (InvalidOperationException ex) { return BadRequest(ApiResponse<object>.FailureResponse(ex.Message)); }
    }
    [HttpPost("request")]
    public async Task<IActionResult> RequestNow(CancellationToken ct)
    {
        if (!await CanManage(ct)) return Forbid();
        try { await store.QueueManualAsync(ct); return Ok(ApiResponse<object>.SuccessResponse(await store.StatusAsync(ct))); }
        catch (InvalidOperationException ex) { return BadRequest(ApiResponse<object>.FailureResponse(ex.Message)); }
    }
}
