namespace School.Application.Common;

public static class SalaryComponentTypes
{
    public const string WorkingDaySalary = "WorkingDaySalary";
    public const string BasicSalary = "BasicSalary";
    public const string TeaAllowance = "TeaAllowance";
    public const string Loan = "Loan";
    public const string SecurityCharges = "SecurityCharges";
    public const string Bonus = "Bonus";
    public const string CleanSheetBonus = "CleanSheetBonus";
    public const string Fine = "Fine";
    public const string Advance = "Advance";
    public const string AdjustmentAdd = "AdjustmentAdd";
    public const string AdjustmentDeduct = "AdjustmentDeduct";
    public const string SandwichHolidayDeduction = "SandwichHolidayDeduction";

    public static readonly IReadOnlyList<string> EditableTypes =
    [
        Loan,
        SecurityCharges,
        Bonus,
        Fine,
        Advance,
        AdjustmentAdd,
        AdjustmentDeduct,
    ];

    /// <summary>Types that may have several rows for the same employee and month; amounts are summed.</summary>
    public static readonly IReadOnlyList<string> MultiEntryTypes =
    [
        AdjustmentAdd,
        AdjustmentDeduct,
        SandwichHolidayDeduction,
    ];

    public static bool IsEditable(string? type) =>
        !string.IsNullOrWhiteSpace(type) &&
        EditableTypes.Contains(type, StringComparer.OrdinalIgnoreCase);

    public static bool IsMultiEntry(string? type) =>
        !string.IsNullOrWhiteSpace(type) &&
        MultiEntryTypes.Contains(type, StringComparer.OrdinalIgnoreCase);

    public static bool IsManualAdjustment(string? type) =>
        string.Equals(type, AdjustmentAdd, StringComparison.OrdinalIgnoreCase) ||
        string.Equals(type, AdjustmentDeduct, StringComparison.OrdinalIgnoreCase);

    /// <summary>Built by salary calculation only; not creatable/editable via salary adjustments API.</summary>
    public static bool IsSystemGenerated(string? type) =>
        string.Equals(type, SandwichHolidayDeduction, StringComparison.OrdinalIgnoreCase);

    /// <summary>Editable adjustment types plus BasicSalary (month snapshot editor).</summary>
    public static bool IsAdjustmentManaged(string? type) =>
        IsEditable(type) ||
        string.Equals(type, BasicSalary, StringComparison.OrdinalIgnoreCase);
}

public static class CleanSheetBonusDefaults
{
    public const string Name = "Clean sheet bonus";
    public const string Description = "Paid for a month with no late comings and no absences.";
    public const decimal Amount = 500m;
}

public static class SpecialDesignations
{
    public const string Coordinator = "Co-ordinator";
}