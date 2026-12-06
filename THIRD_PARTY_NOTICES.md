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

- Used for: ray casting in the sun-hours engine. Copyright © Garrett Johnson.

## Not included

- SketchUp (.skp): the SketchUp SDK licence does not allow this use. Users export from SketchUp as DAE or OBJ.
- DWG: not supported.
