using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using School.Infrastructure.Academics.Entities;

namespace School.Infrastructure.Academics.Configurations;

public class QuestionCatalogClassConfiguration : IEntityTypeConfiguration<QuestionCatalogClass>
{
    public void Configure(EntityTypeBuilder<QuestionCatalogClass> builder)
    {
        builder.ToTable("QuestionCatalogClasses");
        builder.HasKey(x => new { x.QuestionCatalogId, x.ClassId });
        builder.HasOne(x => x.Question).WithMany(x => x.ClassAssignments)
            .HasForeignKey(x => x.QuestionCatalogId).OnDelete(DeleteBehavior.Cascade);
        builder.HasOne(x => x.Class).WithMany()
            .HasForeignKey(x => x.ClassId).OnDelete(DeleteBehavior.NoAction);
    }
}
