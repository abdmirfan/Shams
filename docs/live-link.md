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
  token, pid}`. It is readable by the same Windows user (the profile's
  permissions), which is the trust boundary anyway: a program running as
  that user could also read Noor's memory. Where the app data folder is a
  junction to another drive (as on the laptop: `D:\Shams\appdata`), the
  file has that folder's permissions; on a single-user computer this changes
  nothing. The file is removed when the link
  stops. A plugin ignores a file whose `pid` is no longer running. The link
  code shown in Noor (`noor-<port>-<token>`) is the same information for
  pasting by hand.
- **Strict limits.** Request head 16 KB / 48 headers, no repeated
  `Host`/`Content-Length`/token headers, `Content-Length` required (no
  chunked bodies), body at most 256 MB (refused with 413 before reading),
  JSON part at most 4 MB, 4 connections at once (503 beyond), 30 s read and
  write timeouts, one request per connection. Records are checked completely
  (counts against length, indices in range, finite coordinates, table
  indices known, ids and names bounded and free of control characters)
  before anything is kept; a model above 1.5 GB (Noor's import limit) is
  refused.
- **No paths, no code.** Nothing from the network or the page names a file:
  the server writes only its own discovery file, at a path it computes; the
  page reads snapshots by an opaque numeric id. The plugin's document name is
  only a label (the snapshot file name is sanitised).
- **Minimal capabilities.** No Tauri capability was added: the six commands
  are app commands like the existing ones; no HTTP, shell or file-system
  permission was widened. The page never talks to the port itself.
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
are at most 200 bytes with at most one `#`, not first.

**Snapshot** (`.noorlink`, what the page imports and a project saves):
`"NOORLINK"`, u32 version, u32 jsonLength, JSON header `{format, version,
source, app, document, units, trueNorth, layers, materials, objects,
triangles}` padded to 4, then the records sorted by id. The bytes depend
only on the model, not on the order of updates: the shared fixture is the
same whether built by the Rust tests or sent by the C# client through the
real server.

## 5. HTTP API, sessions and transactions

| Request | Answer |
| --- | --- |
| `GET /v1/hello` | `{ok, app: "Noor", version, protocol, session, seq, revision, maxBody}` |
| `POST /v1/push` (one frame) | `{ok, revision, seq}`, or `{ok: false, code, message}` with 400 (bad frame), 401 (token), 409 (`resync`: send a full sync), 411/413 (length), 503 (busy) |

- A **session** starts with `begin {full: true, seq: 0}` (any new session id;
  it replaces any other session: the newest plugin wins). Each later frame
  has `seq` + 1. A **transaction** is `begin`, any number of `objects` and
  `delete` frames, then `commit`.
- `objects`: the first record of an owner in a transaction replaces all old
  records of that owner (so an object that lost pieces loses them in Noor);
  `delete`: owner ids (all their pieces go). A full transaction replaces the
  whole model.
- `commit` applies the transaction in one step after checking everything
  (size limit included): Noor's model is never half-updated. Revision + 1;
  the page is told.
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
options) mark a full sync. After a 409 the agent starts a full sync with a
new session (up to 3 times in 2 minutes, then it stops and says why).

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
  layer changes (visibility, name, colour, material) → objects on the layer
  and its sublayers (and block instances, whose pieces may sit there); block
  definition edits → instances that use it, nested too; material and render
  material edits, unit or location changes → full sync; closing the document
  → bye. Work is pumped by a 100 ms timer through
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
  since the element is gone); a changed material, a type of a wanted
  category, the project location, a base point or a design option marks a
  full sync. Geometry is read later, in an `ExternalEvent` raised by a
  100 ms timer while there is work (never inside `DocumentChanged`).
  Closing the model ends the link.
- Geometry: `Options { DetailLevel = Fine }`, no view (model geometry, so
  elements hidden in a view are still sent; secondary design options are
  not). Solids: `Face.Triangulate()` per face with the face's material;
  `GeometryInstance.GetInstanceGeometry()` (already in project coordinates,
  nested families included); meshes as they are.
- **True north, to check on the laptop.** The plugin sends
  `ActiveProjectLocation.GetTotalTransform().OfVector(XYZ.BasisY)`: the
  total transform takes shared coordinates (whose +Y is true north) to
  internal ones. Check once on a project: in a site plan rotate true north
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
  errors; API names that could differ in the real 2027 API:
  `DistributionOfNormals` members, `MeshTriangle.get_Index` (cast either
  way), `BuiltInCategory.OST_Toposolid`, the `UnitTypeId` names.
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
  split included). That keeps one code path; for very large models a
  partial rebuild is a later optimisation (section 14).

## 10. Failure modes

| What happens | Result |
| --- | --- |
| Noor not running / link not started | Plugin: "Noor's live link is off (no ...live-link.json)". Nothing is sent. |
| Stale discovery file (Noor crashed) | Ignored (`pid` not running); the user starts the link again. |
| Wrong or old link code | 401; plugin asks for the current code. |
| Noor stops the link or quits while linked | Plugin stops with "Noor is not reachable"; the CAD is unaffected. Connect again after restarting the link. |
| A frame is lost, out of order, or a second CAD takes over the link | 409 → the plugin sends the whole model again (new session). |
| The plugin sends a bad frame (bug, NaN) | 400 with the reason; the model is unchanged; the panel shows "The plugin sent something Noor could not use..."; the plugin resyncs (and stops after 3 tries). |
| Model above 1.5 GB | 413; the plugin stops and says so. |
| CAD crashes mid-transaction | The open transaction expires after 5 minutes; the model stays at the last commit. The panel says "connected" until the next start or bye. |
| User cancels an update in Noor | Following pauses ("Update now" resumes). |
| User has another model open | Updates wait ("Load linked model"). |
| A Rhino object cannot be meshed / a Revit element throws | Skipped, reported once per update, the rest is sent. |
| Port range 47960–47969 all busy | "No free port for the live link"; nothing listens. |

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

- `cargo test -p shams link`: protocol parsing and every refusal, sessions,
  sequence gaps, atomic commits, owner replacement, deletes, size limits,
  expiry, snapshots (shared fixture), HTTP head checks (Host, Origin, token,
  lengths), server end to end on a random port.
- `npx vitest run test/link.test.ts`: `.noorlink` reading (fixture), metres
  and Z-up placement, outward normals, millimetre precision far from the
  origin, material runs and glass, corrupt files, north angle, settings
  carried by id, camera shift, snapshot pieces and Cancel, controller
  coalescing/waiting/pausing. `test/main-thread.test.ts` keeps the reader off
  the main thread.
- `plugins/tests` (`dotnet run -c Release -- <link_echo>`): C# records equal
  the fixture byte for byte; frames, part builder (georeferenced precision),
  link code, discovery file (stale pid, malformed, oversized), session tables;
  round trip through the real Rust server: hello and 401, the fixture rebuilt
  by C# frames equals the server's snapshot byte for byte, LinkAgent full
  sync, debounced delta (move, lost piece, delete, hidden), resync after a
  409, bye.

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

## 15. Later

Grasshopper component; Revit linked models; per-face materials in Rhino;
partial re-import of changed objects only; Rhino 9 (when installed); a
"pause sending" toggle in the plugins; showing the link code as a QR or in
the plugins' UI.

## 16. Licences

No new dependency in Noor except `getrandom` 0.4 (MIT/Apache-2.0, already
in the dependency tree). The plugins use only .NET's own libraries.
RhinoCommon (McNeel's SDK, NuGet) is referenced to compile the Rhino
plug-in and is not redistributed (Rhino supplies it). The Revit API is
referenced from the local Revit installation and is never committed or
downloaded. No GPL/AGPL code, no Ladybug Tools code.
