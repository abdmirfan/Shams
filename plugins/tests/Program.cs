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

    // ---- round trip through the real server (src-tauri/examples/link_echo.rs) ----

    sealed class FakeSource : IModelSource
    {
        public readonly Dictionary<string, (string Layer, double X, bool Glass, int Pieces)> Objects = new();
        public int Exports;
        public DocInfo Info() => new DocInfo { Source = "test", App = "NoorLink.Tests", Document = @"D:\Projects\Fake.3dm", Units = "mm", TrueNorth = new[] { 0.0, 1.0 } };
        public IEnumerable<string> AllOwners() => Objects.Keys.ToList();
        public void Export(string owner, IExportSink sink)
        {
            Exports++;
            if (!Objects.TryGetValue(owner, out var o)) return;
            int layer = sink.Layer(o.Layer, o.Layer == "Site" ? "context" : null);
            int mat = o.Glass
                ? sink.Material("glass", () => new MaterialEntry { Name = "Glass", Color = new[] { 150, 200, 220 }, Opacity = 0.3, Glass = true })
                : sink.Material("concrete", () => new MaterialEntry { Name = "Concrete", Color = new[] { 200, 200, 200 } });
            for (int k = 0; k < o.Pieces; k++)
            {
                var b = new PartBuilder();
                for (int v = 0; v < 8; v++) b.AddVertex(o.X + CubeP[3 * v], k * 2 + CubeP[3 * v + 1], CubeP[3 * v + 2]);
                for (int t = 0; t < CubeI.Length; t += 3) b.AddTriangle(CubeI[t], CubeI[t + 1], CubeI[t + 2], mat);
                sink.Add(b.Build(o.Pieces == 1 ? owner : owner + "#" + k, owner, layer)!);
            }
        }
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
                void Pump()
                {
                    var end = DateTime.UtcNow.AddSeconds(10);
                    while (DateTime.UtcNow < end)
                    {
                        if (agent.WantsStep(DateTime.UtcNow)) agent.Step(TimeSpan.FromMilliseconds(30));
                        else if (sender.Idle && !agent.Busy && !agent.Pending) return;
                        Thread.Sleep(5);
                    }
                    throw new TimeoutException("agent never settled");
                }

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
                Check(messages.Any(m => m.Contains("Sent 4 objects")), "the user is told: " + string.Join(" | ", messages));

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

                // Someone else takes the link over: the next delta is refused (409) and the agent sends everything again.
                using (var other = new Connection(ep)) other.Push(new Session().Begin(true, new DocInfo { Source = "test", Document = "x" }));
                src.Objects["w3"] = ("Walls", 8, false, 1);
                agent.MarkChanged("w3");
                Pump(); // the delta fails here
                Pump(); // and the full sync goes out
                recs = SnapshotRecords(WaitFor(4));
                Check(string.Join(",", recs.Select(r => r.Id)) == "w2,w3,win", "resync after 409: " + string.Join(",", recs.Select(r => r.Id)));
                Check(messages.Any(m => m.Contains("whole model again")), "the resync is reported");
                Check(agent.Stopped == null, "a resync does not stop the link");

                agent.Bye();
                using var c2 = new Connection(ep);
                Check(c2.Hello().GetProperty("session").ValueKind == JsonValueKind.Null, "bye ends the session (Noor keeps the model)");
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
