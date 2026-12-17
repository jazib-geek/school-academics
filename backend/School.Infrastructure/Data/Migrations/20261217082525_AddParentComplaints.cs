using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

#pragma warning disable CA1814 // Prefer jagged arrays over multidimensional

namespace School.Infrastructure.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddParentComplaints : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "ParentComplaint",
                schema: "dbo",
                columns: table => new
                {
                    Id = table.Column<int>(type: "int", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    StudentId = table.Column<int>(type: "int", nullable: false),
                    FamilyDbId = table.Column<int>(type: "int", nullable: false),
                    FamilyId = table.Column<int>(type: "int", nullable: false),
                    RequestId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    Subject = table.Column<string>(type: "nvarchar(120)", maxLength: 120, nullable: false),
                    Category = table.Column<string>(type: "nvarchar(64)", maxLength: 64, nullable: false),
                    IncidentDate = table.Column<DateOnly>(type: "date", nullable: true),
                    Status = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                    IsOpen = table.Column<bool>(type: "bit", nullable: false),
                    AssignedUserId = table.Column<int>(type: "int", nullable: true),
                    Revision = table.Column<int>(type: "int", nullable: false),
                    LastEventId = table.Column<long>(type: "bigint", nullable: false),
                    ParentReadEventId = table.Column<long>(type: "bigint", nullable: false),
                    CreatedAtPkt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    UpdatedAtPkt = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ParentComplaint", x => x.Id);
                    table.CheckConstraint("CK_ParentComplaint_Open", "([Status] IN ('submitted','in_progress','awaiting_parent','resolved') AND [IsOpen] = 1) OR ([Status] = 'closed' AND [IsOpen] = 0)");
                    table.ForeignKey(
                        name: "FK_ParentComplaint_tblStudent_StudentId",
                        column: x => x.StudentId,
                        principalSchema: "dbo",
                        principalTable: "tblStudent",
                        principalColumn: "Reg_Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "ParentComplaintSetting",
                schema: "dbo",
                columns: table => new
                {
                    Id = table.Column<int>(type: "int", nullable: false),
                    Enabled = table.Column<bool>(type: "bit", nullable: false),
                    Revision = table.Column<long>(type: "bigint", nullable: false),
                    UpdatedBy = table.Column<string>(type: "nvarchar(200)", maxLength: 200, nullable: true),
                    UpdatedAtPkt = table.Column<DateTime>(type: "datetime2", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ParentComplaintSetting", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "ParentComplaintEvent",
                schema: "dbo",
                columns: table => new
                {
                    Id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    ComplaintId = table.Column<int>(type: "int", nullable: false),
                    RequestId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    Kind = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                    ActorSide = table.Column<string>(type: "nvarchar(16)", maxLength: 16, nullable: false),
                    ActorName = table.Column<string>(type: "nvarchar(200)", maxLength: 200, nullable: false),
                    Body = table.Column<string>(type: "nvarchar(2000)", maxLength: 2000, nullable: false),
                    Status = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: false),
                    CreatedAtPkt = table.Column<DateTime>(type: "datetime2", nullable: false),
                    NotificationId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    PublishedAtUtc = table.Column<DateTime>(type: "datetime2", nullable: true),
                    LeaseUntilUtc = table.Column<DateTime>(type: "datetime2", nullable: true),
                    LeaseId = table.Column<Guid>(type: "uniqueidentifier", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ParentComplaintEvent", x => x.Id);
                    table.ForeignKey(
                        name: "FK_ParentComplaintEvent_ParentComplaint_ComplaintId",
                        column: x => x.ComplaintId,
                        principalSchema: "dbo",
                        principalTable: "ParentComplaint",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "ParentComplaintRead",
                schema: "dbo",
                columns: table => new
                {
                    ComplaintId = table.Column<int>(type: "int", nullable: false),
                    UserId = table.Column<int>(type: "int", nullable: false),
                    LastEventId = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ParentComplaintRead", x => new { x.ComplaintId, x.UserId });
                    table.ForeignKey(
                        name: "FK_ParentComplaintRead_ParentComplaint_ComplaintId",
                        column: x => x.ComplaintId,
                        principalSchema: "dbo",
                        principalTable: "ParentComplaint",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "ParentComplaintDelivery",
                schema: "dbo",
                columns: table => new
                {
                    Id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    EventId = table.Column<long>(type: "bigint", nullable: false),
                    DeviceId = table.Column<long>(type: "bigint", nullable: false),
                    RegistrationVersion = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    Attempts = table.Column<int>(type: "int", nullable: false),
                    NextAttemptUtc = table.Column<DateTime>(type: "datetime2", nullable: false),
                    CompletedAtUtc = table.Column<DateTime>(type: "datetime2", nullable: true),
                    LeaseUntilUtc = table.Column<DateTime>(type: "datetime2", nullable: true),
                    LeaseId = table.Column<Guid>(type: "uniqueidentifier", nullable: true),
                    Outcome = table.Column<string>(type: "nvarchar(32)", maxLength: 32, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ParentComplaintDelivery", x => x.Id);
                    table.ForeignKey(
                        name: "FK_ParentComplaintDelivery_ParentComplaintEvent_EventId",
                        column: x => x.EventId,
                        principalSchema: "dbo",
                        principalTable: "ParentComplaintEvent",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ParentComplaintDelivery_ParentPushDevice_DeviceId",
                        column: x => x.DeviceId,
                        principalSchema: "dbo",
                        principalTable: "ParentPushDevice",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.InsertData(
                schema: "dbo",
                table: "ParentComplaintSetting",
                columns: new[] { "Id", "Enabled", "Revision", "UpdatedAtPkt", "UpdatedBy" },
                values: new object[] { 1, false, 0L, null, null });

            migrationBuilder.InsertData(
                schema: "dbo",
                table: "tblPermission",
                columns: new[] { "Id", "Code", "IsActive", "ModuleHead", "Name", "SortOrder" },
                values: new object[,]
                {
                    { 156, "view_parent_complaints", true, "Family Portal", "View Parent Complaints", 1560 },
                    { 157, "manage_parent_complaints", true, "Family Portal", "Manage Parent Complaints", 1570 }
                });

            migrationBuilder.CreateIndex(
                name: "IX_ParentComplaint_FamilyDbId_RequestId",
                schema: "dbo",
                table: "ParentComplaint",
                columns: new[] { "FamilyDbId", "RequestId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_ParentComplaint_Status_UpdatedAtPkt",
                schema: "dbo",
                table: "ParentComplaint",
                columns: new[] { "Status", "UpdatedAtPkt" });

            migrationBuilder.CreateIndex(
                name: "IX_ParentComplaint_StudentId",
                schema: "dbo",
                table: "ParentComplaint",
                column: "StudentId",
                unique: true,
                filter: "[IsOpen] = 1");

            migrationBuilder.CreateIndex(
                name: "IX_ParentComplaintDelivery_CompletedAtUtc_NextAttemptUtc",
                schema: "dbo",
                table: "ParentComplaintDelivery",
                columns: new[] { "CompletedAtUtc", "NextAttemptUtc" });

            migrationBuilder.CreateIndex(
                name: "IX_ParentComplaintDelivery_DeviceId",
                schema: "dbo",
                table: "ParentComplaintDelivery",
                column: "DeviceId");

            migrationBuilder.CreateIndex(
                name: "IX_ParentComplaintDelivery_EventId_DeviceId",
                schema: "dbo",
                table: "ParentComplaintDelivery",
                columns: new[] { "EventId", "DeviceId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_ParentComplaintEvent_ComplaintId_RequestId",
                schema: "dbo",
                table: "ParentComplaintEvent",
                columns: new[] { "ComplaintId", "RequestId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_ParentComplaintEvent_PublishedAtUtc_LeaseUntilUtc",
                schema: "dbo",
                table: "ParentComplaintEvent",
                columns: new[] { "PublishedAtUtc", "LeaseUntilUtc" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "ParentComplaintDelivery",
                schema: "dbo");

            migrationBuilder.DropTable(
                name: "ParentComplaintRead",
                schema: "dbo");

            migrationBuilder.DropTable(
                name: "ParentComplaintSetting",
                schema: "dbo");

            migrationBuilder.DropTable(
                name: "ParentComplaintEvent",
                schema: "dbo");

            migrationBuilder.DropTable(
                name: "ParentComplaint",
                schema: "dbo");

            migrationBuilder.DeleteData(
                schema: "dbo",
                table: "tblPermission",
                keyColumn: "Id",
                keyValue: 156);

            migrationBuilder.DeleteData(
                schema: "dbo",
                table: "tblPermission",
                keyColumn: "Id",
                keyValue: 157);
        }
    }
}
