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
    const path = await dialog.save({ title: dialogTitle, defaultPath: fileName, filters: [{ name: filter.name, extensions: [filter.ext] }] });
    if (!path) return null;
    // The dialog grants the fs scope to exactly the path it returns. If the
    // user typed a name without the extension we add it, but that new path is
    // only writable inside the scoped folders (Documents, Desktop, Downloads);
    // elsewhere (D:\, a USB stick) fall back to the path as picked.
    const picked = path;
    const withExt = expectedPath(picked, filter.ext);
    let label = withExt;
    return {
      get label() { return label; },
      write: async (data) => {
        const fs = await import("@tauri-apps/plugin-fs");
        const bytes = new Uint8Array(await data.arrayBuffer());
        if (withExt === picked) return fs.writeFile(picked, bytes);
        try {
          await fs.writeFile(withExt, bytes);
        } catch {
          await fs.writeFile(picked, bytes);
          label = picked;
        }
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

/** The picked path with the export's extension (added only when missing, any letter case). */
export function expectedPath(path: string, ext: string): string {
  const lower = path.toLowerCase();
  const ok = [ext.toLowerCase(), ...(ext.toLowerCase() === "jpg" ? ["jpeg"] : [])].some((e) => lower.endsWith(`.${e}`));
  return ok ? path : `${path}.${ext}`;
}
