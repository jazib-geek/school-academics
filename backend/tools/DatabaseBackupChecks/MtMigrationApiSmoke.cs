using System.IdentityModel.Tokens.Jwt;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;
using Microsoft.IdentityModel.Tokens;
using School.API.Services.Backups;

internal static class MtMigrationApiSmoke
{
    public static async Task RunAsync(string backend, string reports)
    {
        var config = new ConfigurationBuilder().AddJsonFile(Path.Combine(backend, "School.API", "appsettings.json"))
            .AddJsonFile(Path.Combine(backend, "School.API", "appsettings.Development.json")).Build();
        var connection = config["CampusSettings:Campuses:mt"]!;
        if (!DatabaseBackupOptions.IsAzureSql(connection) || new SqlConnectionStringBuilder(connection).InitialCatalog != "dbSBS_MT")
            throw new Exception("The local MT configuration must target the verified Azure database before smoke testing.");
        int actor, expected;
        await using (var c = new SqlConnection(connection))
        {
            await c.OpenAsync(); await using var q = c.CreateCommand();
            q.CommandText = "SELECT TOP(1) ID FROM dbo.tblUser WHERE IsActive=1 AND IsSuperAdmin=1 ORDER BY ID";
            actor = Convert.ToInt32(await q.ExecuteScalarAsync());
            if (actor <= 0) throw new Exception("No active MT super administrator for the read-only permission check.");
            q.CommandText = "SELECT COUNT(*) FROM dbo.tblSection WHERE ClassName IS NOT NULL AND ClassName<>N'' AND (IsActive=1 OR IsActive IS NULL)";
            expected = Convert.ToInt32(await q.ExecuteScalarAsync());
        }
        var token = new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken(config["JwtSettings:Issuer"], config["JwtSettings:Audience"],
            [new Claim("Campus", "mt"), new Claim("FamilyDbId", actor.ToString()), new Claim("FamilyID", "")],
            expires: DateTime.UtcNow.AddMinutes(3), signingCredentials: new SigningCredentials(
                new SymmetricSecurityKey(Encoding.UTF8.GetBytes(config["JwtSettings:Key"]!)), SecurityAlgorithms.HmacSha256)));
        using var handler = new HttpClientHandler { ServerCertificateCustomValidationCallback = HttpClientHandler.DangerousAcceptAnyServerCertificateValidator };
        using var client = new HttpClient(handler) { BaseAddress = new Uri("https://localhost:7093"), Timeout = TimeSpan.FromSeconds(90) };
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        client.DefaultRequestHeaders.Add("X-Campus", "mt");
        async Task<JsonElement> Read(string path)
        {
            using var response = await client.GetAsync(path);
            if (!response.IsSuccessStatusCode) throw new Exception($"Local MT read {path} returned HTTP {(int)response.StatusCode}.");
            var json = await response.Content.ReadFromJsonAsync<JsonElement>();
            if (!json.GetProperty("success").GetBoolean()) throw new Exception("API read returned unsuccessful envelope.");
            return json.GetProperty("data").Clone();
        }
        var classes = await Read("/api/Class");
        if (classes.GetArrayLength() != expected) throw new Exception("Class count does not match MT Azure data.");
        var backup = await Read("/api/campus/database-backup");
        if (backup.GetProperty("campus").GetString() != "mt" || !backup.GetProperty("backup").GetProperty("eligible").GetBoolean())
            throw new Exception("MT Azure backup eligibility was not activated in the running local API.");
        var report = new { success = true, campus = "mt", database = "dbSBS_MT", expectedClasses = expected, actualClasses = classes.GetArrayLength(),
            classReadHttpStatus = 200, backupStatusHttpStatus = 200, backupEnabled = backup.GetProperty("backup").GetProperty("enabled").GetBoolean(),
            workerReady = backup.GetProperty("backup").GetProperty("workerReady").GetBoolean(),
            authentication = "Ephemeral local signed token for an existing MT super administrator; not persisted", businessWrites = false, checkedAtUtc = DateTime.UtcNow };
        await File.WriteAllTextAsync(Path.Combine(reports, "MT-local-api-verification.json"), JsonSerializer.Serialize(report, new JsonSerializerOptions { WriteIndented = true }));
        Console.WriteLine($"PASS Local MT class read: HTTP 200; {expected} classes match Azure. Backup status: HTTP 200; enabled={report.backupEnabled}, workerReady={report.workerReady}.");
    }
}
