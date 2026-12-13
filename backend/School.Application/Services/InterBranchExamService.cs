using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using School.Application.DTOs;
using School.Application.Interfaces;
using School.Infrastructure.Data;

namespace School.Application.Services;

/// <summary>
/// Read-only exam data from any configured campus DB (one short-lived AppDbContext per call).
/// </summary>
public class InterBranchExamService : IInterBranchExamService
{
    private readonly IConfiguration _configuration;

    public InterBranchExamService(IConfiguration configuration)
    {
        _configuration = configuration;
    }

    public IReadOnlyList<string> GetCampusKeys() =>
        GetCampusConnections().Keys.ToList();

    public bool IsKnownCampus(string campus) =>
        !string.IsNullOrWhiteSpace(campus) && GetCampusConnections().ContainsKey(campus.Trim());

    public async Task<IReadOnlyList<InterBranchCampusExamTypesDto>> GetExamTypesAsync(IReadOnlyList<string> campuses)
    {
        var tasks = campuses.Select(async campus =>
        {
            try
            {
                await using var context = CreateCampusContext(campus);
                var types = await new ExamService(context).GetExamTypesAsync();
                return new InterBranchCampusExamTypesDto { Campus = campus, ExamTypes = types.ToList() };
            }
            catch
            {
                return new InterBranchCampusExamTypesDto { Campus = campus, Available = false };
            }
        });

        return await Task.WhenAll(tasks);
    }

    public async Task<IReadOnlyList<ClassLookupDto>> GetClassesAsync(string campus)
    {
        await using var context = CreateCampusContext(campus);
        return await new ClassService(context).GetClassesAsync();
    }

    public async Task<IReadOnlyList<InterBranchStudentDto>> GetStudentsAsync(string campus, int sectionId)
    {
        await using var context = CreateCampusContext(campus);
        return await context.Students
            .AsNoTracking()
            .Where(x => x.ClassCompositeID == sectionId && x.IsActive == true)
            .OrderBy(x => x.Reg_Id)
            .Select(x => new InterBranchStudentDto
            {
                RegId = x.Reg_Id,
                StudentName = x.FullName
            })
            .ToListAsync();
    }

    public async Task<InterBranchSectionResultsDto?> GetSectionResultsAsync(
        string campus,
        int sectionId,
        IReadOnlyList<int> examTypeIds,
        ExamAggregationOptions options)
    {
        await using var context = CreateCampusContext(campus);

        var className = await context.Sections
            .AsNoTracking()
            .Where(x => x.ID == sectionId)
            .Select(x => x.ClassName)
            .FirstOrDefaultAsync();

        if (className == null)
            return null;

        var examService = new ExamService(context);
        var flags = await examService.GetSectionSubjectFlagsAsync(sectionId, examTypeIds);
        var result = new InterBranchSectionResultsDto
        {
            Campus = campus,
            SectionId = sectionId,
            ClassName = className,
            HasDrawing = flags.HasDrawing,
            HasStemp = flags.HasStemp
        };

        foreach (var examTypeId in examTypeIds)
        {
            var sheet = await examService.GetExamMarkSheetAsync(sectionId, examTypeId, options, "position");
            result.Exams.Add(new InterBranchExamResultDto
            {
                ExamTypeId = examTypeId,
                ExamTypeName = sheet?.ExamTypeName,
                Students = sheet?.Students
                    .Select(row => new InterBranchStudentResultDto
                    {
                        RegId = row.RegId,
                        StudentName = row.StudentName,
                        TotalObtained = row.TotalObtained,
                        TotalMarks = row.TotalMarks,
                        Percentage = row.Percentage,
                        Position = row.Position
                    })
                    .ToList() ?? new List<InterBranchStudentResultDto>()
            });
        }

        return result;
    }

    private Dictionary<string, string> GetCampusConnections()
    {
        var campuses = _configuration
            .GetSection("CampusSettings:Campuses")
            .GetChildren()
            .Where(x => !string.IsNullOrWhiteSpace(x.Key) && !string.IsNullOrWhiteSpace(x.Value))
            .ToDictionary(x => x.Key, x => x.Value!, StringComparer.OrdinalIgnoreCase);

        var environment = _configuration["ASPNETCORE_ENVIRONMENT"] ?? _configuration["DOTNET_ENVIRONMENT"];
        if (string.Equals(environment, "Production", StringComparison.OrdinalIgnoreCase))
            campuses.Remove("local");

        return campuses;
    }

    private AppDbContext CreateCampusContext(string campus)
    {
        if (!GetCampusConnections().TryGetValue(campus.Trim(), out var connectionString))
            throw new KeyNotFoundException("Campus not found.");

        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseSqlServer(connectionString)
            .Options;

        return new AppDbContext(options);
    }
}
