using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using School.Infrastructure.Entities;

namespace School.Infrastructure.Data.Configurations;

public class FeeFollowupConfiguration : IEntityTypeConfiguration<FeeFollowup>
{
    public void Configure(EntityTypeBuilder<FeeFollowup> entity)
    {
        entity.ToTable("tblFeeFollowup", "dbo", table =>
        {
            table.HasCheckConstraint("CK_FeeFollowup_Target", "([FamilyId] IS NOT NULL AND [FamilyId] > 0) OR ([StudentId] IS NOT NULL AND [StudentId] > 0)");
            table.HasCheckConstraint("CK_FeeFollowup_Commitment", "[CommittedAmount] IS NULL OR ([CommittedAmount] > 0 AND [CommitmentDate] IS NOT NULL)");
        });
        entity.HasKey(x => x.Id);
        entity.Property(x => x.Outcome).HasMaxLength(40).IsRequired();
        entity.Property(x => x.Notes).HasMaxLength(2000).IsRequired();
        entity.Property(x => x.CreatedByName).HasMaxLength(150).IsRequired();
        entity.Property(x => x.CommittedAmount).HasPrecision(18, 2);
        entity.HasIndex(x => x.RequestId).IsUnique();
        entity.HasIndex(x => new { x.FamilyId, x.StudentId, x.Id });
        entity.HasOne(x => x.Reminder).WithMany().HasForeignKey(x => x.ReminderId).OnDelete(DeleteBehavior.Restrict);
    }
}
