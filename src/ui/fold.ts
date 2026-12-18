import { h } from "./dom";

/** Open/closed state of each fold, kept while the app runs so a panel redraw does not close it. */
const openFolds = new Set<string>();

/**
 * A collapsed section for side panels: the summary is the section's title, the body stays
 * hidden until opened. `key` must be unique per section; `open` forces it open (e.g. a tool in use).
 */
export function fold(key: string, title: string, ...body: (Node | string | null | undefined | false)[]): HTMLDetailsElement {
  return h("details", {
    class: "fold", "data-fold": key, open: openFolds.has(key),
    ontoggle: (e: Event) => { if ((e.target as HTMLDetailsElement).open) openFolds.add(key); else openFolds.delete(key); },
  }, h("summary", {}, title), ...body);
}

/** Opens a fold by key (next time it is drawn). */
export function openFold(key: string) { openFolds.add(key); }
