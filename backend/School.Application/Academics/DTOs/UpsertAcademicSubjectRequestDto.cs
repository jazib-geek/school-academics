namespace School.Application.Academics.DTOs;

public class UpsertAcademicSubjectRequestDto
{
    public int? Id { get; set; }
    public bool? IsChapterIndependent { get; set; }
    public string? CatalogProfile { get; set; }
    public string SubjectName { get; set; } = string.Empty;
}
