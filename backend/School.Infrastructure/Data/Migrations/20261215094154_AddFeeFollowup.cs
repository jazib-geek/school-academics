using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace School.Infrastructure.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddFeeFollowup : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "tblFeeFollowup",
                schema: "dbo",
                columns: table => new
                {
                    Id = table.Column<int>(type: "int", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    RequestId = table.Column<Guid>(type: "uniqueidentifier", nullable: false),
                    FamilyId = table.Column<int>(type: "int", nullable: true),
                    StudentId = table.Column<int>(type: "int", nullable: true),
                    ContactDate = table.Column<DateOnly>(type: "date", nullable: false),
                    Outcome = table.Column<string>(type: "nvarchar(40)", maxLength: 40, nullable: false),
                    Notes = table.Column<string>(type: "nvarchar(2000)", maxLength: 2000, nullable: false),
                    CommitmentDate = table.Column<DateOnly>(type: "date", nullable: true),
                    CommittedAmount = table.Column<decimal>(type: "decimal(18,2)", precision: 18, scale: 2, nullable: true),
                    CreatedByUserId = table.Column<int>(type: "int", nullable: false),
                    CreatedByName = table.Column<string>(type: "nvarchar(150)", maxLength: 150, nullable: false),
                    CreatedAtUtc = table.Column<DateTime>(type: "datetime2", nullable: false),
                    ReminderId = table.Column<int>(type: "int", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_tblFeeFollowup", x => x.Id);
                    table.CheckConstraint("CK_FeeFollowup_Commitment", "[CommittedAmount] IS NULL OR ([CommittedAmount] > 0 AND [CommitmentDate] IS NOT NULL)");
                    table.CheckConstraint("CK_FeeFollowup_Target", "([FamilyId] IS NOT NULL AND [FamilyId] > 0) OR ([StudentId] IS NOT NULL AND [StudentId] > 0)");
                    table.ForeignKey(
                        name: "FK_tblFeeFollowup_tblUserReminder_ReminderId",
                        column: x => x.ReminderId,
                        principalSchema: "dbo",
                        principalTable: "tblUserReminder",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.InsertData(
                schema: "dbo",
                table: "tblPermission",
                columns: new[] { "Id", "Code", "IsActive", "ModuleHead", "Name", "SortOrder" },
                values: new object[] { 155, "manage_fee_followup", true, "Fee", "Fee Followup", 1550 });

            // This migration runs separately in every campus database.
            migrationBuilder.Sql("""
                UPDATE r SET HasAccess = 1, ModuleName = N'Fee Followup', ModuleHead = N'Fee'
                FROM dbo.tblUserRights r
                INNER JOIN dbo.tblUser u ON u.Username = r.UserName
                WHERE r.ModuleCode = N'manage_fee_followup'
                  AND LOWER(LTRIM(RTRIM(u.Username))) IN (N'jazib', N'admin', N'sajid');

                INSERT INTO dbo.tblUserRights (UserName, ModuleCode, ModuleName, HasAccess, BranchCode, ModuleHead)
                SELECT u.Username, N'manage_fee_followup', N'Fee Followup', 1, NULL, N'Fee'
                FROM dbo.tblUser u
                WHERE LOWER(LTRIM(RTRIM(u.Username))) IN (N'jazib', N'admin', N'sajid')
                  AND NOT EXISTS (
                      SELECT 1 FROM dbo.tblUserRights r
                      WHERE r.UserName = u.Username AND r.ModuleCode = N'manage_fee_followup' AND r.BranchCode IS NULL
                  );
                """);

            migrationBuilder.CreateIndex(
                name: "IX_tblFeeFollowup_FamilyId_StudentId_Id",
                schema: "dbo",
                table: "tblFeeFollowup",
                columns: new[] { "FamilyId", "StudentId", "Id" });

            migrationBuilder.CreateIndex(
                name: "IX_tblFeeFollowup_ReminderId",
                schema: "dbo",
                table: "tblFeeFollowup",
                column: "ReminderId");

            migrationBuilder.CreateIndex(
                name: "IX_tblFeeFollowup_RequestId",
                schema: "dbo",
                table: "tblFeeFollowup",
                column: "RequestId",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DELETE FROM dbo.tblUserRights WHERE ModuleCode = N'manage_fee_followup';");
            migrationBuilder.Sql("""
                UPDATE r SET Status = N'Dismissed', CompletedAtUtc = SYSUTCDATETIME(), UpdatedAtUtc = SYSUTCDATETIME()
                FROM dbo.tblUserReminder r INNER JOIN dbo.tblFeeFollowup f ON f.ReminderId = r.Id
                WHERE r.Status = N'Pending';
                """);
            migrationBuilder.DropTable(
                name: "tblFeeFollowup",
                schema: "dbo");

            migrationBuilder.DeleteData(
                schema: "dbo",
                table: "tblPermission",
                keyColumn: "Id",
                keyValue: 155);
        }
    }
}
