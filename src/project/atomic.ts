/**
 * Atomic writes in the desktop app (re-review R1, R6): the bytes are uploaded
 * to the Rust side in 8 MB pieces (`save_upload_piece`, like the native core's
 * uploads, docs/native-core.md section 2), then `save_file_atomic` writes them to a
 * temporary file next to the target, flushes it to disk and renames it over
 * the target (src-tauri/src/savefile.rs). A failure at any point (disk full,
 * a folder that cannot be written, a pulled USB stick) leaves the target as it
 * was. There is deliberately no fallback that writes over the file directly.
 *
 * kind "project": `path` is the project file the user picked or opened.
 * kind "appdata": `path` is "recent.json" or "autosave/<name>.autosave.noor".
 */
export type AtomicKind = "project" | "appdata";
export type InvokeFn = (cmd: string, args?: unknown, opts?: { headers?: Record<string, string> }) => Promise<unknown>;

/** Upload piece size (8-16 MB was fastest, docs/native-core.md section 2). */
export const ATOMIC_PIECE = 8 * 1024 * 1024;

let seq = 0;
const newId = () => `save-${Date.now().toString(36)}-${(seq++).toString(36)}`;

async function tauriInvoke(): Promise<InvokeFn> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke as InvokeFn;
}

export async function writeFileAtomic(kind: AtomicKind, path: string, bytes: Uint8Array, invoke?: InvokeFn): Promise<void> {
  const call = invoke ?? (await tauriInvoke());
  const uploadId = newId();
  const total = bytes.byteLength;
  try {
    // At least one piece, so an empty file is an (empty) upload too.
    let off = 0;
    do {
      const end = Math.min(total, off + ATOMIC_PIECE);
      await call("save_upload_piece", bytes.subarray(off, end), {
        headers: { "noor-save": uploadId, "noor-offset": String(off), "noor-total": String(total) },
      });
      off = end;
    } while (off < total);
    await call("save_file_atomic", { kind, path, uploadId });
  } catch (e) {
    // The command takes the upload first; after an upload failure it is still held: free it.
    void Promise.resolve(call("save_upload_free", { uploadId })).catch(() => {});
    throw e instanceof Error ? e : new Error(String(e));
  }
}
