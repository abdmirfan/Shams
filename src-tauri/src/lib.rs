//! Desktop shell for Shams. The app itself is the web UI in ../src; this
//! wrapper adds the native window. Native engines (Radiance) come in a later stage.

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        // Remembers folders the user picked in a dialog (e.g. D:\Projects), so
        // the recent-projects list can reopen them in later sessions.
        .plugin(tauri_plugin_persisted_scope::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .run(tauri::generate_context!())
        .expect("error while running Shams");
}
