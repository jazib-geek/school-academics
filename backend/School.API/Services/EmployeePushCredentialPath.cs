namespace School.API.Services;

public static class EmployeePushCredentialPath
{
    // IIS may start with a working directory different from the application.
    public static string Resolve(string configuredPath, string contentRoot)
    {
        if (string.IsNullOrWhiteSpace(configuredPath)) return "";
        return Path.GetFullPath(configuredPath.Replace('\\', Path.DirectorySeparatorChar)
            .Replace('/', Path.DirectorySeparatorChar), contentRoot);
    }
}
