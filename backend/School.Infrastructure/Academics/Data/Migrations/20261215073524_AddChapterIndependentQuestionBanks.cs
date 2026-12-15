using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace School.Infrastructure.Academics.Data.Migrations
{
    /// <inheritdoc />
    public partial class AddChapterIndependentQuestionBanks : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "IsChapterIndependent",
                schema: "dbo",
                table: "Subject",
                type: "bit",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AlterColumn<int>(
                name: "ChapterId",
                schema: "dbo",
                table: "QuestionsCatalog",
                type: "int",
                nullable: true,
                oldClrType: typeof(int),
                oldType: "int");

            migrationBuilder.AddColumn<int>(
                name: "SubjectId",
                schema: "dbo",
                table: "QuestionsCatalog",
                type: "int",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "QuestionCatalogClasses",
                schema: "dbo",
                columns: table => new
                {
                    QuestionCatalogId = table.Column<int>(type: "int", nullable: false),
                    ClassId = table.Column<int>(type: "int", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_QuestionCatalogClasses", x => new { x.QuestionCatalogId, x.ClassId });
                    table.ForeignKey(
                        name: "FK_QuestionCatalogClasses_Class_ClassId",
                        column: x => x.ClassId,
                        principalSchema: "dbo",
                        principalTable: "Class",
                        principalColumn: "Id");
                    table.ForeignKey(
                        name: "FK_QuestionCatalogClasses_QuestionsCatalog_QuestionCatalogId",
                        column: x => x.QuestionCatalogId,
                        principalSchema: "dbo",
                        principalTable: "QuestionsCatalog",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_QuestionsCatalog_SubjectId",
                schema: "dbo",
                table: "QuestionsCatalog",
                column: "SubjectId");

            migrationBuilder.AddCheckConstraint(
                name: "CK_QuestionsCatalog_Scope",
                schema: "dbo",
                table: "QuestionsCatalog",
                sql: "([ChapterId] IS NOT NULL AND [SubjectId] IS NULL) OR ([ChapterId] IS NULL AND [SubjectId] IS NOT NULL)");

            migrationBuilder.CreateIndex(
                name: "IX_QuestionCatalogClasses_ClassId",
                schema: "dbo",
                table: "QuestionCatalogClasses",
                column: "ClassId");

            migrationBuilder.AddForeignKey(
                name: "FK_QuestionsCatalog_Subject_SubjectId",
                schema: "dbo",
                table: "QuestionsCatalog",
                column: "SubjectId",
                principalSchema: "dbo",
                principalTable: "Subject",
                principalColumn: "Id");
            // Existing subjects with content retain their organization and profile.
            migrationBuilder.Sql("""
                IF NOT EXISTS (SELECT 1 FROM dbo.Subject WHERE LOWER(LTRIM(RTRIM(SubjectName))) = N'english b')
                    INSERT INTO dbo.Subject (SubjectName, IsSystem, CatalogProfile, IsChapterIndependent)
                    VALUES (N'English B', 0, N'language', 1);
                ELSE
                    UPDATE s SET IsChapterIndependent = 1, CatalogProfile = N'language'
                    FROM dbo.Subject s
                    WHERE LOWER(LTRIM(RTRIM(s.SubjectName))) = N'english b'
                      AND NOT EXISTS (SELECT 1 FROM dbo.Chapters c WHERE c.SubjectId = s.Id)
                      AND NOT EXISTS (SELECT 1 FROM dbo.QuestionPapers p WHERE p.SubjectId = s.Id);
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                IF EXISTS (SELECT 1 FROM dbo.QuestionsCatalog WHERE ChapterId IS NULL)
                    THROW 51000, 'Move or archive chapter-independent questions before rolling back this migration.', 1;
                """);
            migrationBuilder.DropForeignKey(
                name: "FK_QuestionsCatalog_Subject_SubjectId",
                schema: "dbo",
                table: "QuestionsCatalog");

            migrationBuilder.DropTable(
                name: "QuestionCatalogClasses",
                schema: "dbo");

            migrationBuilder.DropIndex(
                name: "IX_QuestionsCatalog_SubjectId",
                schema: "dbo",
                table: "QuestionsCatalog");

            migrationBuilder.DropCheckConstraint(
                name: "CK_QuestionsCatalog_Scope",
                schema: "dbo",
                table: "QuestionsCatalog");

            migrationBuilder.DropColumn(
                name: "IsChapterIndependent",
                schema: "dbo",
                table: "Subject");

            migrationBuilder.DropColumn(
                name: "SubjectId",
                schema: "dbo",
                table: "QuestionsCatalog");

            migrationBuilder.AlterColumn<int>(
                name: "ChapterId",
                schema: "dbo",
                table: "QuestionsCatalog",
                type: "int",
                nullable: false,
                defaultValue: 0,
                oldClrType: typeof(int),
                oldType: "int",
                oldNullable: true);
        }
    }
}
