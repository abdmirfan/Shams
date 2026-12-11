// Noor live link: finding Noor and talking to it (docs/live-link.md sections 3 and 5).
// Shared by the Rhino and Revit plugins. No UI and no CAD API in here.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;

namespace Noor.Link
{
    /// <summary>Where Noor listens: always 127.0.0.1, a port and the session token.</summary>
    public sealed class Endpoint
    {
        public int Port { get; }
        public string Token { get; }

        public Endpoint(int port, string token)
        {
            if (port < 1024 || port > 65535) throw new ArgumentOutOfRangeException(nameof(port));
            if (!TokenOk(token)) throw new ArgumentException("the token is 32 hexadecimal characters", nameof(token));
            Port = port;
            Token = token;
        }

        /// <summary>Noor's Tauri identifier: its app data folder is %APPDATA%\com.abdmirfan.noor.</summary>
        public const string AppFolder = "com.abdmirfan.noor";

        /// <summary>The file Noor writes while its link is on (and removes when it stops).</summary>
        public static string DiscoveryFile =>
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), AppFolder, "live-link.json");

        static bool TokenOk(string t) => t != null && t.Length == 32 && Regex.IsMatch(t, "^[0-9a-f]{32}$");

        /// <summary>The link code shown in Noor: "noor-47960-0123456789abcdef0123456789abcdef".</summary>
        public static Endpoint? FromCode(string? code)
        {
            var m = Regex.Match((code ?? "").Trim().ToLowerInvariant(), "^noor-([0-9]{4,5})-([0-9a-f]{32})$");
            if (!m.Success || !int.TryParse(m.Groups[1].Value, out var port) || port < 1024 || port > 65535) return null;
            return new Endpoint(port, m.Groups[2].Value);
        }

        /// <summary>
        /// Reads the discovery file. Returns null (with the reason) when the file is missing, malformed,
        /// or written by a Noor that is no longer running.
        /// </summary>
        public static Endpoint? FromDiscovery(out string why, string? path = null)
        {
            path ??= DiscoveryFile;
            why = "";
            try
            {
                var fi = new FileInfo(path);
                if (!fi.Exists) { why = "Noor's live link is off (no " + path + ")."; return null; }
                if (fi.Length > 4096) { why = "The discovery file is too large."; return null; }
                using var doc = JsonDocument.Parse(File.ReadAllBytes(path));
                var r = doc.RootElement;
                if (r.GetProperty("app").GetString() != "Noor" || r.GetProperty("protocol").GetInt32() != Wire.Version)
                {
                    why = "The discovery file is from another program or protocol version.";
                    return null;
                }
                int port = r.GetProperty("port").GetInt32();
                string token = r.GetProperty("token").GetString() ?? "";
                if (r.TryGetProperty("pid", out var pid) && pid.TryGetInt32(out var p) && !Alive(p))
                {
                    why = "The discovery file is left over from a Noor that is no longer running.";
                    return null;
                }
                if (!TokenOk(token) || port < 1024 || port > 65535) { why = "The discovery file is malformed."; return null; }
                return new Endpoint(port, token);
            }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException || e is JsonException || e is KeyNotFoundException || e is InvalidOperationException || e is FormatException)
            {
                why = "Could not read the discovery file: " + e.Message;
                return null;
            }
        }

        static bool Alive(int pid)
        {
            try
            {
                using var p = Process.GetProcessById(pid);
                return !p.HasExited;
            }
            catch (ArgumentException) { return false; }
            catch (InvalidOperationException) { return false; }
            catch (System.ComponentModel.Win32Exception) { return true; } // exists, not ours to inspect
        }
    }

    /// <summary>A refusal from Noor (status 400/401/409/413...) or no answer at all (status 0).</summary>
    public sealed class LinkException : Exception
    {
        public int Status { get; }
        public string Code { get; }
        public LinkException(int status, string code, string message) : base(message) { Status = status; Code = code; }
        /// <summary>Noor lost track of this session (restarted, a frame was lost): send everything again.</summary>
        public bool NeedsFull => Status == 409 && Code != "taken";
        /// <summary>Noor is linked to another program, which is still active (docs/live-link.md section 5).</summary>
        public bool Taken => Status == 409 && Code == "taken";
        /// <summary>Noor refused what a frame contained (400 badFrame): resent once as a full sync, then the link stops.</summary>
        public bool BadFrame => Status == 400 && Code == "badFrame";
        public bool Offline => Status == 0;
        /// <summary>Worth trying again after a pause: no answer, or Noor busy with other requests (503).</summary>
        public bool Retryable => Status == 0 || Status == 503;
    }

    /// <summary>HTTP to Noor. Every call is synchronous; the Sender runs them off the CAD's main thread.</summary>
    public sealed class Connection : IDisposable
    {
        readonly HttpClient http;
        public Endpoint Endpoint { get; }

        public Connection(Endpoint ep)
        {
            Endpoint = ep;
            // No proxy (a system proxy must never see the token), no redirects, short connect timeout.
            var handler = new SocketsHttpHandler
            {
                UseProxy = false,
                AllowAutoRedirect = false,
                ConnectTimeout = TimeSpan.FromSeconds(3),
                PooledConnectionLifetime = TimeSpan.FromSeconds(1),
                MaxConnectionsPerServer = 1,
            };
            http = new HttpClient(handler)
            {
                BaseAddress = new Uri("http://127.0.0.1:" + ep.Port.ToString(System.Globalization.CultureInfo.InvariantCulture) + "/"),
                Timeout = TimeSpan.FromSeconds(120),
            };
            http.DefaultRequestHeaders.Add("X-Noor-Token", ep.Token);
            http.DefaultRequestHeaders.ExpectContinue = false;
        }

        /// <summary>GET /v1/hello: checks the port and the token. Returns Noor's answer.</summary>
        /// <remarks>Runs on the CAD's main thread when connecting, so it gives up after 5 s (not the 120 s of a frame).</remarks>
        public JsonElement Hello() => Send(new HttpRequestMessage(HttpMethod.Get, "v1/hello"), TimeSpan.FromSeconds(5));

        /// <summary>Pauses before each new try when Noor does not answer or is busy (about 10 s in all).</summary>
        public static TimeSpan[] RetryDelays = { TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(3), TimeSpan.FromSeconds(6) };

        /// <summary>
        /// Hello, tried again after a pause while Noor is busy (503). No answer at all fails at once:
        /// the user is connecting and should hear straight away that Noor's link is off.
        /// </summary>
        public JsonElement HelloWithRetry()
        {
            for (int k = 0; ; k++)
            {
                try { return Hello(); }
                catch (LinkException e) when (e.Status == 503 && k < RetryDelays.Length) { Thread.Sleep(RetryDelays[k]); }
            }
        }

        /// <summary>The program Noor is linked to now, from hello's linkedTo (null when none is active).</summary>
        public static (string App, string Document, string? Client)? LinkedTo(JsonElement hello)
        {
            if (!hello.TryGetProperty("linkedTo", out var l) || l.ValueKind != JsonValueKind.Object) return null;
            string Str(string k) => l.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
            string app = Str("app");
            if (app.Length == 0) app = Str("source");
            string? client = l.TryGetProperty("client", out var c) && c.ValueKind == JsonValueKind.String ? c.GetString() : null;
            return (app, Str("document"), client);
        }

        /// <summary>POST /v1/push with one frame.</summary>
        public JsonElement Push(byte[] frame)
        {
            var req = new HttpRequestMessage(HttpMethod.Post, "v1/push") { Content = new ByteArrayContent(frame) };
            req.Content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
            return Send(req);
        }

        JsonElement Send(HttpRequestMessage req, TimeSpan? limit = null)
        {
            try
            {
                using var cts = new CancellationTokenSource(limit ?? Timeout.InfiniteTimeSpan);
                using (req)
                using (var resp = http.Send(req, cts.Token))
                {
                    using var s = resp.Content.ReadAsStream();
                    var buf = new MemoryStream();
                    var chunk = new byte[8192];
                    int n;
                    while ((n = s.Read(chunk, 0, chunk.Length)) > 0)
                    {
                        buf.Write(chunk, 0, n);
                        if (buf.Length > 65536) throw new LinkException((int)resp.StatusCode, "http", "Noor's answer is too long.");
                    }
                    JsonElement body;
                    try { body = JsonDocument.Parse(buf.ToArray()).RootElement.Clone(); }
                    catch (JsonException) { throw new LinkException((int)resp.StatusCode, "http", "Noor's answer is not JSON (is another program on port " + Endpoint.Port + "?)"); }
                    if (resp.StatusCode != HttpStatusCode.OK)
                    {
                        string code = body.TryGetProperty("code", out var c) ? c.GetString() ?? "" : "";
                        string msg = body.TryGetProperty("message", out var m) ? m.GetString() ?? "" : resp.ReasonPhrase ?? "";
                        throw new LinkException((int)resp.StatusCode, code, msg);
                    }
                    return body;
                }
            }
            catch (HttpRequestException e) { throw new LinkException(0, "offline", "Noor is not answering on port " + Endpoint.Port + " (" + e.Message + ")."); }
            catch (System.Threading.Tasks.TaskCanceledException e) { throw new LinkException(0, "offline", "Noor did not answer in time (" + e.Message + ")."); }
            catch (IOException e) { throw new LinkException(0, "offline", "The connection to Noor broke (" + e.Message + ")."); }
        }

        public void Dispose() => http.Dispose();
    }

    /// <summary>
    /// Sends frames in order on its own thread, so the CAD's main thread never waits for the network.
    /// When Noor does not answer or is busy (503), the same frame is tried again after 1, 3 and 6 s.
    /// After a failure it drops everything until Reset (the agent then starts a full sync).
    /// </summary>
    public sealed class Sender : IDisposable
    {
        readonly Connection conn;
        readonly Queue<byte[]> queue = new Queue<byte[]>();
        readonly object gate = new object();
        readonly Thread thread;
        long queued;
        bool busy, stopping;
        LinkException? error;

        /// <summary>Frames sent and bytes sent since the start (for the status line).</summary>
        public long FramesSent, BytesSent;

        public Sender(Connection conn)
        {
            this.conn = conn;
            thread = new Thread(Run) { IsBackground = true, Name = "Noor link sender" };
            thread.Start();
        }

        /// <summary>Bytes waiting to be sent: the agent stops exporting while this is large.</summary>
        public long QueuedBytes { get { lock (gate) return queued; } }

        /// <summary>Nothing queued and nothing on the way.</summary>
        public bool Idle { get { lock (gate) return queue.Count == 0 && !busy; } }

        /// <summary>The failure that stopped sending, if any.</summary>
        public LinkException? Error { get { lock (gate) return error; } }

        public void Enqueue(byte[] frame)
        {
            lock (gate)
            {
                if (error != null || stopping) return;
                queue.Enqueue(frame);
                queued += frame.Length;
                Monitor.PulseAll(gate);
            }
        }

        /// <summary>Forgets the failure and anything still queued.</summary>
        public void Reset()
        {
            lock (gate)
            {
                error = null;
                foreach (var f in queue) queued -= f.Length; // not a frame on the way: Run counts it off
                queue.Clear();
            }
        }

        /// <summary>Waits until everything queued is sent (or failed), at most `timeout`.</summary>
        public bool Drain(TimeSpan timeout)
        {
            var end = DateTime.UtcNow + timeout;
            lock (gate)
            {
                while ((queue.Count > 0 || busy) && error == null)
                {
                    var left = end - DateTime.UtcNow;
                    if (left <= TimeSpan.Zero) return false;
                    Monitor.Wait(gate, left);
                }
                return error == null;
            }
        }

        void Run()
        {
            try
            {
                while (true)
                {
                    byte[] f;
                    lock (gate)
                    {
                        while (queue.Count == 0 && !stopping) Monitor.Wait(gate);
                        if (queue.Count == 0) return;
                        f = queue.Dequeue();
                        busy = true;
                    }
                    LinkException? fail = null;
                    for (int k = 0; ; k++)
                    {
                        try { conn.Push(f); fail = null; }
                        catch (LinkException e) { fail = e; }
                        catch (Exception e) { fail = new LinkException(0, "offline", e.Message); }
                        // No answer or Noor busy: try the same frame again after a pause (not when stopping).
                        if (fail == null || !fail.Retryable || k >= Connection.RetryDelays.Length) break;
                        var until = DateTime.UtcNow + Connection.RetryDelays[k];
                        lock (gate)
                        {
                            // Enqueue pulses too: wait out the whole pause unless stopping.
                            while (!stopping && DateTime.UtcNow < until) Monitor.Wait(gate, until - DateTime.UtcNow);
                            if (stopping) break;
                        }
                    }
                    lock (gate)
                    {
                        busy = false;
                        queued -= f.Length;
                        if (fail != null)
                        {
                            error ??= fail;
                            queue.Clear();
                            queued = 0;
                        }
                        else
                        {
                            FramesSent++;
                            BytesSent += f.Length;
                        }
                        Monitor.PulseAll(gate);
                        if (fail != null && stopping) return;
                    }
                }
            }
            finally
            {
                conn.Dispose();
            }
        }

        /// <summary>
        /// Stops taking frames and returns at once: the CAD's main thread never waits for the network
        /// here (review S8). The background thread sends what is already queued (the bye), then closes
        /// the connection itself.
        /// </summary>
        public void Dispose()
        {
            lock (gate)
            {
                stopping = true;
                // Frames of an update that will never be committed are dropped (re-review X4): what is
                // queued up to the last commit still goes, then only the bye.
                static FrameKind Kind(byte[] f) => f.Length >= 8 ? (FrameKind)BitConverter.ToUInt16(f, 6) : 0;
                var all = queue.ToList();
                int lastCommit = all.FindLastIndex(f => Kind(f) == FrameKind.Commit);
                var keep = all.Where((f, i) => i <= lastCommit || Kind(f) == FrameKind.Bye).ToList();
                queue.Clear();
                foreach (var f in keep) queue.Enqueue(f);
                // A frame on the way is still counted in `queued`; Run takes it off when it is done.
                queued -= all.Sum(f => (long)f.Length) - keep.Sum(f => (long)f.Length);
                Monitor.PulseAll(gate);
            }
        }
    }
}
