using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using School.API.Services;
using School.Application.DTOs;
using School.Application.Interfaces;
using School.Infrastructure.Data;

namespace School.API.Controllers;

[Route("api/exam/inter-branch")]
[ApiController]
[Authorize]
public class InterBranchExamController : ControllerBase
{
    private const string ExamReportPermission = "rpt_exam";
    private const int MaxCampuses = 5;
    private const int MaxExamTypes = 5;

    private readonly IInterBranchExamService _service;
    private readonly AppDbContext _context;

    public InterBranchExamController(IInterBranchExamService service, AppDbContext context)
    {
        _service = service;
        _context = context;
    }

    [HttpGet("campuses")]
    public async Task<IActionResult> GetCampuses(CancellationToken cancellationToken)
    {
        var denied = await DenyUnlessAllowedAsync(cancellationToken);
        if (denied != null) return denied;

        return Ok(_service.GetCampusKeys());
    }

    [HttpGet("exam-types")]
    public async Task<IActionResult> GetExamTypes([FromQuery] string? campuses, CancellationToken cancellationToken)
    {
        var denied = await DenyUnlessAllowedAsync(cancellationToken);
        if (denied != null) return denied;

        var keys = (campuses ?? string.Empty)
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        if (keys.Count == 0)
            return BadRequest(new { message = "Select at least one campus." });
        if (keys.Count > MaxCampuses)
            return BadRequest(new { message = $"Select up to {MaxCampuses} campuses." });
        if (keys.Any(key => !_service.IsKnownCampus(key)))
            return BadRequest(new { message = "Invalid campus." });

        return Ok(await _service.GetExamTypesAsync(keys));
    }

    [HttpGet("classes")]
    public async Task<IActionResult> GetClasses([FromQuery] string? campus, CancellationToken cancellationToken)
    {
        var denied = await DenyUnlessAllowedAsync(cancellationToken) ?? DenyUnknownCampus(campus);
        if (denied != null) return denied;

        return Ok(await _service.GetClassesAsync(campus!));
    }

    [HttpGet("students")]
    public async Task<IActionResult> GetStudents(
        [FromQuery] string? campus,
        [FromQuery] int sectionId,
        CancellationToken cancellationToken)
    {
        var denied = await DenyUnlessAllowedAsync(cancellationToken) ?? DenyUnknownCampus(campus);
        if (denied != null) return denied;

        return Ok(await _service.GetStudentsAsync(campus!, sectionId));
    }

    [HttpGet("section-results")]
    public async Task<IActionResult> GetSectionResults(
        [FromQuery] string? campus,
        [FromQuery] int sectionId,
        [FromQuery] string? examTypeIds,
        [FromQuery] bool includeDrawing = false,
        [FromQuery] bool includeStemp = false,
        CancellationToken cancellationToken = default)
    {
        var denied = await DenyUnlessAllowedAsync(cancellationToken) ?? DenyUnknownCampus(campus);
        if (denied != null) return denied;

        var ids = (examTypeIds ?? string.Empty)
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(value => int.TryParse(value, out var id) ? id : 0)
            .Where(id => id > 0)
            .Distinct()
            .ToList();

        if (ids.Count == 0)
            return BadRequest(new { message = "Select at least one exam type." });
        if (ids.Count > MaxExamTypes)
            return BadRequest(new { message = $"Select up to {MaxExamTypes} exam types." });

        var options = new ExamAggregationOptions
        {
            IncludeDrawingInTotals = includeDrawing,
            IncludeStempInTotals = includeStemp
        };

        var result = await _service.GetSectionResultsAsync(campus!, sectionId, ids, options);
        if (result == null)
            return NotFound(new { message = "Class not found." });

        return Ok(result);
    }

    private async Task<IActionResult?> DenyUnlessAllowedAsync(CancellationToken cancellationToken)
    {
        if (!CampusUserAccess.TryGetCampusUserId(User, out var userId))
            return Forbid();

        if (!await CampusUserAccess.HasPermissionAsync(_context, userId, ExamReportPermission, cancellationToken))
            return Forbid();

        return null;
    }

    private IActionResult? DenyUnknownCampus(string? campus) =>
        _service.IsKnownCampus(campus ?? string.Empty)
            ? null
            : BadRequest(new { message = "Invalid campus." });
}
