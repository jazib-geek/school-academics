namespace School.Application.DTOs;

public class ClassSubjectItemDto
{
    public int Id { get; set; }
    public string SubjectName { get; set; } = string.Empty;
    public string ShortName { get; set; } = string.Empty;
}

public class ClassSubjectsDto
{
    public int ClassId { get; set; }
    public string ClassName { get; set; } = string.Empty;
    public List<ClassSubjectItemDto> Subjects { get; set; } = new();
}

public class SaveClassSubjectsRequest
{
    public int ClassId { get; set; }
    public List<int> SubjectIds { get; set; } = new();
}
