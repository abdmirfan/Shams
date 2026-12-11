import { describe, expect, it } from "vitest";
import { inverterAc, iamPhysical, noctRisePerWm2, PVWATTS_LOSSES, soilingLoss, totalLoss, windFactor } from "../../src/solar/pvmodel";

// Reference values from pvlib 0.16.1 (BSD-3), used only as a test oracle:
// pvlib.iam.physical(aoi), physical(aoi, n_ar=1.29), temperature.noct_sam(800, 30, 4, 45, 0.19),
// inverter.pvwatts(pdc, 1000), pvsystem.pvwatts_losses().
const AOI = [0, 10, 30, 50, 60, 70, 80, 85, 89.9];
const GLASS = [1.0, 0.9999308870740294, 0.9978868630200604, 0.9798419516784942, 0.9460029142226124, 0.8597201902165214, 0.6341166932367229, 0.40087915031774435, 0.010448711210737314];
const AR = [1.0, 0.9999373835693296, 0.9984978769776878, 0.9860375480206696, 0.9608728405507447, 0.8896558363982443, 0.6770950892783277, 0.43634953691480627, 0.011576529047318972];

describe("PV model vs pvlib", () => {
  it("physical IAM, plain and AR glass", () => {
    AOI.forEach((a, i) => {
      const c = Math.cos((a * Math.PI) / 180);
      expect(iamPhysical(c)).toBeCloseTo(GLASS[i], 10);
      expect(iamPhysical(c, 1.29)).toBeCloseTo(AR[i], 10);
    });
    expect(iamPhysical(0)).toBe(0);
    expect(iamPhysical(-0.3)).toBe(0);
  });
  it("SAM NOCT cell temperature", () => {
    expect(30 + 800 * noctRisePerWm2(45, 0.19, windFactor(1) * 4)).toBeCloseTo(43.928123038292526, 10);
  });
  it("PVWatts inverter", () => {
    const ref: [number, number][] = [[0.5, 0], [50, 43.18306526927467], [300, 287.2747950607035], [1000, 960], [1300, 960]];
    for (const [p, ac] of ref) expect(inverterAc(p, 1000)).toBeCloseTo(ac, 9);
  });
  it("PVWatts losses and Baghdad soiling presets", () => {
    expect(100 * totalLoss(PVWATTS_LOSSES)).toBeCloseTo(14.075660688264469, 10);
    expect(soilingLoss("daily")).toBeCloseTo(3.12, 10);
    expect(soilingLoss("weekly")).toBeCloseTo(8.1771, 3);
    expect(soilingLoss("monthly")).toBeCloseTo(13.615, 3);
  });
});
