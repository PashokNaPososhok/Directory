using System.Text.Json;

namespace WebApplication1;

public class Entry : Dictionary<string, JsonElement>
{
    public string Key()
    {
        return this["id"].ToString();
    }

    public bool HasText(string field)
    {
        return TryGetValue(field, out var value)
            && value.ValueKind == JsonValueKind.String
            && !string.IsNullOrWhiteSpace(value.GetString());
    }
}
