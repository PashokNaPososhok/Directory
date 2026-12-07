namespace WebApplication1;

public class Statistics
{
    private readonly object sync = new();
    private readonly Counter total = new();
    private readonly Dictionary<string, Counter> collections = new();
    private object? lastError;

    public Statistics()
    {
        foreach (string collection in Database.Collections)
            collections.Add(collection, new Counter());
    }
    public void Record(HttpContext context)
    {
        bool success = context.Response.StatusCode < 400;
        string collection = context.Request.RouteValues["collection"]?.ToString() ?? "";
        lock (sync)
        {
            total.Add(success);
            if (collections.TryGetValue(collection, out var counter))
                counter.Add(success);
            if (!success)
                lastError = new
                {
                    text = context.Items["errorName"]?.ToString() ?? "Ошибка запроса",
                    time = DateTimeOffset.UtcNow,
                    requestId = context.TraceIdentifier
                };
        }
    }

    public object Get()
    {
        lock (sync)
        {
            var byCollection = new Dictionary<string, object>();
            foreach (var item in collections)
                byCollection.Add(item.Key, item.Value.Get());

            return new
            {
                requests = total.Requests,
                success = total.Success,
                errors = total.Errors,
                byCollection,
                lastError
            };
        }
    }

    private class Counter
    {
        public long Requests { get; set; }
        public long Success { get; set; }
        public long Errors { get; set; }

        public void Add(bool success)
        {
            Requests++;
            if (success)
                Success++;
            else
                Errors++;
        }

        public object Get()
        {
            return new { requests = Requests, success = Success, errors = Errors };
        }
    }
}
