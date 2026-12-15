namespace School.Infrastructure.Academics.Entities;

/// <summary>Optional class applicability. No assignments means shared across classes.</summary>
public class QuestionCatalogClass
{
    public int QuestionCatalogId { get; set; }
    public int ClassId { get; set; }
    public QuestionCatalog Question { get; set; } = null!;
    public AcademicClass Class { get; set; } = null!;
}
