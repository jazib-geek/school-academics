namespace School.Infrastructure.Entities;

public class CampusPayrollSettings
{
    public int ID { get; set; }
    public decimal TeaAllowance { get; set; }
    public bool SandwichHolidayRuleEnabled { get; set; } = true;
}
