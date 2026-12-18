import { describe, expect, it } from "vitest";
import { spaceIsForControl } from "../src/ui/keys";

const el = (tagName: string, role?: string, inDialog = false) => ({ tagName, getAttribute: (n: string) => (n === "role" ? role ?? null : null), closest: () => (inDialog ? {} : null) });

describe("Space key (UI-3)", () => {
  it("belongs to a focused button, link, tab or anything in a dialog", () => {
    expect(spaceIsForControl(el("BUTTON"))).toBe(true);
    expect(spaceIsForControl(el("A"))).toBe(true);
    expect(spaceIsForControl(el("DIV", "tab"))).toBe(true);
    expect(spaceIsForControl(el("DIV", undefined, true))).toBe(true);
  });
  it("stays with the app (Play) on the page background or the viewport", () => {
    expect(spaceIsForControl(el("BODY"))).toBe(false);
    expect(spaceIsForControl(el("CANVAS"))).toBe(false);
    expect(spaceIsForControl(null)).toBe(false);
  });
});
