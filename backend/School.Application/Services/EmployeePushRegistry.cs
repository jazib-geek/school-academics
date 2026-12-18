using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using School.Infrastructure.Data;
using School.Infrastructure.Entities;

namespace School.Application.Services;

// The factory always opens ONE configured registry database, irrespective of the
// requesting tenant. A FID cannot remain owned by two accounts/campuses.
public class EmployeePushRegistry(Func<AppDbContext> createContext)
{
    public async Task RegisterAsync(string campus, int employeeId, Guid installationId, string fid, CancellationToken ct)
    {
        fid = fid.Trim();
        if (installationId == Guid.Empty || fid.Length is < 10 or > 128
            || fid.Any(c => !char.IsAsciiLetterOrDigit(c) && c != '-' && c != '_'))
            throw new ArgumentException("A valid installation ID and Firebase Installation ID are required.");
        await using var db = createContext();
        await using var backupLease = await AcquireBackupLeaseAsync(db, ct);
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(fid)));
        var matches = await db.Set<EmployeePushDevice>()
            .Where(d => d.InstallationId == installationId || d.FidHash == hash).ToListAsync(ct);
        var row = matches.FirstOrDefault(d => d.InstallationId == installationId);
        foreach (var other in matches.Where(d => d != row))
        {
            other.IsActive = false;
            other.FidHash = "retired-" + Guid.NewGuid().ToString("N");
            other.RegistrationVersion = Guid.NewGuid();
        }
        // Release a unique FID hash before reassigning it to a different install.
        // Failure after this save leaves the old owner inactive, not misdirected.
        if (matches.Any(d => d != row)) await db.SaveChangesAsync(ct);
        if (row == null) { row = new EmployeePushDevice { InstallationId = installationId }; db.Add(row); }
        if (row.Campus != campus || row.EmployeeId != employeeId || row.Fid != fid || !row.IsActive)
            row.RegistrationVersion = Guid.NewGuid();
        row.Campus = campus;
        row.EmployeeId = employeeId;
        row.Fid = fid;
        row.FidHash = hash;
        row.IsActive = true;
        row.UpdatedAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
    }

    public async Task UnregisterAsync(string campus, int employeeId, Guid installationId, CancellationToken ct)
    {
        await using var db = createContext();
        await using var backupLease = await AcquireBackupLeaseAsync(db, ct);
        var version = Guid.NewGuid();
        await db.Set<EmployeePushDevice>()
            .Where(d => d.InstallationId == installationId && d.Campus == campus && d.EmployeeId == employeeId)
            .ExecuteUpdateAsync(s => s.SetProperty(d => d.IsActive, false)
                .SetProperty(d => d.RegistrationVersion, version).SetProperty(d => d.UpdatedAtUtc, DateTime.UtcNow), ct);
    }

    public async Task<List<EmployeePushDevice>> ForEmployeesAsync(string campus, int[] employeeIds, CancellationToken ct)
    {
        await using var db = createContext();
        await using var backupLease = await AcquireBackupLeaseAsync(db, ct);
        return await db.Set<EmployeePushDevice>().AsNoTracking()
            .Where(d => d.Campus == campus && employeeIds.Contains(d.EmployeeId) && d.IsActive).ToListAsync(ct);
    }

    public async Task<string?> ResolveAsync(Guid deviceId, Guid version, string campus, int employeeId, CancellationToken ct)
    {
        await using var db = createContext();
        await using var backupLease = await AcquireBackupLeaseAsync(db, ct);
        return await db.Set<EmployeePushDevice>().Where(d => d.Id == deviceId && d.RegistrationVersion == version
            && d.Campus == campus && d.EmployeeId == employeeId && d.IsActive).Select(d => d.Fid).SingleOrDefaultAsync(ct);
    }

    public async Task InvalidateAsync(Guid deviceId, Guid version, CancellationToken ct)
    {
        await using var db = createContext();
        await using var backupLease = await AcquireBackupLeaseAsync(db, ct);
        await db.Set<EmployeePushDevice>().Where(d => d.Id == deviceId && d.RegistrationVersion == version)
            .ExecuteUpdateAsync(s => s.SetProperty(d => d.IsActive, false), ct);
    }

    private static async Task<IAsyncDisposable> AcquireBackupLeaseAsync(AppDbContext db, CancellationToken ct) =>
        await CampusBackupLock.TryAcquireAsync(db, false, ct)
        ?? throw new InvalidOperationException("The employee notification database is exporting a backup. Please retry shortly.");
}
