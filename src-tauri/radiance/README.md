# Bundled Radiance programs

The installer copies this folder into the app's resources (`tauri.conf.json` → `bundle.resources`).
`src-tauri/src/radiance.rs` runs the programs from here:

- `bin/`: the Radiance programs Noor may run (the list is in `tools/radiance/radiance-pin.json` and
  `src-tauri/src/radiance_core.rs`), plus their DLLs on Windows.
- `lib/`: Radiance's library files (RAYPATH).
- `VERSION`: which release was installed, with its SHA-256.
- `LICENSE-Radiance.txt`: the Radiance licence, which must ship with the programs.

`bin/`, `lib/` and `VERSION` are not committed. Install them with `node tools/radiance/fetch.mjs`
(see `tools/radiance/README.md`). Without them the app still works: Radiation uses Noor's own sky
and ray tracer, and the Radiance commands report "not installed".
