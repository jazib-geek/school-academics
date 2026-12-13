using School.Application.DTOs;

namespace School.Application.Interfaces;

public interface IInterBranchExamService
{
    IReadOnlyList<string> GetCampusKeys();
    bool IsKnownCampus(string campus);
    Task<IReadOnlyList<InterBranchCampusExamTypesDto>> GetExamTypesAsync(IReadOnlyList<string> campuses);
    Task<IReadOnlyList<ClassLookupDto>> GetClassesAsync(string campus);
    Task<IReadOnlyList<InterBranchStudentDto>> GetStudentsAsync(string campus, int sectionId);
    Task<InterBranchSectionResultsDto?> GetSectionResultsAsync(
        string campus,
        int sectionId,
        IReadOnlyList<int> examTypeIds,
        ExamAggregationOptions options);
}
