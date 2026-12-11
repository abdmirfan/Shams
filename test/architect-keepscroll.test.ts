import { describe, expect, it } from "vitest";
import { keepScroll } from "../src/architect/keepscroll";

describe("keepScroll", () => {
  it("restores the scrolled ancestors' scrollTop after a rebuild that reset it", () => {
    const outer = { scrollTop: 0, parentElement: null } as unknown as HTMLElement;
    const side = { scrollTop: 420, parentElement: outer } as unknown as HTMLElement;
    const root = { scrollTop: 0, parentElement: side } as unknown as HTMLElement;
    const out = keepScroll(root, () => { (side as { scrollTop: number }).scrollTop = 0; return 7; });
    expect(out).toBe(7);
    expect(side.scrollTop).toBe(420);
    expect(outer.scrollTop).toBe(0);
  });
  it("works without a root", () => {
    expect(keepScroll(null, () => 1)).toBe(1);
  });
});
