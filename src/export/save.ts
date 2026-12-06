/**
 * Saving an export. Desktop (Tauri): the native Save dialog first (so the
 * user is not asked after a long render), then a direct write to the picked
 * path. The dialog plugin adds the exact picked file to the fs scope, so the
 * write is allowed anywhere the user can pick (D:\, a USB stick), not only
 * the folders listed in src-tauri/capabilities/default.json. Browser: a
 * download of the finished file.
 */
import { isTauri } from "../project/storage";

export interface SaveTarget {
  /** Shown to the user afterwards (file name or path). */
  label: string;
  write(data: Blob): Promise<void>;
}

/** Asks where to save. Null if the user cancelled. */
export async function pickSaveTarget(fileName: string, filter: { name: string; ext: string }, dialogTitle: string): Promise<SaveTarget | null> {
  if (isTauri()) {
    const dialog = await import("@tauri-apps/plugin-dialog");
    let path = await dialog.save({ title: dialogTitle, defaultPath: fileName, filters: [{ name: filter.name, extensions: [filter.ext] }] });
    if (!path) return null;
    if (!path.toLowerCase().endsWith(`.${filter.ext}`)) path += `.${filter.ext}`;
    const target = path;
    return {
      label: target,
      write: async (data) => {
        const fs = await import("@tauri-apps/plugin-fs");
        await fs.writeFile(target, new Uint8Array(await data.arrayBuffer()));
      },
    };
  }
  return {
    label: fileName,
    write: async (data) => {
      const url = URL.createObjectURL(data);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
  };
}
