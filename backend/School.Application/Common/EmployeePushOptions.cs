namespace School.Application.Common;

public class EmployeePushOptions
{
    public bool Enabled { get; set; }
    public string ProjectId { get; set; } = "sbs-employee-portal";
    public string ServiceAccountPath { get; set; } = "App_Data/sbs-employee-firebase-admin.json";
    public string RegistryCampus { get; set; } = "";
}

public static class EmployeePushTypes
{
    public const string BiometricLate = "biometric_late";
    public const string TeacherConduct = "teacher_conduct_recorded";
    public const string Announcement = "campus_announcement";
    public const string AttendanceCorrected = "attendance_corrected";
    public const string LoanSecurity = "loan_security_adjustment";
    public static bool IsAllowed(string type) => type is BiometricLate or TeacherConduct
        or Announcement or AttendanceCorrected or LoanSecurity;
}
