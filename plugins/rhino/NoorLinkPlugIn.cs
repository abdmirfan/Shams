// Noor live link for Rhino 8: the plug-in, its one command (NoorLink) and the link that
// follows the document's changes. docs/live-link.md section 8.1 explains the choices.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using Noor.Link;
using Rhino;
using Rhino.Commands;
using Rhino.DocObjects;
using Rhino.DocObjects.Tables;
using Rhino.Input;
using Rhino.Input.Custom;
using Rhino.PlugIns;

[assembly: Guid("5b0f3f6e-8d0c-4f43-9d55-2f4f2d1e7a31")]
[assembly: PlugInDescription(DescriptionType.Organization, "Noor")]

namespace Noor.Link.Rhino
{
    public sealed class NoorLinkPlugIn : PlugIn
    {
        public static NoorLinkPlugIn? Instance { get; private set; }
        internal RhinoLink? Link;

        public NoorLinkPlugIn()
        {
            Instance = this;
            RhinoApp.Closing += (_, _) => Link?.Stop("Rhino is closing.");
        }
    }

    /// <summary>
    /// NoorLink: links the current document to Noor. Enter connects (or shows the status when linked);
    /// options: Connect, Code (paste the link code shown in Noor), Sync (send everything again),
    /// Status, Disconnect.
    /// </summary>
    public sealed class NoorLinkCommand : Command
    {
        public override string EnglishName => "NoorLink";

        protected override Result RunCommand(RhinoDoc doc, RunMode mode)
        {
            var plugin = NoorLinkPlugIn.Instance!;
            var link = plugin.Link;
            bool on = link != null && link.Running;
            var go = new GetOption();
            go.SetCommandPrompt(on ? "Noor link is on. Enter for status" : "Link this document to Noor. Enter to connect");
            go.AcceptNothing(true);
            int optConnect = go.AddOption("Connect");
            int optCode = go.AddOption("Code");
            int optSync = on ? go.AddOption("Sync") : -1;
            int optStatus = go.AddOption("Status");
            int optDisconnect = on ? go.AddOption("Disconnect") : -1;
            var res = go.Get();
            if (res == GetResult.Cancel) return Result.Cancel;
            int choice = res == GetResult.Option ? go.Option().Index : (on ? optStatus : optConnect);

            if (choice == optStatus)
            {
                RhinoApp.WriteLine(link?.StatusLine() ?? "Noor link is off.");
                return Result.Success;
            }
            if (choice == optSync && link != null)
            {
                link.SyncAll();
                RhinoApp.WriteLine("Noor link: sending the whole model again.");
                return Result.Success;
            }
            if (choice == optDisconnect && link != null)
            {
                link.Stop("Disconnected.");
                plugin.Link = null;
                return Result.Success;
            }

            Endpoint? ep;
            if (choice == optCode)
            {
                string code = "";
                if (RhinoGet.GetString("Link code from Noor (Model panel, Live link)", false, ref code) != Result.Success) return Result.Cancel;
                ep = Endpoint.FromCode(code);
                if (ep == null)
                {
                    RhinoApp.WriteLine("That is not a Noor link code (it looks like noor-47960-0123456789abcdef0123456789abcdef).");
                    return Result.Failure;
                }
            }
            else
            {
                ep = Endpoint.FromDiscovery(out var why);
                if (ep == null)
                {
                    RhinoApp.WriteLine(why + " In Noor: Model panel > Live link > Start link. Or use NoorLink Code with the link code.");
                    return Result.Failure;
                }
            }

            plugin.Link?.Stop("Reconnecting.");
            plugin.Link = null;
            try
            {
                // Noor may be following another program (Revit, another Rhino): ask before taking it over.
                bool Ask(string app, string document)
                {
                    bool take = false;
                    var r = RhinoGet.GetBool($"Noor is linked to {app} - {document}. Take the link over", false, "No", "Yes", ref take);
                    return r == Result.Success && take;
                }
                var started = RhinoLink.Start(doc, ep, Ask);
                if (started == null)
                {
                    RhinoApp.WriteLine("Noor link: not connected. Disconnect the other program first, or run NoorLink again and take the link over.");
                    return Result.Cancel;
                }
                plugin.Link = started;
                RhinoApp.WriteLine($"Noor link is on (port {ep.Port}). Sending {doc.Name ?? "the document"}...");
                return Result.Success;
            }
            catch (LinkException e)
            {
                RhinoApp.WriteLine(e.Status == 401
                    ? "Noor refused the link code. Copy the current code from Noor and use NoorLink Code."
                    : "Could not reach Noor: " + e.Message);
                return Result.Failure;
            }
        }
    }

    /// <summary>The link of one document: Rhino events in, LinkAgent steps on Rhino's main thread.</summary>
    internal sealed class RhinoLink
    {
        readonly uint docSerial;
        readonly RhinoSource source;
        readonly Sender sender;
        readonly LinkAgent agent;
        readonly Timer timer;
        int scheduled;
        bool running;
        string units;
        string info;

        /// <summary>Time for one step of work on the main thread (Rhino stays responsive).</summary>
        static readonly TimeSpan Budget = TimeSpan.FromMilliseconds(40);

        public bool Running => running;

        RhinoLink(RhinoDoc doc, Connection conn)
        {
            docSerial = doc.RuntimeSerialNumber;
            source = new RhinoSource(doc);
            sender = new Sender(conn);
            agent = new LinkAgent(source, sender);
            agent.Message += m => RhinoApp.WriteLine("Noor link: " + m);
            units = RhinoSource.UnitsKey(doc);
            info = InfoKey(source);
            timer = new Timer(_ => Tick(), null, 100, 100);
        }

        static string InfoKey(RhinoSource s)
        {
            var n = s.TrueNorth();
            return n == null ? "-" : string.Join(",", n.Select(v => v.ToString("R", System.Globalization.CultureInfo.InvariantCulture)));
        }

        /// <summary>
        /// Connects (hello, tried again while Noor is busy). When Noor follows another program, `ask`
        /// decides whether to take the link over; null when the user said no.
        /// </summary>
        public static RhinoLink? Start(RhinoDoc doc, Endpoint ep, Func<string, string, bool> ask)
        {
            var conn = new Connection(ep);
            bool take = false;
            try
            {
                var hello = conn.HelloWithRetry();
                if (Connection.LinkedTo(hello) is var (app, document, client) && client != LinkAgent.ProcessClient)
                {
                    if (!ask(app, document)) { conn.Dispose(); return null; }
                    take = true;
                }
            }
            catch { conn.Dispose(); throw; }
            var link = new RhinoLink(doc, conn);
            link.agent.TakeOver = take;
            link.Subscribe(true);
            link.running = true;
            return link;
        }

        public void SyncAll() => agent.MarkAll();

        public string StatusLine()
        {
            if (!running) return "Noor link is off.";
            if (agent.Stopped != null) return "Noor link stopped: " + agent.Stopped.Message;
            string when = agent.Syncs == 0 ? "nothing sent yet" : $"last update {agent.LastSync:HH:mm:ss}";
            string state = agent.Busy ? "sending" : agent.Pending ? "changes waiting" : "up to date";
            return $"Noor link is on: {state}; {agent.ObjectsSent} objects sent in {agent.Syncs} updates; {when}.";
        }

        public void Stop(string why)
        {
            if (!running) return;
            running = false;
            Subscribe(false);
            timer.Dispose();
            try { agent.Bye(); } catch { /* Noor may be gone already */ }
            sender.Dispose();
            RhinoApp.WriteLine("Noor link is off. " + why + " Noor keeps the last model it received.");
        }

        // ---- the main-thread pump ----

        void Tick()
        {
            if (!running) return;
            bool layers;
            lock (changedLayers) layers = changedLayers.Count > 0;
            if (!layers && !agent.WantsStep(DateTime.UtcNow)) return;
            if (Interlocked.Exchange(ref scheduled, 1) == 1) return;
            RhinoApp.InvokeOnUiThread(new Action(Pump));
        }

        void Pump()
        {
            Interlocked.Exchange(ref scheduled, 0);
            if (!running) return;
            // Never read the document half-way through a command (objects are being replaced).
            if (Command.InCommand()) return;
            try
            {
                MarkLayerObjects();
                agent.Step(Budget);
            }
            catch (Exception e)
            {
                RhinoApp.WriteLine("Noor link: " + e.Message);
            }
            if (agent.Stopped != null)
            {
                Stop("The link stopped.");
                if (NoorLinkPlugIn.Instance?.Link == this) NoorLinkPlugIn.Instance.Link = null;
            }
        }

        // ---- Rhino events ----

        bool Mine(RhinoDoc? d) => d != null && d.RuntimeSerialNumber == docSerial;

        void Subscribe(bool on)
        {
            if (on)
            {
                RhinoDoc.AddRhinoObject += OnObject;
                RhinoDoc.DeleteRhinoObject += OnObject;
                RhinoDoc.UndeleteRhinoObject += OnObject;
                RhinoDoc.ReplaceRhinoObject += OnReplace;
                RhinoDoc.ModifyObjectAttributes += OnAttributes;
                RhinoDoc.LayerTableEvent += OnLayer;
                RhinoDoc.MaterialTableEvent += OnMaterial;
                RhinoDoc.RenderMaterialsTableEvent += OnRenderMaterials;
                RhinoDoc.InstanceDefinitionTableEvent += OnBlock;
                RhinoDoc.DocumentPropertiesChanged += OnProperties;
                RhinoDoc.CloseDocument += OnClose;
            }
            else
            {
                RhinoDoc.AddRhinoObject -= OnObject;
                RhinoDoc.DeleteRhinoObject -= OnObject;
                RhinoDoc.UndeleteRhinoObject -= OnObject;
                RhinoDoc.ReplaceRhinoObject -= OnReplace;
                RhinoDoc.ModifyObjectAttributes -= OnAttributes;
                RhinoDoc.LayerTableEvent -= OnLayer;
                RhinoDoc.MaterialTableEvent -= OnMaterial;
                RhinoDoc.RenderMaterialsTableEvent -= OnRenderMaterials;
                RhinoDoc.InstanceDefinitionTableEvent -= OnBlock;
                RhinoDoc.DocumentPropertiesChanged -= OnProperties;
                RhinoDoc.CloseDocument -= OnClose;
            }
        }

        // Every object event only marks the object: the export looks at the document as it is
        // then, so the order of Rhino's delete/add pairs (replace, undo, redo) does not matter.
        void OnObject(object? s, RhinoObjectEventArgs e)
        {
            if (Mine(e.TheObject?.Document)) agent.MarkChanged(e.ObjectId.ToString());
        }

        void OnReplace(object? s, RhinoReplaceObjectEventArgs e)
        {
            if (Mine(e.Document)) agent.MarkChanged(e.ObjectId.ToString());
        }

        void OnAttributes(object? s, RhinoModifyObjectAttributesEventArgs e)
        {
            if (Mine(e.Document) && e.RhinoObject != null) agent.MarkChanged(e.RhinoObject.Id.ToString());
        }

        void OnLayer(object? s, LayerTableEventArgs e)
        {
            if (!Mine(e.Document)) return;
            if (e.EventType == LayerTableEventType.Current || e.EventType == LayerTableEventType.Sorted || e.EventType == LayerTableEventType.Added) return;
            // Only what Noor shows: visibility, name or place in the tree, colour, render material.
            // Expanding, locking or a print colour changes nothing there.
            if (e.EventType == LayerTableEventType.Modified && e.OldState is Layer o && e.NewState is Layer n
                && o.IsVisible == n.IsVisible && o.Name == n.Name && o.ParentLayerId == n.ParentLayerId
                && o.Color == n.Color && o.RenderMaterialIndex == n.RenderMaterialIndex) return;
            // Only noted here; the objects are found in the next step, with one walk for every
            // layer changed meanwhile ("One layer on" changes dozens of layers at once).
            lock (changedLayers) changedLayers.Add(e.LayerIndex);
        }

        /// <summary>Layers changed since the last step: their objects are marked with one walk over the document.</summary>
        readonly HashSet<int> changedLayers = new HashSet<int>();

        void MarkLayerObjects()
        {
            List<int> layers;
            lock (changedLayers)
            {
                if (changedLayers.Count == 0) return;
                layers = changedLayers.ToList();
                changedLayers.Clear();
            }
            foreach (var id in source.OwnersOnLayerTrees(layers)) agent.MarkChanged(id);
        }

        // An edited material only redefines its table entry (no geometry is sent); a deleted one
        // changes what its objects show, so everything is sent again. Debounced, so a colour drag
        // in the material editor makes one update when it settles.
        void OnMaterial(object? s, MaterialTableEventArgs e)
        {
            if (!Mine(e.Document)) return;
            if (e.EventType == MaterialTableEventType.Modified) agent.MarkMaterials();
            else if (e.EventType == MaterialTableEventType.Deleted || e.EventType == MaterialTableEventType.Undeleted) agent.MarkAll();
            // Added: nothing uses it yet; an assignment comes as an object or layer event.
        }

        void OnRenderMaterials(object? s, RhinoDoc.RenderContentTableEventArgs e)
        {
            if (!Mine(e.Document)) return;
            // Assignments come as object or layer events; a table loaded or cleared touches everything.
            if (e.EventType == RhinoDoc.RenderContentTableEventType.MaterialAssignmentChanged) return;
            agent.MarkAll();
        }

        void OnBlock(object? s, InstanceDefinitionTableEventArgs e)
        {
            if (!Mine(e.Document)) return;
            foreach (var id in source.OwnersUsingDefinition(e.InstanceDefinitionIndex)) agent.MarkChanged(id);
        }

        void OnProperties(object? s, DocumentEventArgs e)
        {
            if (!Mine(e.Document)) return;
            // New units scale every object: send it all. A new north is only the document's details.
            string u = RhinoSource.UnitsKey(e.Document);
            string i = InfoKey(source);
            if (u != units)
            {
                units = u;
                agent.MarkAll();
            }
            if (i != info)
            {
                info = i;
                agent.MarkInfo();
            }
        }

        void OnClose(object? s, DocumentEventArgs e)
        {
            if (!Mine(e.Document)) return;
            Stop("The document was closed.");
            if (NoorLinkPlugIn.Instance?.Link == this) NoorLinkPlugIn.Instance.Link = null;
        }
    }
}
