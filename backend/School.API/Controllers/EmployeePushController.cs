using System.ComponentModel.DataAnnotations;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using School.Application.Common;
using School.Application.Services;
using School.Infrastructure.Data;
using School.Infrastructure.Entities;

namespace School.API.Controllers;

[ApiController, Authorize, Route("api/employee/push")]
public class EmployeePushController(AppDbContext db, TenantContext tenant, EmployeePushRegistry registry,
    IOptions<EmployeePushOptions> options) : ControllerBase
{
    public record RegisterRequest(Guid InstallationId, [Required, MaxLength(128)] string Fid);
    public record UnregisterRequest(Guid InstallationId);

    private bool Identity(out int id)
    {
        id = 0;
        return User.FindFirst(AuthSourceClaims.ClaimType)?.Value == AuthSourceClaims.Employee
            && string.Equals(User.FindFirst("Campus")?.Value, tenant.Campus, StringComparison.OrdinalIgnoreCase)
            && int.TryParse(User.FindFirst("FamilyDbId")?.Value, out id) && id > 0;
    }

    [HttpPost("register")]
    public async Task<IActionResult> Register(RegisterRequest request, CancellationToken ct)
    {
        if (!Identity(out var id) || !await db.Employees.AnyAsync(e => e.ID == id && e.IsActive == true, ct)) return Forbid();
        if (!options.Value.Enabled) return StatusCode(503, ApiResponse<object>.FailureResponse("Employee notifications are not enabled yet."));
        try
        {
            await registry.RegisterAsync(tenant.Campus, id, request.InstallationId, request.Fid, ct);
            return Ok(ApiResponse<object>.SuccessResponse(new { registered = true }));
        }
        catch (ArgumentException ex) { return BadRequest(ApiResponse<object>.FailureResponse(ex.Message)); }
        catch (DbUpdateException) { return Conflict(ApiResponse<object>.FailureResponse("Device registration changed. Please retry.")); }
    }

    [HttpPost("unregister")]
    public async Task<IActionResult> Unregister(UnregisterRequest request, CancellationToken ct)
    {
        if (!Identity(out var id)) return Forbid();
        if (request.InstallationId == Guid.Empty) return BadRequest();
        if (options.Value.Enabled) await registry.UnregisterAsync(tenant.Campus, id, request.InstallationId, ct);
        return Ok(ApiResponse<object>.SuccessResponse(new { registered = false }));
    }

    [HttpGet("notifications")]
    public async Task<IActionResult> Recent([FromQuery] int take = 100, CancellationToken ct = default)
    {
        if (!Identity(out var id) || !await db.Employees.AnyAsync(e => e.ID == id && e.IsActive == true, ct)) return Forbid();
        var notices = await db.Set<EmployeeNotice>().AsNoTracking().Where(n => n.EmployeeId == id)
            .OrderByDescending(n => n.CreatedAtUtc).Take(Math.Clamp(take, 1, 200))
            .Select(n => new { n.Id, n.Type, n.Title, n.Body, n.Link, n.CreatedAtUtc, n.ReadAtUtc }).ToListAsync(ct);
        return Ok(ApiResponse<object>.SuccessResponse(notices));
    }

    [HttpGet("notifications/{noticeId:guid}")]
    public async Task<IActionResult> GetNotice(Guid noticeId, CancellationToken ct)
    {
        if (!Identity(out var id) || !await db.Employees.AnyAsync(e => e.ID == id && e.IsActive == true, ct)) return Forbid();
        var notice = await db.Set<EmployeeNotice>().AsNoTracking().Where(n => n.Id == noticeId && n.EmployeeId == id)
            .Select(n => new { n.Id, n.Type, n.Title, n.Body, n.Link, n.CreatedAtUtc, n.ReadAtUtc }).SingleOrDefaultAsync(ct);
        return notice == null ? NotFound() : Ok(ApiResponse<object>.SuccessResponse(notice));
    }

    [HttpPost("notifications/{noticeId:guid}/read")]
    public async Task<IActionResult> Read(Guid noticeId, CancellationToken ct)
    {
        if (!Identity(out var id) || !await db.Employees.AnyAsync(e => e.ID == id && e.IsActive == true, ct)) return Forbid();
        var found = await db.Set<EmployeeNotice>().AnyAsync(n => n.Id == noticeId && n.EmployeeId == id, ct);
        if (!found) return NotFound();
        await db.Set<EmployeeNotice>().Where(n => n.Id == noticeId && n.EmployeeId == id && n.ReadAtUtc == null)
            .ExecuteUpdateAsync(s => s.SetProperty(n => n.ReadAtUtc, DateTime.UtcNow), ct);
        return Ok(ApiResponse<object>.SuccessResponse(new { read = true }));
    }
}
