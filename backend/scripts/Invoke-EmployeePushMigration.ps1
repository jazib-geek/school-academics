param(
    [switch]$Apply,
    [switch]$IncludeSubjectMigration,
    [string[]]$Campus = @(),
    [string]$MigrationSql = (Join-Path $PSScriptRoot '../../employee-app/artifacts/employee-push-migration.sql')
)
$ErrorActionPreference = 'Stop'
$migrationId = '20261205090000_AddEmployeePush'
$subjectMigrationId = '20261205082415_AddSubjectMasterIsActive'
$campuses = @{}
foreach ($file in @('appsettings.json', 'appsettings.Development.json')) {
    $configuration = Get-Content -LiteralPath (Join-Path $PSScriptRoot "../School.API/$file") -Raw | ConvertFrom-Json
    foreach ($property in $configuration.CampusSettings.Campuses.PSObject.Properties) {
        $campuses[$property.Name] = [string]$property.Value
    }
}
Get-ChildItem Env: | Where-Object Name -match '^CampusSettings(:|__)Campuses(:|__)' | ForEach-Object {
    $campuses[($_.Name -split ':|__')[-1]] = $_.Value
}
foreach ($key in $Campus) { if (-not $campuses.ContainsKey($key)) { throw "Unknown campus: $key" } }
$keys = @($campuses.Keys | Where-Object { if ($Campus.Count) { $_ -in $Campus } else { $_ -ne 'local' } } | Sort-Object)
if (-not $keys.Count) { throw 'No campuses selected.' }
$sql = Get-Content -LiteralPath $MigrationSql -Raw
if (-not $sql.Contains($migrationId) -or $sql -match '(?im)^\s*(DROP|DELETE|UPDATE|TRUNCATE|ALTER)\b') {
    throw 'Expected the reviewed additive employee-push SQL only.'
}
$batches = @([regex]::Split($sql, '(?im)^\s*GO\s*\r?$') | Where-Object { $_.Trim() })

function New-Connection([string]$key) {
    $builder = New-Object System.Data.SqlClient.SqlConnectionStringBuilder($campuses[$key])
    $builder['Connect Timeout'] = 15
    return New-Object System.Data.SqlClient.SqlConnection($builder.ConnectionString)
}
function Invoke-Sql($connection, [string]$text, $transaction = $null, [switch]$Scalar) {
    $command = $connection.CreateCommand()
    $command.CommandText = $text
    $command.CommandTimeout = 90
    $command.Transaction = $transaction
    try {
        if ($Scalar) { return $command.ExecuteScalar() }
        $null = $command.ExecuteNonQuery()
    } finally { $command.Dispose() }
}

$preflightSql = @'
IF OBJECT_ID(N'dbo.__EFMigrationsHistory',N'U') IS NULL
 THROW 51001, 'Missing dbo migration history. Review before migration.',1;
IF OBJECT_ID(N'dbo.tblPermission',N'U') IS NULL
 THROW 51002, 'Missing campus permissions table.',1;
IF EXISTS(SELECT 1 FROM dbo.tblPermission WHERE Id=154 AND Code<>N'manage_employee_announcements')
 THROW 51003, 'Permission 154 is occupied by a different permission.',1;
IF EXISTS(SELECT 1 FROM dbo.tblPermission WHERE Code=N'manage_employee_announcements' AND Id<>154)
 THROW 51004, 'Announcement permission uses an unexpected ID.',1;
'@

$validationSql = @'
DECLARE @expected TABLE(T sysname,C sysname,Y sysname,L int,N bit);
INSERT @expected VALUES
('EmployeeNotice','Id','uniqueidentifier',16,0),('EmployeeNotice','EmployeeId','int',4,0),
('EmployeeNotice','EventKey','nvarchar',360,0),('EmployeeNotice','Type','nvarchar',128,0),
('EmployeeNotice','Title','nvarchar',320,0),('EmployeeNotice','Body','nvarchar',2000,0),
('EmployeeNotice','Link','nvarchar',600,0),('EmployeeNotice','CreatedAtUtc','datetime2',8,0),('EmployeeNotice','ReadAtUtc','datetime2',8,1),
('EmployeeAnnouncement','Id','uniqueidentifier',16,0),('EmployeeAnnouncement','Title','nvarchar',320,0),
('EmployeeAnnouncement','Message','nvarchar',2000,0),('EmployeeAnnouncement','EmployeeId','int',4,1),
('EmployeeAnnouncement','SenderUserId','int',4,0),('EmployeeAnnouncement','SenderName','nvarchar',200,0),
('EmployeeAnnouncement','RecipientCount','int',4,0),('EmployeeAnnouncement','QueuedDeviceCount','int',4,0),('EmployeeAnnouncement','CreatedAtUtc','datetime2',8,0),
('EmployeePushDevice','Id','uniqueidentifier',16,0),('EmployeePushDevice','InstallationId','uniqueidentifier',16,0),
('EmployeePushDevice','Fid','nvarchar',256,0),('EmployeePushDevice','FidHash','varchar',64,0),
('EmployeePushDevice','Campus','nvarchar',100,0),('EmployeePushDevice','EmployeeId','int',4,0),
('EmployeePushDevice','RegistrationVersion','uniqueidentifier',16,0),('EmployeePushDevice','IsActive','bit',1,0),('EmployeePushDevice','UpdatedAtUtc','datetime2',8,0),
('EmployeePushDelivery','Id','bigint',8,0),('EmployeePushDelivery','NoticeId','uniqueidentifier',16,0),
('EmployeePushDelivery','DeviceId','uniqueidentifier',16,0),('EmployeePushDelivery','RegistrationVersion','uniqueidentifier',16,0),
('EmployeePushDelivery','Attempts','int',4,0),('EmployeePushDelivery','NextAttemptUtc','datetime2',8,0),
('EmployeePushDelivery','CompletedAtUtc','datetime2',8,1),('EmployeePushDelivery','LeaseUntilUtc','datetime2',8,1),
('EmployeePushDelivery','LeaseId','uniqueidentifier',16,1),('EmployeePushDelivery','Outcome','nvarchar',64,1);
IF EXISTS(SELECT 1 FROM @expected e WHERE OBJECT_ID(N'dbo.'+e.T,N'U') IS NOT NULL AND NOT EXISTS(
 SELECT 1 FROM sys.columns c JOIN sys.types y ON c.user_type_id=y.user_type_id
 WHERE c.object_id=OBJECT_ID(N'dbo.'+e.T) AND c.name=e.C AND y.name=e.Y AND c.max_length=e.L AND c.is_nullable=e.N))
 THROW 51005, 'Existing employee-push columns differ from the reviewed schema.',1;
IF EXISTS(SELECT 1 FROM (VALUES
 ('EmployeeNotice','PK_EmployeeNotice',1),('EmployeeNotice','IX_EmployeeNotice_EventKey',1),('EmployeeNotice','IX_EmployeeNotice_EmployeeId_CreatedAtUtc',0),
 ('EmployeeAnnouncement','PK_EmployeeAnnouncement',1),('EmployeeAnnouncement','IX_EmployeeAnnouncement_CreatedAtUtc',0),
 ('EmployeePushDevice','PK_EmployeePushDevice',1),('EmployeePushDevice','IX_EmployeePushDevice_InstallationId',1),('EmployeePushDevice','IX_EmployeePushDevice_FidHash',1),('EmployeePushDevice','IX_EmployeePushDevice_Campus_EmployeeId_IsActive',0),
 ('EmployeePushDelivery','PK_EmployeePushDelivery',1),('EmployeePushDelivery','IX_EmployeePushDelivery_NoticeId_DeviceId',1),('EmployeePushDelivery','IX_EmployeePushDelivery_CompletedAtUtc_NextAttemptUtc',0)
) e(T,I,U) WHERE OBJECT_ID(N'dbo.'+e.T,N'U') IS NOT NULL AND NOT EXISTS(
 SELECT 1 FROM sys.indexes i WHERE i.object_id=OBJECT_ID(N'dbo.'+e.T) AND i.name=e.I AND i.is_unique=e.U AND i.is_disabled=0))
 THROW 51006, 'Existing employee-push indexes differ from the reviewed schema.',1;
IF OBJECT_ID(N'dbo.EmployeePushDelivery',N'U') IS NOT NULL AND NOT EXISTS(
 SELECT 1 FROM sys.foreign_keys WHERE parent_object_id=OBJECT_ID(N'dbo.EmployeePushDelivery')
 AND referenced_object_id=OBJECT_ID(N'dbo.EmployeeNotice') AND delete_referential_action=1 AND is_disabled=0)
 THROW 51007, 'Employee-push notice/delivery foreign key differs from the reviewed schema.',1;
'@
$postflightSql = $validationSql + @"
IF (SELECT COUNT(*) FROM sys.tables WHERE schema_id=SCHEMA_ID(N'dbo') AND name IN
 (N'EmployeeNotice',N'EmployeeAnnouncement',N'EmployeePushDevice',N'EmployeePushDelivery'))<>4
 THROW 51008, 'Employee-push table verification failed.',1;
IF (SELECT COUNT(*) FROM dbo.tblPermission WHERE Id=154 AND Code=N'manage_employee_announcements' AND IsActive=1)<>1
 THROW 51009, 'Announcement permission verification failed.',1;
IF (SELECT COUNT(*) FROM dbo.__EFMigrationsHistory WHERE MigrationId=N'$migrationId')<>1
 THROW 51010, 'Employee-push migration history verification failed.',1;
"@

$subjectPreflightSql = @"
IF OBJECT_ID(N'dbo.tblSubjectMaster',N'U') IS NULL
 THROW 51011, 'Missing subject master table.',1;
IF COL_LENGTH(N'dbo.tblSubjectMaster',N'IsActive') IS NOT NULL AND NOT EXISTS(
 SELECT 1 FROM sys.columns c JOIN sys.types t ON c.user_type_id=t.user_type_id
 WHERE c.object_id=OBJECT_ID(N'dbo.tblSubjectMaster') AND c.name=N'IsActive' AND t.name=N'bit' AND c.is_nullable=1)
 THROW 51012, 'Subject IsActive must be nullable bit. Review existing schema.',1;
IF EXISTS(SELECT 1 FROM dbo.__EFMigrationsHistory WHERE MigrationId=N'$subjectMigrationId')
 AND COL_LENGTH(N'dbo.tblSubjectMaster',N'IsActive') IS NULL
 THROW 51013, 'Subject migration history exists but column is missing.',1;
"@
$subjectApplySql = @"
IF NOT EXISTS(SELECT 1 FROM dbo.__EFMigrationsHistory WHERE MigrationId=N'$subjectMigrationId')
BEGIN
 IF COL_LENGTH(N'dbo.tblSubjectMaster',N'IsActive') IS NULL
   ALTER TABLE dbo.tblSubjectMaster ADD IsActive bit NULL;
 INSERT dbo.__EFMigrationsHistory(MigrationId,ProductVersion) VALUES(N'$subjectMigrationId',N'9.0.13');
END;
"@
$subjectPostflightSql = $subjectPreflightSql + @"
IF COL_LENGTH(N'dbo.tblSubjectMaster',N'IsActive') IS NULL OR NOT EXISTS(
 SELECT 1 FROM dbo.__EFMigrationsHistory WHERE MigrationId=N'$subjectMigrationId')
 THROW 51014, 'Subject migration verification failed.',1;
"@

$report = @()
# Audit every selected campus before applying anything.
foreach ($key in $keys) {
    $connection = New-Connection $key
    try {
        $connection.Open()
        Invoke-Sql $connection ($preflightSql + $validationSql)
        if ($IncludeSubjectMigration) { Invoke-Sql $connection $subjectPreflightSql }
        $latest = Invoke-Sql $connection 'SELECT MAX(MigrationId) FROM dbo.__EFMigrationsHistory' -Scalar
        $applied = [int](Invoke-Sql $connection "SELECT COUNT(*) FROM dbo.__EFMigrationsHistory WHERE MigrationId=N'$migrationId'" -Scalar) -eq 1
        if ($applied) { Invoke-Sql $connection $postflightSql }
        $report += [pscustomobject]@{Campus=$key;Database=$connection.Database;LatestBefore=[string]$latest;AlreadyApplied=$applied;Verified=$false}
        Write-Output "PREFLIGHT OK: $key / $($connection.Database) / alreadyApplied=$applied / latest=$latest"
    } finally { $connection.Dispose() }
}
if (-not $Apply) { Write-Output 'Read-only preflight passed. Use -Apply to run the selected migration(s).'; return }

foreach ($target in $report) {
    $connection = New-Connection $target.Campus
    try {
        $connection.Open()
        $transaction = $connection.BeginTransaction()
        try {
            Invoke-Sql $connection 'SET XACT_ABORT ON; SET LOCK_TIMEOUT 15000;' $transaction
            Invoke-Sql $connection ($preflightSql + $validationSql) $transaction
            if ($IncludeSubjectMigration) {
                Invoke-Sql $connection $subjectPreflightSql $transaction
                Invoke-Sql $connection $subjectApplySql $transaction
                Invoke-Sql $connection $subjectPostflightSql $transaction
            }
            foreach ($batch in $batches) { Invoke-Sql $connection $batch $transaction }
            Invoke-Sql $connection $postflightSql $transaction
            $transaction.Commit()
        } catch { $transaction.Rollback(); throw } finally { $transaction.Dispose() }
        Invoke-Sql $connection $postflightSql
        if ($IncludeSubjectMigration) { Invoke-Sql $connection $subjectPostflightSql }
        $target.Verified = $true
        Write-Output "VERIFIED: $($target.Campus) / $($connection.Database) / $migrationId"
    } finally { $connection.Dispose() }
}
$reportDirectory = Join-Path $PSScriptRoot '../artifacts'
New-Item -ItemType Directory -Path $reportDirectory -Force | Out-Null
$reportPath = Join-Path $reportDirectory ('employee-push-migration-' + [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss') + '.json')
[pscustomobject]@{CompletedAtUtc=[DateTime]::UtcNow.ToString('o');Migration=$migrationId;SubjectMigrationIncluded=[bool]$IncludeSubjectMigration;Targets=$report} |
    ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $reportPath -Encoding UTF8
Write-Output "Migration audit: $reportPath"
