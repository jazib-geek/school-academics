using System.Security.Cryptography;
using Amazon.Runtime;
using Amazon.S3;
using Amazon.S3.Model;
using Microsoft.Extensions.Options;
using School.API.Configuration;

namespace School.API.Services.Backups;

public interface IDatabaseBackupStorage
{
    Task<string> UploadVerifiedAsync(string campus, string file, CancellationToken ct);
}
public sealed class DatabaseBackupStorage(IConfiguration configuration, IOptions<DatabaseBackupOptions> backupOptions,
    ILogger<DatabaseBackupStorage> logger) : IDatabaseBackupStorage
{
    public async Task<string> UploadVerifiedAsync(string campus, string file, CancellationToken ct)
    {
        if (campus.Length == 0 || campus.Any(c => !char.IsAsciiLetterOrDigit(c) && c != '-' && c != '_'))
            throw new ArgumentException("Invalid campus code.");
        var options = configuration.GetSection("Backblaze").Get<BackblazeStorageOptions>() ?? new();
        options.BucketName = backupOptions.Value.BucketName;
        if (!string.IsNullOrWhiteSpace(backupOptions.Value.KeyId)) options.KeyId = backupOptions.Value.KeyId;
        if (!string.IsNullOrWhiteSpace(backupOptions.Value.ApplicationKey)) options.ApplicationKey = backupOptions.Value.ApplicationKey;
        using var http = new HttpClient { Timeout = TimeSpan.FromMinutes(3) };
        var native = new B2NativeClient(options, logger, http);
        await native.RequirePrivateBucketAsync(ct);
        using var client = new AmazonS3Client(new BasicAWSCredentials(options.KeyId, options.ApplicationKey),
            new AmazonS3Config { ServiceURL = options.ServiceUrl, ForcePathStyle = true, AuthenticationRegion = options.Region });
        var key = $"database-backups/{campus.ToLowerInvariant()}-latest.bacpac.enc";
        var candidate = $"database-backups/pending/{campus.ToLowerInvariant()}-{Guid.NewGuid():N}.bacpac.enc";
        await using var local = File.OpenRead(file);
        var hash = Convert.ToHexString(await SHA256.HashDataAsync(local, ct)); local.Position = 0;
        string? candidateVersion = null; string? newVersion = null; var published = false;
        async Task Verify(string objectKey)
        {
            using var remote = await client.GetObjectAsync(options.BucketName, objectKey, ct);
            var remoteHash = Convert.ToHexString(await SHA256.HashDataAsync(remote.ResponseStream, ct));
            if (!string.Equals(hash, remoteHash, StringComparison.Ordinal)) throw new InvalidDataException("Uploaded backup checksum mismatch.");
        }
        try
        {
            var upload = await client.PutObjectAsync(new PutObjectRequest { BucketName = options.BucketName, Key = candidate,
                InputStream = local, AutoCloseStream = false, ContentType = "application/octet-stream" }, ct);
            candidateVersion = upload.VersionId;
            candidateVersion ??= (await native.ListAllVersionsAsync(candidate, ct)).FirstOrDefault(v => v.Action == "upload")?.FileId;
            if (string.IsNullOrEmpty(candidateVersion)) throw new InvalidOperationException("Storage did not return an upload version identifier.");
            await Verify(candidate);
            var previousIds = (await native.ListAllVersionsAsync(key, ct)).Select(v => v.FileId).ToHashSet(StringComparer.Ordinal);
            var copy = await client.CopyObjectAsync(new CopyObjectRequest { SourceBucket = options.BucketName, SourceKey = candidate,
                DestinationBucket = options.BucketName, DestinationKey = key }, ct);
            newVersion = copy.VersionId;
            newVersion ??= (await native.ListAllVersionsAsync(key, ct)).SingleOrDefault(v => v.Action == "upload" && !previousIds.Contains(v.FileId))?.FileId;
            if (string.IsNullOrEmpty(newVersion)) throw new InvalidOperationException("Storage did not return a backup version identifier.");
            await Verify(key); published = true;
            foreach (var version in await native.ListAllVersionsAsync(key, ct))
                if (version.FileId != newVersion) await native.DeleteVersionAsync(key, version.FileId, ct);
            return key;
        }
        finally
        {
            using var cleanup = new CancellationTokenSource(TimeSpan.FromSeconds(30));
            if (!published && !string.IsNullOrEmpty(newVersion))
                await native.DeleteVersionAsync(key, newVersion, cleanup.Token);
            if (!string.IsNullOrEmpty(candidateVersion))
                await native.DeleteVersionAsync(candidate, candidateVersion, cleanup.Token);
        }
    }
}
