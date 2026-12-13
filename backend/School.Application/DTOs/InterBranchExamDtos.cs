namespace School.Application.DTOs;

public class InterBranchCampusExamTypesDto
{
    public string Campus { get; set; } = string.Empty;
    public bool Available { get; set; } = true;
    public List<ExamTypeListItemDto> ExamTypes { get; set; } = new();
}

public class InterBranchStudentDto
{
    public int RegId { get; set; }
    public string? StudentName { get; set; }
}

public class InterBranchSectionResultsDto
{
    public string Campus { get; set; } = string.Empty;
    public int SectionId { get; set; }
    public string? ClassName { get; set; }
    public bool HasDrawing { get; set; }
    public bool HasStemp { get; set; }
    public List<InterBranchExamResultDto> Exams { get; set; } = new();
}

public class InterBranchExamResultDto
{
    public int ExamTypeId { get; set; }
    public string? ExamTypeName { get; set; }
    public List<InterBranchStudentResultDto> Students { get; set; } = new();
}

public class InterBranchStudentResultDto
{
    public int RegId { get; set; }
    public string? StudentName { get; set; }
    public int TotalObtained { get; set; }
    public int TotalMarks { get; set; }
    public int Percentage { get; set; }
    public int Position { get; set; }
}
