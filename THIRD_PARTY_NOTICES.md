# Third-party notices

Shams is closed-source software. It ships the following open-source components,
unmodified, under their own licences. Shams' own code is not covered by these licences.

## web-ifc 0.0.81: Mozilla Public License 2.0 (MPL-2.0)

- Used for: reading IFC files (`src/import/ifc.ts`, loaded in the import worker).
- Files shipped: the `web-ifc` JavaScript API and `web-ifc.wasm` (in the app's `assets/` folder as `web-ifc-*.js` and `web-ifc-*.wasm`).
- Copyright © That Open Company and the web-ifc contributors.
- Shams uses web-ifc **without modifying its files**. Under MPL-2.0 the source code of these files
  is available at https://github.com/ThatOpen/engine_web-ifc (tag/version 0.0.81) and from the npm
  package `web-ifc@0.0.81`. The full licence text is at https://mozilla.org/MPL/2.0/ and in
  `node_modules/web-ifc/LICENSE.md`.
- If a web-ifc file is ever changed, the changed file's source must be made available under MPL-2.0.
  Do not patch files in `node_modules/web-ifc`; wrap them from our own code instead.

## rhino3dm: MIT

- Used for: reading Rhino .3dm files. Copyright © Robert McNeel & Associates.

## three.js (including its example loaders and utilities): MIT

- Used for: the 3D viewport and the OBJ, glTF, FBX, STL, Collada, 3DS and PLY loaders.
  Copyright © 2010-2026 three.js authors. The FBX loader uses fflate (MIT, © Arjun Barrett).

## fflate: MIT

- Used for: zlib compression in exports (streamed PNG, PDF page bands; `src/export/png.ts`, `src/export/sheet.ts`)
  and by the three.js FBX loader. Copyright © 2023 Arjun Barrett. No other export dependency: the PDF writer is our own code.

## meshoptimizer decoder (bundled with three.js): MIT

- Used for: meshopt-compressed glTF. Copyright © Arseny Kapoulkine.

## Draco decoder (bundled with three.js): Apache License 2.0

- Used for: Draco-compressed glTF. Copyright © Google LLC. Licence: https://www.apache.org/licenses/LICENSE-2.0

## @xmldom/xmldom: MIT

- Used for: parsing Collada (.dae) XML in the import worker. Copyright © 2019-present Christopher J. Brody
  and contributors; © 2012-2017 @jindw and contributors.

## three-mesh-bvh: MIT

- Used for: ray casting in the sun-hours and radiation engines. Copyright © Garrett Johnson.
- The native core (`src-tauri/noor-core/src/bvh.rs`) contains our own Rust port of its BVH build
  (SAH/CENTER splits, node layout), written so the result matches the library byte for byte.
  MIT licence, Copyright (c) 2018 Garrett Johnson.

## Rust crates in the native core (`src-tauri/noor-core`)

- rayon, serde, serde_json, sha2: MIT or Apache-2.0 (dual), unmodified, from crates.io.
- Ported algorithms from three.js (MIT, © 2010-2026 three.js authors): `EdgesGeometry` (edge lines),
  `OBJLoader`/`MTLLoader` and `STLLoader` parsing rules, `Ray.intersectTriangle`. Our own Rust code
  following the MIT sources so imports match the TS path.

## Radiance (LBNL): Radiance Software License, Version 2.0 (BSD-3 style)

- Used for: the desktop app's optional Radiance programs (`src-tauri/radiance/bin`, installed by
  `tools/radiance/fetch.mjs` from the official release, pinned and checksum-checked), started by
  `src-tauri/src/radiance.rs`. Not linked into Noor: separate programs Noor runs. Radiation in Noor uses
  our own sky and ray code (`src/analysis/sky.ts`, `radiation.ts`); Radiance is for daylight and for
  checking our sky against gendaymtx.
- Source and licence: https://github.com/LBNL-ETA/Radiance (licence text fetched from
  `License.txt` on the master branch, December 2026). Commercial and closed-source redistribution is
  allowed. Binary redistribution must reproduce the notice below in the documentation (done here and in
  `LICENSE-Radiance.txt` next to the programs). Noor must not use the names of the University of
  California, LBNL or the U.S. Department of Energy to endorse or promote Noor.
- gendaymtx contains code by Ian Ashdown, Copyright 2009-2012 byHeart Consultants Limited, licensed
  for personal and commercial use (BSD-style; its notice is in the Radiance source, `src/gen/gendaymtx.c`).
- The Perez all-weather coefficient table in `src/analysis/sky.ts` is the published table of Perez et al.
  (1993), the same data Radiance uses; the code is our own.

```
The Radiance Software License, Version 2.0

Radiance v6.1 Copyright (c) 1990 to 2025, The Regents of the University of
California, through Lawrence Berkeley National Laboratory (subject to receipt
of any required approvals from the U.S. Dept. of Energy).  All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

(1) Redistributions of source code must retain the above copyright notice,
this list of conditions and the following disclaimer.

(2) Redistributions in binary form must reproduce the above copyright
notice, this list of conditions and the following disclaimer in the
documentation and/or other materials provided with the distribution.

(3) Neither the name of the University of California, Lawrence Berkeley
National Laboratory, U.S. Dept. of Energy nor the names of its contributors
may be used to endorse or promote products derived from this software
without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE
LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
POSSIBILITY OF SUCH DAMAGE.

You are under no obligation whatsoever to provide any bug fixes, patches,
or upgrades to the features, functionality or performance of the source
code ("Enhancements") to anyone; however, if you choose to make your
Enhancements available either publicly, or directly to Lawrence Berkeley
National Laboratory, without imposing a separate written license agreement
for such Enhancements, then you hereby grant the following license: a
non-exclusive, royalty-free perpetual license to install, use, modify,
prepare derivative works, incorporate into other computer software,
distribute, and sublicense such enhancements or derivative works thereof,
in binary and source code form.
```

## Not included

- SketchUp (.skp): the SketchUp SDK licence does not allow this use. Users export from SketchUp as DAE or OBJ.
- DWG: not supported.
