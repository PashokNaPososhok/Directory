namespace WebApplication1;

public class Query
{
    public static readonly string[] Fields =
    [
        "id", "code", "name", "reference_code", "title", "okpd2Code",
        "okeiName", "fullname", "kladr", "dict_industries_id", "num",
        "search_title", "section_okpd_id", "section_okved_id", "isCapital", "geo_region_id"
    ];

    public int Page { get; }
    public int Limit { get; }
    public string Search { get; }
    public string Sort { get; }
    public string Order { get; }
    public Dictionary<string, string> Filters { get; } = new();
    public List<string> Errors { get; } = new();

    public Query(IQueryCollection values, bool mock = false)
    {
        string pageText = mock && !values.ContainsKey("page") ? "1" : values["page"].ToString();
        string limitText = mock && !values.ContainsKey("limit") ? "100" : values["limit"].ToString();
        if (!int.TryParse(pageText, out int page) || page < 1)
            Errors.Add("page");
        if (!int.TryParse(limitText, out int limit) || limit < 1 || limit > 100)
            Errors.Add("limit");

        Page = page;
        Limit = limit;
        Search = values["q"].ToString().Trim();
        Sort = values.ContainsKey("sort") ? FieldName(values["sort"].ToString()) : "id";
        Order = values.ContainsKey("order") ? values["order"].ToString() : "asc";

        if (!Fields.Contains(Sort))
            Errors.Add("sort");
        if (Order != "asc" && Order != "desc")
            Errors.Add("order");

        foreach (var value in values)
        {
            if (value.Key is "page" or "limit" or "q" or "sort" or "order")
                continue;

            string field = FieldName(value.Key);
            string filter = value.Value.LastOrDefault() ?? "";
            if (filter.Length > 0)
                Filters[field] = filter;
        }
    }

    private static string FieldName(string name)
    {
        return name switch
        {
            "fullName" => "fullname",
            "industryId" => "dict_industries_id",
            _ => name
        };
    }
}
