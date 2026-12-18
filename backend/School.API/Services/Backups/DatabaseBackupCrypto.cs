using System.Security.Cryptography;
using System.Text;

namespace School.API.Services.Backups;

/// <summary>Streaming AES-256-CBC encrypt-then-HMAC-SHA256. Format: magic(16), IV(16), ciphertext, MAC(32).</summary>
public static class DatabaseBackupCrypto
{
    private static readonly byte[] Magic = Encoding.ASCII.GetBytes("SBS-BACKUP-V1!!\n");
    private static byte[] Derive(byte[] master, string purpose)
    {
        if (master.Length != 32) throw new ArgumentException("Expected a 32-byte master key.");
        return HMACSHA256.HashData(master, Encoding.UTF8.GetBytes(purpose));
    }
    public static async Task EncryptAsync(string input, string output, byte[] master, CancellationToken ct)
    {
        using var aes = Aes.Create(); aes.Key = Derive(master, "SBS backup encryption v1"); aes.GenerateIV();
        await using var source = File.OpenRead(input);
        await using var destination = new FileStream(output, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None);
        await destination.WriteAsync(Magic, ct); await destination.WriteAsync(aes.IV, ct);
        await using (var crypto = new CryptoStream(destination, aes.CreateEncryptor(), CryptoStreamMode.Write, leaveOpen: true))
        { await source.CopyToAsync(crypto, ct); await crypto.FlushFinalBlockAsync(ct); }
        await destination.FlushAsync(ct); destination.Position = 0;
        using var hmac = new HMACSHA256(Derive(master, "SBS backup authentication v1"));
        var tag = await hmac.ComputeHashAsync(destination, ct);
        await destination.WriteAsync(tag, ct); await destination.FlushAsync(ct);
    }
    public static async Task DecryptAsync(string input, string output, byte[] master, CancellationToken ct)
    {
        await using var source = File.OpenRead(input);
        if (source.Length < 80) throw new InvalidDataException("Invalid backup envelope.");
        var magic = new byte[16]; await source.ReadExactlyAsync(magic, ct);
        if (!magic.SequenceEqual(Magic)) throw new InvalidDataException("Unsupported backup format.");
        var iv = new byte[16]; await source.ReadExactlyAsync(iv, ct);
        source.Position = 0;
        using var hmac = new HMACSHA256(Derive(master, "SBS backup authentication v1"));
        var buffer = new byte[81920]; var remaining = source.Length - 32;
        while (remaining > 0)
        {
            var count = await source.ReadAsync(buffer.AsMemory(0, (int)Math.Min(buffer.Length, remaining)), ct);
            if (count == 0) throw new EndOfStreamException();
            hmac.TransformBlock(buffer, 0, count, null, 0); remaining -= count;
        }
        hmac.TransformFinalBlock([], 0, 0);
        var stored = new byte[32]; await source.ReadExactlyAsync(stored, ct);
        if (!CryptographicOperations.FixedTimeEquals(stored, hmac.Hash!)) throw new CryptographicException("Backup authentication failed: wrong key or damaged file.");
        source.Position = 32; remaining = source.Length - 64;
        using var aes = Aes.Create(); aes.Key = Derive(master, "SBS backup encryption v1"); aes.IV = iv;
        await using var destination = new FileStream(output, FileMode.CreateNew, FileAccess.Write, FileShare.None);
        try
        {
            await using var crypto = new CryptoStream(destination, aes.CreateDecryptor(), CryptoStreamMode.Write, leaveOpen: true);
            while (remaining > 0)
            {
                var count = await source.ReadAsync(buffer.AsMemory(0, (int)Math.Min(buffer.Length, remaining)), ct);
                if (count == 0) throw new EndOfStreamException();
                await crypto.WriteAsync(buffer.AsMemory(0, count), ct); remaining -= count;
            }
            await crypto.FlushFinalBlockAsync(ct);
        }
        catch { await destination.DisposeAsync(); File.Delete(output); throw; }
    }
}
