/** The element that has the keyboard focus uses the Space key itself (a button presses, a tab selects, a dialog is open): the app's Play shortcut must stay out (UI-3). */
export interface KeyTarget {
  tagName?: string;
  getAttribute?(name: string): string | null;
  closest?(selector: string): unknown;
}

export function spaceIsForControl(el: KeyTarget | null | undefined): boolean {
  if (!el) return false;
  const tag = (el.tagName ?? "").toUpperCase();
  if (tag === "BUTTON" || tag === "A" || tag === "SUMMARY") return true;
  const role = el.getAttribute?.("role");
  if (role === "tab" || role === "button" || role === "menuitem" || role === "checkbox" || role === "switch") return true;
  return !!el.closest?.("dialog[open], [role=dialog], [aria-modal=true]");
}
