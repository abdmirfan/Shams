/**
 * One hash for a model and the files opened with it (e.g. an .obj and its .mtl):
 * SHA-256 of the UTF-8 text "name<TAB>sha256<LF>" for the model file, then
 * for each companion sorted by name. Null without companions (the model's own
 * hash is the whole story) or without Web Crypto. The model file's own
 * SHA-256 stays as it was (saved projects and earlier exports keep matching).
 */
export async function combinedSha256(main: { name: string; sha256: string }, companions: Record<string, Uint8Array>): Promise<string | null> {
  const names = Object.keys(companions).sort();
  if (!names.length) return null;
  let text = `${main.name}\t${main.sha256}\n`;
  for (const n of names) {
    const h = await sha256Hex(companions[n]);
    if (!h) return null;
    text += `${n}\t${h}\n`;
  }
  return sha256Hex(new TextEncoder().encode(text));
}

/** SHA-256 of the model file (Web Crypto), lower-case hex; null where Web Crypto is missing. */
export async function sha256Hex(bytes: Uint8Array): Promise<string | null> {
  const subtle = (globalThis as { crypto?: Crypto }).crypto?.subtle;
  if (!subtle) return null;
  try {
    const digest = await subtle.digest("SHA-256", bytes as BufferSource);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}
