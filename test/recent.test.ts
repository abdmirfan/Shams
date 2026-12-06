import { describe, expect, it } from "vitest";
import { recentKey, tidyRecent, type RecentEntry } from "../src/project/storage";

const e = (id: string, modified: string): RecentEntry => ({ id, name: "courtyard_test", city: "Baghdad", modified, autosave: false, path: id });

describe("recent list", () => {
  it("treats Windows paths that differ only in case or slashes as one file", () => {
    expect(recentKey("D:\\Shams\\a.noor")).toBe(recentKey("d:/shams/A.noor"));
    expect(recentKey("abc123")).toBe("abc123");
    const out = tidyRecent([e("D:\\Shams\\a.noor", "2026-12-06T10:00:00Z"), e("d:/shams/A.noor", "2026-12-06T11:00:00Z")]);
    expect(out).toHaveLength(1);
    expect(out[0].modified).toBe("2026-12-06T11:00:00Z");
  });
  it("keeps same-named projects in different folders", () => {
    expect(tidyRecent([e("C:\\Users\\user\\Documents\\a.noor", "2026-12-06T10:00:00Z"), e("D:\\Shams\\a.noor", "2026-12-06T11:00:00Z")])).toHaveLength(2);
  });
});
