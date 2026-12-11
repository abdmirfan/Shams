/**
 * The period's cumulative sky split in two for trees (U3): the hours of leaf-on months and the
 * hours of leaf-off months. Each half is built exactly like cumulativeSky (analysis/sky.ts), from
 * the same hourly skies, so `on + off` equals the whole period's sky (tested). Radiation then
 * weights the leaf-on half by the crowns' leaf transmittance and the leaf-off half by the bare one.
 */
import { forEachSkyHour, periodHours, type SkyMatrix, type SkyOptions, type SkyPeriod, type SkyWeather } from "../analysis/sky";
import { fromDayOfYear } from "../solar/time";

/** Month index 0–11 of an hour of the year. */
const monthOf = (hoy: number) => fromDayOfYear(Math.floor(hoy / 24)).month - 1;

export function splitSkyByLeaf(weather: SkyWeather, period: SkyPeriod, options: SkyOptions, leafOff: Uint8Array): { on: SkyMatrix; off: SkyMatrix } {
  const parts = [0, 1].map(() => ({ direct: null as Float64Array | null, diffuse: null as Float64Array | null, ground: 0, hours: 0, ghi: 0, dni: 0, dhi: 0 }));
  for (const hoy of periodHours(period)) {
    const p = parts[leafOff[monthOf(hoy)] ? 1 : 0];
    p.hours++;
    const dni = weather.dni[hoy], dhi = weather.dhi[hoy], ghi = weather.ghi?.[hoy];
    p.dni += Number.isFinite(dni) && dni > 0 ? dni : 0;
    p.dhi += Number.isFinite(dhi) && dhi > 0 ? dhi : 0;
    if (ghi != null && Number.isFinite(ghi)) p.ghi += ghi;
  }
  let n = 0;
  const patches = forEachSkyHour(weather, period, options, (h) => {
    const p = parts[leafOff[monthOf(h.hoy)] ? 1 : 0];
    if (!p.direct) { n = h.diffuse.length; p.direct = new Float64Array(n); p.diffuse = new Float64Array(n); }
    p.ground += h.groundRadiance;
    if (h.dhi > 0) for (let i = 0; i < n; i++) p.diffuse![i] += h.diffuse[i];
    for (let j = 0; j < h.directPatches.length; j++) p.direct![h.directPatches[j]] += h.directValues[j];
  });
  const make = (p: (typeof parts)[number]): SkyMatrix => {
    const direct = p.direct ?? new Float64Array(patches.count), diffuse = p.diffuse ?? new Float64Array(patches.count);
    for (let i = 0; i < patches.count; i++) { direct[i] /= 1000; diffuse[i] /= 1000; }
    return {
      patches, direct, diffuse,
      groundReflectance: options.groundReflectance ?? 0.2,
      groundRadiance: p.ground / 1000,
      period: { startHour: 0, endHour: 23, ...period },
      hours: p.hours, ghi: p.ghi / 1000, dni: p.dni / 1000, dhi: p.dhi / 1000,
    };
  };
  return { on: make(parts[0]), off: make(parts[1]) };
}
