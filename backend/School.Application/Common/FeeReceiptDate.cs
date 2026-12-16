using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace School.Application.Common;

// A receipt date is a calendar day, never an instant to convert between time zones.
// Keep DateTime in the shared C# contract for existing desktop callers.
public sealed class FeeReceiptDateJsonConverter : JsonConverter<DateTime>
{
    public override DateTime Read(ref Utf8JsonReader reader, Type type, JsonSerializerOptions options)
    {
        if (reader.TokenType == JsonTokenType.String &&
            DateOnly.TryParseExact(reader.GetString(), "yyyy-MM-dd", CultureInfo.InvariantCulture,
                DateTimeStyles.None, out var date))
            return date.ToDateTime(TimeOnly.MinValue);

        throw new JsonException("Receipt date must be a calendar date in YYYY-MM-DD format.");
    }

    public override void Write(Utf8JsonWriter writer, DateTime value, JsonSerializerOptions options) =>
        writer.WriteStringValue(value.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
}

public sealed class FeeReceiptDateException(string message, string today) : InvalidOperationException(message)
{
    public string Today { get; } = today;
}

public static class FeeReceiptDate
{
    public static DateTime Validate(DateTime submitted, DateTime pakistanNow, bool canBackdate, string? confirmedPakistanToday = null)
    {
        var today = pakistanNow.Date;
        var iso = today.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        if (confirmedPakistanToday is not null && confirmedPakistanToday != iso)
            throw new FeeReceiptDateException("The Pakistan date changed since confirmation. Check the date and confirm again.", iso);
        if (submitted == default || submitted.TimeOfDay != TimeSpan.Zero)
            throw new FeeReceiptDateException("Choose a receipt date and confirm it again.", iso);
        if (submitted.Date > today)
            throw new FeeReceiptDateException("The receipt date cannot be after Pakistan today. Check the date and confirm again.", iso);
        if (!canBackdate && submitted.Date != today)
            throw new FeeReceiptDateException($"Pakistan today is {iso}. You cannot receive fee on a previous date. Check the date and confirm again.", iso);

        return DateTime.SpecifyKind(submitted.Date, DateTimeKind.Unspecified);
    }
}
