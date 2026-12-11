# Live link with Rhino 8 and Revit 2027

Architects keep modelling in Rhino 8 or Revit 2027; Noor updates its model by
itself (geometry, layer or category names, materials and glass) without
exporting files. Status: built on branch `feature/live-links`; the Rhino
plug-in compiles against RhinoCommon 8 here, the Revit add-in is type-checked
against stand-ins of the Revit API only and must be built on a machine with
Revit 2027 (section 12).

Contents: 1 Overview · 2 Pieces and files · 3 Security · 4 Wire format ·
5 HTTP API, sessions and transactions · 6 What is sent: data model, units,
axes · 7 Incremental updates · 8 The plugins (8.1 Rhino, 8.2 Revit) ·
9 Large models · 10 Failure modes · 11 Saving · 12 Installing and loading ·
13 Test plan · 14 Hooks for the import rewrite · 15 Later · 16 Licences

## 1. Overview

```
 Rhino 8 / Revit 2027                        Noor (desktop app)
 ┌───────────────────────────┐   HTTP on     ┌───────────────────────────┐   Tauri    ┌────────────────────┐
 │ events → LinkAgent        │   127.0.0.1   │ link server (Rust thread) │  commands  │ page: LinkController│
 │ (debounce, time slices on │ ────────────▶ │ checks, sessions,         │ ─────────▶ │ .noorlink snapshot  │
 │  the CAD's main thread)   │  POST frames  │ transactions, records     │  8 MB      │ → normal import     │
 │ Sender thread (network)   │               │ kept as received          │  pieces    │   (worker, BVH...)  │
 └───────────────────────────┘               └───────────────────────────┘            └────────────────────┘
```

- The user clicks **Start live link** in Noor's Model panel. Noor opens a
  port on 127.0.0.1, makes a random token and writes both to a discovery
  file in its app data folder.
- In Rhino the user runs `NoorLink`; in Revit, **Noor > Connect**. The plugin
  reads the discovery file (or a pasted link code), sends the whole model
  once, then only what changed.
- Every committed change is a new *revision*. The page fetches it as one
  `.noorlink` file and imports it through the ordinary pipeline
  (`importStaged` → worker → `prepareLayers` → `buildModel`), so analysis,
  roles (analysis/context/glass), materials, groups and saving work exactly
  as for a dropped file. Settings the user made on the linked model are
  carried to the new revision by object id (section 7).

## 2. Pieces and files

| Part | Files |
| --- | --- |
| Link server (Rust) | `src-tauri/src/link/{protocol,model,http,server,mod}.rs`; commands `link_start`, `link_stop`, `link_status`, `link_snapshot_open/read/close`; event `link-status` |
| Page side (TS) | `src/link/{client,controller,carry,format,ui}.ts`; `.noorlink` reader in the import worker (`src/import/parse.ts`) |
| UI strings | `link` block in `src/i18n/en.ts` and `ar.ts` |
| Shared plugin code (C#) | `plugins/shared/{Wire,Client,Agent}.cs` |
| Rhino 8 plug-in | `plugins/rhino` (`NoorLink.Rhino.rhp`, command `NoorLink`) |
| Revit 2027 add-in | `plugins/revit` (`NoorLink.Revit.dll`, manifest `NoorLink.addin`) |
| Tests | `cargo test -p shams link`, `test/link.test.ts`, `plugins/tests` (+ `src-tauri/examples/link_echo.rs`) |
| Shared fixture | `test/fixtures/link/house.noorlink` (checked byte for byte by Rust, TS and C#) |

## 3. Security

The link accepts geometry from programs on the same computer and nothing
else. It is off until the user starts it and closes with the window.

- **Loopback only.** The listener binds `127.0.0.1` (never `0.0.0.0`), first
  free port of 47960–47969. Other machines cannot connect.
- **Token.** 128 random bits (`getrandom`, hex, 32 characters), new at every
  start, compared in constant time. Sent as `X-Noor-Token` on every request.
  A wrong or missing token gets 401 before the body is read.
- **No web pages.** A browser page could aim requests at 127.0.0.1, so every
  request must have `Host: 127.0.0.1:<port>` or `localhost:<port>` (DNS
  rebinding sends the attacker's host name) and **no** `Origin` header
  (browsers add one to cross-site requests). Both are checked before the body
  is read. The token is never in a URL. The server sends no CORS headers.
- **Discovery.** `live-link.json` in Noor's app data folder
  (`%APPDATA%\com.abdmirfan.noor\` on Windows) holds `{app, protocol, port,
  token, pid}`. It is created for this user only before the token is
  written: on Windows with a protected DACL that grants full access to the
  file's owner and SYSTEM and nothing else (`D:P(A;;FA;;;OW)(A;;FA;;;SY)`,
  through `windows-sys`), so the folder's inherited permissions do not apply
  even where the app data folder is a junction to another drive (as on the
  laptop: `D:\Shams\appdata`, whose folders inherit *Authenticated Users:
  Modify*); elsewhere with mode 0600. It is written to a new temporary file
  and renamed into place. The temporary file is created so nobody else can
  open it before its permissions are set (Windows: no sharing, and the DACL
  is set through that handle; Unix: created with mode 0600). The page's file-system scope denies
  `live-link.json`, so page code can neither read nor rewrite it. If the
  file cannot be written, the panel says so and the link code still works.
  The file is removed when the link
  stops. A plugin ignores a file whose `pid` is no longer running. The link
  code shown in Noor (`noor-<port>-<token>`) is the same information for
  pasting by hand.
- **Strict limits.** Request head 16 KB / 48 headers, no repeated
  `Host`/`Content-Length`/`Authorization`/`Origin`/`X-Noor-Token`/
  `Transfer-Encoding`/`Expect` headers, `Content-Length` required (no
  chunked bodies), body at most 256 MB (refused with 413 before reading),
  JSON part at most 4 MB, one request per connection. The whole request
  head must arrive within 5 s of the connection (a head sent a byte at a
  time is cut off). Connections that have not shown the token are limited
  to 8; when a ninth arrives the oldest of them is closed, so they can never
  keep a plugin out. Requests that passed the token check have their own 4
  slots (503 `busy` beyond, which the plugins retry). 30 s read and write
  timeouts on the body. Records are checked completely
  (counts against length, indices in range, finite coordinates, table
  indices known, ids and names bounded and free of control characters)
  before anything is kept; a model above 1.5 GB (Noor's import limit) is
  refused.
- **No paths, no code.** Nothing from the network or the page names a file:
  the server writes only its own discovery file, at a path it computes; the
  page reads snapshots by an opaque numeric id. The plugin's document name is
  only a label (the snapshot file name is sanitised).
- **Minimal capabilities.** No Tauri capability was added: the six commands
  are app commands like the existing ones (all `async`, so none runs on the
  main thread); no HTTP, shell or file-system permission was widened (the
  file-system scope only gained the deny entry above). The page never talks
  to the port itself.
- **Plugins** send to `127.0.0.1` only, with the system proxy turned off (a
  proxy must never see the token), no redirects, and read at most 64 KB of
  answer.

## 4. Wire format

Little endian; every field 4-byte aligned. Authoritative description and
checks: `src-tauri/src/link/protocol.rs`; C# writer: `plugins/shared/Wire.cs`.

**Frame** (body of one `POST /v1/push`):

```
0   "NLNK"        magic
4   u16 version   1
6   u16 kind      1 begin, 2 objects, 3 delete, 4 commit, 5 bye
8   u32 jsonLength
12  JSON (UTF-8), zero-padded to a multiple of 4
..  payload       object records (objects frames only), back to back
```

**Frame JSON** (camelCase): `session` (8–64 of `A-Z a-z 0-9 - _`), `seq`,
and as needed `full`, `source` (`rhino` | `revit`), `app`, `document`,
`units` (`mm` | `cm` | `m` | `in` | `ft`, the document's display unit; the
geometry is always metres), `trueNorth` ([x, y] in model axes), `layers`
([{i, name, role?}], role `analysis` | `context`), `materials` ([{i, name,
color: [r, g, b], opacity, glass?}]), `ids` (delete frames: owner ids).
`full`, `source` and `document` are allowed only in begin frames. Table
entries may come in any frame of a transaction before or with the records
that use them; a delta may add or redefine entries, never remove them.

**Object record** (the same bytes go into the `.noorlink` snapshot):

```
u32 recordLength            whole record, this field included
u32 layer                   index into the layer table
u32 idLength, id            UTF-8, padded to 4: "owner" or "owner#k"
u32 nameLength, name        UTF-8, padded to 4
f64 origin x, y, z          metres, Noor axes
u32 vertexCount, triangleCount, groupCount
groupCount × (u32 material, u32 triangles)   consecutive runs
f32 × 3 × vertexCount       positions relative to origin, metres
u32 × 3 × triangleCount     indices, counter-clockwise seen from outside
```

The origin is the centre of the object's bounding box, in double precision,
and the positions are relative to it: a georeferenced model (UTM metres)
keeps millimetres in 32-bit floats. Ids: `owner` is the source object's id
(Rhino object GUID, Revit `UniqueId`); `owner#k` are pieces of one owner. Ids
are at most 200 bytes with at most one `#`, not first. Both plugins send
one record per source object (a Rhino block instance is one record with all
its pieces); `owner#k` is allowed for plugins that split an object. A record
has at least 3 vertices, 1 triangle and 1 to 4,096 material runs; the
plugins sort each object's triangles by material (`PartBuilder.Build`, a
stable counting sort), so the run count is the number of distinct materials
in the object. Before a record is sent, its name is cleaned (control
characters dropped, cut to 400 UTF-8 bytes on a character boundary: names
are only labels) and the rest is checked against Noor's rules
(`Wire.Validate`): the id, the vertex, triangle and run counts, indices,
finite coordinates within 10⁷ m of the origin, and an origin within 10⁹ m
(a stray object, common after a DWG import). An object that fails is
skipped and named in the plugin's message, and the other objects in the
same frame go through. What a plugin cannot check by itself (a table index
Noor does not have: a plugin bug) is refused by Noor, which refuses the
whole frame. A refusal from Noor names the object too
(`object <id>: ...`).

**Snapshot** (`.noorlink`, what the page imports and a project saves):
`"NOORLINK"`, u32 version, u32 jsonLength, JSON header `{format, version,
source, app, document, units, trueNorth, layers, materials, objects,
triangles}` padded to 4, then the records sorted by id (`objects` counts
records, not owners). The bytes depend
only on the model, not on the order of updates: the shared fixture is the
same whether built by the Rust tests or sent by the C# client through the
real server.

## 5. HTTP API, sessions and transactions

| Request | Answer |
| --- | --- |
| `GET /v1/hello` | `{ok, app: "Noor", version, protocol, epoch, session, seq, revision, maxBody, linkedTo}`; `linkedTo` is `{source, app, document, client}` of the program Noor follows while it is active, else null |
| `POST /v1/push` (one frame) | `{ok, revision, seq, changed}`, or `{ok: false, code, message}` with 400 (`badFrame`, `version`), 401 (token), 409 (`resync`: send a full sync; `taken`: another program holds the link), 411/413 (length, `tooBig`), 503 (`busy`) |

- A **session** starts with `begin {full: true, seq: 0}` and a new session
  id. The full begin names the plugin instance (`client`, a random id per
  plugin process). Each later frame has `seq` + 1.
- **One program at a time.** While a session is open and was active in the
  last 30 s (a transaction open, or a frame accepted), a full begin from
  another `client` is refused with 409 `taken` ("Noor is linked to Revit
  2027 – Tower.rvt; disconnect it there first, or take the link over"),
  and nothing changes. The same client may always start again (its own
  resync). A plugin takes the link over only when the user said so: it
  sends `takeOver: true`. When a plugin connects it reads `linkedTo` from
  hello and, if another program holds the link, asks first. The program
  that lost the link gets 409 on its next frame, then `taken` on its full
  sync, and stops with that message: the two never take the link back and
  forth. Noor remembers the program it replaced: its frames and its full
  syncs without `takeOver` are refused with `taken` however long the new
  program stays idle (it never takes the link back without asking); the
  record is cleared when the current program says bye. Frames of a session
  that is not the current one are refused without touching the current
  session, and a refusal is shown in Noor's panel only when it concerns the
  program Noor follows.
- **Epoch.** Every start of the link has its own `epoch` (in hello and in
  the status the page reads). Revisions count from 1 again with each epoch,
  so the page treats a new epoch as "nothing of this run is on screen yet". A **transaction** is `begin`, any number of `objects` and
  `delete` frames, then `commit`.
- `objects`: the first record of an owner in a transaction replaces all old
  records of that owner (so an object that lost pieces loses them in Noor);
  `delete`: owner ids (all their pieces go). A full transaction replaces the
  whole model.
- `commit` applies the transaction in one step after checking everything
  (size limit included): Noor's model is never half-updated. Revision + 1;
  the page is told. A transaction that changes nothing (every record
  byte-identical to the one kept, no table entry or document detail
  changed) is applied without a new revision (`changed: false`), so the page
  does not import the same model again.
- Any refusal, a gap in `seq`, an unknown session or a transaction left open
  over 5 minutes drops the open transaction and marks the session as needing
  a full sync (409 to every later frame until a full begin). The model stays
  as it was.
- `bye` ends the session; Noor keeps the model and shows "disconnected".

## 6. What is sent: data model, units, axes

Noor's own axes are Z up, x east, y north (`src/solar/time.ts`). Both
plugins send triangles in **metres** in the CAD's own model axes, which are
also Z up:

| | Rhino 8 | Revit 2027 |
| --- | --- | --- |
| Object | each visible Brep, extrusion, mesh, SubD, surface, block instance | each element of the categories below, primary design option |
| Geometry | Rhino's render meshes (as in Shaded view; meshed with the document's render mesh settings if none yet); blocks: every piece, nested blocks too, placed by their transforms | `get_Geometry` at Fine detail: solids triangulated face by face, family geometry by `GetInstanceGeometry`, meshes (toposurfaces) as they are |
| Units | `RhinoMath.UnitScale(model units → metres)` | internal feet × 0.3048 |
| Coordinates | world coordinates | internal coordinates (project north up) |
| Layer | layer full path (`Building::Walls`); a block's pieces go on the instance's layer | category name (`Walls`, `Windows`...), with a role: building categories `analysis`, site categories `context` |
| Material | object's resolved material (by layer / object / parent): render-material name, diffuse colour, opacity = 1 − transparency; no material: the display colour ("Colour #RRGGBB") | each face's material (else the category's): name, colour, opacity = 1 − transparency/100, and an explicit glass flag (below) |
| Glass | left to Noor's rule (`src/import/glass.ts`: opacity < 0.9 or a glass name) | windows, doors, curtain panels: faces with a glass-like material; a window with none is glass as a whole, a curtain panel only if its type name says glazed; flag sent for every material so the category name "Windows" does not make frames glass |
| True north | `EarthAnchorPoint.ModelNorth`, sent when the document has a location or a north other than +Y | the active project location's transform applied to the shared +Y (section 8.2) |
| Winding | Rhino's face orientation (outward for closed objects); mirrored blocks wound back | every triangle checked against the face's outward normal and turned when needed |

Revit categories: Walls, Roofs, Floors, Ceilings, Windows, Doors, Curtain
Panels, Curtain Wall Mullions, Columns, Structural Columns, Structural
Framing, Stairs, Railings, Generic Models, Mass, Roof Soffits, Fascias,
Gutters, Wall Sweeps (Cornices), Slab Edges (analysis); Topography,
Toposolid, Building Pads, Site, Planting, Entourage, Parking (context).

Noor turns `trueNorth` into its north angle (`northAngle(v) = atan2(−vx, vy)`
in degrees, counter-clockwise from model +Y) and offers it in the Model panel
("Use it for Noor's north angle"); it never changes the north angle by
itself. The page places the model like any Z-up import: metres, the bounding
box centred, base at z = 0.

## 7. Incremental updates

**Plugin** (`plugins/shared/Agent.cs`, `LinkAgent`): CAD events only *mark*
object ids (added, changed, deleted, attribute or layer changes). After
600 ms without new marks the agent opens a delta transaction and exports the
marked objects as the document is *then*; an object that exports nothing
(deleted, hidden, layer off, no surfaces) is deleted in Noor. The export
runs on the CAD's main thread (the CAD APIs require it) in slices of 40 ms
of idle time, so the CAD stays responsive; frames go to a sender thread, so
the network never blocks the CAD. Records are batched into frames of about
8 MB; exporting pauses while more than 96 MB waits to be sent. Changes that
touch everything (units, location/north, materials, Revit types and design
options) are narrowed as far as the CAD's events allow (section 8): an
edited material only redefines its table entry (a delta with no records,
since records refer to materials by index); a change of true north only
restates the document's details; a changed Revit type marks the elements of
that type; units and a deleted material still mean a full sync. The agent
keeps a hash (SHA-256, first 128 bits) of the record bytes it last sent for
each object: a marked object whose bytes come out the same (a name, a
parameter or user text changed) is not sent again, and a delta in which
nothing is left to send sends no frame at all (the begin frame goes with
the first frame that has something in it). After a 409 `resync` the agent
starts a full sync with a new session (up to 3 times in 2 minutes, then it
stops and says why). After a 400 `badFrame` it sends the whole model once
more; refused again within 10 minutes, it stops and says which object
Noor refused. On 409 `taken` it stops with Noor's message. When Noor does
not answer or answers 503, the same frame is tried again after 1, 3 and
6 s before the agent treats it as an error. Disconnecting or closing the
document queues a `bye` and waits for it at most 200 ms; the sender's
thread sends it and closes the connection itself, so the CAD never waits
for the network. Frames of an update left unfinished are dropped then;
what was queued up to the last commit still goes. `hello`, which runs on
the CAD's main thread when connecting, gives up after 5 s.

**Server**: transactions as in section 5. Records are kept as the bytes
received (one shared buffer per frame, no copies); when most records of a
buffer were replaced, the live ones are copied out so the old buffer can be
freed.

**Page** (`src/link/controller.ts`): on `link-status` with a new revision it
waits 300 ms (a burst of commits becomes one load), then reads the snapshot
in 8 MB pieces and imports it with the normal progress card (Cancel works;
cancelling pauses following until "Update now"). One load at a time; newer
revisions that arrive meanwhile make one more load. The linked model is
followed while it is the model on screen (or nothing is open); if the user
opened another model or a project, the panel offers "Load linked model".
The model on screen is never replaced while an analysis runs (sun hours,
radiation, an analysis panel): the update waits, the panel says why, and
"Update now" is offered once the analysis is done (a run that starts while
an update is being read keeps its model; the update waits). Updates also
wait for "Update now" when "Update automatically" is off (kept in the
browser's storage) or the linked model has more than 1,000,000 triangles
(each update is a full import, section 9); the first load with nothing open
is never held. A new link epoch (Stop then Start) resets what the page
counts as shown, and clears a pause or hold from the earlier run; the model
on screen stays and keeps its settings. Settings and the view are carried
when the model on screen is the one the link loaded from the same program
(not by file name, so Save As in the CAD program keeps them).
Settings made on the linked model survive each update
(`src/link/carry.ts`): layer roles and materials by layer name; clicked
roles, glass marks, clicked materials and "one building" groups by object id
(on layers Noor split into pieces without ids, only when the piece count did
not change); the camera moves with the model so the view stays where it was.

## 8. The plugins

### 8.1 Rhino 8 (`plugins/rhino`)

- One command, `NoorLink`: Enter connects (discovery file) or shows the
  status; options `Connect`, `Code` (paste the link code), `Sync` (send
  everything again), `Status`, `Disconnect`.
- Events: add, delete, undelete, replace, attribute changes → that object;
  layer changes → only when visibility, name, parent, colour or render
  material changed (`OldState` against `NewState`; expanding, locking or a
  print colour is ignored) → objects on the layer and its sublayers, and
  block instances whose definition (nested included) has a piece on one of
  those layers (the event only notes the layer; the objects are found in
  the next step, with one walk for every layer changed meanwhile, so "One
  layer on" over 50 layers is one walk, not 50); block definition edits → instances that use it, nested too;
  a material edit → its table entry only; a deleted material, a render
  material table loaded or cleared, a unit change → full sync; a location
  (north) change → the document's details only; closing the document → bye.
- Connecting: when Noor already follows another program, `NoorLink` asks
  "Noor is linked to Revit 2027 - Tower.rvt. Take the link over" (No/Yes).
- Units: model units scaled to metres, custom units included
  (`GetCustomUnitSystem`). Work is pumped by a 100 ms timer through
  `RhinoApp.InvokeOnUiThread` and skipped while a command is running
  (objects may be half-replaced then).
- Every event only marks the id and the export reads the document later, so
  Rhino's replace = delete + add pairs, undo and redo all end in the right
  state.
- Compiled against RhinoCommon 8.0.23304.9001 (NuGet, compile-only, not
  copied), target `net7.0`, which Rhino 8 loads on its .NET 7 and .NET 8
  runtimes. Not supported: Rhino 8 set to run on .NET Framework
  (`SetDotNetRuntime`), Rhino 9 (not installed on the laptop), Rhino for Mac
  (untested).
- Known limits: `Hide`/`Show` of single objects is expected to raise an
  attributes event (to check on the laptop, test plan step 2); if it does
  not, the object follows with its next change or with `NoorLink Sync`.
  Per-face materials of a Brep use the
  object's material. Worksession reference models are sent like the
  document's own objects. Clipping planes and display modes are ignored.
- Grasshopper: left for later. A component would send its preview geometry
  (not baked) and needs its own stable object ids and solution-end events;
  the shared C# code already covers the rest.

### 8.2 Revit 2027 (`plugins/revit`)

- Ribbon tab **Noor**, panel **Live link**: Connect, Link code, Send all,
  Status, Disconnect.
- `DocumentChanged` marks added and modified elements of the wanted
  categories and deleted ids (their `UniqueId` is remembered from the export,
  since the element is gone). A changed material redefines its table entry
  (a full sync only when it now looks like glass where it did not, or the
  other way round, since which window faces are glass depends on it); a
  changed type of a wanted category marks the elements of that type (a
  collector on the type's category filtered on `GetTypeId`, run in the next
  step, not inside `DocumentChanged`); the project location or a base point
  restates true north; a design option change is a full sync.
- Connecting: when Noor already follows another program, Connect asks
  (Yes/No) before taking the link over. Status keeps the last 20 messages.
- A full sync lists element ids at once (`ToElementIds`, fast) and looks at
  each element only when the export reaches it. Geometry is read later, in an `ExternalEvent` raised by a
  100 ms timer while there is work (never inside `DocumentChanged`).
  Closing the model ends the link.
- Geometry: `Options { DetailLevel = Fine }`, no view (model geometry, so
  elements hidden in a view are still sent; secondary design options are
  not). Solids: `Face.Triangulate()` per face with the face's material;
  `GeometryInstance.GetInstanceGeometry()` (already in project coordinates,
  nested families included); meshes as they are.
- **True north, to check once on the laptop.** The plugin sends
  `ActiveProjectLocation.GetTotalTransform().OfVector(XYZ.BasisY)`: the
  total transform takes shared coordinates (whose +Y is true north) to
  internal ones (the independent review read the API the same way and
  expects −30.00° in the check below). Check once on a project: in a site plan rotate true north
  (Manage > Location > Rotate True North) by 30° so that true north points
  30° to the **right** (clockwise) of project north (up on the screen in
  Project North views); Noor must then report "True north in Revit 2027:
  -30.00°" (its convention: counter-clockwise from model +Y, between −180
  and 180, `northAngle`). If it reports 30.00°, the sign is reversed: use
  `.Inverse.OfVector` in `RevitSource.TrueNorth` and note it here. (In Revit
  the same setting is the Project Base Point's "Angle to True North", 30°
  East.)
- Built for `net10.0-windows` against `RevitAPI.dll` and `RevitAPIUI.dll`
  from the Revit folder (`-p:RevitApiPath=...`, default `D:\Revit 2027`);
  the DLLs are referenced, never copied (`Private=false`) and never
  committed. In this repository's CI container the add-in was only compiled
  against hand-written stand-ins of the API members it uses, to catch C#
  errors. The review confirmed the names that were in doubt:
  `DistributionOfNormals.AtEachPoint/OnEachFacet/OnePerFace`,
  `MeshTriangle.get_Index` (returns `uint`), `BuiltInCategory.OST_Toposolid`,
  the `UnitTypeId` names, and that Revit 2027 runs on .NET 10. Still to
  confirm on the laptop: `TaskDialog.Show(title, text, TaskDialogCommonButtons)`
  and `new ElementId(long)` (both in the 2024+ API).
- Not sent: linked Revit models (`RevitLinkInstance`), rooms and areas,
  anything that exists only in 2D views (detail items, annotations).

## 9. Large models

- The CAD side never stalls: export in 40 ms slices, sending on a thread,
  bounded queue (96 MB) so memory stays flat while Noor imports.
- Body cap 256 MB per frame (plugins send about 8 MB); a single object over
  200 MB is skipped with a message.
- Noor keeps records as received (no copies, no parsing into objects) and
  refuses a model over 1.5 GB, the import limit.
- The page reads the snapshot in 8 MB pieces through async commands (no
  main-thread work over a few ms per piece; `test/main-thread.test.ts`
  checks that the `.noorlink` reader runs only in the worker). The snapshot
  is a list of references to the kept records; at most 2 snapshots are open,
  and an abandoned one closes after 2 minutes.
- Each update is a full re-import of the snapshot in the worker (BVH and
  split included). That keeps one code path. What keeps it bearable today:
  unchanged objects are not sent and a commit that changes nothing makes no
  revision (section 7); above 1,000,000 triangles the page waits for
  "Update now" instead of following by itself. The proper fix is in
  section 14 ("Plan for large linked models").
- No prebuilt plugin is shipped yet: building needs the .NET SDK
  (section 12). A signed `.rhp` / Yak package and an add-in installer are
  for later (section 15).

## 10. Failure modes

| What happens | Result |
| --- | --- |
| Noor not running / link not started | Plugin: "Noor's live link is off (no ...live-link.json)". Nothing is sent. |
| Stale discovery file (Noor crashed) | Ignored (`pid` not running); the user starts the link again. |
| Wrong or old link code | 401; plugin asks for the current code. |
| Noor stops the link or quits while linked | Plugin stops with "Noor is not reachable"; the CAD is unaffected. Connect again after restarting the link. |
| A frame is lost or out of order, or Noor restarted | 409 `resync` → the plugin sends the whole model again (new session). Not shown as an error in Noor. |
| A second CAD connects while one is linked | It asks before taking over; if the user says no nothing is sent. Without asking its full sync gets 409 `taken` and it stops with "Noor is linked to ...". After a take-over the first CAD stops with the same message on its next frame, however long the new CAD has been idle; it never takes the link back without asking. |
| An object with a tab or a very long name, or far from the origin | The name is cleaned and the object sent; an object more than 10⁹ m away is skipped and named; the rest of the model goes through. |
| The plugin sends a frame Noor cannot read (a plugin bug) | 400 `badFrame` naming the object; the model is unchanged; the panel says (in English or Arabic) that the plugin sends the whole model once more and stops if that is refused too; the plugin does exactly that. |
| Plugin and Noor of different protocol versions | 400 `version`; the panel asks to update the plugin or Noor; the plugin stops. |
| Noor busy (503) or not answering for a moment | The plugin tries the same frame again after 1, 3 and 6 s; still failing, it stops with "Noor stayed busy" / "Noor is not reachable". |
| Model above 1.5 GB | 413 `tooBig`; the plugin stops and says so; the panel suggests hiding layers or leaving categories out. |
| CAD crashes mid-transaction | The open transaction expires after 5 minutes; the model stays at the last commit. The panel says "connected" until the next start or bye. |
| User cancels an update in Noor | Following pauses ("Update now" resumes; a new start of the link clears the pause). |
| An analysis is running when an update arrives | The update waits; "Update now" is offered when the analysis is done. |
| Stop then Start the link in Noor | A new epoch: the next revision from the plugin loads, onto the same model's settings. Nothing is announced once stopping begins, and the page ignores a late status of an earlier epoch, so the panel never shows a dead link code. |
| The discovery file cannot be written | The panel says so; plugins connect with the link code. |
| User has another model open | Updates wait ("Load linked model"). |
| A Rhino object cannot be meshed / a Revit element throws | Skipped, reported once per update, the rest is sent. |
| Port range 47960–47969 all busy | The panel says so (English or Arabic); nothing listens. |
| Disconnect or close the document while a large frame is on its way | The CAD returns at once (at most 200 ms); the bye goes from the sender's thread. |

## 11. Saving

A linked model is saved in the `.noor` project like any model: the project
keeps the snapshot that was imported (`lastModel {name, data}`, the
`.noorlink` bytes), so a project reopens on any computer without Rhino,
Revit or the link, as a normal model in format `noorlink`. Settings are saved
with it as for any model. Reopening does not reconnect; starting the link
and connecting the plugin replaces the model with the live one (settings
carry by object id).

## 12. Installing and loading (Windows laptop)

Paths as on Irfan's laptop: repository `D:\Shams`, Rhino in `D:\Rhino 8`,
Revit in `D:\Revit 2027`, portable .NET SDK in `D:\Shams\toolchain\dotnet`.
Nothing is installed on C: except the one Revit manifest file. Start Noor
from Explorer or the Start menu (not from inside another app that gives it a
private AppData), so the plugins find its discovery file.

**Build** (PowerShell, in `D:\Shams`):

```
$env:DOTNET_CLI_HOME="D:\Shams\.dotnet-home"; $env:NUGET_PACKAGES="D:\Shams\.nuget\packages"
D:\Shams\toolchain\dotnet\dotnet.exe build plugins\rhino -c Release
D:\Shams\toolchain\dotnet\dotnet.exe build plugins\revit -c Release
```

Outputs: `plugins\rhino\bin\Release\NoorLink.Rhino.rhp`,
`plugins\revit\bin\Release\NoorLink.Revit.dll`.

**Rhino 8**: drag `NoorLink.Rhino.rhp` onto the Rhino window once (or
Tools > Options > Plug-ins > Install...). Rhino remembers it at that path
(on D:). Then: Noor > Model panel > Start live link; in Rhino, type
`NoorLink`, Enter.

**Revit 2027**: copy `plugins\revit\NoorLink.addin` to
`%AppData%\Autodesk\Revit\Addins\2027\` (the one file on C:; it points to the
DLL on D:). Start Revit, allow the add-in when asked ("Always Load"), open a
project, Noor tab > Connect.

**Remove**: Rhino: Options > Plug-ins > NoorLink > Uninstall. Revit: delete
the `.addin` file.

## 13. Test plan

Automated (all run in CI or here):

- `cargo test -p shams link`: protocol parsing and every refusal (refusals
  name the object; 4,097 runs), sessions, sequence gaps, atomic commits,
  owner replacement, deletes, size limits, expiry, snapshots (shared
  fixture), identical commits make no revision, a second program cannot
  take an active link without asking, HTTP head checks (Host, Origin, token,
  repeated headers, the 5 s head deadline), server end to end on a random
  port, connections without the token cannot keep a plugin out, every start
  has its own epoch and hello names the linked program, the discovery file
  is for this user only.
- `npx vitest run test/link.test.ts`: `.noorlink` reading (fixture), metres
  and Z-up placement, outward normals, millimetre precision far from the
  origin, material runs and glass, corrupt files, north angle, settings
  carried by id, camera shift, snapshot pieces and Cancel, controller
  coalescing/waiting/pausing, Stop then Start (new epoch) follows again and
  clears a pause, no update while an analysis runs, "Update automatically"
  off and large models wait, settings kept by what was loaded (not the file
  name), start errors and refused frames in the UI language (EN and AR),
  non-finite vertex positions refused. `test/main-thread.test.ts` keeps the reader off
  the main thread.
- `plugins/tests` (`dotnet run -c Release -- <link_echo>`): C# records equal
  the fixture byte for byte; frames, part builder (georeferenced precision),
  link code, discovery file (stale pid, malformed, oversized), session tables;
  round trip through the real Rust server: hello and 401, the fixture rebuilt
  by C# frames equals the server's snapshot byte for byte, LinkAgent full
  sync, debounced delta (move, lost piece, delete, hidden), unchanged objects
  not sent and no new revision, a material edit sent as a table entry only,
  5,000 triangles alternating two materials in one object, a second program
  refused with `taken`, an explicit take-over and the first program
  stopping rather than fighting, bye; a name with a tab or of 402 bytes is
  cleaned and an object 2·10⁹ m away is skipped while the rest goes
  through; a frame Noor refuses resent once then
  the link stops; against a stand-in server: 503 retried then sent, always
  503 reported after 4 tries (hello too), closing returns at once while
  Noor does not answer, hello gives up after 5 s, and closing mid-update
  still sends the committed frames and the bye but not the unfinished update.

Manual on the laptop (Rhino):

1. Start the link in Noor; `NoorLink` in Rhino: the model appears; layer names
   and colours match; units mm and m both give the right size (measure a
   known wall in Noor).
2. Move, copy, delete, undo, redo, hide a layer, show it, change a layer
   colour and a material colour: each appears in Noor within about a second.
3. Insert a block, mirror an instance (faces must stay outward: shading looks
   normal), edit the block definition.
4. Set a Location with a rotated north (`EarthAnchorPoint`): Noor offers that
   north. Run a sun-hours study, change the model, check that clicked roles
   and glass marks stay.
5. Close the document: Noor shows "disconnected" and keeps the model; save
   the project and reopen it without the link.

Manual on the laptop (Revit): same as above with walls, a curtain wall
(panels glass, mullions not), windows (glass panes glass, frames not), a
toposolid (context), a type change (wall thickness), a design option switch,
and the true-north check of section 8.2.

## 14. Hooks for the import rewrite (noor-core)

The live link did not touch `noor-core/src/import/*` or `mem.rs`. It uses
the TypeScript import worker for `.noorlink` (not a native format today).
What the rewrite should keep or offer:

1. The `Format` value `noorlink` and its axis rule (Z up, metres, placement
   from the file) in `src/import/pipeline.ts`, and `ReadResult.layerRoles`
   (layer roles that come from the file, used before the name rule).
2. Source object ids on layers (`objectIds(root, layer)` in
   `src/import/objectroles.ts`); settings follow objects by id.
3. If the native core takes over `.noorlink`, the records can be read
   straight into its collector without copies: each record is one part with
   an f64 origin, f32 positions, u32 indices and material runs
   (`src-tauri/src/link/protocol.rs parse_record` is the reference reader).
4. For very large linked models: an incremental path (replace only the parts
   whose ids changed and rebuild their BVH) would avoid a full re-import per
   update; the snapshot records are sorted by id and carry everything needed.

**Plan for large linked models (review S4; for whoever owns
`noor-core/src/import/*` and `mem.rs`).** The live link stops at the page
today: each revision is copied into page Blobs, parsed in the worker,
re-split and re-indexed, and `lastModel` holds another full copy. At 5M
triangles / 1.5 GB that is 3–4× the model in memory and seconds per update.
The steps, in order:

1. *Native reader.* Add `.noorlink` to the native import formats in
   `noor-core` (records → collector parts without copies; `parse_record` in
   `src-tauri/src/link/protocol.rs` is the reference and already validates
   every record).
2. *Snapshot into the model cache.* A new command (in `src-tauri/src/link`)
   writes the current snapshot straight into main's model cache
   (`src/native/modelcache.ts`, `model_cache_read`) and returns a
   `CachedFile`; the controller imports it with `importDisk` instead of
   `fetchSnapshot`, so the bytes never cross into the page. `KeptModel`
   then holds a cache reference, not a Blob; a project save reads the cached
   file like any by-path import.
3. *Per-object incremental rebuild.* The link server already knows, per
   commit, which owners were upserted and deleted. Expose that list with
   the revision (`changedOwners`, `deletedOwners`, or "full"), and let the
   native import replace only those parts in the kept collector and rebuild
   the affected split groups and BVH leaves; a full rebuild remains the
   fallback for a full sync or when more than, say, 20 % of the triangles
   changed.
4. *Carry off the main thread.* `captureSettings` / `applySettings` build
   maps over every object id; with step 3 they only need the changed ids.

Until then the auto-follow threshold (1,000,000 triangles) and the
"no revision when nothing changed" rule keep the cost to edits that change
geometry.

## 15. Later

Grasshopper component; Revit linked models; per-face materials in Rhino;
partial re-import of changed objects only (section 14); Rhino 9 (when
installed); a "pause sending" toggle in the plugins; showing the link code
as a QR or in the plugins' UI; prebuilt, signed plugins (a Yak package for
Rhino, an installer for the Revit add-in) so students need no .NET SDK.

## 16. Licences

No new dependency in Noor except `getrandom` 0.4 (MIT/Apache-2.0, already
in the dependency tree) and, on Windows only, `windows-sys` 0.61
(MIT/Apache-2.0, already in the dependency tree through Tauri) for the
discovery file's owner-only DACL. The plugins use only .NET's own libraries.
RhinoCommon (McNeel's SDK, NuGet) is referenced to compile the Rhino
plug-in and is not redistributed (Rhino supplies it). The Revit API is
referenced from the local Revit installation and is never committed or
downloaded. No GPL/AGPL code, no Ladybug Tools code.
