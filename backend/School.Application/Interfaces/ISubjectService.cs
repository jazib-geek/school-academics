using School.Application.DTOs;

namespace School.Application.Interfaces;

public interface ISubjectService
{
    Task<List<SubjectLookupDto>> GetSubjectsAsync();

    Task<List<ClassSubjectsDto>> GetClasswiseAsync(CancellationToken cancellationToken = default);

    Task SaveClasswiseAsync(int classId, IReadOnlyList<int> subjectIds, CancellationToken cancellationToken = default);
}
