using System.Globalization;
using Microsoft.EntityFrameworkCore;
using School.Application.Common;
using School.Application.DTOs;
using School.Application.Interfaces;
using School.Infrastructure.Data;
using School.Infrastructure.Entities;

namespace School.Application.Services;

public class EmployeeSalaryService : IEmployeeSalaryService
{
    private readonly TenantContext _tenantContext;
    private readonly IEmployeeSalaryProgressStore _progressStore;

    public EmployeeSalaryService(
        TenantContext tenantContext,
        IEmployeeSalaryProgressStore progressStore)
    {
        _tenantContext = tenantContext;
        _progressStore = progressStore;
    }

    public Task<string> StartCalculationAsync(
        int month,
        int year,
        int? sundaysToInclude = null,
        CancellationToken cancellationToken = default)
    {
        SalaryPeriodHelper.EnsureNotFuture(month, year);
        if (string.IsNullOrWhiteSpace(_tenantContext.ConnectionString))
            throw new InvalidOperationException("Campus connection is not available.");

        var maxSundays = CountSundaysInMonth(year, month);
        var resolvedSundays = sundaysToInclude ?? maxSundays;
        if (resolvedSundays < 0 || resolvedSundays > maxSundays)
            throw new ArgumentException(
                $"Sundays to include must be between 0 and {maxSundays} for the selected month.");

        var generationId = Guid.NewGuid().ToString("N");
        var connectionString = _tenantContext.ConnectionString;
        _progressStore.Start(generationId, month, year);

        _ = Task.Run(async () =>
        {
            try
            {
                await GenerateAllAsync(connectionString, generationId, month, year, resolvedSundays);
            }
            catch (Exception ex)
            {
                _progressStore.Fail(generationId, ex.Message);
            }
        });

        return Task.FromResult(generationId);
    }

    public async Task<EmployeeSalaryRowDto> RecalculateEmployeeAsync(
        int employeeId,
        int month,
        int year,
        int? sundaysToInclude = null,
        CancellationToken cancellationToken = default)
    {
        SalaryPeriodHelper.EnsureNotFuture(month, year);
        if (employeeId <= 0)
            throw new ArgumentException("Employee is required.");
        if (string.IsNullOrWhiteSpace(_tenantContext.ConnectionString))
            throw new InvalidOperationException("Campus connection is not available.");

        var maxSundays = CountSundaysInMonth(year, month);
        var resolvedSundays = sundaysToInclude ?? maxSundays;
        if (resolvedSundays < 0 || resolvedSundays > maxSundays)
            throw new ArgumentException(
                $"Sundays to include must be between 0 and {maxSundays} for the selected month.");

        await using var context = CreateCampusContext(_tenantContext.ConnectionString);

        var employee = await context.Employees
            .AsNoTracking()
            .Where(e => e.ID == employeeId)
            .Select(e => new { e.ID, e.EmployeeName, e.Salary, e.DesignationID, e.IsActive })
            .FirstOrDefaultAsync(cancellationToken)
            ?? throw new KeyNotFoundException("Employee was not found.");

        string? designationName = null;
        if (employee.DesignationID.HasValue)
        {
            designationName = await context.Designations
                .AsNoTracking()
                .Where(d => d.ID == employee.DesignationID.Value)
                .Select(d => d.DesignationName)
                .FirstOrDefaultAsync(cancellationToken);
        }

        var payroll = await LoadPayrollSettingsAsync(context, cancellationToken);
        var cleanSheet = await LoadCleanSheetBonusSettingsAsync(context, cancellationToken);

        var monthStart = new DateTime(year, month, 1);
        var monthEnd = monthStart.AddMonths(1);
        var empAttendance = await context.EmployeeAttendances
            .AsNoTracking()
            .Where(a => a.EmpID == employeeId &&
                        a.Date.HasValue &&
                        a.Date.Value >= monthStart &&
                        a.Date.Value < monthEnd)
            .Select(a => new AttendanceSlice(
                a.EmpID,
                a.Date,
                a.Status,
                a.LateComings,
                a.LateDeduction,
                a.TodaySalary))
            .ToListAsync(cancellationToken);

        var resolvedBasic = await ResolveBasicSalaryAsync(
            context,
            employee.ID,
            employee.Salary,
            month,
            year,
            cancellationToken);

        var conductByEmployee = await LoadTeacherConductCountsAsync(
            context,
            month,
            year,
            cancellationToken);
        conductByEmployee.TryGetValue(employee.ID, out var conductCounts);

        await GenerateAndSaveForEmployeeAsync(
            context,
            employee.ID,
            resolvedBasic,
            designationName,
            month,
            year,
            payroll,
            resolvedSundays,
            empAttendance,
            cleanSheet,
            conductCounts.Negative > 0);

        return BuildDisplayRow(
            employee.ID,
            employee.EmployeeName,
            resolvedBasic,
            month,
            year,
            resolvedSundays,
            empAttendance,
            await LoadComponentsAsync(context, employee.ID, month, year),
            cleanSheet,
            conductCounts);
    }

    public Task<EmployeeSalaryCalculationResultDto?> GetCalculationResultAsync(
        string generationId,
        CancellationToken cancellationToken = default)
    {
        var snapshot = _progressStore.Get(generationId);
        return Task.FromResult(snapshot?.Result);
    }

    private async Task GenerateAllAsync(
        string connectionString,
        string generationId,
        int month,
        int year,
        int sundaysToInclude)
    {
        await using var context = CreateCampusContext(connectionString);
        await using var backupLease = await CampusBackupLock.TryAcquireAsync(context, false, CancellationToken.None);
        if (backupLease is null)
            throw new InvalidOperationException("This campus is being backed up. Please retry salary calculation shortly.");

        var employees = await context.Employees
            .AsNoTracking()
            .Where(e => e.IsActive == true)
            .OrderBy(e => e.EmployeeName)
            .Select(e => new
            {
                e.ID,
                e.EmployeeName,
                e.Salary,
                e.DesignationID,
            })
            .ToListAsync();

        var designationNames = await context.Designations
            .AsNoTracking()
            .ToDictionaryAsync(d => d.ID, d => d.DesignationName);

        var payroll = await LoadPayrollSettingsAsync(context);
        var cleanSheet = await LoadCleanSheetBonusSettingsAsync(context);

        var monthStart = new DateTime(year, month, 1);
        var monthEnd = monthStart.AddMonths(1);
        var attendanceRows = await context.EmployeeAttendances
            .AsNoTracking()
            .Where(a => a.Date.HasValue &&
                        a.Date.Value >= monthStart &&
                        a.Date.Value < monthEnd)
            .Select(a => new AttendanceSlice(
                a.EmpID,
                a.Date,
                a.Status,
                a.LateComings,
                a.LateDeduction,
                a.TodaySalary))
            .ToListAsync();

        var attendanceByEmployee = attendanceRows
            .Where(a => a.EmpID.HasValue)
            .GroupBy(a => a.EmpID!.Value)
            .ToDictionary(g => g.Key, g => g.ToList());

        var total = Math.Max(employees.Count, 1);
        var rows = new List<EmployeeSalaryRowDto>(employees.Count);
        var conductByEmployee = await LoadTeacherConductCountsAsync(context, month, year);

        for (var i = 0; i < employees.Count; i++)
        {
            var employee = employees[i];
            attendanceByEmployee.TryGetValue(employee.ID, out var empAttendance);
            empAttendance ??= [];
            conductByEmployee.TryGetValue(employee.ID, out var conductCounts);

            string? designationName = null;
            if (employee.DesignationID.HasValue)
                designationNames.TryGetValue(employee.DesignationID.Value, out designationName);

            var resolvedBasic = await ResolveBasicSalaryAsync(
                context,
                employee.ID,
                employee.Salary,
                month,
                year);

            await GenerateAndSaveForEmployeeAsync(
                context,
                employee.ID,
                resolvedBasic,
                designationName,
                month,
                year,
                payroll,
                sundaysToInclude,
                empAttendance,
                cleanSheet,
                conductCounts.Negative > 0);

            var display = BuildDisplayRow(
                employee.ID,
                employee.EmployeeName,
                resolvedBasic,
                month,
                year,
                sundaysToInclude,
                empAttendance,
                await LoadComponentsAsync(context, employee.ID, month, year),
                cleanSheet,
                conductCounts);

            rows.Add(display);

            var percent = (int)Math.Round(((i + 1) / (double)total) * 100);
            _progressStore.SetPercent(generationId, percent);
        }

        _progressStore.Complete(generationId, new EmployeeSalaryCalculationResultDto
        {
            Month = month,
            Year = year,
            Rows = rows,
            TotalNetSalary = RoundMoney(rows.Sum(r => r.NetSalary)),
        });
    }

    private static async Task<decimal> ResolveBasicSalaryAsync(
        AppDbContext context,
        int employeeId,
        decimal? liveSalary,
        int month,
        int year,
        CancellationToken cancellationToken = default)
    {
        if (SalaryPeriodHelper.IsCurrentMonth(month, year))
            return RoundMoney(liveSalary ?? 0m);

        if (SalaryPeriodHelper.IsPastMonth(month, year))
        {
            var snapshot = await context.EmployeeSalaryComponents
                .AsNoTracking()
                .Where(c =>
                    c.EmpID == employeeId &&
                    c.Month == month &&
                    c.Year == year &&
                    c.ComponentType == SalaryComponentTypes.BasicSalary)
                .OrderByDescending(c => c.ID)
                .Select(c => c.Amount)
                .FirstOrDefaultAsync(cancellationToken);

            if (snapshot == null)
                return RoundMoney(liveSalary ?? 0m);

            return RoundMoney(snapshot.Value);
        }

        throw new ArgumentException("Salary cannot be calculated for a future month.");
    }

    private static async Task GenerateAndSaveForEmployeeAsync(
        AppDbContext context,
        int employeeId,
        decimal basicSalary,
        string? designationName,
        int month,
        int year,
        PayrollSettings payroll,
        int sundaysToInclude,
        IReadOnlyList<AttendanceSlice> attendance,
        CleanSheetBonusSettings cleanSheet,
        bool hasNegativeConduct)
    {
        var teaAllowance = payroll.TeaAllowance;
        var daysInMonth = DateTime.DaysInMonth(year, month);
        var workingAndHolidaySalary = ComputeWorkingAndHolidaySalary(
            basicSalary,
            month,
            year,
            sundaysToInclude,
            attendance);

        await UpsertComponentAsync(
            context,
            employeeId,
            month,
            year,
            SalaryComponentTypes.WorkingDaySalary,
            workingAndHolidaySalary);

        // Current month: always refresh snapshot from live salary.
        // Past month: keep / re-write the resolved snapshot amount (already from components).
        await UpsertComponentAsync(
            context,
            employeeId,
            month,
            year,
            SalaryComponentTypes.BasicSalary,
            basicSalary);

        await UpsertComponentAsync(
            context,
            employeeId,
            month,
            year,
            SalaryComponentTypes.TeaAllowance,
            RoundMoney(teaAllowance));

        var bonusExists = await context.EmployeeSalaryComponents
            .AnyAsync(x =>
                x.EmpID == employeeId &&
                x.Month == month &&
                x.Year == year &&
                x.ComponentType == SalaryComponentTypes.Bonus);
        if (!bonusExists)
        {
            var isCoordinator = string.Equals(
                designationName,
                SpecialDesignations.Coordinator,
                StringComparison.OrdinalIgnoreCase);
            if (isCoordinator && daysInMonth > 0)
            {
                await UpsertComponentAsync(
                    context,
                    employeeId,
                    month,
                    year,
                    SalaryComponentTypes.Bonus,
                    RoundMoney(basicSalary / daysInMonth));
            }
        }

        await ApplyCleanSheetBonusAsync(
            context,
            employeeId,
            month,
            year,
            attendance,
            cleanSheet,
            hasNegativeConduct);
        await ApplySandwichHolidayAsync(
            context,
            employeeId,
            month,
            year,
            basicSalary,
            attendance,
            payroll.SandwichHolidayRuleEnabled);

        var components = await LoadComponentsAsync(context, employeeId, month, year);
        decimal AmountOf(string type) => ComponentAmount(components, type);
        decimal SumOf(string type) => ComponentSum(components, type);

        var loan = AmountOf(SalaryComponentTypes.Loan);
        var securityCharges = AmountOf(SalaryComponentTypes.SecurityCharges);
        var fine = AmountOf(SalaryComponentTypes.Fine);
        var advance = AmountOf(SalaryComponentTypes.Advance);
        var bonus = AmountOf(SalaryComponentTypes.Bonus);
        var cleanSheetBonus = AmountOf(SalaryComponentTypes.CleanSheetBonus);
        var tea = AmountOf(SalaryComponentTypes.TeaAllowance);
        var adjustmentAdd = SumOf(SalaryComponentTypes.AdjustmentAdd);
        var adjustmentDeduct = SumOf(SalaryComponentTypes.AdjustmentDeduct);
        var sandwichDeduction = SumOf(SalaryComponentTypes.SandwichHolidayDeduction);

        var netSalary = RoundMoney(
            workingAndHolidaySalary + tea + bonus + cleanSheetBonus + adjustmentAdd
            - loan - fine - advance - securityCharges - adjustmentDeduct - sandwichDeduction);

        var existingSalary = await context.EmployeeSalaries
            .FirstOrDefaultAsync(x => x.EmpID == employeeId && x.Month == month && x.Year == year);

        if (existingSalary != null)
        {
            existingSalary.BasicSalary = basicSalary;
            existingSalary.NetSalary = netSalary;
        }
        else
        {
            context.EmployeeSalaries.Add(new EmployeeSalary
            {
                EmpID = employeeId,
                Month = month,
                Year = year,
                BasicSalary = basicSalary,
                NetSalary = netSalary,
            });
        }

        await context.SaveChangesAsync();
    }

    private static EmployeeSalaryRowDto BuildDisplayRow(
        int employeeId,
        string? employeeName,
        decimal? basicSalaryFallback,
        int month,
        int year,
        int sundaysToInclude,
        IReadOnlyList<AttendanceSlice> attendance,
        IReadOnlyList<EmployeeSalaryComponent> components,
        CleanSheetBonusSettings cleanSheet,
        TeacherConductMonthCounts conductCounts = default)
    {
        var daysInMonth = DateTime.DaysInMonth(year, month);
        var holidayDates = attendance
            .Where(x => x.Status == "H" && x.Date.HasValue)
            .Select(x => x.Date!.Value.Date)
            .ToHashSet();

        var workingDaysInMonth = Enumerable.Range(1, daysInMonth)
            .Select(day => new DateTime(year, month, day))
            .Count(date => date.DayOfWeek != DayOfWeek.Sunday && !holidayDates.Contains(date));

        var holidayCount = holidayDates.Count;
        var presentDays = attendance.Count(x => x.Status == "P");
        var lateComings = attendance.Sum(x => x.LateComings ?? 0);
        var paidNonWorkingDays = holidayCount + sundaysToInclude;

        decimal AmountOf(string type) => ComponentAmount(components, type);

        var basicSalary = RoundMoney(AmountOf(SalaryComponentTypes.BasicSalary));
        if (basicSalary == 0 && basicSalaryFallback.HasValue)
            basicSalary = RoundMoney(basicSalaryFallback.Value);

        var lateDeduction = SumLateDeductionForDisplay(basicSalary, attendance);

        var workingDaysSalary = presentDays > 0
            ? RoundMoney(AmountOf(SalaryComponentTypes.WorkingDaySalary))
            : 0m;

        var loan = RoundMoney(AmountOf(SalaryComponentTypes.Loan));
        var securityCharges = RoundMoney(AmountOf(SalaryComponentTypes.SecurityCharges));
        var fine = RoundMoney(AmountOf(SalaryComponentTypes.Fine));
        var advance = RoundMoney(AmountOf(SalaryComponentTypes.Advance));
        var bonus = RoundMoney(AmountOf(SalaryComponentTypes.Bonus));
        var cleanSheetBonus = RoundMoney(AmountOf(SalaryComponentTypes.CleanSheetBonus));
        var teaAllowance = RoundMoney(AmountOf(SalaryComponentTypes.TeaAllowance));
        var adjustmentAdd = ComponentSum(components, SalaryComponentTypes.AdjustmentAdd);
        var adjustmentDeduct = ComponentSum(components, SalaryComponentTypes.AdjustmentDeduct);
        var sandwichDeduction = ComponentSum(components, SalaryComponentTypes.SandwichHolidayDeduction);
        var absentDeduction = RoundMoney(
            GetAbsentDeduction(basicSalary, presentDays, workingDaysInMonth, daysInMonth));

        var adjustmentLines = components
            .Where(c => SalaryComponentTypes.IsMultiEntry(c.ComponentType) && (c.Amount ?? 0m) > 0)
            .OrderBy(c => string.Equals(
                c.ComponentType,
                SalaryComponentTypes.SandwichHolidayDeduction,
                StringComparison.OrdinalIgnoreCase))
            .ThenBy(c => c.ID)
            .Select(c => new EmployeeSalaryAdjustmentLineDto
            {
                Type = c.ComponentType ?? string.Empty,
                Amount = RoundMoney(c.Amount ?? 0m),
                Description = c.Description,
                IsDeduction = !string.Equals(
                    c.ComponentType,
                    SalaryComponentTypes.AdjustmentAdd,
                    StringComparison.OrdinalIgnoreCase),
            })
            .ToList();

        var netSalary = RoundMoney(
            workingDaysSalary + bonus + cleanSheetBonus + teaAllowance + adjustmentAdd
            - loan - fine - advance - securityCharges - adjustmentDeduct - sandwichDeduction);

        return new EmployeeSalaryRowDto
        {
            EmployeeId = employeeId,
            EmployeeName = employeeName ?? "Unknown",
            BasicSalary = basicSalary,
            PresentDaysCount = presentDays > 0 ? presentDays + paidNonWorkingDays : 0,
            LateComingsCount = lateComings,
            LateDeduction = RoundMoney(lateDeduction),
            AbsentDeduction = absentDeduction,
            WorkingDaysSalary = workingDaysSalary,
            Loan = loan,
            SecurityCharges = securityCharges,
            Fine = fine,
            Advance = advance,
            Bonus = bonus,
            CleanSheetBonus = cleanSheetBonus,
            CleanSheetBonusName = cleanSheetBonus > 0 ? cleanSheet.Name : null,
            TeaAllowance = teaAllowance,
            AdjustmentAdd = adjustmentAdd,
            AdjustmentDeduct = adjustmentDeduct,
            SandwichDeduction = sandwichDeduction,
            Adjustments = adjustmentLines,
            PositiveConductCount = conductCounts.Positive,
            NegativeConductCount = conductCounts.Negative,
            NetSalary = netSalary,
        };
    }

    private static async Task UpsertComponentAsync(
        AppDbContext context,
        int employeeId,
        int month,
        int year,
        string componentType,
        decimal amount,
        string? description = null,
        bool setDescription = false)
    {
        var matches = await context.EmployeeSalaryComponents
            .Where(x =>
                x.EmpID == employeeId &&
                x.Month == month &&
                x.Year == year &&
                x.ComponentType == componentType)
            .OrderBy(x => x.ID)
            .ToListAsync();

        if (matches.Count == 0)
        {
            context.EmployeeSalaryComponents.Add(new EmployeeSalaryComponent
            {
                EmpID = employeeId,
                Month = month,
                Year = year,
                ComponentType = componentType,
                Amount = amount,
                Description = setDescription ? description : null,
            });
        }
        else
        {
            matches[0].Amount = amount;
            if (setDescription)
                matches[0].Description = description;
            if (matches.Count > 1)
                context.EmployeeSalaryComponents.RemoveRange(matches.Skip(1));
        }

        await context.SaveChangesAsync();
    }

    private static async Task ApplyCleanSheetBonusAsync(
        AppDbContext context,
        int employeeId,
        int month,
        int year,
        IReadOnlyList<AttendanceSlice> attendance,
        CleanSheetBonusSettings settings,
        bool hasNegativeConduct)
    {
        var amount = RoundMoney(settings.Amount);
        var eligible = settings.Enabled
            && amount > 0
            && !hasNegativeConduct
            && HasCleanSheet(month, year, attendance);
        if (!eligible)
        {
            var existing = await context.EmployeeSalaryComponents
                .Where(x =>
                    x.EmpID == employeeId &&
                    x.Month == month &&
                    x.Year == year &&
                    x.ComponentType == SalaryComponentTypes.CleanSheetBonus)
                .ToListAsync();
            if (existing.Count == 0)
                return;

            context.EmployeeSalaryComponents.RemoveRange(existing);
            await context.SaveChangesAsync();
            return;
        }

        await UpsertComponentAsync(
            context,
            employeeId,
            month,
            year,
            SalaryComponentTypes.CleanSheetBonus,
            amount,
            BuildCleanSheetDescription(settings),
            setDescription: true);
    }

    private static async Task ApplySandwichHolidayAsync(
        AppDbContext context,
        int employeeId,
        int month,
        int year,
        decimal basicSalary,
        IReadOnlyList<AttendanceSlice> attendance,
        bool enabled)
    {
        var existing = await context.EmployeeSalaryComponents
            .Where(x =>
                x.EmpID == employeeId &&
                x.Month == month &&
                x.Year == year &&
                x.ComponentType == SalaryComponentTypes.SandwichHolidayDeduction)
            .ToListAsync();
        if (existing.Count > 0)
            context.EmployeeSalaryComponents.RemoveRange(existing);

        var hasPresent = attendance.Any(x => x.Status == "P");
        if (enabled && basicSalary > 0 && hasPresent)
        {
            var perDay = RoundMoney(basicSalary / DateTime.DaysInMonth(year, month));
            foreach (var date in FindSandwichedDates(month, year, attendance))
            {
                context.EmployeeSalaryComponents.Add(new EmployeeSalaryComponent
                {
                    EmpID = employeeId,
                    Month = month,
                    Year = year,
                    ComponentType = SalaryComponentTypes.SandwichHolidayDeduction,
                    Amount = perDay,
                    Description = $"Sandwich deduction - {date.ToString("dd MMM yyyy", CultureInfo.InvariantCulture)}",
                });
            }
        }

        await context.SaveChangesAsync();
    }

    /// <summary>
    /// Off days (Sundays and H dates) adjacent to an absence on either side (Saturday alone
    /// before Sunday is enough; Monday alone after a holiday is enough). Neighbour days must
    /// already be before Pakistan today to count as absent.
    /// </summary>
    private static List<DateTime> FindSandwichedDates(
        int month,
        int year,
        IReadOnlyList<AttendanceSlice> attendance)
    {
        var monthStart = new DateTime(year, month, 1);
        var monthLast = new DateTime(year, month, DateTime.DaysInMonth(year, month));
        var today = PakistanTime.TodayStart;

        var holidays = attendance
            .Where(x => x.Status == "H" && x.Date.HasValue)
            .Select(x => x.Date!.Value.Date)
            .ToHashSet();
        var present = attendance
            .Where(x => x.Status == "P" && x.Date.HasValue)
            .Select(x => x.Date!.Value.Date)
            .ToHashSet();

        bool IsOff(DateTime d) => d.DayOfWeek == DayOfWeek.Sunday || holidays.Contains(d);
        // Only days before Pakistan today can be absent; today/future blanks are not absences yet.
        bool IsAbsent(DateTime d) =>
            d < today && !IsOff(d) && !present.Contains(d);

        var result = new List<DateTime>();
        var day = monthStart;
        while (day <= monthLast)
        {
            if (!IsOff(day))
            {
                day = day.AddDays(1);
                continue;
            }

            var blockStart = day;
            while (day <= monthLast && IsOff(day))
                day = day.AddDays(1);
            var blockEnd = day.AddDays(-1);

            var before = blockStart.AddDays(-1);
            var after = blockEnd.AddDays(1);

            // Either side is enough; neighbour must be in-month and already past.
            var beforeCounts = before >= monthStart && before < today && IsAbsent(before);
            var afterCounts = after <= monthLast && after < today && IsAbsent(after);
            if (!beforeCounts && !afterCounts)
                continue;

            for (var d = blockStart; d <= blockEnd; d = d.AddDays(1))
                result.Add(d);
        }

        return result;
    }

    private static bool HasCleanSheet(int month, int year, IReadOnlyList<AttendanceSlice> attendance)
    {
        if (attendance.Sum(x => x.LateComings ?? 0) != 0)
            return false;

        var presentDays = attendance.Count(x => x.Status == "P");
        if (presentDays == 0)
            return false;

        var daysInMonth = DateTime.DaysInMonth(year, month);
        var holidayDates = attendance
            .Where(x => x.Status == "H" && x.Date.HasValue)
            .Select(x => x.Date!.Value.Date)
            .ToHashSet();
        var workingDaysInMonth = Enumerable.Range(1, daysInMonth)
            .Select(day => new DateTime(year, month, day))
            .Count(date => date.DayOfWeek != DayOfWeek.Sunday && !holidayDates.Contains(date));

        return workingDaysInMonth - presentDays <= 0;
    }

    private readonly record struct TeacherConductMonthCounts(int Positive, int Negative);

    /// <summary>
    /// Per employee: positive-only notes vs notes that include any negative tag
    /// (<c>IsGood = false</c>) in the salary month.
    /// </summary>
    private static async Task<Dictionary<int, TeacherConductMonthCounts>> LoadTeacherConductCountsAsync(
        AppDbContext context,
        int month,
        int year,
        CancellationToken cancellationToken = default)
    {
        var start = new DateOnly(year, month, 1);
        var end = start.AddMonths(1);
        var notes = await context.TeacherConductNotes
            .AsNoTracking()
            .Where(n => n.NoteDate >= start && n.NoteDate < end)
            .Select(n => new
            {
                n.SubjectEmployeeId,
                HasNegative = n.NoteTags.Any(nt => !nt.Tag.IsGood),
                HasPositive = n.NoteTags.Any(nt => nt.Tag.IsGood),
            })
            .ToListAsync(cancellationToken);

        return notes
            .GroupBy(n => n.SubjectEmployeeId)
            .ToDictionary(
                g => g.Key,
                g => new TeacherConductMonthCounts(
                    g.Count(x => x.HasPositive && !x.HasNegative),
                    g.Count(x => x.HasNegative)));
    }

    private static string BuildCleanSheetDescription(CleanSheetBonusSettings settings)
    {
        var name = string.IsNullOrWhiteSpace(settings.Name)
            ? CleanSheetBonusDefaults.Name
            : settings.Name.Trim();
        var description = settings.Description?.Trim();
        var text = string.IsNullOrEmpty(description) ? name : $"{name} — {description}";
        return text.Length <= 500 ? text : text[..500];
    }

    private static async Task<CleanSheetBonusSettings> LoadCleanSheetBonusSettingsAsync(
        AppDbContext context,
        CancellationToken cancellationToken = default)
    {
        var row = await context.CampusProfiles
            .AsNoTracking()
            .OrderBy(x => x.ID)
            .Select(x => new
            {
                x.CleanSheetBonusEnabled,
                x.CleanSheetBonusName,
                x.CleanSheetBonusDescription,
                x.CleanSheetBonusAmount,
            })
            .FirstOrDefaultAsync(cancellationToken);

        if (row == null)
        {
            return new CleanSheetBonusSettings(
                false,
                CleanSheetBonusDefaults.Name,
                CleanSheetBonusDefaults.Description,
                0m);
        }

        var name = string.IsNullOrWhiteSpace(row.CleanSheetBonusName)
            ? CleanSheetBonusDefaults.Name
            : row.CleanSheetBonusName.Trim();
        return new CleanSheetBonusSettings(
            row.CleanSheetBonusEnabled,
            name,
            row.CleanSheetBonusDescription,
            row.CleanSheetBonusAmount);
    }

    private static decimal ComponentAmount(
        IReadOnlyList<EmployeeSalaryComponent> components,
        string componentType) =>
        RoundMoney(
            components
                .Where(c => string.Equals(c.ComponentType, componentType, StringComparison.OrdinalIgnoreCase))
                .OrderByDescending(c => c.ID)
                .Select(c => c.Amount ?? 0m)
                .FirstOrDefault());

    private static decimal ComponentSum(
        IReadOnlyList<EmployeeSalaryComponent> components,
        string componentType) =>
        RoundMoney(
            components
                .Where(c => string.Equals(c.ComponentType, componentType, StringComparison.OrdinalIgnoreCase))
                .Sum(c => c.Amount ?? 0m));

    private static async Task<PayrollSettings> LoadPayrollSettingsAsync(
        AppDbContext context,
        CancellationToken cancellationToken = default)
    {
        var row = await context.CampusPayrollSettings
            .AsNoTracking()
            .OrderBy(x => x.ID)
            .Select(x => new PayrollSettings(x.TeaAllowance, x.SandwichHolidayRuleEnabled))
            .FirstOrDefaultAsync(cancellationToken);
        return row ?? new PayrollSettings(0m, true);
    }

    private static decimal RoundMoney(decimal value) =>
        Math.Round(value, 0, MidpointRounding.AwayFromZero);

    private static async Task<List<EmployeeSalaryComponent>> LoadComponentsAsync(
        AppDbContext context,
        int employeeId,
        int month,
        int year) =>
        await context.EmployeeSalaryComponents
            .AsNoTracking()
            .Where(x => x.EmpID == employeeId && x.Month == month && x.Year == year)
            .ToListAsync();

    private static decimal ComputeWorkingAndHolidaySalary(
        decimal basicSalary,
        int month,
        int year,
        int sundaysToInclude,
        IReadOnlyList<AttendanceSlice> attendance)
    {
        if (basicSalary <= 0)
            return 0;

        var presentDays = attendance.Count(x => x.Status == "P");
        if (presentDays == 0)
            return 0;

        decimal total = 0;
        foreach (var row in attendance)
        {
            if (row.Status == "P")
            {
                var date = row.Date ?? new DateTime(year, month, 1);
                total += EmployeeAttendanceCalculator.CalculateEmpSalaryOnThisDay(
                    date,
                    basicSalary,
                    row.LateComings ?? 0) ?? 0m;
            }
            else if (row.Status == "H")
            {
                var date = row.Date ?? new DateTime(year, month, 1);
                total += EmployeeAttendanceCalculator.CalculateSalaryPerDay(date, basicSalary);
            }
        }

        total += GetSundaySalary(month, year, basicSalary, sundaysToInclude);
        return RoundMoney(total);
    }

    private static decimal SumLateDeductionForDisplay(
        decimal basicSalary,
        IReadOnlyList<AttendanceSlice> attendance)
    {
        if (basicSalary <= 0)
            return 0;

        decimal total = 0;
        foreach (var row in attendance.Where(x => x.Status == "P" && x.Date.HasValue))
        {
            total += EmployeeAttendanceCalculator.CalculateLateDeductionOnThisDay(
                row.Date!.Value,
                basicSalary,
                row.LateComings ?? 0) ?? 0m;
        }

        return RoundMoney(total);
    }

    private static decimal GetAbsentDeduction(
        decimal basicSalary,
        int presentDays,
        int workingDaysInMonth,
        int daysInMonth)
    {
        if (basicSalary <= 0 || workingDaysInMonth <= 0 || daysInMonth <= 0)
            return 0;

        var perDaySalary = basicSalary / daysInMonth;
        var absentDays = workingDaysInMonth - presentDays;
        if (presentDays == 0)
            absentDays = workingDaysInMonth;

        if (absentDays <= 0)
            return 0;

        return RoundMoney(absentDays * perDaySalary);
    }

    private static int CountSundaysInMonth(int year, int month)
    {
        var daysInMonth = DateTime.DaysInMonth(year, month);
        var count = 0;
        for (var day = 1; day <= daysInMonth; day++)
        {
            if (new DateTime(year, month, day).DayOfWeek == DayOfWeek.Sunday)
                count++;
        }

        return count;
    }

    private static decimal GetSundaySalary(int month, int year, decimal? basicSalary, int sundaysToInclude)
    {
        if (!basicSalary.HasValue || basicSalary.Value <= 0 || sundaysToInclude <= 0)
            return 0;

        var daysInMonth = DateTime.DaysInMonth(year, month);
        if (daysInMonth <= 0)
            return 0;

        var count = Math.Clamp(sundaysToInclude, 0, CountSundaysInMonth(year, month));
        if (count <= 0)
            return 0;

        var perDaySalary = basicSalary.Value / daysInMonth;
        return RoundMoney(count * perDaySalary);
    }

    private static AppDbContext CreateCampusContext(string connectionString)
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseSqlServer(connectionString)
            .Options;
        return new AppDbContext(options);
    }

    private sealed record AttendanceSlice(
        int? EmpID,
        DateTime? Date,
        string? Status,
        int? LateComings,
        decimal? LateDeduction,
        decimal? TodaySalary);

    private sealed record PayrollSettings(decimal TeaAllowance, bool SandwichHolidayRuleEnabled);

    private sealed record CleanSheetBonusSettings(
        bool Enabled,
        string Name,
        string? Description,
        decimal Amount);
}
