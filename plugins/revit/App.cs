// Noor live link for Revit 2027: the add-in application (ribbon tab "Noor"), its commands and
// the link that follows the model's changes. docs/live-link.md section 8.2 explains the choices.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Threading;
using Autodesk.Revit.Attributes;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Events;
using Autodesk.Revit.UI;
using Noor.Link;

namespace Noor.Link.Revit
{
    public sealed class App : IExternalApplication
    {
        internal static RevitLink? Link;
        internal static ExternalEvent? Pump;
        internal static PumpHandler? Handler;

        public Result OnStartup(UIControlledApplication app)
        {
            const string tab = "Noor";
            try { app.CreateRibbonTab(tab); } catch (Autodesk.Revit.Exceptions.ArgumentException) { /* already there */ }
            var panel = app.CreateRibbonPanel(tab, "Live link");
            string dll = Assembly.GetExecutingAssembly().Location;
            void Button(string name, string text, Type cmd, string tip)
            {
                if (panel.AddItem(new PushButtonData(name, text, dll, cmd.FullName)) is PushButton b) b.ToolTip = tip;
            }
            Button("NoorConnect", "Connect", typeof(ConnectCommand), "Link this model to Noor (Noor must be running with its live link started).");
            Button("NoorCode", "Link code", typeof(CodeCommand), "Link to Noor with the link code shown in Noor's Model panel.");
            Button("NoorSync", "Send all", typeof(SyncCommand), "Send the whole model to Noor again.");
            Button("NoorStatus", "Status", typeof(StatusCommand), "Show what the live link is doing.");
            Button("NoorDisconnect", "Disconnect", typeof(DisconnectCommand), "Stop the live link. Noor keeps the last model it received.");

            Handler = new PumpHandler();
            Pump = ExternalEvent.Create(Handler);
            app.ControlledApplication.DocumentChanged += OnDocumentChanged;
            app.ControlledApplication.DocumentClosing += OnDocumentClosing;
            return Result.Succeeded;
        }

        public Result OnShutdown(UIControlledApplication app)
        {
            app.ControlledApplication.DocumentChanged -= OnDocumentChanged;
            app.ControlledApplication.DocumentClosing -= OnDocumentClosing;
            Link?.Stop("Revit is closing.", quiet: true);
            Link = null;
            Pump?.Dispose();
            return Result.Succeeded;
        }

        static void OnDocumentChanged(object? sender, DocumentChangedEventArgs e) => Link?.OnChanged(e);

        static void OnDocumentClosing(object? sender, DocumentClosingEventArgs e)
        {
            if (Link != null && Link.Source.Document.Equals(e.Document))
            {
                Link.Stop("The model was closed.", quiet: true);
                Link = null;
            }
        }

        internal static Result Connect(UIApplication ui, Endpoint? ep, ref string message)
        {
            var doc = ui.ActiveUIDocument?.Document;
            if (doc == null || doc.IsFamilyDocument)
            {
                TaskDialog.Show("Noor", "Open a project (not a family) first.");
                return Result.Cancelled;
            }
            if (ep == null)
            {
                ep = Endpoint.FromDiscovery(out var why);
                if (ep == null)
                {
                    TaskDialog.Show("Noor", why + "\n\nIn Noor: Model panel > Live link > Start link. Or use Link code.");
                    return Result.Cancelled;
                }
            }
            Link?.Stop("Reconnecting.", quiet: true);
            Link = null;
            try
            {
                Link = RevitLink.Start(doc, ep, ui.Application.VersionNumber);
                return Result.Succeeded;
            }
            catch (LinkException ex)
            {
                TaskDialog.Show("Noor", ex.Status == 401
                    ? "Noor refused the link code. Copy the current code from Noor's Model panel and use Link code."
                    : "Could not reach Noor: " + ex.Message);
                return Result.Failed;
            }
        }
    }

    [Transaction(TransactionMode.ReadOnly)]
    public sealed class ConnectCommand : IExternalCommand
    {
        public Result Execute(ExternalCommandData data, ref string message, ElementSet elements) => App.Connect(data.Application, null, ref message);
    }

    [Transaction(TransactionMode.ReadOnly)]
    public sealed class CodeCommand : IExternalCommand
    {
        public Result Execute(ExternalCommandData data, ref string message, ElementSet elements)
        {
            var code = CodeWindow.Ask();
            if (code == null) return Result.Cancelled;
            var ep = Endpoint.FromCode(code);
            if (ep == null)
            {
                TaskDialog.Show("Noor", "That is not a Noor link code (it looks like noor-47960-0123456789abcdef0123456789abcdef).");
                return Result.Cancelled;
            }
            return App.Connect(data.Application, ep, ref message);
        }
    }

    [Transaction(TransactionMode.ReadOnly)]
    public sealed class SyncCommand : IExternalCommand
    {
        public Result Execute(ExternalCommandData data, ref string message, ElementSet elements)
        {
            if (App.Link == null) { TaskDialog.Show("Noor", "The live link is off. Use Connect first."); return Result.Cancelled; }
            App.Link.SyncAll();
            return Result.Succeeded;
        }
    }

    [Transaction(TransactionMode.ReadOnly)]
    public sealed class StatusCommand : IExternalCommand
    {
        public Result Execute(ExternalCommandData data, ref string message, ElementSet elements)
        {
            TaskDialog.Show("Noor", App.Link?.StatusLine() ?? "The live link is off.");
            return Result.Succeeded;
        }
    }

    [Transaction(TransactionMode.ReadOnly)]
    public sealed class DisconnectCommand : IExternalCommand
    {
        public Result Execute(ExternalCommandData data, ref string message, ElementSet elements)
        {
            App.Link?.Stop("Disconnected.", quiet: false);
            App.Link = null;
            return Result.Succeeded;
        }
    }

    /// <summary>Runs the agent's steps in a Revit API context (external events run when Revit is idle).</summary>
    internal sealed class PumpHandler : IExternalEventHandler
    {
        public void Execute(UIApplication app) => App.Link?.Step();
        public string GetName() => "Noor live link";
    }

    /// <summary>The link of one model: DocumentChanged in, LinkAgent steps through the external event.</summary>
    internal sealed class RevitLink
    {
        public readonly RevitSource Source;
        readonly Sender sender;
        readonly LinkAgent agent;
        readonly Timer timer;
        readonly List<string> messages = new List<string>();
        int raised;
        bool running;

        /// <summary>Time for one step of work in Revit's idle time (Revit stays responsive).</summary>
        static readonly TimeSpan Budget = TimeSpan.FromMilliseconds(40);

        RevitLink(Document doc, Connection conn, string version)
        {
            Source = new RevitSource(doc, "Revit " + version);
            sender = new Sender(conn);
            agent = new LinkAgent(Source, sender);
            agent.Message += m => { lock (messages) messages.Add(m); };
            timer = new Timer(_ => Tick(), null, 100, 100);
        }

        public static RevitLink Start(Document doc, Endpoint ep, string version)
        {
            var conn = new Connection(ep);
            try { conn.Hello(); }
            catch { conn.Dispose(); throw; }
            var link = new RevitLink(doc, conn, version) { running = true };
            return link;
        }

        public void SyncAll() => agent.MarkAll();

        public string StatusLine()
        {
            if (!running) return "The live link is off.";
            if (agent.Stopped != null) return "The live link stopped: " + agent.Stopped.Message;
            string when = agent.Syncs == 0 ? "nothing sent yet" : $"last update {agent.LastSync:HH:mm:ss}";
            string state = agent.Busy ? "sending" : agent.Pending ? "changes waiting" : "up to date";
            string log;
            lock (messages) log = messages.Count == 0 ? "" : "\n\n" + string.Join("\n", messages.Skip(Math.Max(0, messages.Count - 5)));
            return $"Linked to Noor: {state}.\n{agent.ObjectsSent} elements sent in {agent.Syncs} updates; {when}." + log;
        }

        public void Stop(string why, bool quiet)
        {
            if (!running) return;
            running = false;
            timer.Dispose();
            try { agent.Bye(); } catch { /* Noor may be gone already */ }
            sender.Dispose();
            if (!quiet) TaskDialog.Show("Noor", "The live link is off. " + why + " Noor keeps the last model it received.");
        }

        void Tick()
        {
            if (!running || !agent.WantsStep(DateTime.UtcNow)) return;
            if (Interlocked.Exchange(ref raised, 1) == 1) return;
            var r = App.Pump?.Raise();
            // Accepted or already pending: Execute will run. Anything else: try again on the next tick.
            if (r != ExternalEventRequest.Accepted && r != ExternalEventRequest.Pending) Interlocked.Exchange(ref raised, 0);
        }

        public void Step()
        {
            Interlocked.Exchange(ref raised, 0);
            if (!running) return;
            try { agent.Step(Budget); }
            catch (Exception e) { lock (messages) messages.Add(e.Message); }
            if (agent.Stopped != null)
            {
                var why = agent.Stopped.Message;
                Stop("The link stopped: " + why, quiet: false);
                if (App.Link == this) App.Link = null;
            }
        }

        /// <summary>
        /// Marks what a transaction touched. Only ids are read here (no geometry: Revit is still
        /// inside the change); the export happens later, in idle time.
        /// </summary>
        public void OnChanged(DocumentChangedEventArgs e)
        {
            if (!running || !Source.Document.Equals(e.GetDocument())) return;
            var doc = Source.Document;
            bool all = false;
            foreach (var id in e.GetAddedElementIds().Concat(e.GetModifiedElementIds()))
            {
                var el = doc.GetElement(id);
                if (el == null) continue;
                // A material, a type (wall thickness, family type), the project location or a
                // design option can change many elements at once: send everything again.
                if (el is Material || el is ProjectLocation || el is BasePoint || el is DesignOption || (el is ElementType t && TypeOfWanted(t))) { all = true; continue; }
                if (RevitSource.Wanted(el, out _)) agent.MarkChanged(el.UniqueId);
            }
            foreach (var id in e.GetDeletedElementIds())
            {
                var u = Source.UniqueIdOf(id);
                if (u != null) agent.MarkChanged(u); // the export finds nothing, so Noor deletes it
            }
            if (all) agent.MarkAll();
        }

        static bool TypeOfWanted(ElementType t) =>
            t.Category != null && RevitSource.Categories.ContainsKey((BuiltInCategory)t.Category.Id.Value);
    }
}
