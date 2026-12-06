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
