using AutoMapper;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.Logging.Abstractions;
using School.Application.Academics;
using School.Application.Academics.DTOs;
using School.Application.Academics.Services;
using School.Infrastructure.Academics.Data;
using School.Infrastructure.Academics.Entities;
using School.Infrastructure.Academics.Repositories;
using System.Text.Json;

// Run from backend. Creates and drops ONLY its own uniquely named local scratch database.
using var configured = new AcademicContextFactory().CreateDbContext([]);
var connection = new SqlConnectionStringBuilder(configured.Database.GetConnectionString());
var server = connection.DataSource.Split('\\')[0];
Assert(new[] { ".", "localhost", "127.0.0.1", Environment.MachineName }.Contains(server, StringComparer.OrdinalIgnoreCase),
    "Checks require verified local SQL Server.");
var scratchName = "SchoolAPI_CatalogChecks_" + Guid.NewGuid().ToString("N");
connection.InitialCatalog = "master";
await using var master = new SqlConnection(connection.ConnectionString);
await master.OpenAsync();
await Execute(master, $"CREATE DATABASE [{scratchName}]");
connection.InitialCatalog = scratchName;
var options = new DbContextOptionsBuilder<AcademicContext>().UseSqlServer(connection.ConnectionString).Options;
try
{
    await using var db = new AcademicContext(options);
    var assembly = db.GetService<IMigrationsAssembly>();
    var migrations = assembly.Migrations.OrderBy(x => x.Key).ToList();
    Assert(migrations.Last().Key.EndsWith("_AddChapterIndependentQuestionBanks"), "Expected migration is latest.");
    var previous = assembly.CreateMigration(migrations[^2].Value, db.Database.ProviderName!);
    var oldModel = db.GetService<IModelRuntimeInitializer>().Initialize(previous.TargetModel, designTime: true);
    var createOperations = db.GetService<IMigrationsModelDiffer>().GetDifferences(null, oldModel.GetRelationalModel());
    var generator = db.GetService<IMigrationsSqlGenerator>();
    foreach (var command in generator.Generate(createOperations, oldModel))
        await db.Database.ExecuteSqlRawAsync(command.CommandText);

    // Fixtures exist BEFORE the migration, proving preservation of chapter-based content and papers.
    await db.Database.ExecuteSqlRawAsync("""
        SET IDENTITY_INSERT dbo.Class ON;
        INSERT dbo.Class (Id, ClassName) VALUES (1001, N'Fixture Nine'), (1002, N'Fixture Ten');
        SET IDENTITY_INSERT dbo.Class OFF;
        SET IDENTITY_INSERT dbo.Subject ON;
        INSERT dbo.Subject (Id, SubjectName, IsSystem, CatalogProfile)
        VALUES (1001, N'Fixture Science', 0, N'standard'), (1002, N'Fixture English', 1, N'english');
        SET IDENTITY_INSERT dbo.Subject OFF;
        SET IDENTITY_INSERT dbo.Chapters ON;
        INSERT dbo.Chapters (Id, ClassId, SubjectId, ChapterNo, ChapterName)
        VALUES (1001, 1001, 1001, 1, N'Existing science chapter'), (1002, 1001, 1002, 1, N'Existing English chapter');
        SET IDENTITY_INSERT dbo.Chapters OFF;
        SET IDENTITY_INSERT dbo.QuestionsCatalog ON;
        INSERT dbo.QuestionsCatalog (Id, Type, Category, ChapterId, DescriptionText, StructureKind, BodyJson)
        VALUES (1001, N'saq', N'text', 1001, N'Existing question', N'standard', NULL),
          (1002, N'laq', N'text', 1002, N'Existing English heading', N'question-answer', N'{{"lines":["Existing English question"]}}');
        SET IDENTITY_INSERT dbo.QuestionsCatalog OFF;
        SET IDENTITY_INSERT dbo.ExamTitle ON;
        INSERT dbo.ExamTitle (Id, Title) VALUES (1001, N'Fixture exam');
        SET IDENTITY_INSERT dbo.ExamTitle OFF;
        SET IDENTITY_INSERT dbo.QuestionPaper ON;
        INSERT dbo.QuestionPaper (Id, ClassId, SubjectId, PaperName, ExamTitleId, ExamType, ShowSectionNames, WrapQuestionMarksInParentheses)
        VALUES (1001, 1001, 1001, N'Existing paper', 1001, N'subjective', 0, 0);
        SET IDENTITY_INSERT dbo.QuestionPaper OFF;
        INSERT dbo.QuestionPaperQuestions (QuestionPaperId, QuestionId, QuestionOrder, Marks, Section)
        VALUES (1001, 1001, 1, 5, N'Q1');
        """);
    var migration = assembly.CreateMigration(migrations[^1].Value, db.Database.ProviderName!);
    foreach (var command in generator.Generate(migration.UpOperations, db.Model))
        await db.Database.ExecuteSqlRawAsync(command.CommandText);

    var mapper = new MapperConfiguration(_ => { }).CreateMapper();
    var catalog = new AcademicCatalogService(db, mapper);
    var exams = new AcademicExamMakerService(db, new ExamTitleRepository(db), NullLogger<AcademicExamMakerService>.Instance);
    var englishB = (await catalog.GetSubjectsAsync()).Single(x => x.SubjectName == "English B");
    Assert(englishB.IsChapterIndependent && englishB.CatalogProfile == "language", "English B seeded with generic shared settings.");
    Assert(!(await catalog.GetSubjectsAsync()).Single(x => x.Id == 1001).IsChapterIndependent, "Legacy subject remains chapter-based.");
    Assert((await catalog.GetQuestionCatalogAsync(1001)).Single().DescriptionText == "Existing question", "Old catalog is preserved.");
    Assert((await exams.GetPaperByIdAsync(1001))!.Questions.Single().DescriptionText == "Existing question", "Old saved paper reloads.");
    Assert((await exams.GetQuestionPoolAsync(1001, 1002)).Single().Id == 1002, "Old English chapter pool still works.");

    async Task<QuestionCatalogDto> Save(string kind, object body, List<int>? classes = null, int? id = null) =>
        await catalog.UpsertQuestionCatalogAsync(new UpsertQuestionCatalogRequestDto
        {
            Id = id, SubjectId = englishB.Id, ClassIds = classes ?? [], Type = "laq", Category = "exercise",
            DescriptionText = "Fixture " + kind, StructureKind = kind, BodyJson = JsonSerializer.Serialize(body)
        });
    var shared = await Save("essay", new { lines = new[] { "My school" }, modelAnswer = "Teacher reference only" });
    var assigned = await Save("voice-change", new { lines = new[] { "The driver opened the door." } }, [1001, 1002]);
    var nineOnly = await Save("direct-indirect", new { lines = new[] { "He said, 'I am ready.'" } }, [1001]);
    await Save("parts-of-speech", new { items = new[] { new { text = "Identify the noun.", options = new[] { "School", "Run" } } } });
    await Save("passage-set", new { passages = new[] { new { text = "A stag drank at a stream." } }, questions = new[] { new { text = "What was the stag doing?" } } });
    await Save("translation-sentences", new { lines = new[] { "پاکستان میرا وطن ہے۔" } });
    await Save("translation-paragraph", new { note = "پاکستان میرا وطن ہے۔" });
    await Save("word-pairs", new { pairs = new[] { new { left = "Accept", right = "Except" } } });
    var alternatives = await Save("writing-alternatives", new { lines = new[] { "Write a letter.", "Write a story.", "Write an application." } });
    await Save("story", new { lines = new[] { "Pride hath a fall." } });
    await Save("letters-applications", new { lines = new[] { "Apply for leave." } });
    await Save("custom-prompt", new { note = "Write ten sentences about Pakistani women." });
    Assert(shared.ChapterId == null && shared.ClassIds.Count == 0, "Shared questions have no chapter or required class.");
    Assert((await catalog.GetQuestionCatalogAsync(subjectId: englishB.Id)).Count == 12, "Shared catalog loads without a class.");
    Assert((await exams.GetQuestionPoolAsync(1002, englishB.Id)).All(x => x.Id != nineOnly.Id), "Class-specific questions excluded from other classes.");
    Assert((await exams.GetQuestionPoolAsync(1002, englishB.Id)).Any(x => x.Id == shared.Id), "Unassigned questions available across classes.");
    Assert((await exams.GetQuestionPoolAsync(1001, englishB.Id, type: "mcq")).Single().StructureKind == "parts-of-speech", "Objective language filtering.");
    Assert((await exams.GetQuestionPoolAsync(1001, englishB.Id, type: "laq")).All(x => x.StructureKind != "parts-of-speech"), "Subjective language filtering.");
    await Save("voice-change", new { lines = new[] { "She wrote a letter." } }, [1002], assigned.Id);
    db.ChangeTracker.Clear();
    Assert((await catalog.GetQuestionCatalogByIdAsync(assigned.Id))!.ClassIds.SequenceEqual(new[] { 1002 }), "Assignments update without duplication or stale rows.");
    Assert((await catalog.GetQuestionCatalogAsync(subjectId: englishB.Id, classId: 1001)).All(x => x.Id != assigned.Id), "Catalog class filter respects assignments.");
    await Reject(() => Save("essay", new { lines = new[] { "Topic" } }, [999999]), "Invalid class rejected.");
    await Reject(() => Save("verse-set", new { lines = new[] { "Verse" } }), "Wrong profile structure rejected.");
    await Reject(() => Save("voice-change", new { lines = Array.Empty<string>() }), "Empty source content rejected.");
    await Reject(() => catalog.UpsertQuestionCatalogAsync(new() { SubjectId = 1001, Type = "saq", Category = "text", DescriptionText = "Missing chapter" }), "Standard subject still requires a chapter.");
    await Reject(() => catalog.UpsertSubjectAsync(new() { Id = englishB.Id, SubjectName = "English B", IsChapterIndependent = false }), "Existing shared bank cannot be reconfigured destructively.");
    CreateExamPaperFromSelectionRequestDto Request(int classId, params int[] ids) => new()
    {
        ClassId = classId, SubjectId = englishB.Id, ExamTitleId = 1001, PaperName = "Fixture " + Guid.NewGuid(), ExamType = "subjective",
        SelectedQuestions = ids.Select((id, i) => new SelectedQuestionRequestDto { QuestionId = id, QuestionOrder = i + 1, Marks = 10, Section = "Q" + (i + 1) }).ToList()
    };
    await Reject(() => exams.CreatePaperFromSelectionAsync(Request(1002, nineOnly.Id)), "Cross-class selection rejected on save.");
    await Reject(() => exams.CreatePaperFromSelectionAsync(Request(1001, 1001)), "Cross-subject selection rejected on save.");
    var request = Request(1001, shared.Id, alternatives.Id);
    var paper = await exams.CreatePaperFromSelectionAsync(request);
    Assert(paper.ClassId == 1001 && paper.SubjectId == englishB.Id && paper.TotalMarks == 20 && paper.Questions.Count == 2,
        "English B paper is class-bound, chapterless, with chosen marks.");
    db.ChangeTracker.Clear();
    var reopened = await exams.GetPaperByIdAsync(paper.Id);
    Assert(reopened!.Questions.First().BodyJson!.Contains("My school"), "Shared body survives paper reload.");
    var updated = await exams.UpdatePaperFromSelectionAsync(paper.Id, request);
    Assert(updated.Questions.Count == 2 && updated.TotalMarks == 20, "Shared paper updates successfully.");
    Assert((await exams.GetPaperByIdAsync(1001))!.Questions.Single().DescriptionText == "Existing question", "Legacy paper remains unchanged after new operations.");
    Console.WriteLine("PASS: migration preserves legacy data; generic formats, class assignments, filtering, validation and paper create/update/reload.");
}
finally
{
    SqlConnection.ClearAllPools();
    await Execute(master, $"ALTER DATABASE [{scratchName}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{scratchName}]");
    Console.WriteLine("Removed task-owned scratch database.");
}

// Explicit local setup mode, after the isolated checks pass. Never runs on a remote server.
if (args.Contains("--apply-local"))
{
    var pending = (await configured.Database.GetPendingMigrationsAsync()).ToList();
    Assert(pending.All(x => x.EndsWith("_AddChapterIndependentQuestionBanks")),
        "Other migrations are pending. Review those separately before local setup.");
    var questionCount = await configured.QuestionsCatalog.CountAsync();
    var paperCount = await configured.QuestionPapers.CountAsync();
    await configured.Database.MigrateAsync();
    Assert(await configured.QuestionsCatalog.CountAsync() == questionCount, "Local question count changed unexpectedly.");
    Assert(await configured.QuestionPapers.CountAsync() == paperCount, "Local paper count changed unexpectedly.");
    var subject = await configured.Subjects.AsNoTracking().SingleAsync(x => x.SubjectName.Trim().ToLower() == "english b");
    Console.WriteLine($"Local migration ready. Preserved {questionCount} questions and {paperCount} papers. English B shared bank: {subject.IsChapterIndependent}; profile: {subject.CatalogProfile}.");
}

static void Assert(bool ok, string message) { if (!ok) throw new Exception(message); }
static async Task Execute(SqlConnection connection, string sql)
{
    await using var command = new SqlCommand(sql, connection);
    await command.ExecuteNonQueryAsync();
}
static async Task Reject(Func<Task> action, string message)
{
    try { await action(); } catch (InvalidOperationException) { return; }
    throw new Exception(message);
}
