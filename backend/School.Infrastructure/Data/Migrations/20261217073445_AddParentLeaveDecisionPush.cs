using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace School.Infrastructure.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddParentLeaveDecisionPush : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "CK_ParentPush_Audience",
                schema: "dbo",
                table: "ParentAnnouncementPush");

            migrationBuilder.AddColumn<int>(
                name: "LeaveApplicationId",
                schema: "dbo",
                table: "ParentAnnouncementPush",
                type: "int",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_ParentAnnouncementPush_LeaveApplicationId",
                schema: "dbo",
                table: "ParentAnnouncementPush",
                column: "LeaveApplicationId",
                unique: true,
                filter: "[LeaveApplicationId] IS NOT NULL");

            migrationBuilder.AddCheckConstraint(
                name: "CK_ParentPush_Audience",
                schema: "dbo",
                table: "ParentAnnouncementPush",
                sql: "([AnnouncementId] IS NOT NULL AND [DiaryClassId] IS NULL AND [DiaryDate] IS NULL AND [LeaveApplicationId] IS NULL) OR ([AnnouncementId] IS NULL AND [DiaryClassId] IS NOT NULL AND [DiaryDate] IS NOT NULL AND [LeaveApplicationId] IS NULL) OR ([AnnouncementId] IS NULL AND [DiaryClassId] IS NULL AND [DiaryDate] IS NULL AND [LeaveApplicationId] IS NOT NULL)");

            migrationBuilder.AddForeignKey(
                name: "FK_ParentAnnouncementPush_tblStudentLeaveApplication_LeaveApplicationId",
                schema: "dbo",
                table: "ParentAnnouncementPush",
                column: "LeaveApplicationId",
                principalSchema: "dbo",
                principalTable: "tblStudentLeaveApplication",
                principalColumn: "Id",
                onDelete: ReferentialAction.Restrict);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DELETE d FROM [dbo].[ParentPushDelivery] d INNER JOIN [dbo].[ParentAnnouncementPush] p ON d.[PushId] = p.[Id] WHERE p.[LeaveApplicationId] IS NOT NULL;");
            migrationBuilder.Sql("DELETE FROM [dbo].[ParentAnnouncementPush] WHERE [LeaveApplicationId] IS NOT NULL;");
            migrationBuilder.DropForeignKey(
                name: "FK_ParentAnnouncementPush_tblStudentLeaveApplication_LeaveApplicationId",
                schema: "dbo",
                table: "ParentAnnouncementPush");

            migrationBuilder.DropIndex(
                name: "IX_ParentAnnouncementPush_LeaveApplicationId",
                schema: "dbo",
                table: "ParentAnnouncementPush");

            migrationBuilder.DropCheckConstraint(
                name: "CK_ParentPush_Audience",
                schema: "dbo",
                table: "ParentAnnouncementPush");

            migrationBuilder.DropColumn(
                name: "LeaveApplicationId",
                schema: "dbo",
                table: "ParentAnnouncementPush");

            migrationBuilder.AddCheckConstraint(
                name: "CK_ParentPush_Audience",
                schema: "dbo",
                table: "ParentAnnouncementPush",
                sql: "([AnnouncementId] IS NOT NULL AND [DiaryClassId] IS NULL AND [DiaryDate] IS NULL) OR ([AnnouncementId] IS NULL AND [DiaryClassId] IS NOT NULL AND [DiaryDate] IS NOT NULL)");
        }
    }
}
