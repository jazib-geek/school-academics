using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using School.Infrastructure.Entities;

namespace School.Infrastructure.Data.Configurations;

public class EmployeePushDeviceConfiguration : IEntityTypeConfiguration<EmployeePushDevice>
{
    public void Configure(EntityTypeBuilder<EmployeePushDevice> e)
    {
        e.ToTable("EmployeePushDevice");
        e.HasKey(x => x.Id);
        e.HasIndex(x => x.InstallationId).IsUnique();
        e.HasIndex(x => x.FidHash).IsUnique();
        e.Property(x => x.Fid).HasMaxLength(128).IsRequired();
        e.Property(x => x.FidHash).HasMaxLength(64).IsUnicode(false).IsRequired();
        e.Property(x => x.Campus).HasMaxLength(50).IsRequired();
        e.HasIndex(x => new { x.Campus, x.EmployeeId, x.IsActive });
    }
}

public class EmployeeNoticeConfiguration : IEntityTypeConfiguration<EmployeeNotice>
{
    public void Configure(EntityTypeBuilder<EmployeeNotice> e)
    {
        e.ToTable("EmployeeNotice");
        e.HasKey(x => x.Id);
        e.Property(x => x.EventKey).HasMaxLength(180).IsRequired();
        e.HasIndex(x => x.EventKey).IsUnique();
        e.Property(x => x.Type).HasMaxLength(64).IsRequired();
        e.Property(x => x.Title).HasMaxLength(160).IsRequired();
        e.Property(x => x.Body).HasMaxLength(1000).IsRequired();
        e.Property(x => x.Link).HasMaxLength(300).IsRequired();
        e.HasIndex(x => new { x.EmployeeId, x.CreatedAtUtc });
    }
}

public class EmployeeAnnouncementConfiguration : IEntityTypeConfiguration<EmployeeAnnouncement>
{
    public void Configure(EntityTypeBuilder<EmployeeAnnouncement> e)
    {
        e.ToTable("EmployeeAnnouncement");
        e.HasKey(x => x.Id);
        e.Property(x => x.Title).HasMaxLength(160).IsRequired();
        e.Property(x => x.Message).HasMaxLength(1000).IsRequired();
        e.Property(x => x.SenderName).HasMaxLength(100).IsRequired();
        e.HasIndex(x => x.CreatedAtUtc);
    }
}

public class EmployeePushDeliveryConfiguration : IEntityTypeConfiguration<EmployeePushDelivery>
{
    public void Configure(EntityTypeBuilder<EmployeePushDelivery> e)
    {
        e.ToTable("EmployeePushDelivery");
        e.HasKey(x => x.Id);
        e.Property(x => x.Outcome).HasMaxLength(32);
        e.HasIndex(x => new { x.NoticeId, x.DeviceId }).IsUnique();
        e.HasIndex(x => new { x.CompletedAtUtc, x.NextAttemptUtc });
        e.HasOne(x => x.Notice).WithMany(x => x.Deliveries).HasForeignKey(x => x.NoticeId)
            .OnDelete(DeleteBehavior.Cascade);
        // Device IDs belong to the shared registry database, not this campus.
    }
}
