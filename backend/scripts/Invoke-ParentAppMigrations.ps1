param(
    [switch]$Apply,
    [string[]]$Campus = @(),
    [string]$ReleaseDirectory = (Join-Path $PSScriptRoot '../../artifacts/parents-app-1.0.3-build13')
)
$ErrorActionPreference = 'Stop'
$reportDirectory = Join-Path $PSScriptRoot '../../artifacts/parent-app-live-migration'
New-Item -ItemType Directory -Force -Path $reportDirectory | Out-Null
$reportPath = Join-Path $reportDirectory $(if ($Apply) {'applied.json'} else {'preflight.json'})
$ids = @('20261127083558_AddParentAnnouncementPush','20261127092452_AddClassDiaryParentPush',
         '20261217073445_AddParentLeaveDecisionPush','20261217082525_AddParentComplaints')
$campuses = @{}
foreach ($file in @('appsettings.json','appsettings.Development.json')) {
    try {
        $config = Get-Content -LiteralPath (Join-Path $PSScriptRoot "../School.API/$file") -Raw | ConvertFrom-Json
        foreach ($property in $config.CampusSettings.Campuses.PSObject.Properties) { $campuses[$property.Name] = [string]$property.Value }
    } catch { throw 'Unable to read API campus configuration.' }
}
Get-ChildItem Env: | Where-Object Name -match '^CampusSettings(:|__)Campuses(:|__)' | ForEach-Object {
    $campuses[($_.Name -split ':|__')[-1]] = $_.Value
}
$keys = @($campuses.Keys | Where-Object {$_ -ne 'local' -and (!$Campus.Count -or $_ -in $Campus)} | Sort-Object)
if (!$keys.Count) {throw 'No live campuses selected.'}
foreach ($key in $Campus) {if ($key -eq 'local' -or $key -notin $keys) {throw 'Requested campus is not in the live campus allowlist.'}}
$specifications = @(
    @{File='parent-push-prerequisites.sql';Ids=$ids[0..1]},
    @{File='leave-push-migration.sql';Ids=@($ids[2])},
    @{File='complaints-migration.sql';Ids=@($ids[3])}
)
foreach ($spec in $specifications) {
    $spec.Sql = Get-Content -LiteralPath (Join-Path $ReleaseDirectory $spec.File) -Raw
    $found = @([regex]::Matches($spec.Sql,"\d{14}_[A-Za-z0-9_]+") | ForEach-Object {$_.Value} | Sort-Object -Unique)
    if (@(Compare-Object @($spec.Ids | Sort-Object) $found).Count) {throw 'Migration SQL contains an unexpected migration ID.'}
    if ($spec.Sql -match '(?im)^\s*(DELETE|UPDATE|TRUNCATE|DROP\s+TABLE|DROP\s+COLUMN)\b') {throw 'Unexpected data-destructive SQL in selected parent migrations.'}
    $spec.Hash = (Get-FileHash -LiteralPath (Join-Path $ReleaseDirectory $spec.File) -Algorithm SHA256).Hash
    $spec.Batches = @([regex]::Split($spec.Sql,'(?im)^\s*GO\s*\r?$') | Where-Object {$_.Trim()})
}
# Derive exact new-table columns from the reviewed SQL without changing its statements.
$expectedColumns = @()
foreach ($table in [regex]::Matches($specifications[2].Sql,'(?s)CREATE TABLE \[dbo\]\.\[(\w+)\] \((.*?)\r?\n    \);')) {
    foreach ($column in [regex]::Matches($table.Groups[2].Value,'(?m)^\s*\[(\w+)\] (\w+)(?:\((\d+|max)\))? (NOT NULL|NULL)( IDENTITY)?,')) {
        $name=$column.Groups[1].Value; $type=$column.Groups[2].Value; $size=$column.Groups[3].Value
        $length=switch ($type) {'int' {4} 'bigint' {8} 'bit' {1} 'date' {3} 'datetime2' {8} 'uniqueidentifier' {16} 'nvarchar' {if($size -eq 'max'){-1}else{[int]$size*2}} default {throw 'Unexpected generated complaint column type.'}}
        $nullable=if($column.Groups[4].Value -eq 'NULL'){1}else{0};$identity=if($column.Groups[5].Success){1}else{0}
        $expectedColumns += "(N'$($table.Groups[1].Value)',N'$name',N'$type',$length,$nullable,$identity)"
    }
}
if ($expectedColumns.Count -ne 47) {throw "Unexpected generated complaint column count: $($expectedColumns.Count). Review SQL before running."}
$columnValidation = @"
DECLARE @expected TABLE(T sysname,C sysname,Y sysname,L int,N bit,I bit);
INSERT @expected VALUES $($expectedColumns -join ',');
IF EXISTS(SELECT 1 FROM @expected e WHERE OBJECT_ID(N'dbo.'+e.T,N'U') IS NOT NULL AND NOT EXISTS(
 SELECT 1 FROM sys.columns c JOIN sys.types y ON y.user_type_id=c.user_type_id
 WHERE c.object_id=OBJECT_ID(N'dbo.'+e.T) AND c.name=e.C AND y.name=e.Y AND c.max_length=e.L AND c.is_nullable=e.N AND c.is_identity=e.I))
 THROW 51101,'Complaint columns differ from reviewed schema.',1;
"@
$indexes = @(
 "(N'ParentComplaint',N'PK_ParentComplaint',1)","(N'ParentComplaint',N'IX_ParentComplaint_FamilyDbId_RequestId',1)",
 "(N'ParentComplaint',N'IX_ParentComplaint_StudentId',1)","(N'ParentComplaint',N'IX_ParentComplaint_Status_UpdatedAtPkt',0)",
 "(N'ParentComplaintSetting',N'PK_ParentComplaintSetting',1)","(N'ParentComplaintEvent',N'PK_ParentComplaintEvent',1)",
 "(N'ParentComplaintEvent',N'IX_ParentComplaintEvent_ComplaintId_RequestId',1)","(N'ParentComplaintEvent',N'IX_ParentComplaintEvent_PublishedAtUtc_LeaseUntilUtc',0)",
 "(N'ParentComplaintRead',N'PK_ParentComplaintRead',1)","(N'ParentComplaintDelivery',N'PK_ParentComplaintDelivery',1)",
 "(N'ParentComplaintDelivery',N'IX_ParentComplaintDelivery_CompletedAtUtc_NextAttemptUtc',0)","(N'ParentComplaintDelivery',N'IX_ParentComplaintDelivery_DeviceId',0)",
 "(N'ParentComplaintDelivery',N'IX_ParentComplaintDelivery_EventId_DeviceId',1)"
)
$schemaValidation = $columnValidation + @"
IF EXISTS(SELECT 1 FROM (VALUES $($indexes -join ',')) e(T,I,U)
 WHERE OBJECT_ID(N'dbo.'+e.T,N'U') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM sys.indexes i
 WHERE i.object_id=OBJECT_ID(N'dbo.'+e.T) AND i.name=e.I AND i.is_unique=e.U AND i.is_disabled=0))
 THROW 51102,'Complaint indexes differ from reviewed schema.',1;
"@
function Invoke-Query($connection,[string]$sql,$transaction=$null,[switch]$Scalar) {
    $command=$connection.CreateCommand();$command.CommandText=$sql;$command.CommandTimeout=60;$command.Transaction=$transaction
    try {if($Scalar){return $command.ExecuteScalar()};$null=$command.ExecuteNonQuery()} finally {$command.Dispose()}
}
function Open-Campus([string]$key) {
    $builder=New-Object System.Data.SqlClient.SqlConnectionStringBuilder($campuses[$key]);$builder['Connect Timeout']=12
    if ($builder.DataSource -match '^(localhost|\.|\(local\)|127\.0\.0\.1)(\\|,|$)') {throw 'A live campus resolves to a local SQL Server. Refusing.'}
    $connection=New-Object System.Data.SqlClient.SqlConnection($builder.ConnectionString);$connection.Open();return $connection
}
$preflightSql = @'
IF OBJECT_ID(N'dbo.__EFMigrationsHistory',N'U') IS NULL OR OBJECT_ID(N'dbo.tblStudent',N'U') IS NULL
 OR OBJECT_ID(N'dbo.tblPermission',N'U') IS NULL OR OBJECT_ID(N'dbo.tblNewsAndEvents',N'U') IS NULL
 OR OBJECT_ID(N'dbo.tblStudentLeaveApplication',N'U') IS NULL
 THROW 51103,'Required campus base schema is missing.',1;
IF EXISTS(SELECT 1 FROM dbo.tblPermission WHERE (Id=156 AND Code<>N'view_parent_complaints') OR (Id=157 AND Code<>N'manage_parent_complaints')
 OR (Code=N'view_parent_complaints' AND Id<>156) OR (Code=N'manage_parent_complaints' AND Id<>157))
 THROW 51104,'Complaint permission catalog conflict.',1;
IF NOT EXISTS(SELECT 1 FROM dbo.__EFMigrationsHistory WHERE MigrationId=N'20261127083558_AddParentAnnouncementPush')
 AND (OBJECT_ID(N'dbo.ParentPushDevice',N'U') IS NOT NULL OR OBJECT_ID(N'dbo.ParentAnnouncementPush',N'U') IS NOT NULL OR OBJECT_ID(N'dbo.ParentPushDelivery',N'U') IS NOT NULL)
 THROW 51105,'Parent-push tables exist without their migration history.',1;
IF EXISTS(SELECT 1 FROM dbo.__EFMigrationsHistory WHERE MigrationId=N'20261127083558_AddParentAnnouncementPush')
 AND (OBJECT_ID(N'dbo.ParentPushDevice',N'U') IS NULL OR OBJECT_ID(N'dbo.ParentAnnouncementPush',N'U') IS NULL OR OBJECT_ID(N'dbo.ParentPushDelivery',N'U') IS NULL)
 THROW 51106,'Parent-push history exists but tables are missing.',1;
IF NOT EXISTS(SELECT 1 FROM dbo.__EFMigrationsHistory WHERE MigrationId=N'20261217073445_AddParentLeaveDecisionPush')
 AND COL_LENGTH(N'dbo.ParentAnnouncementPush',N'LeaveApplicationId') IS NOT NULL
 THROW 51107,'Leave-push column exists without its migration history.',1;
IF NOT EXISTS(SELECT 1 FROM dbo.__EFMigrationsHistory WHERE MigrationId=N'20261217082525_AddParentComplaints')
 AND (EXISTS(SELECT 1 FROM sys.tables WHERE schema_id=SCHEMA_ID(N'dbo') AND name IN
 (N'ParentComplaint',N'ParentComplaintSetting',N'ParentComplaintEvent',N'ParentComplaintRead',N'ParentComplaintDelivery'))
 OR EXISTS(SELECT 1 FROM dbo.tblPermission WHERE Id IN(156,157)))
 THROW 51108,'Complaint schema or permissions exist without migration history.',1;
'@
$postflightSql = $schemaValidation + @'
IF (SELECT COUNT(*) FROM sys.tables WHERE schema_id=SCHEMA_ID(N'dbo') AND name IN
 (N'ParentComplaint',N'ParentComplaintSetting',N'ParentComplaintEvent',N'ParentComplaintRead',N'ParentComplaintDelivery'))<>5
 THROW 51109,'Complaint table verification failed.',1;
IF (SELECT COUNT(*) FROM dbo.__EFMigrationsHistory WHERE MigrationId IN
 (N'20261127083558_AddParentAnnouncementPush',N'20261127092452_AddClassDiaryParentPush',N'20261217073445_AddParentLeaveDecisionPush',N'20261217082525_AddParentComplaints'))<>4
 THROW 51110,'Parent-app migration history verification failed.',1;
IF (SELECT COUNT(*) FROM dbo.tblPermission WHERE (Id=156 AND Code=N'view_parent_complaints' AND IsActive=1)
 OR (Id=157 AND Code=N'manage_parent_complaints' AND IsActive=1))<>2
 THROW 51111,'Complaint permission verification failed.',1;
IF NOT EXISTS(SELECT 1 FROM dbo.ParentComplaintSetting WHERE Id=1)
 THROW 51112,'Complaint setting seed is missing.',1;
IF NOT EXISTS(SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID(N'dbo.ParentComplaint') AND name=N'IX_ParentComplaint_StudentId'
 AND is_unique=1 AND has_filter=1 AND REPLACE(REPLACE(filter_definition,' ',''),'(', '') LIKE '%[[]IsOpen]=1%')
 THROW 51113,'One-active-complaint filtered index is missing.',1;
IF (SELECT COUNT(*) FROM sys.foreign_keys WHERE name IN
 (N'FK_ParentComplaint_tblStudent_StudentId',N'FK_ParentComplaintEvent_ParentComplaint_ComplaintId',N'FK_ParentComplaintRead_ParentComplaint_ComplaintId',
 N'FK_ParentComplaintDelivery_ParentComplaintEvent_EventId',N'FK_ParentComplaintDelivery_ParentPushDevice_DeviceId') AND is_disabled=0 AND is_not_trusted=0)<>5
 THROW 51114,'Complaint foreign key verification failed.',1;
IF NOT EXISTS(SELECT 1 FROM sys.check_constraints WHERE parent_object_id=OBJECT_ID(N'dbo.ParentComplaint')
 AND name=N'CK_ParentComplaint_Open' AND is_disabled=0 AND is_not_trusted=0)
 THROW 51115,'Complaint workflow constraint is missing.',1;
IF COL_LENGTH(N'dbo.ParentAnnouncementPush',N'LeaveApplicationId') IS NULL
 OR NOT EXISTS(SELECT 1 FROM sys.foreign_keys WHERE name=N'FK_ParentAnnouncementPush_tblStudentLeaveApplication_LeaveApplicationId' AND is_disabled=0 AND is_not_trusted=0)
 OR NOT EXISTS(SELECT 1 FROM sys.check_constraints WHERE name=N'CK_ParentPush_Audience' AND is_disabled=0 AND is_not_trusted=0 AND definition LIKE '%LeaveApplicationId%')
 THROW 51116,'Leave-push schema verification failed.',1;
'@
$report=[ordered]@{StartedAtUtc=[DateTime]::UtcNow.ToString('o');Apply=[bool]$Apply;MigrationIds=$ids;Scripts=@($specifications|ForEach-Object{@{File=$_.File;Sha256=$_.Hash}});Targets=@();Completed=$false;CompletedAtUtc=$null;FailureType=$null;SqlErrorNumber=$null}
function Save-Report { $report|ConvertTo-Json -Depth 9|Set-Content -LiteralPath $reportPath -Encoding UTF8 }
try {
    # Inspect ALL targets before performing any production write.
    foreach($key in $keys) {
        $connection=$null
        try {
            $connection=Open-Campus $key
            Invoke-Query $connection ($preflightSql+$schemaValidation)
            $applied=@();foreach($id in $ids){if([int](Invoke-Query $connection "SELECT COUNT(*) FROM dbo.__EFMigrationsHistory WHERE MigrationId=N'$id'" -Scalar) -eq 1){$applied+=$id}}
            if($applied.Count -eq 4){Invoke-Query $connection $postflightSql}
            $enabled=$null;if($ids[3] -in $applied){$enabled=[bool](Invoke-Query $connection 'SELECT Enabled FROM dbo.ParentComplaintSetting WHERE Id=1' -Scalar)}
            $row=[ordered]@{Campus=$key;Database=$connection.Database;AppliedBefore=$applied;Pending=@($ids|Where-Object{$_ -notin $applied});EnabledBefore=$enabled;EnabledAfter=$null;Verified=$false;Committed=$false;AppliedNow=@()}
            $report.Targets+=,$row;Save-Report
            Write-Output "PREFLIGHT OK: $key / $($connection.Database) / pending $($row.Pending.Count)"
        } finally {if($connection){$connection.Dispose()}}
    }
    if(!$Apply){$report.Completed=$true;Save-Report;Write-Output "Read-only preflight complete: $reportPath";return}
    foreach($target in $report.Targets){
        $connection=$null;$transaction=$null
        try {
            $connection=Open-Campus $target.Campus;$transaction=$connection.BeginTransaction()
            Invoke-Query $connection "SET XACT_ABORT ON; SET LOCK_TIMEOUT 10000; DECLARE @r int; EXEC @r=sys.sp_getapplock @Resource=N'SBS.ParentAppMigrations',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=10000; IF @r<0 THROW 51117,'Could not obtain parent migration lock.',1;" $transaction
            Invoke-Query $connection ($preflightSql+$schemaValidation) $transaction
            foreach($spec in $specifications){foreach($batch in $spec.Batches){Invoke-Query $connection $batch $transaction}}
            Invoke-Query $connection $postflightSql $transaction
            $enabled=[bool](Invoke-Query $connection 'SELECT Enabled FROM dbo.ParentComplaintSetting WHERE Id=1' $transaction -Scalar)
            if($null -eq $target.EnabledBefore -and $enabled){throw 'A new campus complaint setting unexpectedly became enabled.'}
            if($null -ne $target.EnabledBefore -and $enabled -ne $target.EnabledBefore){throw 'Existing complaint setting changed unexpectedly.'}
            $transaction.Commit();$target.Committed=$true;$target.AppliedNow=@($target.Pending);Save-Report
            Invoke-Query $connection $postflightSql
            $target.EnabledAfter=[bool](Invoke-Query $connection 'SELECT Enabled FROM dbo.ParentComplaintSetting WHERE Id=1' -Scalar)
            $target.Verified=$true;Save-Report
            Write-Output "VERIFIED: $($target.Campus) / $($target.Database) / complaint enabled $($target.EnabledAfter)"
        } catch {
            if($transaction -and !$target.Committed){try{$transaction.Rollback()}catch{}}
            throw
        } finally {if($transaction){$transaction.Dispose()};if($connection){$connection.Dispose()}}
    }
    $report.Completed=$true;$report.CompletedAtUtc=[DateTime]::UtcNow.ToString('o');Save-Report
    Write-Output "All selected campus migrations verified: $reportPath"
} catch {
    $errorObject=$_.Exception;while($errorObject.InnerException){$errorObject=$errorObject.InnerException}
    $report.FailureType=$errorObject.GetType().Name
    if($errorObject -is [System.Data.SqlClient.SqlException]){$report.SqlErrorNumber=$errorObject.Number}
    Save-Report
    Write-Output "Parent migration stopped; details are in $reportPath. No credentials were logged."
    throw 'Parent-app migration preflight/application failed. Review the saved report before retrying.'
}
