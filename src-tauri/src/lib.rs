//! Desktop shell for Shams. The app itself is the web UI in ../src; this
//! wrapper adds the native window. Native engines (Radiance) come in a later stage.

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running Shams");
}
