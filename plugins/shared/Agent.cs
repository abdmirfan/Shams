// Noor live link: what to send and when (docs/live-link.md sections 6 and 7).
// The CAD side implements IModelSource; LinkAgent decides between a full sync and a
// delta, slices the export into short steps on the CAD's main thread, and hands the
// frames to the Sender. Shared by the Rhino and Revit plugins; no CAD API in here.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;

namespace Noor.Link
{
    /// <summary>Where an exporter puts what it found for one source object.</summary>
    public interface IExportSink
    {
        /// <summary>Index of a layer (Rhino layer full path, Revit category) in the session's table.</summary>
        int Layer(string name, string? role = null);
        /// <summary>Index of a material: `key` identifies it in the source; `make` describes it (called at most once per transaction).</summary>
        int Material(string key, Func<MaterialEntry> make);
        /// <summary>One part (the whole object, or piece k with id "owner#k").</summary>
        void Add(MeshPart part);
    }

    /// <summary>The CAD document, as the agent sees it. Called on the CAD's main thread only.</summary>
    public interface IModelSource
    {
        DocInfo Info();
        /// <summary>Owner ids of every object that may be sent (the exporter can still skip hidden ones).</summary>
        IEnumerable<string> AllOwners();
        /// <summary>Exports one object. Adding nothing means "this object is not in the model" (deleted, hidden, no geometry).</summary>
        void Export(string owner, IExportSink sink);
    }

    /// <summary>
    /// One link session: its id, frame numbering and the layer and material tables. A full sync
    /// always starts a new session, so Noor and the plugin never disagree about the tables.
    /// </summary>
    public sealed class Session
    {
        public string Id { get; }
        long seq = -1;
        readonly Dictionary<string, int> layers = new Dictionary<string, int>(StringComparer.Ordinal);
        readonly Dictionary<string, (int Index, MaterialEntry Entry)> materials = new Dictionary<string, (int, MaterialEntry)>(StringComparer.Ordinal);
        readonly HashSet<string> materialsSeen = new HashSet<string>(StringComparer.Ordinal);
        readonly List<LayerEntry> pendingLayers = new List<LayerEntry>();
        readonly List<MaterialEntry> pendingMaterials = new List<MaterialEntry>();
        int nextLayer, nextMaterial;

        public Session(string? id = null)
        {
            Id = id ?? NewId();
        }

        /// <summary>"rh-" or "rv-" style ids are not needed: 24 random hex characters.</summary>
        public static string NewId()
        {
            var b = RandomNumberGenerator.GetBytes(12);
            return Convert.ToHexString(b).ToLowerInvariant();
        }

        public int Layer(string name, string? role)
        {
            name = Label(name, "Default");
            if (layers.TryGetValue(name, out var i)) return i;
            i = nextLayer++;
            layers[name] = i;
            pendingLayers.Add(new LayerEntry { I = i, Name = name, Role = role });
            return i;
        }

        public int Material(string key, Func<MaterialEntry> make)
        {
            if (materials.TryGetValue(key, out var known) && materialsSeen.Contains(key)) return known.Index;
            var e = make();
            e.Name = Label(e.Name, "Material");
            e.Opacity = double.IsFinite(e.Opacity) ? Math.Clamp(e.Opacity, 0, 1) : 1;
            if (e.Color == null || e.Color.Length != 3) e.Color = new[] { 220, 220, 216 };
            for (int k = 0; k < 3; k++) e.Color[k] = Math.Clamp(e.Color[k], 0, 255);
            materialsSeen.Add(key);
            if (materials.TryGetValue(key, out known))
            {
                // Same material, maybe edited: send it again under its index (a delta may redefine entries).
                e.I = known.Index;
                if (!Same(known.Entry, e)) pendingMaterials.Add(e);
                materials[key] = (known.Index, e);
                return known.Index;
            }
            e.I = nextMaterial++;
            materials[key] = (e.I, e);
            pendingMaterials.Add(e);
            return e.I;
        }

        static bool Same(MaterialEntry a, MaterialEntry b) =>
            a.Name == b.Name && a.Opacity == b.Opacity && a.Glass == b.Glass && a.Color.SequenceEqual(b.Color);

        /// <summary>Layer and material names: no control characters, at most 255 characters (Noor's rule).</summary>
        public static string Label(string? s, string fallback)
        {
            s = new string((s ?? "").Where(c => !char.IsControl(c)).ToArray()).Trim();
            if (s.Length == 0) s = fallback;
            if (s.Length > 255) s = s.Substring(0, 255);
            if (char.IsHighSurrogate(s[s.Length - 1])) s = s.Substring(0, s.Length - 1);
            return s;
        }

        /// <summary>Starts counting materials again for a new transaction (each is described afresh once).</summary>
        public void NewTransaction() => materialsSeen.Clear();

        Dictionary<string, object?> Meta()
        {
            var m = new Dictionary<string, object?> { ["session"] = Id, ["seq"] = ++seq };
            if (pendingLayers.Count > 0) { m["layers"] = pendingLayers.ToArray(); pendingLayers.Clear(); }
            if (pendingMaterials.Count > 0) { m["materials"] = pendingMaterials.ToArray(); pendingMaterials.Clear(); }
            return m;
        }

        public byte[] Begin(bool full, DocInfo info)
        {
            NewTransaction();
            var m = Meta();
            if (full)
            {
                if (seq != 0) throw new InvalidOperationException("a full sync starts a new session");
                m["full"] = true;
                m["source"] = info.Source;
                m["document"] = Label(info.Document, "Model");
            }
            if (!string.IsNullOrEmpty(info.App)) m["app"] = Label(info.App, "");
            m["units"] = info.Units;
            if (info.TrueNorth != null) m["trueNorth"] = info.TrueNorth;
            return Wire.Frame(FrameKind.Begin, m, default);
        }

        public byte[] Objects(ArraySegment<byte> records) => Wire.Frame(FrameKind.Objects, Meta(), records);

        public byte[] Delete(IEnumerable<string> owners)
        {
            var m = Meta();
            m["ids"] = owners.ToArray();
            return Wire.Frame(FrameKind.Delete, m, default);
        }

        public byte[] Commit() => Wire.Frame(FrameKind.Commit, Meta(), default);

        public byte[] Bye() => Wire.Frame(FrameKind.Bye, Meta(), default);

        /// <summary>Puts a table entry into the next frame as given (tests that rebuild a known model).</summary>
        public void DefineLayer(LayerEntry e) { layers[e.Name] = e.I; nextLayer = Math.Max(nextLayer, e.I + 1); pendingLayers.Add(e); }
        public void DefineMaterial(string key, MaterialEntry e) { materials[key] = (e.I, e); materialsSeen.Add(key); nextMaterial = Math.Max(nextMaterial, e.I + 1); pendingMaterials.Add(e); }
    }

    /// <summary>
    /// Keeps Noor's copy of the model in step with the CAD document. Every public method runs on
    /// the CAD's main thread except WantsStep, which a timer may call from any thread.
    /// </summary>
    public sealed class LinkAgent : IDisposable
    {
        /// <summary>Quiet time after the last change before a delta is sent (several quick edits make one update).</summary>
        public static readonly TimeSpan Debounce = TimeSpan.FromMilliseconds(600);
        /// <summary>Records per objects frame (well under Noor's 256 MB body limit).</summary>
        public const int BatchBytes = 8 << 20;
        /// <summary>Exporting pauses while more than this waits to be sent.</summary>
        public const long MaxQueued = 96L << 20;
        /// <summary>A single object larger than this is skipped (Noor refuses bodies over 256 MB).</summary>
        public const int MaxRecord = 200 << 20;
        /// <summary>Owners per delete frame.</summary>
        const int DeleteChunk = 50_000;

        readonly IModelSource source;
        readonly Sender sender;
        readonly object gate = new object();
        readonly HashSet<string> dirty = new HashSet<string>(StringComparer.Ordinal);
        readonly HashSet<string> deleted = new HashSet<string>(StringComparer.Ordinal);
        bool needFull = true;
        DateTime lastMark = DateTime.MinValue;
        int resyncs;
        DateTime lastError = DateTime.MinValue;

        Session? session;
        Job? job;

        /// <summary>Messages for the user (the plugin prints them); raised on the main thread.</summary>
        public event Action<string>? Message;

        /// <summary>The link stopped for good (wrong token, Noor gone, a refusal that a resync cannot fix).</summary>
        public LinkException? Stopped { get; private set; }

        public int ObjectsSent { get; private set; }
        public int Syncs { get; private set; }
        public DateTime LastSync { get; private set; }
        public bool Busy => job != null;

        public LinkAgent(IModelSource source, Sender sender)
        {
            this.source = source;
            this.sender = sender;
        }

        // ---- changes reported by the CAD (main thread) ----

        public void MarkChanged(string owner)
        {
            lock (gate) { dirty.Add(owner); deleted.Remove(owner); lastMark = DateTime.UtcNow; }
        }

        public void MarkDeleted(string owner)
        {
            lock (gate) { deleted.Add(owner); dirty.Remove(owner); lastMark = DateTime.UtcNow; }
        }

        /// <summary>Something that touches everything changed (units, materials, a new document): send it all again.</summary>
        public void MarkAll()
        {
            lock (gate) { needFull = true; lastMark = DateTime.UtcNow; }
        }

        /// <summary>Changes are waiting (maybe for the quiet time to pass).</summary>
        public bool Pending { get { lock (gate) return needFull || dirty.Count > 0 || deleted.Count > 0; } }

        /// <summary>True when Step has something to do now (safe from any thread).</summary>
        public bool WantsStep(DateTime nowUtc)
        {
            if (Stopped != null) return false;
            if (job != null || sender.Error != null) return true;
            lock (gate)
            {
                if (needFull) return true;
                return (dirty.Count > 0 || deleted.Count > 0) && nowUtc - lastMark >= Debounce;
            }
        }

        // ---- the work (main thread) ----

        sealed class Job : IExportSink
        {
            public readonly bool Full;
            public readonly IEnumerator<string> Owners;
            public readonly List<string> Deletes = new List<string>();
            public readonly MemoryStream Batch = new MemoryStream();
            readonly BinaryWriter writer;
            public Session S = null!;
            public int Parts, Objects, Skipped;
            int addedForOwner;
            public string? Problem;

            public Job(bool full, IEnumerable<string> owners, IEnumerable<string> deletes)
            {
                Full = full;
                Owners = owners.GetEnumerator();
                Deletes.AddRange(deletes);
                writer = new BinaryWriter(Batch);
            }

            public void StartOwner() => addedForOwner = 0;
            public bool OwnerAddedSomething => addedForOwner > 0;

            int IExportSink.Layer(string name, string? role) => S.Layer(name, role);
            int IExportSink.Material(string key, Func<MaterialEntry> make) => S.Material(key, make);

            void IExportSink.Add(MeshPart p)
            {
                if (p.TriangleCount == 0) return;
                Wire.Validate(p);
                if (Wire.RecordLength(p) > MaxRecord) { Problem = $"object {p.Id} is too large to send ({p.TriangleCount} triangles); it was skipped."; return; }
                Wire.WriteRecord(writer, p);
                addedForOwner++;
                Parts++;
            }
        }

        /// <summary>
        /// Does at most `budget` of work: starts a sync when one is due, exports objects, queues frames.
        /// Call it repeatedly from the CAD's idle time while WantsStep is true.
        /// </summary>
        public void Step(TimeSpan budget)
        {
            if (Stopped != null) return;
            if (sender.Error is LinkException err && !HandleError(err)) return;
            if (sender.QueuedBytes > MaxQueued) return;

            var clock = Stopwatch.StartNew();
            if (job == null && !StartJob()) return;
            var j = job!;
            while (clock.Elapsed < budget)
            {
                if (!j.Owners.MoveNext())
                {
                    Finish(j);
                    return;
                }
                string owner = j.Owners.Current;
                j.StartOwner();
                long before = j.Batch.Length;
                try
                {
                    source.Export(owner, j);
                }
                catch (Exception e)
                {
                    // A broken object must not stop the link: skip it and say so once per sync.
                    j.Batch.SetLength(before);
                    j.Batch.Position = before;
                    j.Skipped++;
                    j.Problem ??= $"object {owner} could not be exported ({e.Message}); it was skipped.";
                    continue;
                }
                if (j.OwnerAddedSomething) j.Objects++;
                else if (!j.Full) j.Deletes.Add(owner); // changed to "nothing": hidden, emptied or gone
                if (j.Batch.Length >= BatchBytes) Flush(j);
                if (sender.QueuedBytes > MaxQueued) break;
            }
            // Out of time: whatever is batched goes now, so Noor's progress follows ours.
            if (j.Batch.Length > 0) Flush(j);
        }

        bool StartJob()
        {
            bool full;
            List<string> owners, deletes;
            lock (gate)
            {
                full = needFull || session == null;
                if (!full && (dirty.Count == 0 && deleted.Count == 0 || DateTime.UtcNow - lastMark < Debounce)) return false;
                if (full)
                {
                    needFull = false;
                    dirty.Clear();
                    deleted.Clear();
                    owners = null!;
                    deletes = new List<string>();
                }
                else
                {
                    owners = dirty.ToList();
                    deletes = deleted.ToList();
                    dirty.Clear();
                    deleted.Clear();
                }
            }
            if (full)
            {
                owners = source.AllOwners().ToList();
                session = new Session();
            }
            var info = source.Info();
            job = new Job(full, owners, deletes) { S = session! };
            sender.Enqueue(session!.Begin(full, info));
            return true;
        }

        void Flush(Job j)
        {
            if (j.Batch.Length == 0) return;
            var seg = new ArraySegment<byte>(j.Batch.GetBuffer(), 0, (int)j.Batch.Length);
            sender.Enqueue(j.S.Objects(seg));
            j.Batch.SetLength(0);
            j.Batch.Position = 0;
        }

        void Finish(Job j)
        {
            Flush(j);
            for (int k = 0; k < j.Deletes.Count; k += DeleteChunk)
                sender.Enqueue(j.S.Delete(j.Deletes.Skip(k).Take(DeleteChunk)));
            sender.Enqueue(j.S.Commit());
            job = null;
            Syncs++;
            ObjectsSent += j.Objects;
            LastSync = DateTime.Now;
            if (j.Problem != null) Message?.Invoke(j.Problem + (j.Skipped > 1 ? $" ({j.Skipped} objects skipped)" : ""));
            if (j.Full) Message?.Invoke($"Sent {j.Objects} objects to Noor.");
        }

        /// <summary>Decides what a failure means. Returns true when the agent can go on (with a full sync).</summary>
        bool HandleError(LinkException e)
        {
            job = null;
            if (DateTime.UtcNow - lastError > TimeSpan.FromMinutes(2)) resyncs = 0;
            lastError = DateTime.UtcNow;
            if (e.NeedsFull && resyncs < 3)
            {
                resyncs++;
                lock (gate) needFull = true;
                sender.Reset();
                Message?.Invoke("Noor asked for the whole model again (" + e.Message + ").");
                return true;
            }
            Stopped = e;
            Message?.Invoke(e.Status switch
            {
                0 => "Noor is not reachable: " + e.Message,
                401 => "Noor refused the link code (it changes each time Noor starts its link). Connect again.",
                413 => "Noor refused the model: " + e.Message,
                _ => "Noor refused an update: " + e.Message,
            });
            return false;
        }

        /// <summary>Tells Noor this document is no longer linked (Noor keeps the last model). Waits up to 2 s.</summary>
        public void Bye()
        {
            if (session != null && Stopped == null && sender.Error == null)
            {
                sender.Enqueue(session.Bye());
                sender.Drain(TimeSpan.FromSeconds(2));
            }
            session = null;
            job = null;
        }

        public void Dispose() => Bye();
    }
}
