using System.Text.Json;
using Microsoft.Data.Sqlite;

namespace WebApplication1;

public class Database : IDisposable
{
    public static readonly string[] Collections =
    [
        "okpd2", "okved", "tnved", "ktru", "sectionsOkpd", "sectionsOkved",
        "regions", "countries", "cities", "industries", "activities"
    ];
    public static readonly string[] Editable = ["okpd2", "okved", "tnved", "ktru"];
    private readonly string connectionString;
    private readonly string seedPath;
    private readonly SqliteConnection? mockConnection;
    private Dictionary<string, string[]> required = new();
    private readonly object seedLock = new();
    private (DateTime Time, long Length) seedVersion;
    public bool IsMock => mockConnection != null;

    public object Health { get; private set; } = new { status = "ok", service = "references-api" };

    public Database(IWebHostEnvironment environment, IConfiguration configuration)
    {
        seedPath = Path.Combine(environment.ContentRootPath, "mocks", "db.json");
        if (configuration["StorageMode"] == "Mock")
        {
            connectionString = new SqliteConnectionStringBuilder
            {
                DataSource = "references-" + Guid.NewGuid(),
                Mode = SqliteOpenMode.Memory,
                Cache = SqliteCacheMode.Shared,
                Pooling = false
            }.ToString();
            mockConnection = Open();
            return;
        }

        string path = configuration["DatabasePath"] ?? "Data/catalog.db";
        path = Path.GetFullPath(path, environment.ContentRootPath);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        connectionString = new SqliteConnectionStringBuilder { DataSource = path }.ToString();
    }

    public void Dispose() => mockConnection?.Dispose();

    private SqliteConnection Open()
    {
        var connection = new SqliteConnection(connectionString);
        connection.Open();
        connection.CreateFunction<string?, string, bool>("contains_text",
            (text, search) => text?.Contains(search, StringComparison.OrdinalIgnoreCase) == true,
            isDeterministic: true);
        return connection;
    }

    public void Initialize()
    {
        LoadSeed(false);
    }

    public void RefreshMock()
    {
        if (!IsMock) return;
        lock (seedLock)
        {
            if (SeedVersion() != seedVersion)
                LoadSeed(true);
        }
    }

    private (DateTime Time, long Length) SeedVersion()
    {
        var file = new FileInfo(seedPath);
        return (file.LastWriteTimeUtc, file.Length);
    }

    private void LoadSeed(bool replaceRows)
    {
        var version = SeedVersion();
        using var seed = JsonDocument.Parse(File.ReadAllText(seedPath));
        var rules = seed.RootElement.TryGetProperty("_required", out var fields)
            ? fields.Deserialize<Dictionary<string, string[]>>() : null;
        object health = new { status = "ok", service = "references-api" };
        if (seed.RootElement.TryGetProperty("status", out var status) && status.ValueKind == JsonValueKind.Object)
            health = status.Clone();

        using var connection = Open();
        using var transaction = connection.BeginTransaction();
        foreach (string collection in Collections)
        {
            using var command = connection.CreateCommand();
            command.Transaction = transaction;
            command.CommandText = "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = $name";
            command.Parameters.AddWithValue("$name", collection);
            bool exists = Convert.ToInt64(command.ExecuteScalar()) != 0;
            command.Parameters.Clear();
            command.CommandText = $"CREATE TABLE IF NOT EXISTS {collection} (id TEXT PRIMARY KEY NOT NULL, data TEXT NOT NULL)";
            command.ExecuteNonQuery();

            if (Editable.Contains(collection))
            {
                command.CommandText = $"CREATE INDEX IF NOT EXISTS ix_{collection}_code ON {collection} ({Field("code")}, id); "
                    + $"CREATE INDEX IF NOT EXISTS ix_{collection}_name ON {collection} ({Field("name")}, id);";
                command.ExecuteNonQuery();
            }

            if (exists && !replaceRows)
                continue;
            if (exists)
            {
                command.CommandText = $"DELETE FROM {collection}";
                command.ExecuteNonQuery();
            }

            foreach (var row in seed.RootElement.GetProperty(collection).EnumerateArray())
            {
                var entry = row.Deserialize<Entry>()!;
                using var insert = connection.CreateCommand();
                insert.Transaction = transaction;
                Insert(insert, collection, entry);
            }
        }
        transaction.Commit();
        required = rules ?? new();
        Health = health;
        seedVersion = version;
    }

    public string[] RequiredFields(string collection, Entry entry)
    {
        string[] fields = required.GetValueOrDefault(collection) ?? ["code", "name"];
        return fields.Where(field => !entry.HasText(field)).ToArray();
    }

    public (List<Entry> Items, long Total) List(string collection, Query query)
    {
        using var connection = Open();
        using var transaction = connection.BeginTransaction(deferred: true);
        using var command = connection.CreateCommand();
        command.Transaction = transaction;
        var conditions = new List<string>();
        foreach (var filter in query.Filters)
        {
            string parameter = "$f" + command.Parameters.Count;
            if (filter.Key == "id")
            {
                conditions.Add($"id = {parameter}");
            }
            else if (filter.Key is "code" or "name")
            {
                string field = Field(filter.Key);
                conditions.Add($"{field} = {parameter}");
            }
            else
            {
                string key = parameter + "_key";
                conditions.Add($"EXISTS (SELECT 1 FROM json_each(data) AS f WHERE f.key = {key} "
                    + $"AND CASE f.type WHEN 'true' THEN 'true' WHEN 'false' THEN 'false' ELSE CAST(f.value AS TEXT) END = {parameter})");
                command.Parameters.AddWithValue(key, filter.Key);
            }
            command.Parameters.AddWithValue(parameter, filter.Value);
        }
        if (query.Search.Length > 0)
        {
            conditions.Add("EXISTS (SELECT 1 FROM json_each(data) AS f WHERE f.type = 'text' AND contains_text(f.value, $q))");
            command.Parameters.AddWithValue("$q", query.Search);
        }
        string where = conditions.Count == 0 ? "" : " WHERE " + string.Join(" AND ", conditions);
        command.CommandText = $"SELECT COUNT(*) FROM {collection}{where}";
        long total = Convert.ToInt64(command.ExecuteScalar());

        string sort = Field(query.Sort);
        if (query.Sort == "id" && collection is not ("regions" or "countries" or "cities"))
            sort = "id";
        command.CommandText = $"SELECT data FROM {collection}{where} ORDER BY {sort} {query.Order}, id ASC LIMIT $limit OFFSET $offset";
        command.Parameters.AddWithValue("$limit", query.Limit);
        command.Parameters.AddWithValue("$offset", ((long)query.Page - 1) * query.Limit);
        var items = new List<Entry>();
        using (var reader = command.ExecuteReader())
        {
            while (reader.Read())
                items.Add(JsonSerializer.Deserialize<Entry>(reader.GetString(0))!);
        }
        transaction.Commit();
        return (items, total);
    }

    public Entry? Find(string collection, string id)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = $"SELECT data FROM {collection} WHERE id = $id";
        command.Parameters.AddWithValue("$id", id);
        return ReadResult(command);
    }

    public void Create(string collection, Entry entry)
    {
        entry["id"] = JsonSerializer.SerializeToElement(Guid.NewGuid().ToString());
        using var connection = Open();
        using var command = connection.CreateCommand();
        Insert(command, collection, entry);
    }

    public Entry? Update(string collection, string id, Entry changes)
    {
        changes.Remove("id");
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = $"UPDATE {collection} SET data = json_patch(data, $changes) WHERE id = $id RETURNING data";
        command.Parameters.AddWithValue("$id", id);
        command.Parameters.AddWithValue("$changes", JsonSerializer.Serialize(changes));
        return ReadResult(command);
    }

    public Entry? Delete(string collection, string id)
    {
        using var connection = Open();
        using var command = connection.CreateCommand();
        command.CommandText = $"DELETE FROM {collection} WHERE id = $id RETURNING data";
        command.Parameters.AddWithValue("$id", id);
        return ReadResult(command);
    }

    private static void Insert(SqliteCommand command, string collection, Entry entry)
    {
        command.CommandText = $"INSERT INTO {collection} (id, data) VALUES ($id, $data)";
        command.Parameters.AddWithValue("$id", entry.Key());
        command.Parameters.AddWithValue("$data", JsonSerializer.Serialize(entry));
        command.ExecuteNonQuery();
    }

    private static Entry? ReadResult(SqliteCommand command)
    {
        var json = command.ExecuteScalar() as string;
        return json == null ? null : JsonSerializer.Deserialize<Entry>(json);
    }

    private static string Field(string name)
    {
        return $"json_extract(data, '$.{name}')";
    }
}
