namespace School.Application.Interfaces;

/// <summary>The implementation shares the closing's AppDbContext and transaction.</summary>
public interface IDayClosingBackup
{
    Task<bool> ShouldQueueAsync(CancellationToken cancellationToken);
    Task QueueAsync(DateOnly closingDate, CancellationToken cancellationToken);
}
