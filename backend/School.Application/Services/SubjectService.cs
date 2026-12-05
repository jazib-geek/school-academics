using Microsoft.EntityFrameworkCore;
using School.Application.DTOs;
using School.Application.Interfaces;
using School.Infrastructure.Data;
using School.Infrastructure.Entities;

namespace School.Application.Services;

public class SubjectService : ISubjectService
{
    private readonly AppDbContext _context;

    public SubjectService(AppDbContext context)
    {
        _context = context;
    }

    public async Task<List<SubjectLookupDto>> GetSubjectsAsync()
    {
        return await _context.SubjectMasters
            .AsNoTracking()
            .Where(x => x.IsActive != false && x.SubjectName != null && x.SubjectName != "")
            .OrderBy(x => x.SubjectName)
            .Select(x => new SubjectLookupDto
            {
                ID = x.ID,
                SubjectName = x.SubjectName!,
                SubjectShortName = x.ShortName!

            })
            .ToListAsync();
    }

    public async Task<List<ClassSubjectsDto>> GetClasswiseAsync(CancellationToken cancellationToken = default)
    {
        var classes = await _context.Sections
            .AsNoTracking()
            .Where(x => x.ClassName != null && x.ClassName != "" && x.IsActive != false)
            .Select(x => new { x.ID, ClassName = x.ClassName! })
            .ToListAsync(cancellationToken);

        var assignments = await _context.SubjectClasswises
            .AsNoTracking()
            .Where(x =>
                x.ClassID != null
                && x.SubjectID != null
                && x.Subject != null
                && x.Subject.IsActive != false
                && x.Subject.SubjectName != null
                && x.Subject.SubjectName != "")
            .Select(x => new
            {
                ClassId = x.ClassID!.Value,
                SubjectId = x.SubjectID!.Value,
                SubjectName = x.Subject!.SubjectName!,
                ShortName = x.Subject.ShortName ?? "",
            })
            .ToListAsync(cancellationToken);

        var byClass = assignments
            .GroupBy(x => x.ClassId)
            .ToDictionary(
                group => group.Key,
                group => group
                    .GroupBy(x => x.SubjectId)
                    .Select(subjects => subjects.First())
                    .OrderBy(x => x.SubjectName)
                    .Select(x => new ClassSubjectItemDto
                    {
                        Id = x.SubjectId,
                        SubjectName = x.SubjectName,
                        ShortName = x.ShortName,
                    })
                    .ToList());

        return classes
            .OrderBy(x => x.ClassName)
            .Select(row => new ClassSubjectsDto
            {
                ClassId = row.ID,
                ClassName = row.ClassName,
                Subjects = byClass.TryGetValue(row.ID, out var subjects) ? subjects : new List<ClassSubjectItemDto>(),
            })
            .ToList();
    }

    public async Task SaveClasswiseAsync(
        int classId,
        IReadOnlyList<int> subjectIds,
        CancellationToken cancellationToken = default)
    {
        if (classId <= 0)
            throw new ArgumentException("Choose a class.");

        var classExists = await _context.Sections
            .AsNoTracking()
            .AnyAsync(x => x.ID == classId, cancellationToken);
        if (!classExists)
            throw new KeyNotFoundException("Class not found.");

        var requested = (subjectIds ?? Array.Empty<int>())
            .Where(id => id > 0)
            .Distinct()
            .ToList();

        if (requested.Count > 0)
        {
            var knownCount = await _context.SubjectMasters
                .AsNoTracking()
                .CountAsync(x => requested.Contains(x.ID), cancellationToken);
            if (knownCount != requested.Count)
                throw new ArgumentException("One or more subjects were not found.");
        }

        var existing = await _context.SubjectClasswises
            .Where(x => x.ClassID == classId)
            .ToListAsync(cancellationToken);

        var requestedSet = requested.ToHashSet();
        var keptSubjectIds = new HashSet<int>();
        var toRemove = new List<SubjectClasswise>();

        foreach (var row in existing)
        {
            if (row.SubjectID is int subjectId && requestedSet.Contains(subjectId) && keptSubjectIds.Add(subjectId))
                continue;

            toRemove.Add(row);
        }

        if (toRemove.Count > 0)
            _context.SubjectClasswises.RemoveRange(toRemove);

        foreach (var subjectId in requested)
        {
            if (keptSubjectIds.Contains(subjectId))
                continue;

            _context.SubjectClasswises.Add(new SubjectClasswise
            {
                ClassID = classId,
                SubjectID = subjectId,
            });
        }

        await _context.SaveChangesAsync(cancellationToken);
    }
}
