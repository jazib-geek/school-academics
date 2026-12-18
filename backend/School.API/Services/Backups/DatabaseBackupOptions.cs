using School.Infrastructure.Data;

namespace School.API.Services.Backups;

public sealed class DatabaseBackupOptions
{
    public bool WorkerEnabled { get; set; }
    public string BucketName { get; set; } = "";
    public string KeyId { get; set; } = "";
    public string ApplicationKey { get; set; } = "";
    public string EncryptionKeyBase64 { get; set; } = "";
    public string? WorkingDirectory { get; set; }
    public int ExportTimeoutMinutes { get; set; } = 15;
    public Dictionary<string, bool> Campuses { get; set; } = new(StringComparer.OrdinalIgnoreCase);

    public static bool IsAzureSql(string? connection)
    {
        return CampusBackupLock.IsAzureSql(connection);
    }

    public bool IsEligible(string campus, string connection) =>
        Campuses.Keys.Any(x => string.Equals(x, campus, StringComparison.OrdinalIgnoreCase))
        && IsAzureSql(connection);

    public byte[] EncryptionKey()
    {
        var key = Convert.FromBase64String(EncryptionKeyBase64);
        if (key.Length != 32) throw new InvalidOperationException("A 32-byte backup encryption key is required.");
        return key;
    }

    public bool IsConfigured()
    {
        try
        {
            var key = EncryptionKey();
            try { return !string.IsNullOrWhiteSpace(BucketName) && !string.IsNullOrWhiteSpace(KeyId) && !string.IsNullOrWhiteSpace(ApplicationKey); }
            finally { System.Security.Cryptography.CryptographicOperations.ZeroMemory(key); }
        }
        catch (Exception ex) when (ex is FormatException or InvalidOperationException) { return false; }
    }
}
