using Microsoft.EntityFrameworkCore;
using School.Infrastructure.Entities;

namespace School.Infrastructure.Data.Configurations;

public static class ParentComplaintConfiguration
{
    public static void Configure(ModelBuilder b)
    {
        b.Entity<ParentComplaintSetting>(e => {
            e.ToTable("ParentComplaintSetting"); e.HasKey(x => x.Id);
            e.Property(x => x.Id).ValueGeneratedNever();
            e.Property(x => x.UpdatedBy).HasMaxLength(200);
            e.HasData(new ParentComplaintSetting { Id = 1, Enabled = false });
        });
        b.Entity<ParentComplaint>(e => {
            e.ToTable("ParentComplaint", t => t.HasCheckConstraint("CK_ParentComplaint_Open",
                "([Status] IN ('submitted','in_progress','awaiting_parent','resolved') AND [IsOpen] = 1) OR ([Status] = 'closed' AND [IsOpen] = 0)"));
            e.HasKey(x => x.Id);
            e.Property(x => x.Subject).HasMaxLength(120);
            e.Property(x => x.Category).HasMaxLength(64);
            e.Property(x => x.Status).HasMaxLength(32);
            e.HasIndex(x => x.StudentId).IsUnique().HasFilter("[IsOpen] = 1");
            e.HasIndex(x => new { x.FamilyDbId, x.RequestId }).IsUnique();
            e.HasIndex(x => new { x.Status, x.UpdatedAtPkt });
            e.HasOne<Student>().WithMany().HasForeignKey(x => x.StudentId).OnDelete(DeleteBehavior.Restrict);
        });
        b.Entity<ParentComplaintEvent>(e => {
            e.ToTable("ParentComplaintEvent"); e.HasKey(x => x.Id);
            e.HasOne(x => x.Complaint).WithMany(x => x.Events).HasForeignKey(x => x.ComplaintId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(x => new { x.ComplaintId, x.RequestId }).IsUnique();
            e.HasIndex(x => new { x.PublishedAtUtc, x.LeaseUntilUtc });
            e.Property(x => x.Kind).HasMaxLength(32); e.Property(x => x.ActorSide).HasMaxLength(16);
            e.Property(x => x.ActorName).HasMaxLength(200); e.Property(x => x.Body).HasMaxLength(2000);
            e.Property(x => x.Status).HasMaxLength(32);
        });
        b.Entity<ParentComplaintRead>(e => {
            e.ToTable("ParentComplaintRead"); e.HasKey(x => new { x.ComplaintId, x.UserId });
            e.HasOne<ParentComplaint>().WithMany().HasForeignKey(x => x.ComplaintId).OnDelete(DeleteBehavior.Cascade);
        });
        b.Entity<ParentComplaintDelivery>(e => {
            e.ToTable("ParentComplaintDelivery"); e.HasKey(x => x.Id);
            e.Property(x => x.Outcome).HasMaxLength(32);
            e.HasIndex(x => new { x.EventId, x.DeviceId }).IsUnique();
            e.HasIndex(x => new { x.CompletedAtUtc, x.NextAttemptUtc });
            e.HasOne(x => x.Event).WithMany().HasForeignKey(x => x.EventId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Device).WithMany().HasForeignKey(x => x.DeviceId).OnDelete(DeleteBehavior.Restrict);
        });
    }
}
