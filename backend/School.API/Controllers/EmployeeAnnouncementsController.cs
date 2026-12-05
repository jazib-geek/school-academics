using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using School.API.Services;
using School.Application.Common;
using School.Application.DTOs;
using School.Application.Services;
using School.Infrastructure.Data;
using School.Infrastructure.Entities;

namespace School.API.Controllers;

[ApiController, Authorize, Route("api/campus/employee-announcements")]
public class EmployeeAnnouncementsController(AppDbContext db, TenantContext tenant,
    EmployeeAnnouncementService service, IOptions<EmployeePushOptions> options) : ControllerBase
{
    public const string Permission = "manage_employee_announcements";
    private async Task<int?> Actor(CancellationToken ct)
    {
        // Parent tokens can also have FamilyDbId; explicitly exclude them and all
        // AuthSource-based portals rather than trusting that numeric ID alone.
        if (!string.IsNullOrEmpty(User.FindFirst(AuthSourceClaims.ClaimType)?.Value)
            || !string.IsNullOrEmpty(User.FindFirst("FamilyID")?.Value)
            || !string.Equals(User.FindFirst("Campus")?.Value, tenant.Campus, StringComparison.OrdinalIgnoreCase)
            || !CampusUserAccess.TryGetCampusUserId(User, out var userId)) return null;
        return await CampusUserAccess.HasPermissionAsync(db, userId, Permission, ct) ? userId : null;
    }

    [HttpGet]
    public async Task<IActionResult> List(CancellationToken ct)
    {
        if (await Actor(ct) == null) return Forbid();
        var items = await db.Set<EmployeeAnnouncement>().AsNoTracking().OrderByDescending(a => a.CreatedAtUtc)
            .Take(100).ToListAsync(ct);
        return Ok(ApiResponse<object>.SuccessResponse(new { items, pushEnabled = options.Value.Enabled }));
    }

    [HttpGet("employees")]
    public async Task<IActionResult> Employees(CancellationToken ct)
    {
        if (await Actor(ct) == null) return Forbid();
        var items = await db.Employees.AsNoTracking().Where(e => e.IsActive == true)
            .OrderBy(e => e.EmployeeName).Select(e => new { id = e.ID, name = e.EmployeeName }).ToListAsync(ct);
        return Ok(ApiResponse<object>.SuccessResponse(items));
    }

    [HttpPost]
    public async Task<IActionResult> Publish(EmployeeAnnouncementRequest request, CancellationToken ct)
    {
        var actor = await Actor(ct);
        if (actor == null) return Forbid();
        var username = await db.Users.Where(u => u.ID == actor).Select(u => u.Username).SingleAsync(ct);
        try
        {
            var row = await service.PublishAsync(request, actor.Value, username ?? "Campus staff", ct);
            return Ok(ApiResponse<object>.SuccessResponse(row, "Employee announcement published."));
        }
        catch (ArgumentException ex) { return BadRequest(ApiResponse<object>.FailureResponse(ex.Message)); }
        catch (InvalidOperationException ex) { return Conflict(ApiResponse<object>.FailureResponse(ex.Message)); }
        catch (DbUpdateException) { return Conflict(ApiResponse<object>.FailureResponse("Publication changed. Retry with the same request.")); }
    }
}
