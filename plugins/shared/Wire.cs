// Noor live link: the wire format (docs/live-link.md section 4), shared by the Rhino and Revit
// plugins. Must write exactly the bytes src-tauri/src/link/protocol.rs reads; plugins/tests
// checks this against test/fixtures/link/house.noorlink, which the Rust tests also check.
using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Noor.Link
{
    /// <summary>Frame kinds (protocol.rs Kind).</summary>
    public enum FrameKind : ushort { Begin = 1, Objects = 2, Delete = 3, Commit = 4, Bye = 5 }

    /// <summary>One object (or one piece of a block instance) as triangles in metres, Noor axes (x east, y north, z up).</summary>
    public sealed class MeshPart
    {
        /// <summary>"owner" or "owner#k" (k = piece of a block instance). The owner is the source object's id.</summary>
        public string Id = "";
        public string Name = "";
        public int Layer;
        /// <summary>Object origin in metres (double precision); positions are relative to it.</summary>
        public double OriginX, OriginY, OriginZ;
        /// <summary>x, y, z per vertex, metres, relative to the origin.</summary>
        public float[] Positions = Array.Empty<float>();
        /// <summary>Three per triangle, counter-clockwise seen from outside.</summary>
        public int[] Indices = Array.Empty<int>();
        /// <summary>(material, triangle count) runs over the triangles in order.</summary>
        public List<(int Material, int Triangles)> Groups = new List<(int, int)>();

        public int TriangleCount => Indices.Length / 3;
        public int VertexCount => Positions.Length / 3;
    }

    /// <summary>A layer of the session's table: Rhino layer full path or Revit category.</summary>
    public sealed class LayerEntry
    {
        [JsonPropertyName("i")] public int I { get; set; }
        [JsonPropertyName("name")] public string Name { get; set; } = "";
        /// <summary>"analysis", "context" or null (Noor decides from the name).</summary>
        [JsonPropertyName("role"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? Role { get; set; }
    }

    public sealed class MaterialEntry
    {
        [JsonPropertyName("i")] public int I { get; set; }
        [JsonPropertyName("name")] public string Name { get; set; } = "";
        [JsonPropertyName("color")] public int[] Color { get; set; } = new[] { 220, 220, 216 };
        [JsonPropertyName("opacity")] public double Opacity { get; set; } = 1.0;
        [JsonPropertyName("glass"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public bool? Glass { get; set; }
    }

    /// <summary>What the begin frame says about the source document.</summary>
    public sealed class DocInfo
    {
        public string Source = "";      // "rhino" | "revit"
        public string App = "";         // "Rhino 8.12", "Revit 2027"
        public string Document = "";    // file name
        public string Units = "m";      // display units of the document: mm, cm, m, in, ft
        public double[]? TrueNorth;     // true north in model axes (x, y), or null
    }

    public static class Wire
    {
        public const int Version = 1;
        static readonly byte[] Magic = { (byte)'N', (byte)'L', (byte)'N', (byte)'K' };

        static int Pad4(int n) => (n + 3) & ~3;

        static void WriteString(BinaryWriter w, string s)
        {
            var b = Encoding.UTF8.GetBytes(s);
            w.Write((uint)b.Length);
            w.Write(b);
            for (int k = b.Length; k < Pad4(b.Length); k++) w.Write((byte)0);
        }

        /// <summary>Bytes a record of this part takes.</summary>
        public static int RecordLength(MeshPart p)
        {
            return 4 + 4 + 4 + Pad4(Encoding.UTF8.GetByteCount(p.Id)) + 4 + Pad4(Encoding.UTF8.GetByteCount(p.Name))
                + 24 + 12 + 8 * p.Groups.Count + 12 * p.VertexCount + 12 * p.TriangleCount;
        }

        /// <summary>Writes one object record (protocol.rs parse_record).</summary>
        public static void WriteRecord(BinaryWriter w, MeshPart p)
        {
            if (p.Indices.Length % 3 != 0 || p.Positions.Length % 3 != 0) throw new ArgumentException("positions and indices come in threes");
            int sum = 0;
            foreach (var g in p.Groups) sum += g.Triangles;
            if (sum != p.TriangleCount) throw new ArgumentException("material runs must add up to the triangle count");
            w.Write((uint)RecordLength(p));
            w.Write((uint)p.Layer);
            WriteString(w, p.Id);
            WriteString(w, p.Name);
            w.Write(p.OriginX);
            w.Write(p.OriginY);
            w.Write(p.OriginZ);
            w.Write((uint)p.VertexCount);
            w.Write((uint)p.TriangleCount);
            w.Write((uint)p.Groups.Count);
            foreach (var g in p.Groups) { w.Write((uint)g.Material); w.Write((uint)g.Triangles); }
            foreach (var v in p.Positions) w.Write(v);
            foreach (var i in p.Indices) w.Write((uint)i);
        }

        public static byte[] Record(MeshPart p)
        {
            using var ms = new MemoryStream(RecordLength(p));
            using (var w = new BinaryWriter(ms, Encoding.UTF8, true)) WriteRecord(w, p);
            return ms.ToArray();
        }

        static readonly JsonSerializerOptions Json = new JsonSerializerOptions { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };

        /// <summary>A frame: header, JSON, padding, payload (records of an objects frame).</summary>
        public static byte[] Frame(FrameKind kind, Dictionary<string, object?> meta, ArraySegment<byte> payload)
        {
            var json = JsonSerializer.SerializeToUtf8Bytes(meta, Json);
            var b = new byte[12 + Pad4(json.Length) + payload.Count];
            Array.Copy(Magic, b, 4);
            BitConverter.TryWriteBytes(new Span<byte>(b, 4, 2), (ushort)Version);
            BitConverter.TryWriteBytes(new Span<byte>(b, 6, 2), (ushort)kind);
            BitConverter.TryWriteBytes(new Span<byte>(b, 8, 4), (uint)json.Length);
            if (!BitConverter.IsLittleEndian) throw new PlatformNotSupportedException("little-endian only");
            Array.Copy(json, 0, b, 12, json.Length);
            if (payload.Count > 0) Array.Copy(payload.Array!, payload.Offset, b, 12 + Pad4(json.Length), payload.Count);
            return b;
        }

        /// <summary>Noor's limits (protocol.rs): material runs per record, vertices and triangles per record.</summary>
        public const int MaxGroups = 4096, MaxVertices = 1 << 26, MaxTriangles = 1 << 26;
        /// <summary>Noor's limits on an id and a name, in UTF-8 bytes, and on an origin, in metres.</summary>
        public const int MaxId = 200, MaxName = 400;
        public const double MaxOrigin = 1e9;

        /// <summary>
        /// An object name as Noor takes it: control characters (tabs, line breaks) dropped, cut to
        /// at most 400 UTF-8 bytes without splitting a character. Names are only labels, so the
        /// object is sent with the cleaned name rather than refused.
        /// </summary>
        public static string CleanName(string? name)
        {
            if (string.IsNullOrEmpty(name)) return "";
            var sb = new StringBuilder(name.Length);
            int bytes = 0;
            for (int i = 0; i < name.Length; i++)
            {
                char c = name[i];
                if (char.IsControl(c)) continue;
                int n;
                if (char.IsHighSurrogate(c) && i + 1 < name.Length && char.IsLowSurrogate(name[i + 1])) n = 4;
                else if (char.IsSurrogate(c)) continue; // a lone half of a pair is not text
                else n = c < 0x80 ? 1 : c < 0x800 ? 2 : 3;
                if (bytes + n > MaxName) break;
                bytes += n;
                sb.Append(c);
                if (n == 4) sb.Append(name[++i]);
            }
            return sb.ToString();
        }

        /// <summary>Noor's rule for ids (protocol.rs id_ok): 1 to 200 bytes, no control characters, at most one '#', not first.</summary>
        public static bool IdOk(string id)
        {
            if (string.IsNullOrEmpty(id) || Encoding.UTF8.GetByteCount(id) > MaxId || id[0] == '#') return false;
            int hashes = 0;
            foreach (var c in id)
            {
                if (char.IsControl(c)) return false;
                if (c == '#' && ++hashes > 1) return false;
            }
            return true;
        }

        /// <summary>
        /// Noor's own checks, run before sending: a count out of range, an index out of range or a coordinate
        /// that is not finite would make Noor refuse the whole frame, so the part is refused here instead
        /// (with its id; the agent skips that object and says which one).
        /// </summary>
        public static void Validate(MeshPart p)
        {
            if (!IdOk(p.Id)) throw new InvalidDataException($"object {p.Id}: the id is not one Noor takes (1 to {MaxId} bytes, no control characters, at most one '#', not first)");
            if (p.Name != CleanName(p.Name)) throw new InvalidDataException($"object {p.Id}: the name has control characters or is longer than {MaxName} bytes");
            int vc = p.VertexCount, tc = p.TriangleCount;
            if (vc < 3 || tc < 1 || vc > MaxVertices || tc > MaxTriangles) throw new InvalidDataException($"object {p.Id}: {vc} vertices and {tc} triangles is out of range");
            if (p.Groups.Count < 1 || p.Groups.Count > MaxGroups) throw new InvalidDataException($"object {p.Id}: {p.Groups.Count} material runs (Noor takes 1 to {MaxGroups})");
            long sum = 0;
            foreach (var g in p.Groups)
            {
                if (g.Material < 0 || g.Triangles < 1) throw new InvalidDataException($"object {p.Id}: bad material run");
                sum += g.Triangles;
            }
            if (sum != tc) throw new InvalidDataException($"object {p.Id}: material runs do not add up to the triangle count");
            foreach (var v in p.Positions) if (!float.IsFinite(v) || Math.Abs(v) > 1e7f) throw new InvalidDataException($"object {p.Id}: coordinate out of range");
            foreach (var i in p.Indices) if (i < 0 || i >= vc) throw new InvalidDataException($"object {p.Id}: index out of range");
            if (!double.IsFinite(p.OriginX) || !double.IsFinite(p.OriginY) || !double.IsFinite(p.OriginZ)) throw new InvalidDataException($"object {p.Id}: origin not finite");
            if (Math.Abs(p.OriginX) > MaxOrigin || Math.Abs(p.OriginY) > MaxOrigin || Math.Abs(p.OriginZ) > MaxOrigin)
                throw new InvalidDataException($"object {p.Id}: more than {MaxOrigin:0e0} m from the model's origin (a stray object?)");
        }
    }

    /// <summary>
    /// Builds a part from double-precision world points (metres): the origin is the centre of the
    /// points' bounding box, so the 32-bit positions keep millimetres on georeferenced models.
    /// </summary>
    public sealed class PartBuilder
    {
        readonly List<double> pts = new List<double>();
        readonly List<int> idx = new List<int>();
        /// <summary>Material of each triangle, in the order they were added.</summary>
        readonly List<int> mats = new List<int>();

        public int VertexCount => pts.Count / 3;
        public int TriangleCount => idx.Count / 3;

        public int AddVertex(double x, double y, double z)
        {
            pts.Add(x); pts.Add(y); pts.Add(z);
            return pts.Count / 3 - 1;
        }

        /// <summary>Adds a triangle in material `material`. Degenerate ones are skipped.</summary>
        public void AddTriangle(int a, int b, int c, int material)
        {
            if (a == b || b == c || a == c) return;
            idx.Add(a); idx.Add(b); idx.Add(c);
            mats.Add(material);
        }

        /// <summary>
        /// The part, or null when it has no triangles. Triangles are sorted by material (a stable
        /// counting sort, O(n)), so there is one material run per distinct material whatever order
        /// the pieces came in: a block of 2,000 windows that alternate frame and glass is 2 runs,
        /// not 4,000 (Noor takes at most 4,096 per object).
        /// </summary>
        public MeshPart? Build(string id, string name, int layer)
        {
            if (idx.Count == 0) return null;
            double[] lo = { double.MaxValue, double.MaxValue, double.MaxValue }, hi = { double.MinValue, double.MinValue, double.MinValue };
            for (int i = 0; i < pts.Count; i += 3)
                for (int k = 0; k < 3; k++) { lo[k] = Math.Min(lo[k], pts[i + k]); hi[k] = Math.Max(hi[k], pts[i + k]); }
            var p = new MeshPart { Id = id, Name = Wire.CleanName(name), Layer = layer, OriginX = (lo[0] + hi[0]) / 2, OriginY = (lo[1] + hi[1]) / 2, OriginZ = (lo[2] + hi[2]) / 2 };
            var o = new[] { p.OriginX, p.OriginY, p.OriginZ };
            p.Positions = new float[pts.Count];
            for (int i = 0; i < pts.Count; i++) p.Positions[i] = (float)(pts[i] - o[i % 3]);

            // Materials in order of first use, with their triangle counts.
            var slot = new Dictionary<int, int>();
            var order = new List<int>();
            var counts = new List<int>();
            foreach (var m in mats)
            {
                if (!slot.TryGetValue(m, out var k)) { k = order.Count; slot[m] = k; order.Add(m); counts.Add(0); }
                counts[k]++;
            }
            if (order.Count == 1)
            {
                p.Indices = idx.ToArray();
            }
            else
            {
                var start = new int[order.Count];
                for (int k = 1; k < order.Count; k++) start[k] = start[k - 1] + counts[k - 1];
                p.Indices = new int[idx.Count];
                for (int t = 0; t < mats.Count; t++)
                {
                    int at = 3 * start[slot[mats[t]]]++;
                    p.Indices[at] = idx[3 * t];
                    p.Indices[at + 1] = idx[3 * t + 1];
                    p.Indices[at + 2] = idx[3 * t + 2];
                }
            }
            for (int k = 0; k < order.Count; k++) p.Groups.Add((order[k], counts[k]));
            return p;
        }
    }
}
