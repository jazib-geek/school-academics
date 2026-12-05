param()
$ErrorActionPreference = 'Stop'
$scriptPath = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../../employee-app/artifacts/employee-push-migration.sql')).Path
$databaseName = 'SbsEmployeePushCheck_' + [Guid]::NewGuid().ToString('N')
if ($databaseName -notmatch '^SbsEmployeePushCheck_[a-f0-9]{32}$') { throw 'Invalid disposable database name.' }
$server = '(localdb)\MSSQLLocalDB'
function Invoke-FixtureSql([string]$database, [string]$sql) {
    & sqlcmd -S $server -E -d $database -b -r 1 -Q $sql
    if ($LASTEXITCODE -ne 0) { throw 'Disposable migration fixture SQL failed.' }
}
try {
    Invoke-FixtureSql 'master' "CREATE DATABASE [$databaseName]"
    Invoke-FixtureSql $databaseName @'
CREATE TABLE dbo.__EFMigrationsHistory (MigrationId nvarchar(150) PRIMARY KEY, ProductVersion nvarchar(32) NOT NULL);
CREATE TABLE dbo.tblPermission (Id int IDENTITY PRIMARY KEY, Code nvarchar(100) NOT NULL UNIQUE,
    IsActive bit NOT NULL, ModuleHead nvarchar(200) NOT NULL, Name nvarchar(200) NOT NULL, SortOrder int NOT NULL);
CREATE TABLE dbo.tblUserRights (ModuleCode nvarchar(100));
'@
    & sqlcmd -S $server -E -d $databaseName -b -r 1 -i $scriptPath
    if ($LASTEXITCODE -ne 0) { throw 'Fresh migration failed.' }
    Invoke-FixtureSql $databaseName @'
IF (SELECT COUNT(*) FROM sys.tables WHERE name IN ('EmployeeNotice','EmployeeAnnouncement','EmployeePushDevice','EmployeePushDelivery')) <> 4
    THROW 50001, 'Missing notification table', 1;
IF (SELECT COUNT(*) FROM dbo.tblPermission WHERE Code = 'manage_employee_announcements') <> 1
    THROW 50002, 'Missing notification permission', 1;
INSERT dbo.EmployeeNotice(Id, EmployeeId, EventKey, Type, Title, Body, Link, CreatedAtUtc)
VALUES (NEWID(), 42, 'fixture', 'campus_announcement', 'Fixture', 'Fixture', '/employee/announcements', SYSUTCDATETIME());
DELETE dbo.__EFMigrationsHistory WHERE MigrationId = '20261205090000_AddEmployeePush';
'@
    & sqlcmd -S $server -E -d $databaseName -b -r 1 -i $scriptPath
    if ($LASTEXITCODE -ne 0) { throw 'Existing-schema adoption failed.' }
    & sqlcmd -S $server -E -d $databaseName -b -r 1 -i $scriptPath
    if ($LASTEXITCODE -ne 0) { throw 'Idempotent repeat failed.' }
    Invoke-FixtureSql $databaseName @'
IF (SELECT COUNT(*) FROM dbo.EmployeeNotice WHERE EventKey = 'fixture') <> 1
    THROW 50003, 'Existing notification was not preserved', 1;
IF (SELECT COUNT(*) FROM dbo.tblPermission WHERE Code = 'manage_employee_announcements') <> 1
    THROW 50004, 'Duplicate notification permission', 1;
IF (SELECT COUNT(*) FROM dbo.__EFMigrationsHistory WHERE MigrationId = '20261205090000_AddEmployeePush') <> 1
    THROW 50005, 'Migration history mismatch', 1;
'@
    Write-Output 'PASS: SQL Server migration creates schema, adopts existing tables without data loss, and repeats idempotently.'
} finally {
    # Only the explicitly generated fixture database on this fixed local server.
    if ($databaseName -match '^SbsEmployeePushCheck_[a-f0-9]{32}$') {
        Invoke-FixtureSql 'master' "IF DB_ID(N'$databaseName') IS NOT NULL BEGIN ALTER DATABASE [$databaseName] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [$databaseName]; END"
    }
}
