using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using School.API.Services;
using School.Application.Common;
using School.Application.DTOs;
using School.Application.Interfaces;
using School.Infrastructure.Data;

namespace School.API.Controllers;

[ApiController]
[Authorize]
[Route("api/[controller]")]
public class SubjectController : ControllerBase
{
    private const string ClasswisePermission = "subject_classwise";

    private readonly ISubjectService _subjectService;
    private readonly AppDbContext _context;

    public SubjectController(ISubjectService subjectService, AppDbContext context)
    {
        _subjectService = subjectService;
        _context = context;
    }

    [HttpGet]
    public async Task<IActionResult> GetSubjects()
    {
        var result = await _subjectService.GetSubjectsAsync();
        return Ok(ApiResponse<List<SubjectLookupDto>>.SuccessResponse(result));
    }

    [HttpGet("classwise")]
    public async Task<IActionResult> GetClasswise(CancellationToken cancellationToken)
    {
        var denied = await DenyUnlessClasswiseAsync(cancellationToken);
        if (denied != null)
            return denied;

        var result = await _subjectService.GetClasswiseAsync(cancellationToken);
        return Ok(ApiResponse<List<ClassSubjectsDto>>.SuccessResponse(result));
    }

    [HttpPost("classwise")]
    public async Task<IActionResult> SaveClasswise(
        [FromBody] SaveClassSubjectsRequest request,
        CancellationToken cancellationToken)
    {
        var denied = await DenyUnlessClasswiseAsync(cancellationToken);
        if (denied != null)
            return denied;

        if (request is null)
            return BadRequest(ApiResponse<object>.FailureResponse("Choose a class."));

        try
        {
            await _subjectService.SaveClasswiseAsync(
                request.ClassId,
                request.SubjectIds ?? new List<int>(),
                cancellationToken);
            return Ok(ApiResponse<object>.SuccessResponse(new { }, "Subjects saved."));
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(ApiResponse<object>.FailureResponse(ex.Message));
        }
        catch (ArgumentException ex)
        {
            return BadRequest(ApiResponse<object>.FailureResponse(ex.Message));
        }
    }

    private async Task<IActionResult?> DenyUnlessClasswiseAsync(CancellationToken cancellationToken)
    {
        if (!CampusUserAccess.TryGetCampusUserId(User, out var userId))
            return Unauthorized();

        if (!await CampusUserAccess.HasPermissionAsync(_context, userId, ClasswisePermission, cancellationToken))
            return Forbid();

        return null;
    }
}
