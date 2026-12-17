using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using School.Application.Common;
using School.Application.Services;

namespace School.API.Controllers;

[ApiController, Authorize, Route("api/parent/complaints")]
public class ParentComplaintsController(ParentComplaintService service) : ControllerBase
{
    [HttpGet("availability")]
    public Task<IActionResult> Availability(CancellationToken ct) => Run(a => service.AvailabilityAsync(a, ct), ct);
    [HttpGet("summary")]
    public Task<IActionResult> Summary(CancellationToken ct) => Run(a => service.SummaryAsync(a, ct), ct);
    [HttpGet]
    public Task<IActionResult> List([FromQuery] ComplaintFilter filter, CancellationToken ct) => Run(a => service.ListAsync(a, filter, ct), ct);
    [HttpGet("{id:int}")]
    public Task<IActionResult> Detail(int id, CancellationToken ct) => Run(a => service.DetailAsync(a, id, ct), ct);
    [HttpPost]
    public Task<IActionResult> Create(ComplaintCommand request, CancellationToken ct) => Run(a => service.CreateAsync(a, request, ct), ct);
    [HttpPost("{id:int}/events")]
    public Task<IActionResult> Update(int id, ComplaintCommand request, CancellationToken ct) => Run(a => service.UpdateAsync(a, id, request, ct), ct);
    [HttpPost("{id:int}/read")]
    public Task<IActionResult> Read(int id, ComplaintReadRequest request, CancellationToken ct) => Run(async a => {
        await service.ReadAsync(a, id, request.ThroughEventId, ct); return new { read = true };
    }, ct);
    private async Task<IActionResult> Run<T>(Func<ComplaintActor, Task<T>> action, CancellationToken ct) {
        try { return Ok(ApiResponse<T>.SuccessResponse(await action(await service.ActorAsync(User, true, false, ct)))); }
        catch (ComplaintException ex) { return StatusCode(ex.Status, ApiResponse<object>.FailureResponse(ex.Message)); }
    }
}
public record ComplaintReadRequest(long ThroughEventId);
public record ComplaintSettingRequest(bool Enabled);

[ApiController, Authorize, Route("api/campus/complaints")]
public class CampusComplaintsController(ParentComplaintService service) : ControllerBase
{
    [HttpGet("settings")]
    public Task<IActionResult> Settings(CancellationToken ct) => Run(_ => service.SettingsAsync(ct), ct, true);
    [HttpPost("settings")]
    public Task<IActionResult> Settings(ComplaintSettingRequest request, CancellationToken ct) => Run(a => service.SetEnabledAsync(a, request.Enabled, ct), ct, true);
    [HttpGet("availability")]
    public Task<IActionResult> Availability(CancellationToken ct) => Run(a => service.AvailabilityAsync(a, ct), ct);
    [HttpGet("summary")]
    public Task<IActionResult> Summary(CancellationToken ct) => Run(a => service.SummaryAsync(a, ct), ct);
    [HttpGet("lookups")]
    public Task<IActionResult> Lookups(CancellationToken ct) => Run(a => service.LookupsAsync(a, ct), ct);
    [HttpGet]
    public Task<IActionResult> List([FromQuery] ComplaintFilter filter, CancellationToken ct) => Run(a => service.ListAsync(a, filter, ct), ct);
    [HttpGet("export")]
    public async Task<IActionResult> Export([FromQuery] ComplaintFilter filter, CancellationToken ct) {
        try {
            var actor = await service.ActorAsync(User, false, false, ct);
            var data = System.Text.Json.JsonSerializer.SerializeToElement(await service.ListAsync(actor, filter, ct, true));
            static string Cell(string? value) {
                var v = value ?? "";
                if (v.Length > 0 && "=+-@\t\r".Contains(v[0])) v = "'" + v;
                return "\"" + v.Replace("\"", "\"\"") + "\"";
            }
            string[] columns = ["Id", "Subject", "Category", "Status", "StudentId", "studentName", "className", "FamilyId", "assignee", "CreatedAtPkt", "UpdatedAtPkt"];
            var rows = new List<string> { string.Join(",", columns.Select(Cell)) };
            foreach (var item in data.GetProperty("items").EnumerateArray()) rows.Add(string.Join(",", columns.Select(c => Cell(item.GetProperty(c).ToString()))));
            return File(System.Text.Encoding.UTF8.GetPreamble().Concat(System.Text.Encoding.UTF8.GetBytes(string.Join("\r\n", rows))).ToArray(), "text/csv", "complaints.csv");
        } catch (ComplaintException ex) { return StatusCode(ex.Status, ApiResponse<object>.FailureResponse(ex.Message)); }
    }
    [HttpGet("{id:int}")]
    public Task<IActionResult> Detail(int id, CancellationToken ct) => Run(a => service.DetailAsync(a, id, ct), ct);
    [HttpPost("{id:int}/events")]
    public Task<IActionResult> Update(int id, ComplaintCommand request, CancellationToken ct) => Run(a => service.UpdateAsync(a, id, request, ct), ct);
    [HttpPost("{id:int}/read")]
    public Task<IActionResult> Read(int id, ComplaintReadRequest request, CancellationToken ct) => Run(async a => {
        await service.ReadAsync(a, id, request.ThroughEventId, ct); return new { read = true };
    }, ct);
    private async Task<IActionResult> Run<T>(Func<ComplaintActor, Task<T>> action, CancellationToken ct, bool settings = false) {
        try { return Ok(ApiResponse<T>.SuccessResponse(await action(await service.ActorAsync(User, false, settings, ct)))); }
        catch (ComplaintException ex) { return StatusCode(ex.Status, ApiResponse<object>.FailureResponse(ex.Message)); }
    }
}
