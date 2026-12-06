//! Desktop shell for Shams. The app itself is the web UI in ../src; this
//! wrapper adds the native window. Native engines (Radiance) come in a later stage.

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .run(tauri::generate_context!())
        .expect("error while running Shams");
}
