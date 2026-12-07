using WebApplication1;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddRazorPages();
builder.Services.AddSingleton<Database>();
builder.Services.AddSingleton<Statistics>();

string envFile = Path.Combine(builder.Environment.ContentRootPath, ".env");
if (string.IsNullOrWhiteSpace(builder.Configuration["VITE_API_URL"]) && File.Exists(envFile))
{
    const string key = "VITE_API_URL=";
    foreach (string line in File.ReadLines(envFile))
    {
        string setting = line.Trim();
        if (setting.StartsWith(key, StringComparison.Ordinal))
            builder.Configuration["VITE_API_URL"] = setting[key.Length..].Trim().Trim('"', '\'');
    }
}

var origins = builder.Configuration.GetSection("FrontOrigins").Get<string[]>()
    ?? ["http://127.0.0.1:5182", "http://localhost:5182"];
builder.Services.AddCors(options => options.AddDefaultPolicy(policy =>
    policy.WithOrigins(origins).AllowAnyHeader().WithMethods("GET", "POST", "PUT", "DELETE")));

var app = builder.Build();
var database = app.Services.GetRequiredService<Database>();
database.Initialize();
var statistics = app.Services.GetRequiredService<Statistics>();

if (!app.Environment.IsDevelopment())
{
    app.UseExceptionHandler("/Error");
    app.UseHsts();
}

app.UseHttpsRedirection();
app.UseRouting();
app.UseCors();
app.UseAuthorization();

app.UseWhen(IsApi, api =>
{
    api.Use(async (context, next) =>
    {
        context.Response.Headers["X-Request-Id"] = context.TraceIdentifier;

        try
        {
            database.RefreshMock();
            await next();
        }
        catch (Exception error)
        {
            if (context.Response.HasStarted)
                throw;

            app.Logger.LogError(error, "Ошибка API");
            await Catalog.Error(context, 500, 5000, "Ошибка сервера").ExecuteAsync(context);
        }
        finally
        {
            if (context.Request.Method != "OPTIONS")
                statistics.Record(context);
        }
    });

    api.UseStatusCodePages(async status =>
    {
        var context = status.HttpContext;
        int code = context.Response.StatusCode;
        if (code == 404)
            await Catalog.Error(context, 404, 4040, "Путь не найден").ExecuteAsync(context);
        else
            await Catalog.Error(context, code, 4000, "Запрос не поддерживается").ExecuteAsync(context);
    });
});

app.MapGet("/health", (Database database) => Catalog.Ok(database.Health));
app.MapGet("/api/stats", () => Catalog.Ok(statistics.Get()));
app.MapGet("/api/{collection}", Catalog.List);
app.MapGet("/api/{collection}/{id}", Catalog.Get);
app.MapPost("/api/{collection}", Catalog.Create);
app.MapPut("/api/{collection}/{id}", Catalog.Update);
app.MapDelete("/api/{collection}/{id}", Catalog.Delete);

app.MapStaticAssets();
app.MapRazorPages().WithStaticAssets();
app.Run();

static bool IsApi(HttpContext context)
{
    return context.Request.Path.StartsWithSegments("/api")
        || context.Request.Path.StartsWithSegments("/health");
}
