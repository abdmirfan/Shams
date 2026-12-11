//! Desktop shell for Noor. The app itself is the web UI in ../src; this
//! wrapper adds the native window, file access and the .noor file type.
//! Native engines: the engine runner (engines.rs over noor-engines; Radiance
//! through radiance.rs) and the
//! geometry core noor-core (core.rs: BVH, sun hours/radiation rays, import).
//! Live link with Rhino and Revit: link/ (docs/live-link.md).

mod carbon;
mod core;
mod engines;
mod guard;
mod gpu;
pub mod link;
mod radiance;
mod projectio;
mod savefile;

use std::sync::Mutex;
use tauri::Manager;
use tauri_plugin_fs::FsExt;

/// A project file Windows passed on the command line (double-clicked .noor).
struct LaunchFile(Mutex<Option<String>>);

/// The project file Noor was opened with, once; None afterwards.
#[tauri::command]
fn launch_file(state: tauri::State<LaunchFile>) -> Option<String> {
    state.0.lock().ok().and_then(|mut f| f.take())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Panics outside a core job are logged to %TEMP%\Noor\noor-panic.log (guard.rs).
    guard::install_hook();
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        // Remembers folders the user picked in a dialog (e.g. D:\Projects), so
        // the recent-projects list can reopen them in later sessions.
        .plugin(tauri_plugin_persisted_scope::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let file = std::env::args().skip(1).find(|a| {
                let l = a.to_lowercase();
                l.ends_with(".noor") || l.ends_with(".shams")
            });
            if let Some(f) = &file {
                // The user chose this file by opening it: allow reading it and saving over it.
                let _ = app.fs_scope().allow_file(f);
            }
            app.manage(LaunchFile(Mutex::new(file)));
            app.manage(engines::init(app.handle()));
            app.manage(savefile::SaveUploads::default());
            app.manage(link::LinkState::default());
            // IPC throughput measurement and core self-test (docs/native-core.md): only when asked
            // for at start-up; otherwise their commands refuse (review S6).
            let diagnostics = core::env_flag("NOOR_IPC_BENCH") || core::env_flag("NOOR_CORE_SELFTEST");
            app.manage(core::CoreState::new(diagnostics));
            savefile::migrate_autosaves(app.handle());
            core::prune_model_cache(app.handle());
            for (var, js) in [("NOOR_IPC_BENCH", core::IPC_BENCH_JS), ("NOOR_CORE_SELFTEST", core::CORE_SELFTEST_JS)] {
                if core::env_flag(var) {
                    if let Some(w) = app.get_webview_window("main") {
                        std::thread::spawn(move || {
                            std::thread::sleep(std::time::Duration::from_secs(4));
                            let _ = w.eval(js);
                        });
                    }
                }
            }
            Ok(())
        })
        // A file dropped on the window may be read, as one picked in the open dialog
        // may (Tauri itself only opens the asset protocol to it): the import reads
        // models by path (core_import_path), never through a copy in the page.
        // The live link's port closes with the window (link/mod.rs).
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) => {
                let scope = window.fs_scope();
                for p in paths.iter().filter(|p| p.is_file()) {
                    let _ = scope.allow_file(p);
                }
            }
            tauri::WindowEvent::Destroyed => {
                if let Some(l) = window.app_handle().try_state::<link::LinkState>() {
                    l.shutdown();
                }
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            launch_file,
            savefile::save_upload_piece,
            savefile::save_upload_free,
            savefile::save_file_atomic,
            projectio::project_write,
            projectio::project_read,
            radiance::radiance_info,
            radiance::radiance_run,
            radiance::radiance_cancel,
            radiance::radiance_cleanup,
            engines::engine_status,
            engines::engine_set_root,
            engines::engine_pick_root,
            carbon::carbon_fetch,
            engines::engine_info,
            engines::engine_run,
            engines::engine_cancel,
            engines::engine_cleanup,
            engines::engine_fork,
            engines::engine_write,
            engines::engine_read,
            engines::engine_file_size,
            core::core_info,
            core::core_cancel,
            core::core_set_context,
            core::core_clear_context,
            core::core_sun_hours,
            core::core_visibility,
            core::core_footprint,
            core::core_closest,
            core::core_import,
            core::core_import_path,
            core::core_cache_files,
            core::model_cache_read,
            core::model_cache_touch,
            gpu::gpu_adapters,
            core::core_blob_write,
            core::core_blob_read,
            core::core_blob_free,
            core::core_ipc_bench,
            core::core_ipc_bench_upload,
            core::core_ipc_bench_report,
            link::link_start,
            link::link_stop,
            link::link_status,
            link::link_snapshot_open,
            link::link_snapshot_read,
            link::link_snapshot_close
        ])
        .run(tauri::generate_context!())
        .expect("error while running Noor");
}
