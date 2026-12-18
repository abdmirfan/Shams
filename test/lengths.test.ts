import { afterEach, describe, expect, it } from "vitest";
import { len, setDisplayUnit, toMetres } from "../src/ui/lengths";

describe("display lengths follow the model's unit", () => {
  afterEach(() => setDisplayUnit("m"));
  it("metres by default", () => expect(len(51)).toBe("51.0 m"));
  it("millimetres for a mm model", () => {
    setDisplayUnit("mm");
    expect(len(51)).toBe("51,000 mm");
    expect(toMetres(1250)).toBeCloseTo(1.25);
  });
  it("centimetres and feet", () => {
    setDisplayUnit("cm");
    expect(len(1.25)).toBe("125 cm");
    setDisplayUnit("ft");
    expect(len(3.048)).toBe("10.0 ft");
  });
});

describe("Arabic unit and degree isolation (UI-8, UI-9)", async () => {
  const { ltr, unitSymbol } = await import("../src/ui/lengths");
  const { setLang } = await import("../src/i18n");
  it("ltr isolates a value with its degree sign", () => expect(ltr("180.3°")).toBe("\u2066180.3°\u2069"));
  it("unit symbol and len follow the UI language", () => {
    setDisplayUnit("m");
    const g = globalThis as Record<string, unknown>;
    g.localStorage = { getItem: () => null, setItem: () => {} };
    g.document = { documentElement: {} };
    setLang("ar");
    try {
      expect(unitSymbol()).toBe("م");
      expect(len(51)).toBe("51.0 م");
    } finally { setLang("en"); delete g.localStorage; delete g.document; }
    expect(unitSymbol()).toBe("m");
  });
});
