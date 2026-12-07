using System.Text.Json;
using Microsoft.AspNetCore.Http.Features;

namespace WebApplication1;

public static class Catalog
{
    public static IResult List(string collection, HttpContext context, Database database)
    {
        if (!Database.Collections.Contains(collection))
            return Error(context, 404, 4040, "Маршрут не найден");

        var query = new Query(context.Request.Query, database.IsMock);
        if (query.Errors.Count > 0)
            return Invalid(context, query.Errors.ToArray());

        var (items, total) = database.List(collection, query);
        var page = new { page = query.Page, limit = query.Limit, total };
        return Results.Json(new { result = true, data = items, error = (object?)null, page });
    }

    public static IResult Get(string collection, string id, HttpContext context, Database database)
    {
        if (!Database.Collections.Contains(collection))
            return NotFound(context);

        var entry = database.Find(collection, id);
        if (entry == null)
            return NotFound(context);

        return Ok(entry);
    }

    public static async Task<IResult> Create(string collection, HttpContext context, Database database)
    {
        var problem = CheckEditable(collection, context);
        if (problem != null)
            return problem;

        var entry = await ReadEntry(context.Request);
        if (entry == null)
            return Invalid(context, "body");

        string[] fields = database.RequiredFields(collection, entry);
        if (fields.Length > 0)
            return Invalid(context, fields);

        database.Create(collection, entry);
        context.Response.Headers.Location = $"/api/{collection}/{entry.Key()}";
        return Ok(entry, 201);
    }

    public static async Task<IResult> Update(string collection, string id, HttpContext context, Database database)
    {
        var problem = CheckEditable(collection, context);
        if (problem != null)
            return problem;

        var entry = await ReadEntry(context.Request);
        if (entry == null)
            return Invalid(context, "body");

        string[] fields = database.RequiredFields(collection, entry);
        if (fields.Length > 0)
            return Invalid(context, fields);

        var updated = database.Update(collection, id, entry);
        return updated == null ? NotFound(context) : Ok(updated);
    }

    public static IResult Delete(string collection, string id, HttpContext context, Database database)
    {
        var problem = CheckEditable(collection, context);
        if (problem != null)
            return problem;

        var body = context.Features.Get<IHttpRequestBodyDetectionFeature>();
        if (body?.CanHaveBody == true)
            return Error(context, 400, 4000, "Запрос на удаление должен быть без тела", ["body"]);
        var deleted = database.Delete(collection, id);
        if (deleted == null)
            return NotFound(context);
        return Ok(new { id = deleted["id"] });
    }

    private static IResult? CheckEditable(string collection, HttpContext context)
    {
        if (!Database.Collections.Contains(collection))
            return NotFound(context);
        if (!Database.Editable.Contains(collection))
            return Error(context, 405, 4050, "Справочник доступен только для чтения");

        return null;
    }

    private static async Task<Entry?> ReadEntry(HttpRequest request)
    {
        if (!request.HasJsonContentType())
            return null;

        try
        {
            return await request.ReadFromJsonAsync<Entry>();
        }
        catch (JsonException)
        {
            return null;
        }
    }

    public static IResult Ok(object data, int status = 200)
    {
        return Results.Json(new { result = true, data, error = (object?)null }, statusCode: status);
    }

    public static IResult Error(HttpContext context, int status, int code, string name, string[]? fields = null)
    {
        context.Items["errorName"] = name;
        object error = new { errorCode = code, errorName = name };
        if (fields != null)
            error = new { errorCode = code, errorName = name, fields };

        return Results.Json(new { result = false, data = (object?)null, error }, statusCode: status);
    }

    private static IResult Invalid(HttpContext context, params string[] fields)
    {
        return Error(context, 400, 4000, "Проверьте поля", fields);
    }

    private static IResult NotFound(HttpContext context)
    {
        return Error(context, 404, 4040, "Запись не найдена");
    }
}
