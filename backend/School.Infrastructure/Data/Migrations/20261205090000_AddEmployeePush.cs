using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace School.Infrastructure.Data.Migrations;

public partial class AddEmployeePush : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        // Adopt an existing matching schema as well as creating a fresh one.
        // Each operation remains in EF's migration transaction.
        migrationBuilder.Sql("""
            IF OBJECT_ID(N'dbo.EmployeeNotice', N'U') IS NULL
            BEGIN
                CREATE TABLE dbo.EmployeeNotice (
                    Id uniqueidentifier NOT NULL CONSTRAINT PK_EmployeeNotice PRIMARY KEY,
                    EmployeeId int NOT NULL, EventKey nvarchar(180) NOT NULL,
                    Type nvarchar(64) NOT NULL, Title nvarchar(160) NOT NULL,
                    Body nvarchar(1000) NOT NULL, Link nvarchar(300) NOT NULL,
                    CreatedAtUtc datetime2 NOT NULL, ReadAtUtc datetime2 NULL);
                CREATE UNIQUE INDEX IX_EmployeeNotice_EventKey ON dbo.EmployeeNotice(EventKey);
                CREATE INDEX IX_EmployeeNotice_EmployeeId_CreatedAtUtc ON dbo.EmployeeNotice(EmployeeId, CreatedAtUtc);
            END;
            IF OBJECT_ID(N'dbo.EmployeeAnnouncement', N'U') IS NULL
            BEGIN
                CREATE TABLE dbo.EmployeeAnnouncement (
                    Id uniqueidentifier NOT NULL CONSTRAINT PK_EmployeeAnnouncement PRIMARY KEY,
                    Title nvarchar(160) NOT NULL, Message nvarchar(1000) NOT NULL,
                    EmployeeId int NULL, SenderUserId int NOT NULL, SenderName nvarchar(100) NOT NULL,
                    RecipientCount int NOT NULL, QueuedDeviceCount int NOT NULL, CreatedAtUtc datetime2 NOT NULL);
                CREATE INDEX IX_EmployeeAnnouncement_CreatedAtUtc ON dbo.EmployeeAnnouncement(CreatedAtUtc);
            END;
            IF OBJECT_ID(N'dbo.EmployeePushDevice', N'U') IS NULL
            BEGIN
                CREATE TABLE dbo.EmployeePushDevice (
                    Id uniqueidentifier NOT NULL CONSTRAINT PK_EmployeePushDevice PRIMARY KEY,
                    InstallationId uniqueidentifier NOT NULL, Fid nvarchar(128) NOT NULL,
                    FidHash varchar(64) NOT NULL, Campus nvarchar(50) NOT NULL, EmployeeId int NOT NULL,
                    RegistrationVersion uniqueidentifier NOT NULL, IsActive bit NOT NULL, UpdatedAtUtc datetime2 NOT NULL);
                CREATE UNIQUE INDEX IX_EmployeePushDevice_InstallationId ON dbo.EmployeePushDevice(InstallationId);
                CREATE UNIQUE INDEX IX_EmployeePushDevice_FidHash ON dbo.EmployeePushDevice(FidHash);
                CREATE INDEX IX_EmployeePushDevice_Campus_EmployeeId_IsActive ON dbo.EmployeePushDevice(Campus, EmployeeId, IsActive);
            END;
            IF OBJECT_ID(N'dbo.EmployeePushDelivery', N'U') IS NULL
            BEGIN
                CREATE TABLE dbo.EmployeePushDelivery (
                    Id bigint IDENTITY NOT NULL CONSTRAINT PK_EmployeePushDelivery PRIMARY KEY,
                    NoticeId uniqueidentifier NOT NULL, DeviceId uniqueidentifier NOT NULL,
                    RegistrationVersion uniqueidentifier NOT NULL, Attempts int NOT NULL,
                    NextAttemptUtc datetime2 NOT NULL, CompletedAtUtc datetime2 NULL,
                    LeaseUntilUtc datetime2 NULL, LeaseId uniqueidentifier NULL, Outcome nvarchar(32) NULL,
                    CONSTRAINT FK_EmployeePushDelivery_EmployeeNotice_NoticeId
                        FOREIGN KEY (NoticeId) REFERENCES dbo.EmployeeNotice(Id) ON DELETE CASCADE);
                CREATE UNIQUE INDEX IX_EmployeePushDelivery_NoticeId_DeviceId ON dbo.EmployeePushDelivery(NoticeId, DeviceId);
                CREATE INDEX IX_EmployeePushDelivery_CompletedAtUtc_NextAttemptUtc ON dbo.EmployeePushDelivery(CompletedAtUtc, NextAttemptUtc);
            END;
            IF NOT EXISTS (SELECT 1 FROM dbo.tblPermission WHERE Code = N'manage_employee_announcements')
            BEGIN
                IF COLUMNPROPERTY(OBJECT_ID(N'dbo.tblPermission'), N'Id', 'IsIdentity') = 1
                    SET IDENTITY_INSERT dbo.tblPermission ON;
                INSERT INTO dbo.tblPermission(Id, Code, IsActive, ModuleHead, Name, SortOrder)
                VALUES (154, N'manage_employee_announcements', 1, N'Employee', N'Manage Employee Announcements', 1540);
                IF COLUMNPROPERTY(OBJECT_ID(N'dbo.tblPermission'), N'Id', 'IsIdentity') = 1
                    SET IDENTITY_INSERT dbo.tblPermission OFF;
            END;
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            DELETE FROM dbo.tblUserRights WHERE ModuleCode = N'manage_employee_announcements';
            DELETE FROM dbo.tblPermission WHERE Code = N'manage_employee_announcements';
            DROP TABLE IF EXISTS dbo.EmployeePushDelivery;
            DROP TABLE IF EXISTS dbo.EmployeeNotice;
            DROP TABLE IF EXISTS dbo.EmployeeAnnouncement;
            DROP TABLE IF EXISTS dbo.EmployeePushDevice;
            """);
    }
}
