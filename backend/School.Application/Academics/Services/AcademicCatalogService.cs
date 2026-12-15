using Microsoft.EntityFrameworkCore;
using AutoMapper;
using School.Application.Academics.DTOs;
using School.Application.Academics.Interfaces;
using School.Infrastructure.Academics.Data;
using School.Infrastructure.Academics.Entities;

namespace School.Application.Academics.Services;

public class AcademicCatalogService : IAcademicCatalogService
{
    private static readonly HashSet<string> AllowedQuestionTypes = ["mcq", "saq", "laq", "numerical"];
    private static readonly HashSet<string> AllowedQuestionCategories = ["board", "text", "exercise"];

    private readonly AcademicContext _academicContext;
    private readonly IMapper _mapper;

    public AcademicCatalogService(AcademicContext academicContext, IMapper mapper)
    {
        _academicContext = academicContext;
        _mapper = mapper;
    }

    public async Task<List<AcademicClassDto>> GetClassesAsync()
    {
        return await _academicContext.Classes
            .AsNoTracking()
            .OrderBy(x => x.ClassName)
            .Select(x => new AcademicClassDto
            {
                Id = x.Id,
                ClassName = x.ClassName
            })
            .ToListAsync();
    }

    public async Task<AcademicClassDto?> GetClassByIdAsync(int id)
    {
        return await _academicContext.Classes
            .AsNoTracking()
            .Where(x => x.Id == id)
            .Select(x => new AcademicClassDto
            {
                Id = x.Id,
                ClassName = x.ClassName
            })
            .FirstOrDefaultAsync();
    }

    public async Task<AcademicClassDto> UpsertClassAsync(UpsertAcademicClassRequestDto request)
    {
        var className = request.ClassName.Trim();
        var classId = request.Id.GetValueOrDefault();
        var entity = classId > 0
            ? await _academicContext.Classes.FirstOrDefaultAsync(x => x.Id == classId)
            : null;

        if (entity == null)
        {
            entity = new AcademicClass();
            _academicContext.Classes.Add(entity);
        }

        entity.ClassName = className;
        await _academicContext.SaveChangesAsync();

        return new AcademicClassDto
        {
            Id = entity.Id,
            ClassName = entity.ClassName
        };
    }

    public async Task<bool> DeleteClassAsync(int id)
    {
        var entity = await _academicContext.Classes.FirstOrDefaultAsync(x => x.Id == id);
        if (entity == null)
        {
            return false;
        }

        _academicContext.Classes.Remove(entity);
        await _academicContext.SaveChangesAsync();
        return true;
    }

    public async Task<List<AcademicSubjectDto>> GetSubjectsAsync()
    {
        var rows = await _academicContext.Subjects
            .AsNoTracking()
            .OrderBy(x => x.SubjectName)
            .ToListAsync();
        return rows.Select(MapSubject).ToList();
    }

    public async Task<AcademicSubjectDto?> GetSubjectByIdAsync(int id)
    {
        var entity = await _academicContext.Subjects
            .AsNoTracking()
            .FirstOrDefaultAsync(x => x.Id == id);
        return entity == null ? null : MapSubject(entity);
    }

    public async Task<AcademicSubjectDto> UpsertSubjectAsync(UpsertAcademicSubjectRequestDto request)
    {
        var subjectName = request.SubjectName.Trim();
        var subjectId = request.Id.GetValueOrDefault();
        var entity = subjectId > 0
            ? await _academicContext.Subjects.FirstOrDefaultAsync(x => x.Id == subjectId)
            : null;

        if (entity == null)
        {
            entity = new AcademicSubject
            {
                IsSystem = false,
                CatalogProfile = QuestionStructureCatalog.ProfileStandard
            };
            _academicContext.Subjects.Add(entity);
        }
        else if (entity.IsSystem)
        {
            throw new InvalidOperationException("This subject is built in and cannot be renamed.");
        }

        var requestedProfile = request.CatalogProfile == null
            ? entity.CatalogProfile : QuestionStructureCatalog.NormalizeProfile(request.CatalogProfile);
        var requestedMode = request.IsChapterIndependent ?? entity.IsChapterIndependent;
        if (requestedMode != entity.IsChapterIndependent || requestedProfile != entity.CatalogProfile)
        {
            if (await _academicContext.Chapters.AnyAsync(x => x.SubjectId == entity.Id) ||
                await _academicContext.QuestionsCatalog.AnyAsync(x => x.SubjectId == entity.Id) ||
                await _academicContext.QuestionPapers.AnyAsync(x => x.SubjectId == entity.Id))
                throw new InvalidOperationException("Organization and question profile cannot change once chapters, questions or papers exist.");
        }
        entity.IsChapterIndependent = requestedMode;
        entity.CatalogProfile = requestedProfile;
        entity.SubjectName = subjectName;
        await _academicContext.SaveChangesAsync();
        return MapSubject(entity);
    }

    public async Task<AcademicSubjectDto> UpdateCatalogHeadingsAsync(int id, UpdateCatalogHeadingsRequestDto request)
    {
        var entity = await _academicContext.Subjects.FirstOrDefaultAsync(x => x.Id == id)
            ?? throw new InvalidOperationException("Subject not found.");
        entity.CatalogHeadingDefaultsJson = QuestionStructureCatalog.SaveHeadings(
            entity.CatalogProfile,
            request.Headings);
        await _academicContext.SaveChangesAsync();
        return MapSubject(entity);
    }

    public async Task<bool> DeleteSubjectAsync(int id)
    {
        var entity = await _academicContext.Subjects.FirstOrDefaultAsync(x => x.Id == id);
        if (entity == null)
        {
            return false;
        }

        if (entity.IsSystem)
        {
            throw new InvalidOperationException("This subject is built in and cannot be deleted.");
        }

        _academicContext.Subjects.Remove(entity);
        await _academicContext.SaveChangesAsync();
        return true;
    }

    public async Task<List<QuestionCatalogDto>> GetQuestionCatalogAsync(int? chapterId = null, int? subjectId = null, int? classId = null)
    {
        var query = _academicContext.QuestionsCatalog
            .AsNoTracking()
            .AsQueryable();

        if (chapterId.HasValue && chapterId.Value > 0)
        {
            query = query.Where(x => x.ChapterId == chapterId.Value);
        }

        if (subjectId.HasValue)
            query = query.Where(x => x.SubjectId == subjectId || (x.Chapter != null && x.Chapter.SubjectId == subjectId));
        if (classId.HasValue)
            query = query.Where(x => x.Chapter != null ? x.Chapter.ClassId == classId :
                !x.ClassAssignments.Any() || x.ClassAssignments.Any(a => a.ClassId == classId));

        return await query.Include(x => x.ClassAssignments)
            .OrderBy(x => x.Id)
            .Select(x => MapQuestionCatalog(x))
            .ToListAsync();
    }

    public async Task<QuestionCatalogDto?> GetQuestionCatalogByIdAsync(int id)
    {
        return await _academicContext.QuestionsCatalog
            .AsNoTracking()
            .Include(x => x.ClassAssignments)
            .Where(x => x.Id == id)
            .Select(x => MapQuestionCatalog(x))
            .FirstOrDefaultAsync();
    }

    public async Task<QuestionCatalogDto> UpsertQuestionCatalogAsync(UpsertQuestionCatalogRequestDto request)
    {
        var category = request.Category.Trim().ToLowerInvariant();
        if (!AllowedQuestionCategories.Contains(category))
        {
            throw new InvalidOperationException("Question category must be one of: board, text, exercise.");
        }

        AcademicSubject? subject;
        var classIds = (request.ClassIds ?? []).Distinct().ToList();
        if (request.ChapterId.HasValue)
        {
            var chapter = await _academicContext.Chapters.Include(x => x.Subject)
                .FirstOrDefaultAsync(x => x.Id == request.ChapterId);
            subject = chapter?.Subject;
            if (subject == null || subject.IsChapterIndependent || request.SubjectId.HasValue || classIds.Count > 0)
                throw new InvalidOperationException("Select a valid chapter for a chapter-based subject.");
        }
        else
        {
            subject = await _academicContext.Subjects.FirstOrDefaultAsync(x => x.Id == request.SubjectId);
            if (subject == null || !subject.IsChapterIndependent)
                throw new InvalidOperationException("A chapter-independent subject is required.");
            if (classIds.Any(x => x <= 0) || await _academicContext.Classes.CountAsync(x => classIds.Contains(x.Id)) != classIds.Count)
                throw new InvalidOperationException("One or more selected classes do not exist.");
        }
        var profile = QuestionStructureCatalog.NormalizeProfile(subject.CatalogProfile);
        var kind = QuestionStructureCatalog.NormalizeKind(request.StructureKind);
        if (!QuestionStructureCatalog.IsAllowed(profile, kind))
        {
            throw new InvalidOperationException("This question shape is not used for the selected subject.");
        }

        var bodyError = QuestionStructureCatalog.ValidateBody(kind, request.BodyJson);
        if (bodyError != null)
        {
            throw new InvalidOperationException(bodyError);
        }

        var isStandard = QuestionStructureCatalog.IsStandardKind(kind);
        var type = isStandard
            ? request.Type.Trim().ToLowerInvariant()
            : QuestionStructureCatalog.CoarseType(kind);

        if (!AllowedQuestionTypes.Contains(type))
        {
            throw new InvalidOperationException("Question type must be one of: mcq, saq, laq, numerical.");
        }

        if (isStandard &&
            type == "mcq" &&
            (string.IsNullOrWhiteSpace(request.McqOpt1) || string.IsNullOrWhiteSpace(request.McqOpt2)))
        {
            throw new InvalidOperationException("MCQ questions require at least option 1 and option 2.");
        }

        var questionId = request.Id.GetValueOrDefault();
        var entity = questionId > 0
            ? await _academicContext.QuestionsCatalog.Include(x => x.ClassAssignments).FirstOrDefaultAsync(x => x.Id == questionId)
            : null;

        if (entity == null)
        {
            entity = new QuestionCatalog();
            _academicContext.QuestionsCatalog.Add(entity);
        }

        entity.Type = type;
        entity.Category = category;
        entity.ChapterId = request.ChapterId;
        entity.SubjectId = request.ChapterId.HasValue ? null : subject.Id;
        foreach (var assignment in entity.ClassAssignments.Where(x => !classIds.Contains(x.ClassId)).ToList())
            entity.ClassAssignments.Remove(assignment);
        foreach (var classId in classIds.Where(id => !entity.ClassAssignments.Any(x => x.ClassId == id)))
            entity.ClassAssignments.Add(new QuestionCatalogClass { ClassId = classId });
        entity.DescriptionText = request.DescriptionText.Trim();
        entity.StructureKind = kind;
        entity.BodyJson = isStandard ? null : string.IsNullOrWhiteSpace(request.BodyJson) ? null : request.BodyJson.Trim();
        entity.StemImage = isStandard ? NormalizeStemImage(request.StemImage) : null;
        // Only standard MCQ stores options; language parts live in BodyJson.
        entity.McqOpt1 = isStandard && type == "mcq" ? NormalizeNullable(request.McqOpt1) : null;
        entity.McqOpt2 = isStandard && type == "mcq" ? NormalizeNullable(request.McqOpt2) : null;
        entity.McqOpt3 = isStandard && type == "mcq" ? NormalizeNullable(request.McqOpt3) : null;
        entity.McqOpt4 = isStandard && type == "mcq" ? NormalizeNullable(request.McqOpt4) : null;

        await _academicContext.SaveChangesAsync();
        return MapQuestionCatalog(entity);
    }

    public async Task<bool> DeleteQuestionCatalogAsync(int id)
    {
        var entity = await _academicContext.QuestionsCatalog.FirstOrDefaultAsync(x => x.Id == id);
        if (entity == null)
        {
            return false;
        }

        _academicContext.QuestionsCatalog.Remove(entity);
        await _academicContext.SaveChangesAsync();
        return true;
    }

    public async Task<List<ChapterDto>> GetChaptersAsync()
    {
        var chapters = await _academicContext.Chapters
            .AsNoTracking()
            .Include(x => x.Class)
            .Include(x => x.Subject)
            .OrderBy(x => x.Class != null ? x.Class.ClassName : string.Empty)
            .ThenBy(x => x.Subject != null ? x.Subject.SubjectName : string.Empty)
            .ThenBy(x => x.ChapterNo)
            .ToListAsync();

        return _mapper.Map<List<ChapterDto>>(chapters);
    }

    public async Task<ChapterDto?> GetChapterByIdAsync(int id)
    {
        var chapter = await _academicContext.Chapters
            .AsNoTracking()
            .Include(x => x.Class)
            .Include(x => x.Subject)
            .FirstOrDefaultAsync(x => x.Id == id);

        return chapter == null ? null : _mapper.Map<ChapterDto>(chapter);
    }

    public async Task<ChapterDto> UpsertChapterAsync(UpsertChapterRequestDto request)
    {
        var chapterName = request.ChapterName.Trim();
        var chapterId = request.Id.GetValueOrDefault();

        if (!await _academicContext.Classes.AnyAsync(x => x.Id == request.ClassId))
        {
            throw new InvalidOperationException("Invalid ClassId.");
        }

        if (!await _academicContext.Subjects.AnyAsync(x => x.Id == request.SubjectId && !x.IsChapterIndependent))
        {
            throw new InvalidOperationException("Invalid SubjectId.");
        }

        var duplicateExists = await _academicContext.Chapters.AnyAsync(x =>
            x.Id != chapterId &&
            x.ClassId == request.ClassId &&
            x.SubjectId == request.SubjectId &&
            x.ChapterNo == request.ChapterNo);

        if (duplicateExists)
        {
            throw new InvalidOperationException("Chapter no already exists for the selected class and subject.");
        }

        var entity = chapterId > 0
            ? await _academicContext.Chapters.FirstOrDefaultAsync(x => x.Id == chapterId)
            : null;

        if (entity == null)
        {
            entity = new Chapter();
            _academicContext.Chapters.Add(entity);
        }

        entity.ClassId = request.ClassId;
        entity.SubjectId = request.SubjectId;
        entity.ChapterNo = request.ChapterNo;
        entity.ChapterName = chapterName;

        await _academicContext.SaveChangesAsync();

        var resultEntity = await _academicContext.Chapters
            .AsNoTracking()
            .Include(x => x.Class)
            .Include(x => x.Subject)
            .FirstAsync(x => x.Id == entity.Id);

        return _mapper.Map<ChapterDto>(resultEntity);
    }

    public async Task<bool> DeleteChapterAsync(int id)
    {
        var entity = await _academicContext.Chapters.FirstOrDefaultAsync(x => x.Id == id);
        if (entity == null)
        {
            return false;
        }

        _academicContext.Chapters.Remove(entity);
        await _academicContext.SaveChangesAsync();
        return true;
    }

    private static AcademicSubjectDto MapSubject(AcademicSubject entity)
    {
        return new AcademicSubjectDto
        {
            Id = entity.Id,
            SubjectName = entity.SubjectName,
            IsSystem = entity.IsSystem,
            CatalogProfile = entity.CatalogProfile,
            IsChapterIndependent = entity.IsChapterIndependent,
            CatalogHeadingDefaults = QuestionStructureCatalog.MergeHeadings(
                entity.CatalogProfile,
                entity.CatalogHeadingDefaultsJson)
        };
    }

    private static string? NormalizeNullable(string? value)
    {
        var trimmed = value?.Trim();
        return string.IsNullOrWhiteSpace(trimmed) ? null : trimmed;
    }

    /// <summary>Max data-URL length (~500 KB binary after base64).</summary>
    private const int MaxStemImageChars = 700_000;

    private static string? NormalizeStemImage(string? value)
    {
        var trimmed = value?.Trim();
        if (string.IsNullOrWhiteSpace(trimmed))
        {
            return null;
        }

        if (trimmed.Length > MaxStemImageChars)
        {
            throw new InvalidOperationException("Structure image is too large. Use a smaller or clearer photo.");
        }

        if (!System.Text.RegularExpressions.Regex.IsMatch(
                trimmed,
                @"^data:image\/(png|jpe?g|webp);base64,",
                System.Text.RegularExpressions.RegexOptions.IgnoreCase))
        {
            throw new InvalidOperationException("Structure image must be a PNG, JPEG, or WebP image.");
        }

        return trimmed;
    }

    private static QuestionCatalogDto MapQuestionCatalog(QuestionCatalog x)
    {
        return new QuestionCatalogDto
        {
            Id = x.Id,
            Type = x.Type,
            Category = x.Category,
            ChapterId = x.ChapterId,
            SubjectId = x.SubjectId,
            ClassIds = x.ClassAssignments.Select(a => a.ClassId).OrderBy(id => id).ToList(),
            DescriptionText = x.DescriptionText,
            StemImage = x.StemImage,
            McqOpt1 = x.McqOpt1,
            McqOpt2 = x.McqOpt2,
            McqOpt3 = x.McqOpt3,
            McqOpt4 = x.McqOpt4,
            StructureKind = string.IsNullOrWhiteSpace(x.StructureKind)
                ? QuestionStructureCatalog.KindStandard
                : x.StructureKind,
            BodyJson = x.BodyJson
        };
    }
}
