//! Desktop shell for Noor. The app itself is the web UI in ../src; this
//! wrapper adds the native window, file access and the .noor file type.
//! Native engines: the bundled Radiance programs (radiance.rs).

mod radiance;
mod radiance_core;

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
            app.manage(radiance::Jobs::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            launch_file,
            radiance::radiance_info,
            radiance::radiance_run,
            radiance::radiance_cancel,
            radiance::radiance_cleanup
        ])
        .run(tauri::generate_context!())
        .expect("error while running Noor");
}
