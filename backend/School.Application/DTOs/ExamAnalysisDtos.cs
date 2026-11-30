namespace School.Application.DTOs;

public class ExamAnalysisExamTypeColumnDto
{
    public int ExamTypeId { get; set; }
    public string? ExamTypeName { get; set; }
}

public class ExamAnalysisCellDto
{
    public int ExamTypeId { get; set; }
    public int? ObtainedMarks { get; set; }
    public int TotalMarks { get; set; }
    public bool UsesGradeDisplay { get; set; }
    public bool HasMarks { get; set; }
    public string? DisplayValue { get; set; }
}

public class ExamAnalysisExamSummaryDto
{
    public int ExamTypeId { get; set; }
    public int TotalObtained { get; set; }
    public int TotalMarks { get; set; }
    public int Percentage { get; set; }
    public string? Grade { get; set; }
    public bool HasResult { get; set; }
}

public class StudentExamAnalysisDto
{
    public int SectionId { get; set; }
    public string? ClassName { get; set; }
    public int StudentId { get; set; }
    public string? StudentName { get; set; }
    public List<ExamAnalysisExamTypeColumnDto> ExamTypes { get; set; } = [];
    public List<StudentExamAnalysisSubjectRowDto> Subjects { get; set; } = [];
    public List<ExamAnalysisExamSummaryDto> ExamSummaries { get; set; } = [];
}

public class StudentExamAnalysisSubjectRowDto
{
    public int SubjectId { get; set; }
    public string? SubjectName { get; set; }
    public string? ShortName { get; set; }
    public bool UsesGradeDisplay { get; set; }
    public List<ExamAnalysisCellDto> Cells { get; set; } = [];
}

public class SubjectExamAnalysisDto
{
    public int SectionId { get; set; }
    public string? ClassName { get; set; }
    public int SubjectId { get; set; }
    public string? SubjectName { get; set; }
    public string? ShortName { get; set; }
    public bool UsesGradeDisplay { get; set; }
    public int Strength { get; set; }
    public List<ExamAnalysisExamTypeColumnDto> ExamTypes { get; set; } = [];
    public List<SubjectExamAnalysisStudentRowDto> Students { get; set; } = [];
}

public class SubjectExamAnalysisStudentRowDto
{
    public int Serial { get; set; }
    public int RegId { get; set; }
    public string? StudentName { get; set; }
    public List<ExamAnalysisCellDto> Cells { get; set; } = [];
}
