// Tests for plugins/shared. A plain console program (no test framework to download):
// exit code 0 when every check passes. See NoorLink.Tests.csproj for how to run it.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Threading;
using Noor.Link;

static class Program
{
    static int failures, checks;

    static void Check(bool ok, string what)
    {
        checks++;
        if (!ok) { failures++; Console.WriteLine("FAIL " + what); }
    }

    static void Throws<T>(Action a, string what) where T : Exception
    {
        try { a(); Check(false, what + " (no exception)"); }
        catch (T) { Check(true, what); }
    }

    static string Root([System.Runtime.CompilerServices.CallerFilePath] string here = "") =>
        Path.GetFullPath(Path.Combine(Path.GetDirectoryName(here)!, "..", ".."));

    static int Main(string[] args)
    {
        var tests = new (string, Action)[]
        {
            ("records match the shared fixture", RecordsMatchFixture),
            ("frames", Frames),
            ("part builder", Builder),
            ("link code", LinkCode),
            ("discovery file", Discovery),
            ("session tables", SessionTables),
            ("busy or silent Noor: retries, and closing does not wait", Retries),
        };
        foreach (var (name, t) in tests) Run(name, t);
        if (args.Length > 0) RoundTrip(args[0]);
        else Console.WriteLine("(round trip skipped: pass the path of the link_echo example to run it)");
        Console.WriteLine(failures == 0 ? $"OK: {checks} checks" : $"{failures} of {checks} checks failed");
        return failures == 0 ? 0 : 1;
    }

    static void Run(string name, Action t)
    {
        int before = failures;
        try { t(); }
        catch (Exception e) { failures++; Console.WriteLine($"FAIL {name}: {e}"); }
        Console.WriteLine((failures == before ? "ok   " : "FAIL ") + name);
    }

    // ---- the fixture shared with src-tauri/src/link/model.rs and test/link.test.ts ----

    static readonly float[] CubeP = { 0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1 };
    static readonly int[] CubeI = { 0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7 };

    static MeshPart Cube(string id, int layer, int material, double x, double y, double z) => new MeshPart
    {
        Id = id, Name = "cube", Layer = layer, OriginX = x, OriginY = y, OriginZ = z,
        Positions = (float[])CubeP.Clone(), Indices = (int[])CubeI.Clone(), Groups = { (material, 12) },
    };

    static MeshPart[] House() => new[]
    {
        Cube("A", 0, 0, 0, 0, 0), Cube("B", 7, 1, 5, 0, 0), Cube("C#0", 0, 0, 9, 0, 0), Cube("C#1", 7, 1, 9, 3, 0),
    };

    static byte[] Fixture() => File.ReadAllBytes(Path.Combine(Root(), "test", "fixtures", "link", "house.noorlink"));

    /// <summary>Offset of the first record in a .noorlink snapshot.</summary>
    static int RecordsStart(byte[] snap)
    {
        if (Encoding.ASCII.GetString(snap, 0, 8) != "NOORLINK") throw new InvalidDataException("magic");
        int json = BitConverter.ToInt32(snap, 12);
        return (16 + json + 3) & ~3;
    }

    static JsonElement SnapshotHeader(byte[] snap) =>
        JsonDocument.Parse(new ReadOnlyMemory<byte>(snap, 16, BitConverter.ToInt32(snap, 12))).RootElement.Clone();

    static void RecordsMatchFixture()
    {
        var fx = Fixture();
        var ms = new MemoryStream();
        using (var w = new BinaryWriter(ms, Encoding.UTF8, true))
            foreach (var p in House()) Wire.WriteRecord(w, p);
        var mine = ms.ToArray();
        int at = RecordsStart(fx);
        Check(fx.Length - at == mine.Length, $"record bytes: fixture {fx.Length - at}, C# {mine.Length}");
        Check(fx.AsSpan(at).SequenceEqual(mine), "records are byte-identical to test/fixtures/link/house.noorlink");
        Check(Wire.RecordLength(House()[0]) == Wire.Record(House()[0]).Length, "RecordLength agrees with the bytes");
        Check(mine.Length % 4 == 0, "records are 4-byte aligned");
    }

    static void Frames()
    {
        var meta = new Dictionary<string, object?> { ["session"] = "abcdefgh", ["seq"] = 3L };
        var payload = Wire.Record(House()[0]);
        var f = Wire.Frame(FrameKind.Objects, meta, payload);
        Check(Encoding.ASCII.GetString(f, 0, 4) == "NLNK", "frame magic");
        Check(BitConverter.ToUInt16(f, 4) == 1 && BitConverter.ToUInt16(f, 6) == 2, "version 1, kind objects");
        int json = BitConverter.ToInt32(f, 8);
        var doc = JsonDocument.Parse(new ReadOnlyMemory<byte>(f, 12, json)).RootElement;
        Check(doc.GetProperty("session").GetString() == "abcdefgh" && doc.GetProperty("seq").GetInt64() == 3, "frame JSON");
        int pay = 12 + ((json + 3) & ~3);
        Check(f.Length - pay == payload.Length && f.AsSpan(pay).SequenceEqual(payload), "payload after padded JSON");

        var bad = Cube("x", 0, 0, 0, 0, 0);
        bad.Indices[5] = 8;
        Throws<InvalidDataException>(() => Wire.Validate(bad), "index out of range is refused before sending");
        bad = Cube("x", 0, 0, 0, 0, 0);
        bad.Positions[1] = float.NaN;
        Throws<InvalidDataException>(() => Wire.Validate(bad), "NaN is refused before sending");
        bad = Cube("x", 0, 0, 0, 0, 0);
        bad.Groups[0] = (0, 11);
        Throws<ArgumentException>(() => Wire.Record(bad), "material runs must cover every triangle");
    }

    static void Builder()
    {
        // A triangle far from the origin (UTM-like metres): positions stay small and exact.
        var b = new PartBuilder();
        int a = b.AddVertex(500000.001, 4000000.002, 10);
        int c = b.AddVertex(500002.001, 4000000.002, 10);
        int d = b.AddVertex(500002.001, 4000002.002, 12);
        b.AddTriangle(a, c, d, 3);
        b.AddTriangle(a, a, d, 3); // degenerate: skipped
        b.AddTriangle(a, d, c, 4);
        b.AddTriangle(a, c, d, 4);
        var p = b.Build("id", "n", 2)!;
        Check(p.OriginX == 500001.001 && p.OriginY == 4000001.002 && p.OriginZ == 11, "origin is the bounding-box centre");
        Check(p.Positions[0] == -1f && p.Positions[1] == -1f && p.Positions[2] == -1f, "positions relative to the origin");
        Check(Math.Abs(p.OriginX + p.Positions[3] - 500002.001) < 1e-6, "millimetres survive far from 0,0");
        Check(p.TriangleCount == 3 && p.Groups.Count == 2 && p.Groups[0] == (3, 1) && p.Groups[1] == (4, 2), "material runs");
        Check(new PartBuilder().Build("e", "", 0) == null, "no triangles, no part");

        // Review B1: 5,000 triangles alternating between two materials are two runs, each in the order added.
        var alt = Alternating(5000);
        Check(alt.Groups.Count == 2 && alt.Groups[0] == (0, 2500) && alt.Groups[1] == (1, 2500), "alternating materials: one run per material");
        bool stable = true;
        for (int t = 0; t < 2500 && stable; t++) stable = alt.Indices[3 * t] == 2 * t && alt.Indices[3 * (2500 + t)] == 2 * t + 1;
        Check(stable, "the sort keeps each material's triangles in the order they came");
        Wire.Validate(alt);
        var many = new MeshPart { Id = "many", Positions = (float[])CubeP.Clone(), Indices = Enumerable.Range(0, 4097).SelectMany(_ => new[] { 0, 1, 2 }).ToArray() };
        for (int k = 0; k < 4097; k++) many.Groups.Add((k % 2, 1));
        try { Wire.Validate(many); Check(false, "4,097 runs are refused before sending"); }
        catch (InvalidDataException e) { Check(e.Message.Contains("many") && e.Message.Contains("4097"), "the refusal names the object: " + e.Message); }
        var two = new MeshPart { Id = "two", Positions = new float[6], Indices = new[] { 0, 1, 0 }, Groups = { (0, 1) } };
        Throws<InvalidDataException>(() => Wire.Validate(two), "fewer than 3 vertices are refused before sending");
    }

    /// <summary>A strip of `n` triangles, material 0 and 1 in turn (triangle t uses vertices t, t+1, t+2 of a zig-zag).</summary>
    static MeshPart Alternating(int n, string id = "alt")
    {
        var b = new PartBuilder();
        for (int v = 0; v < n + 2; v++) b.AddVertex(v * 0.5, v % 2, 0);
        for (int t = 0; t < n; t++) b.AddTriangle(t, t + 1, t + 2, t % 2);
        return b.Build(id, id, 0)!;
    }

    static void LinkCode()
    {
        var e = Endpoint.FromCode("  NOOR-47961-0123456789ABCDEF0123456789abcdef \n");
        Check(e != null && e.Port == 47961 && e.Token == "0123456789abcdef0123456789abcdef", "a pasted code (any case, spaces) is read");
        Check(Endpoint.FromCode("noor-47961-0123") == null, "a short token is refused");
        Check(Endpoint.FromCode("noor-80-0123456789abcdef0123456789abcdef") == null, "a privileged port is refused");
        Check(Endpoint.FromCode("http://127.0.0.1:47961") == null, "a URL is not a code");
        Check(Endpoint.FromCode(null) == null, "nothing is not a code");
    }

    static void Discovery()
    {
        var dir = Path.Combine(Path.GetTempPath(), "noorlink-tests-" + Guid.NewGuid().ToString("n"));
        Directory.CreateDirectory(dir);
        try
        {
            var f = Path.Combine(dir, "live-link.json");
            string Body(int pid, string token = "0123456789abcdef0123456789abcdef") =>
                $"{{\"app\":\"Noor\",\"protocol\":1,\"port\":47960,\"token\":\"{token}\",\"pid\":{pid}}}";
            Check(Endpoint.FromDiscovery(out var why, f) == null && why.Contains("off"), "missing file: link is off");
            File.WriteAllText(f, Body(Environment.ProcessId));
            var e = Endpoint.FromDiscovery(out why, f);
            Check(e != null && e.Port == 47960, "a live Noor's file is read: " + why);
            File.WriteAllText(f, Body(int.MaxValue - 7));
            Check(Endpoint.FromDiscovery(out why, f) == null && why.Contains("no longer running"), "a dead Noor's file is ignored");
            File.WriteAllText(f, Body(Environment.ProcessId, "nothex"));
            Check(Endpoint.FromDiscovery(out _, f) == null, "a malformed token is refused");
            File.WriteAllText(f, "{not json");
            Check(Endpoint.FromDiscovery(out why, f) == null && why.Length > 0, "broken JSON is reported, not thrown");
            File.WriteAllText(f, new string(' ', 5000));
            Check(Endpoint.FromDiscovery(out _, f) == null, "an oversized file is refused");
        }
        finally { Directory.Delete(dir, true); }
    }

    static Dictionary<string, JsonElement> FrameJson(byte[] f) =>
        JsonDocument.Parse(new ReadOnlyMemory<byte>(f, 12, BitConverter.ToInt32(f, 8))).RootElement.EnumerateObject().ToDictionary(p => p.Name, p => p.Value.Clone());

    static void SessionTables()
    {
        var s = new Session();
        Check(s.Id.Length == 24 && s.Id.All(c => "0123456789abcdef".Contains(c)), "session id: 24 hex characters");
        var info = new DocInfo { Source = "rhino", App = "Rhino 8", Document = "Villa.3dm", Units = "mm", TrueNorth = new[] { -0.5, 0.866 } };
        var begin = FrameJson(s.Begin(true, info));
        Check(begin["seq"].GetInt64() == 0 && begin["full"].GetBoolean() && begin["source"].GetString() == "rhino", "a full begin is seq 0 and names its source");
        Check(begin["trueNorth"].GetArrayLength() == 2 && begin["units"].GetString() == "mm", "units and true north go in the begin frame");

        Check(s.Layer("Walls", null) == 0 && s.Layer("Site", "context") == 1 && s.Layer("Walls", null) == 0, "layer indices are stable");
        int conc = s.Material("m1", () => new MaterialEntry { Name = "Concrete", Color = new[] { 200, 200, 200 } });
        int glass = s.Material("m2", () => new MaterialEntry { Name = "Glass", Color = new[] { 150, 200, 220 }, Opacity = 0.3, Glass = true });
        int calls = 0;
        Check(s.Material("m1", () => { calls++; return new MaterialEntry(); }) == conc && calls == 0, "a material is described once per transaction");
        var obj = FrameJson(s.Objects(Wire.Record(Cube("A", 0, conc, 0, 0, 0))));
        Check(obj["seq"].GetInt64() == 1 && obj["layers"].GetArrayLength() == 2 && obj["materials"].GetArrayLength() == 2, "new table entries ride on the next frame");
        Check(obj["layers"][1].GetProperty("role").GetString() == "context" && !obj["layers"][0].TryGetProperty("role", out _), "roles only where given");
        Check(obj["materials"][1].GetProperty("glass").GetBoolean() && !obj["materials"][0].TryGetProperty("glass", out _), "glass flag only where given");
        var commit = FrameJson(s.Commit());
        Check(commit["seq"].GetInt64() == 2 && !commit.ContainsKey("layers") && !commit.ContainsKey("materials"), "entries are sent once");

        // Next transaction: an unchanged material is not sent again, an edited one is (same index).
        var delta = FrameJson(s.Begin(false, info));
        Check(delta["seq"].GetInt64() == 3 && !delta.ContainsKey("full") && !delta.ContainsKey("source") && !delta.ContainsKey("document"), "a delta begin does not restate the document");
        s.Material("m1", () => new MaterialEntry { Name = "Concrete", Color = new[] { 200, 200, 200 } });
        Check(s.Material("m2", () => new MaterialEntry { Name = "Glass", Color = new[] { 10, 200, 220 }, Opacity = 0.3, Glass = true }) == glass, "an edited material keeps its index");
        var del = FrameJson(s.Delete(new[] { "B" }));
        Check(del["materials"].GetArrayLength() == 1 && del["materials"][0].GetProperty("color")[0].GetInt32() == 10, "only the edited material is sent again");
        Check(del["ids"][0].GetString() == "B", "delete ids");

        Check(Session.Label("a\u0001b\n", "x") == "ab" && Session.Label("  ", "x") == "x" && Session.Label(new string('é', 300), "x").Length == 255, "labels: no control characters, at most 255");
        var odd = s.Material("m3", () => new MaterialEntry { Name = "", Color = new[] { 300, -4, 5 }, Opacity = double.NaN });
        var oddFrame = FrameJson(s.Commit());
        var m3 = oddFrame["materials"][0];
        Check(m3.GetProperty("name").GetString() == "Material" && m3.GetProperty("color")[0].GetInt32() == 255 && m3.GetProperty("color")[1].GetInt32() == 0 && m3.GetProperty("opacity").GetDouble() == 1, "material values are clamped");
    }

    /// <summary>A stand-in for Noor on 127.0.0.1: answers each request with the next status in `answers` (0: never answers).</summary>
    sealed class FakeNoor : IDisposable
    {
        readonly System.Net.Sockets.TcpListener l = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, 0);
        public int Requests;
        /// <summary>The frame kind (bytes 6–7 of the body) of each request, in order.</summary>
        public readonly List<int> Kinds = new();
        public int Port => ((System.Net.IPEndPoint)l.LocalEndpoint).Port;
        public FakeNoor(params int[] answers)
        {
            l.Start();
            new Thread(() =>
            {
                try
                {
                    for (int k = 0; ; k++)
                    {
                        var c = l.AcceptTcpClient();
                        var st = c.GetStream();
                        var buf = new byte[1 << 16];
                        string got = "";
                        while (!got.Contains("\r\n\r\n")) { int n = st.Read(buf, 0, buf.Length); if (n == 0) break; got += Encoding.Latin1.GetString(buf, 0, n); }
                        var m = System.Text.RegularExpressions.Regex.Match(got, "Content-Length: *(\\d+)", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
                        int body = m.Success ? int.Parse(m.Groups[1].Value) : 0;
                        var bytes = new List<byte>(Encoding.Latin1.GetBytes(got.Substring(got.IndexOf("\r\n\r\n") + 4)));
                        while (bytes.Count < body) { int n = st.Read(buf, 0, buf.Length); if (n == 0) break; bytes.AddRange(buf.AsSpan(0, n).ToArray()); }
                        lock (Kinds) Kinds.Add(bytes.Count >= 8 ? BitConverter.ToUInt16(bytes.ToArray(), 6) : 0);
                        Interlocked.Increment(ref Requests);
                        int status = answers[Math.Min(k, answers.Length - 1)];
                        if (status == 0) continue; // keep the connection open, say nothing
                        if (status == 1) { Thread.Sleep(300); status = 200; } // slow, then fine
                        string json = status == 200 ? "{\"ok\":true}" : "{\"ok\":false,\"code\":\"busy\",\"message\":\"busy\"}";
                        var head = $"HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {json.Length}\r\nConnection: close\r\n\r\n";
                        st.Write(Encoding.ASCII.GetBytes(head + json));
                        c.Close();
                    }
                }
                catch (Exception) { /* stopped */ }
            }) { IsBackground = true }.Start();
        }
        public void Dispose() => l.Stop();
    }

    static void Retries()
    {
        var saved = Connection.RetryDelays;
        Connection.RetryDelays = new[] { TimeSpan.FromMilliseconds(50), TimeSpan.FromMilliseconds(100), TimeSpan.FromMilliseconds(150) };
        var token = new string('a', 32);
        try
        {
            // Busy twice, then fine: the frame gets through and nothing is reported.
            using (var noor = new FakeNoor(503, 503, 200))
            {
                var sender = new Sender(new Connection(new Endpoint(noor.Port, token)));
                sender.Enqueue(new byte[] { 1, 2, 3, 4 });
                Check(sender.Drain(TimeSpan.FromSeconds(5)) && sender.Error == null, "503 twice, then 200: sent without an error");
                Check(noor.Requests == 3, "the frame was tried 3 times, got " + noor.Requests);
                sender.Dispose();
            }
            // Busy every time: an error after the retries (4 tries).
            using (var noor = new FakeNoor(503))
            {
                var sender = new Sender(new Connection(new Endpoint(noor.Port, token)));
                sender.Enqueue(new byte[] { 1, 2, 3, 4 });
                sender.Drain(TimeSpan.FromSeconds(5));
                Check(sender.Error is LinkException e && e.Status == 503 && noor.Requests == 4, "always busy: one error after 4 tries");
                sender.Dispose();
                using var c = new Connection(new Endpoint(noor.Port, token));
                int before = noor.Requests;
                try { c.HelloWithRetry(); Check(false, "hello reports a Noor that stays busy"); }
                catch (LinkException h) { Check(h.Status == 503 && noor.Requests - before == 4, "hello is tried 4 times"); }
            }
            // Noor never answers: closing the link returns at once (review S8).
            using (var noor = new FakeNoor(0))
            {
                var sender = new Sender(new Connection(new Endpoint(noor.Port, token)));
                var agent = new LinkAgent(new FakeSource(), sender);
                agent.Step(TimeSpan.FromMilliseconds(50)); // an empty full sync: begin and commit queued
                var sw = Stopwatch.StartNew();
                agent.Bye();
                sender.Dispose();
                Check(sw.ElapsedMilliseconds < 1000, $"bye and close took {sw.ElapsedMilliseconds} ms with Noor silent");
                // Connecting runs on the CAD's main thread: hello gives up after 5 s (re-review X4).
                using var c = new Connection(new Endpoint(noor.Port, token));
                sw.Restart();
                try { c.Hello(); Check(false, "hello reports a Noor that does not answer"); }
                catch (LinkException h) { Check(h.Code == "offline" && sw.ElapsedMilliseconds < 7000, $"hello gave up after {sw.ElapsedMilliseconds} ms ({h.Code})"); }
            }
            // Closing mid-update: what is committed and the bye still go; an update that was never
            // committed is dropped (re-review X4).
            using (var noor = new FakeNoor(1, 200))
            {
                var sender = new Sender(new Connection(new Endpoint(noor.Port, token)));
                byte[] F(FrameKind k) => Wire.Frame(k, new Dictionary<string, object?> { ["session"] = "s" }, new ArraySegment<byte>(Array.Empty<byte>()));
                sender.Enqueue(F(FrameKind.Commit)); // on the way (Noor is slow) while the rest waits
                Thread.Sleep(100);
                foreach (var k in new[] { FrameKind.Begin, FrameKind.Objects, FrameKind.Commit, FrameKind.Begin, FrameKind.Objects, FrameKind.Bye })
                    sender.Enqueue(F(k));
                sender.Dispose();
                var until = DateTime.UtcNow.AddSeconds(5);
                while (noor.Requests < 5 && DateTime.UtcNow < until) Thread.Sleep(20);
                Thread.Sleep(200);
                string got; lock (noor.Kinds) got = string.Join(",", noor.Kinds);
                Check(got == "4,1,2,4,5", "frames sent after closing mid-update: " + got + " (want 4,1,2,4,5)");
                Check(sender.QueuedBytes == 0, "nothing counted as queued afterwards, got " + sender.QueuedBytes);
            }
        }
        finally { Connection.RetryDelays = saved; }
    }

    // ---- round trip through the real server (src-tauri/examples/link_echo.rs) ----

    sealed class FakeSource : IModelSource
    {
        public readonly Dictionary<string, (string Layer, double X, bool Glass, int Pieces)> Objects = new();
        public int Exports;
        public int[] ConcreteColour = { 200, 200, 200 };
        /// <summary>Names to give objects instead of their id.</summary>
        public readonly Dictionary<string, string> Names = new();
        public MaterialEntry? DescribeMaterial(string key) => key switch
        {
            "concrete" => new MaterialEntry { Name = "Concrete", Color = (int[])ConcreteColour.Clone() },
            "glass" => new MaterialEntry { Name = "Glass", Color = new[] { 150, 200, 220 }, Opacity = 0.3, Glass = true },
            _ => null,
        };
        public DocInfo Info() => new DocInfo { Source = "test", App = "NoorLink.Tests", Document = @"D:\Projects\Fake.3dm", Units = "mm", TrueNorth = new[] { 0.0, 1.0 } };
        public IEnumerable<string> AllOwners() => Objects.Keys.ToList();
        public void Export(string owner, IExportSink sink)
        {
            Exports++;
            if (!Objects.TryGetValue(owner, out var o)) return;
            // Layer "!": a layer index Noor's table does not have (only Noor can refuse that).
            int layer = o.Layer == "!" ? 999 : sink.Layer(o.Layer, o.Layer == "Site" ? "context" : null);
            int mat = o.Glass
                ? sink.Material("glass", () => new MaterialEntry { Name = "Glass", Color = new[] { 150, 200, 220 }, Opacity = 0.3, Glass = true })
                : sink.Material("concrete", () => DescribeMaterial("concrete")!);
            if (o.Pieces == 0)
            {
                // A façade block: 5,000 triangles, concrete and glass in turn (review B1).
                sink.Material("glass", () => DescribeMaterial("glass")!);
                var alt = Alternating(5000, owner);
                alt.Layer = layer;
                sink.Add(alt);
                return;
            }
            for (int k = 0; k < o.Pieces; k++)
            {
                var b = new PartBuilder();
                for (int v = 0; v < 8; v++) b.AddVertex(o.X + CubeP[3 * v], k * 2 + CubeP[3 * v + 1], CubeP[3 * v + 2]);
                for (int t = 0; t < CubeI.Length; t += 3) b.AddTriangle(CubeI[t], CubeI[t + 1], CubeI[t + 2], mat);
                sink.Add(b.Build(o.Pieces == 1 ? owner : owner + "#" + k, Names.TryGetValue(owner, out var nm) ? nm : owner, layer)!);
            }
        }
    }

    /// <summary>Steps the agent until it has nothing left to do (or stopped).</summary>
    static void Settle(LinkAgent agent, Sender sender)
    {
        var end = DateTime.UtcNow.AddSeconds(10);
        while (DateTime.UtcNow < end)
        {
            if (agent.Stopped != null) return;
            if (agent.WantsStep(DateTime.UtcNow)) agent.Step(TimeSpan.FromMilliseconds(30));
            else if (sender.Idle && !agent.Busy && !agent.Pending) return;
            Thread.Sleep(5);
        }
        throw new TimeoutException("agent never settled");
    }

    static Dictionary<string, string> SnapshotNames(byte[] snap)
    {
        var d = new Dictionary<string, string>();
        int at = RecordsStart(snap);
        while (at < snap.Length)
        {
            int len = BitConverter.ToInt32(snap, at), idLen = BitConverter.ToInt32(snap, at + 8);
            string id = Encoding.UTF8.GetString(snap, at + 12, idLen);
            int nameAt = at + 12 + ((idLen + 3) & ~3);
            d[id] = Encoding.UTF8.GetString(snap, nameAt + 4, BitConverter.ToInt32(snap, nameAt));
            at += len;
        }
        return d;
    }

    static List<(string Id, int Layer, double X)> SnapshotRecords(byte[] snap)
    {
        var list = new List<(string, int, double)>();
        int at = RecordsStart(snap);
        while (at < snap.Length)
        {
            int len = BitConverter.ToInt32(snap, at), layer = BitConverter.ToInt32(snap, at + 4);
            int idLen = BitConverter.ToInt32(snap, at + 8);
            string id = Encoding.UTF8.GetString(snap, at + 12, idLen);
            int nameAt = at + 12 + ((idLen + 3) & ~3);
            int nameLen = BitConverter.ToInt32(snap, nameAt);
            double x = BitConverter.ToDouble(snap, nameAt + 4 + ((nameLen + 3) & ~3));
            list.Add((id, layer, x));
            at += len;
        }
        return list;
    }

    static void RoundTrip(string exe)
    {
        var snapPath = Path.Combine(Path.GetTempPath(), "noorlink-rt-" + Guid.NewGuid().ToString("n") + ".noorlink");
        var psi = new ProcessStartInfo(exe, snapPath) { RedirectStandardInput = true, RedirectStandardOutput = true, UseShellExecute = false };
        using var server = Process.Start(psi)!;
        int revision = 0;
        try
        {
            var first = server.StandardOutput.ReadLine()!.Split(' ');
            var ep = new Endpoint(int.Parse(first[0]), first[1]);
            var reader = new Thread(() =>
            {
                string? l;
                while ((l = server.StandardOutput.ReadLine()) != null)
                    if (l.StartsWith("revision ")) Volatile.Write(ref revision, int.Parse(l.Substring(9)));
            }) { IsBackground = true };
            reader.Start();
            byte[] WaitFor(int rev)
            {
                var end = DateTime.UtcNow.AddSeconds(20);
                while (Volatile.Read(ref revision) < rev && DateTime.UtcNow < end) Thread.Sleep(10);
                if (Volatile.Read(ref revision) < rev) throw new TimeoutException($"revision {rev} never came");
                return File.ReadAllBytes(snapPath);
            }

            Run("round trip: hello and a wrong token", () =>
            {
                using var c = new Connection(ep);
                var hello = c.Hello();
                Check(hello.GetProperty("app").GetString() == "Noor" && hello.GetProperty("protocol").GetInt32() == 1, "hello");
                using var bad = new Connection(new Endpoint(ep.Port, new string('0', 32)));
                try { bad.Hello(); Check(false, "a wrong token is refused"); }
                catch (LinkException e) { Check(e.Status == 401, "a wrong token gets 401, got " + e.Status); }
            });

            Run("round trip: C# frames rebuild the shared fixture byte for byte", () =>
            {
                using var c = new Connection(ep);
                var s = new Session("session-1");
                s.DefineLayer(new LayerEntry { I = 0, Name = "Walls" });
                s.DefineLayer(new LayerEntry { I = 7, Name = "Site", Role = "context" });
                s.DefineMaterial("c", new MaterialEntry { I = 0, Name = "Concrete", Color = new[] { 200, 200, 200 }, Opacity = 1 });
                s.DefineMaterial("g", new MaterialEntry { I = 1, Name = "Glass", Color = new[] { 150, 200, 220 }, Opacity = 0.3, Glass = true });
                c.Push(s.Begin(true, new DocInfo { Source = "rhino", Document = @"C:\work\House.3dm", Units = "mm" }));
                var ms = new MemoryStream();
                using (var w = new BinaryWriter(ms, Encoding.UTF8, true)) foreach (var p in House()) Wire.WriteRecord(w, p);
                c.Push(s.Objects(ms.ToArray()));
                var done = c.Push(s.Commit());
                Check(done.GetProperty("revision").GetInt64() == 1, "first commit is revision 1");
                Check(WaitFor(1).AsSpan().SequenceEqual(Fixture()), "Noor's snapshot equals test/fixtures/link/house.noorlink");
                c.Push(s.Bye()); // the link is free again for the agent tests
            });

            Run("round trip: agent full sync, delta, deletes and resync", () =>
            {
                var src = new FakeSource();
                src.Objects["w1"] = ("Walls", 0, false, 1);
                src.Objects["w2"] = ("Walls", 3, false, 1);
                src.Objects["win"] = ("Windows", 6, true, 2);
                src.Objects["site"] = ("Site", 10, false, 1);
                using var sender = new Sender(new Connection(ep));
                var agent = new LinkAgent(src, sender);
                var messages = new List<string>();
                agent.Message += messages.Add;
                void Pump() => Settle(agent, sender);

                Pump();
                var snap = WaitFor(2);
                var recs = SnapshotRecords(snap);
                Check(string.Join(",", recs.Select(r => r.Id)) == "site,w1,w2,win#0,win#1", "full sync: " + string.Join(",", recs.Select(r => r.Id)));
                var head = SnapshotHeader(snap);
                Check(head.GetProperty("source").GetString() == "test" && head.GetProperty("units").GetString() == "mm", "document info");
                var layers = head.GetProperty("layers").EnumerateArray().ToDictionary(l => l.GetProperty("name").GetString()!, l => l);
                Check(layers["Site"].GetProperty("role").GetString() == "context" && layers.Count == 3, "layer table with roles");
                Check(head.GetProperty("materials").EnumerateArray().Any(m => m.TryGetProperty("glass", out var g) && g.GetBoolean()), "glass material");
                Check(Math.Abs(recs.First(r => r.Id == "w2").X - 3.5) < 1e-12, "origin is the object's centre in metres");
                Check(messages.Any(m => m.Contains("Sending 4 objects")), "the user is told: " + string.Join(" | ", messages));

                // Delta: w2 moves, win loses a piece, site is deleted, w1 becomes empty (hidden).
                int exportsBefore = src.Exports;
                src.Objects["w2"] = ("Walls", 4, false, 1);
                src.Objects["win"] = ("Windows", 6, true, 1);
                src.Objects.Remove("site");
                src.Objects.Remove("w1");
                agent.MarkChanged("w2");
                agent.MarkChanged("win");
                agent.MarkChanged("w2"); // twice: one update
                agent.MarkDeleted("site");
                agent.MarkChanged("w1");
                Check(!agent.WantsStep(DateTime.UtcNow), "changes wait for the quiet time");
                Pump();
                recs = SnapshotRecords(WaitFor(3));
                Check(string.Join(",", recs.Select(r => r.Id)) == "w2,win", "delta: " + string.Join(",", recs.Select(r => r.Id)));
                Check(Math.Abs(recs.First(r => r.Id == "w2").X - 4.5) < 1e-12, "moved object");
                Check(src.Exports - exportsBefore == 3, "a delta exports only the changed objects, got " + (src.Exports - exportsBefore));

                // The same geometry again (a name or a parameter changed): no frame is sent, no new revision (review S2).
                long framesBefore = sender.FramesSent;
                exportsBefore = src.Exports;
                agent.MarkChanged("w2");
                agent.MarkChanged("win");
                Pump();
                Check(src.Exports - exportsBefore == 2 && sender.FramesSent == framesBefore, $"unchanged objects are exported but not sent ({sender.FramesSent - framesBefore} frames)");
                Thread.Sleep(200);
                Check(Volatile.Read(ref revision) == 3, "no new revision for an unchanged model");

                // A material edit: only its table entry goes (a delta with no records), and Noor's snapshot has the new colour.
                src.ConcreteColour = new[] { 10, 20, 30 };
                agent.MarkMaterials();
                exportsBefore = src.Exports;
                framesBefore = sender.FramesSent;
                Pump();
                head = SnapshotHeader(WaitFor(4));
                Check(src.Exports == exportsBefore && sender.FramesSent - framesBefore == 2, $"a material edit is a begin and a commit ({sender.FramesSent - framesBefore} frames), no export");
                Check(head.GetProperty("materials").EnumerateArray().Any(m => m.GetProperty("color")[0].GetInt32() == 10), "the edited colour reached Noor");

                // A façade block of 5,000 triangles in two materials, in turn (review B1).
                src.Objects["facade"] = ("Walls", 20, false, 0);
                agent.MarkChanged("facade");
                Pump();
                recs = SnapshotRecords(WaitFor(5));
                Check(recs.Any(r => r.Id == "facade") && agent.Stopped == null, "5,000 alternating-material triangles round-trip");

                // Another program (another client) cannot take the active link without asking (review S6).
                var src2 = new FakeSource();
                src2.Objects["x"] = ("Walls", 0, false, 1);
                var sender2 = new Sender(new Connection(ep));
                var agent2 = new LinkAgent(src2, sender2) { Client = Session.NewId() };
                Settle(agent2, sender2);
                Check(agent2.Stopped is LinkException t && t.Taken, "a second program is refused with 'taken': " + agent2.Stopped?.Message);
                sender2.Dispose();

                // When the user says so it takes over; the first program then stops instead of taking it back.
                using var sender3 = new Sender(new Connection(ep));
                var agent3 = new LinkAgent(src2, sender3) { Client = Session.NewId(), TakeOver = true };
                Settle(agent3, sender3);
                recs = SnapshotRecords(WaitFor(6));
                Check(agent3.Stopped == null && string.Join(",", recs.Select(r => r.Id)) == "x", "take over on request: " + agent3.Stopped?.Message);
                src.Objects["w3"] = ("Walls", 8, false, 1);
                agent.MarkChanged("w3");
                Pump(); // the delta is refused (409: Noor follows the other program now) ...
                Pump(); // ... and the full sync that would take it back is refused too
                Check(agent.Stopped is LinkException t2 && t2.Taken, "the first program stops rather than fight: " + agent.Stopped?.Message);
                Check(messages.Any(m => m.Contains("take the link over")), "and tells the user how to get it back");

                agent3.Bye();
                var bye = Stopwatch.StartNew();
                while (bye.ElapsedMilliseconds < 3000 && !sender3.Idle) Thread.Sleep(10);
                using var c2 = new Connection(ep);
                Check(c2.Hello().GetProperty("session").ValueKind == JsonValueKind.Null, "bye ends the session (Noor keeps the model)");
            });

            Run("round trip: a bad name or a stray object does not stop the link (re-review N1)", () =>
            {
                var src = new FakeSource();
                src.Objects["good"] = ("Walls", 0, false, 1);
                src.Objects["tab"] = ("Walls", 2, false, 1);
                src.Objects["arabic"] = ("Walls", 4, false, 1);
                src.Objects["far"] = ("Walls", 2e9, false, 1);
                src.Objects["#hash"] = ("Walls", 6, false, 1);
                src.Names["tab"] = "Window\t01\n";
                src.Names["arabic"] = new string('ن', 201); // 402 bytes
                using var sender = new Sender(new Connection(ep));
                var agent = new LinkAgent(src, sender);
                var messages = new List<string>();
                agent.Message += messages.Add;
                int rev = Volatile.Read(ref revision) + 1;
                Settle(agent, sender);
                Check(agent.Stopped == null, "the link goes on: " + agent.Stopped?.Message);
                var snap = WaitFor(rev);
                var recs = SnapshotRecords(snap);
                Check(string.Join(",", recs.Select(r => r.Id)) == "arabic,good,tab", "the good objects and the cleaned names arrive: " + string.Join(",", recs.Select(r => r.Id)));
                var names = SnapshotNames(snap);
                Check(names["tab"] == "Window01", "control characters dropped from a name: " + names["tab"]);
                Check(names["arabic"] == new string('ن', 200), "a long name cut to 400 bytes on a character boundary");
                Check(messages.Any(m => m.Contains("far") && m.Contains("stray")), "the stray object is skipped and named: " + string.Join(" | ", messages));
                Check(Wire.CleanName("a\uD83D\uDE00" + new string('x', 396) + "\uD83D\uDE00") == "a\uD83D\uDE00" + new string('x', 395), "a pair of surrogates is never split");
                agent.Bye();
                var bye = Stopwatch.StartNew();
                while (bye.ElapsedMilliseconds < 3000 && !sender.Idle) Thread.Sleep(10);
            });

            Run("round trip: a frame Noor refuses is resent once, then the link stops", () =>
            {
                var src = new FakeSource();
                src.Objects["ok"] = ("Walls", 0, false, 1);
                src.Objects["bad"] = ("!", 3, false, 1); // a layer Noor does not know: only Noor can refuse it
                using var sender = new Sender(new Connection(ep));
                var agent = new LinkAgent(src, sender);
                var messages = new List<string>();
                agent.Message += messages.Add;
                Settle(agent, sender);
                Check(messages.Any(m => m.Contains("once more")), "the first refusal sends the model once more: " + string.Join(" | ", messages));
                Check(agent.Stopped is LinkException e && e.BadFrame, "the second refusal stops the link");
                Check(messages.Last().Contains("refused the model again"), "and says so: " + messages.Last());
            });
        }
        finally
        {
            server.StandardInput.Close();
            if (!server.WaitForExit(3000)) server.Kill();
            File.Delete(snapPath);
        }
    }
}
