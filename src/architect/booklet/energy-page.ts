/**
 * The booklet's energy page: what Noor's full-year energy study (energy.ts) says about this
 * building, in plain sentences, key figures, a bar chart of energy by use, the rooms that need the
 * most cooling (or the hottest rooms without air conditioning) and the settings the study used.
 * Every figure is marked indicative (EStrings.indicative). When the study was skipped, the page
 * says why instead.
 *
 * Drawn with the booklet's own primitives (pages.ts) in millimetres, portrait A4 or landscape A3.
 * The page is measured first and its text shrunk until it fits (never cut, never overflowing).
 */
import { engineErrorText } from "../../engines/errors";
import { AR as AAR, EN as AEN, type AStrings } from "../annual/strings";
import type { BookletEnergy, EnergyFacts, EnergyUseFact } from "./energy";
import { AR as EAR, EN as EEN, type EStrings } from "./energy-strings";
import { iso, num, pct, type Lang } from "./format";
import {
  ACCENT, INK, MUTED, SOFT, chrome, content, cols, font, heading, hline, landscape, para, paraHeight, startX, T,
  type PageEnv, type PageSpec, type Rect,
} from "./pages";
import { fill } from "./strings";

export const strs = (L: Lang): { E: EStrings; A: AStrings } => (L.rtl ? { E: EAR, A: AAR } : { E: EEN, A: AEN });

/** A user's name (a room) inside Arabic text: first-strong isolate, so Latin and Arabic names both read right. */
const name = (L: Lang, s: string) => (L.rtl ? `⁨${s}⁩` : s);

/** Why the energy study was skipped, in plain words (also for a note outside the page). */
export function energySkipText(x: Extract<BookletEnergy, { ok: false }>, rtl: boolean): string {
  const A = rtl ? AAR : AEN;
  switch (x.reason) {
    case "noRooms": return A.noRooms;
    case "noApp": return A.needsApp;
    case "missing": return fill(A.noEngine, { why: engineErrorText(x.detail ?? "", rtl) }).trim();
    case "noHostRooms": return A.needsRooms;
    case "noHostSha": return A.needsHash;
    case "noModel": return A.noModel;
    case "noSha": return A.noSha;
    case "failed": return fill(A.failed, { why: engineErrorText(x.detail ?? "", rtl) });
  }
}

export function energyPage(x: BookletEnergy): PageSpec {
  return { id: "energy", steps: [(e) => (x.ok ? factsPage(e, x.facts) : skippedPage(e, x))] };
}

// ------------------------------------------------------------------ layout helpers

/** Draws (draw true) or only measures the page's blocks; every helper returns the y below it. */
export interface Pen {
  e: PageEnv;
  k: number;
  draw: boolean;
}

function P(p: Pen, text: string, r: { x: number; w: number }, y: number, size: number, o: { weight?: number; color?: string; lh?: number } = {}): number {
  if (p.draw) return para(p.e, text, r, y, size * p.k, o);
  return y + paraHeight(p.e.g, text, r.w, size * p.k, o.weight ?? 400, o.lh ?? 1.38);
}
function H(p: Pen, text: string, r: Rect, y: number, size = 3.3): number {
  if (p.draw) return heading(p.e, text, r, y, size * p.k);
  return y + size * p.k + 2.2;
}

/** A block with the orange bar at its start edge (the guideline blocks' look). */
function barBlock(p: Pen, r: Rect, y: number, body: (inner: { x: number; w: number }, y: number, pen: Pen) => number): number {
  const inner = { x: p.e.L.rtl ? r.x : r.x + 3, w: r.w - 3 };
  const h = body(inner, y, { ...p, draw: false }) - y;
  if (!p.draw) return y + h + 3;
  p.e.g.fillStyle = ACCENT;
  p.e.g.fillRect(p.e.L.rtl ? r.x + r.w - 0.8 : r.x, y + 1, 0.8, Math.max(1, h - 1.5));
  body(inner, y, p);
  return y + h + 3;
}

/** Label / value rows; both wrap (no cut text). */
function defs(p: Pen, r: Rect, y: number, items: [string, string][], size = 2.5): number {
  const { e } = p, rtl = e.L.rtl;
  const lw = r.w * 0.38, vw = r.w - lw - 2;
  const lr = { x: rtl ? r.x + r.w - lw : r.x, w: lw }, vr = { x: rtl ? r.x : r.x + lw + 2, w: vw };
  const s = size * p.k;
  for (const [label, value] of items) {
    const h = Math.max(paraHeight(e.g, label, lw, s, 600), paraHeight(e.g, value, vw, s));
    if (p.draw) {
      para(e, label, lr, y, s, { weight: 600, color: MUTED });
      para(e, value, vr, y, s);
      hline(e.g, r.x, r.x + r.w, y + h + 0.5, SOFT, 0.2);
    }
    y += h + 1.1;
  }
  return y;
}

const USE_COLOR: Partial<Record<EnergyUseFact["endUse"], string>> = {
  cooling: "#3b78b5", heating: "#d9822b", interiorLighting: "#e0b43a", interiorEquipment: "#6b6f7a", fans: "#2e9b6a", pumps: "#8a6bb8",
};

function useLabel(f: EnergyFacts, u: EnergyUseFact, E: EStrings, A: AStrings): string {
  const n = A.endUses[u.endUse];
  if (u.carrier === "electricity") return n;
  if (f.mode === "ideal-loads" && (u.carrier === "districtCooling" || u.carrier === "districtHeating")) return `${n} (${E.idealCarrier})`;
  return `${n} (${A.carriers[u.carrier]})`;
}

/** Text cut to a width with "…" (labels of the bar chart only; the table under it has the full words). */
function fit(p: Pen, s: string, w: number, size: number): string {
  font(p.e.g, size);
  let t = s;
  while (t.length > 3 && p.e.g.measureText(t).width > w) t = t.slice(0, -2);
  return t === s ? s : `${t}…`;
}

/** Horizontal bars: energy by use, largest first. Bars grow from the start edge (right in Arabic). */
export function useBars(p: Pen, r: Rect, y: number, f: EnergyFacts, E: EStrings, A: AStrings): number {
  const { e } = p, L = e.L, g = e.g, rtl = L.rtl;
  y = P(p, E.chartTitle, r, y, 2.7, { weight: 600 });
  const size = 2.35 * p.k, bh = 4.4 * p.k;
  const lw = r.w * 0.34, vw = Math.max(20, r.w * 0.22), bw = Math.max(8, r.w - lw - vw - 3);
  const max = Math.max(...f.endUses.map((u) => u.kWh), 1e-9);
  y += 1;
  const y0 = y, axis = rtl ? r.x + r.w - lw - 1 : r.x + lw + 1;
  for (const u of f.endUses) {
    if (p.draw) {
      const label = fit(p, useLabel(f, u, E, A), lw - 1, size);
      T(e, label, startX(e, r), y + bh * 0.68, { size, color: INK });
      const len = Math.max(0.3, (bw * u.kWh) / max);
      const x0 = rtl ? r.x + r.w - lw - 1 - len : r.x + lw + 1;
      g.fillStyle = USE_COLOR[u.endUse] ?? "#9aa1ab";
      g.fillRect(x0, y + bh * 0.18, len, bh * 0.64);
      const vx = rtl ? x0 - 1 : x0 + len + 1;
      T(e, `${num(L, u.kWh)} · ${pct(L, u.sharePct)}`, vx, y + bh * 0.68, { size: size * 0.95, color: MUTED, align: rtl ? "right" : "left" });
    }
    y += bh;
  }
  if (p.draw) { g.strokeStyle = MUTED; g.lineWidth = 0.25; g.setLineDash([]); g.beginPath(); g.moveTo(axis, y0); g.lineTo(axis, y); g.stroke(); }
  return y + 1;
}

/** The rooms table: the ranking the facts chose. */
function roomTable(p: Pen, r: Rect, y: number, f: EnergyFacts, E: EStrings, A: AStrings): number {
  const { e } = p, L = e.L, g = e.g;
  const full = f.mode !== "free-running";
  const size = 2.45 * p.k, rh = size * 1.95;
  const head = full ? [E.colRoom, E.colCool, E.colShare, E.colHeat, E.colMaxT] : [E.colRoom, E.colMaxT];
  const widths = full ? [2.2, 1.2, 1.1, 1.2, 1] : [3, 1];
  const body = f.topRooms.map((x) => {
    const n = x.conditioned || !full ? name(L, x.name) : `${name(L, x.name)} (${A.notConditioned})`;
    const t = num(L, x.maxOperativeC, 1);
    if (!full) return [n, t];
    return [n, x.coolingKWh === null ? "–" : num(L, x.coolingKWh), x.coolingSharePct === null ? "–" : pct(L, x.coolingSharePct), x.heatingKWh === null ? "–" : num(L, x.heatingKWh), t];
  });
  // Header cells wrap (two lines at most) instead of being cut; rows hold one line.
  const tot = widths.reduce((a, b) => a + b, 0);
  const cw = widths.map((w) => (w / tot) * r.w);
  const hh = Math.max(...head.map((h, i) => paraHeight(g, h, cw[i] - 2, size, 600, 1.2))) + 1.2;
  if (p.draw) {
    g.fillStyle = SOFT; g.fillRect(r.x, y, r.w, hh);
    let acc = 0;
    head.forEach((h, i) => {
      const left = L.rtl ? r.x + r.w - acc - cw[i] : r.x + acc;
      para(e, h, { x: left + 1, w: cw[i] - 2 }, y + 0.3, size, { weight: 600, lh: 1.2 });
      acc += cw[i];
    });
    hline(g, r.x, r.x + r.w, y + hh, MUTED, 0.25);
  }
  y += hh;
  for (const [ri, cells] of body.entries()) {
    if (p.draw) {
      let acc = 0;
      cells.forEach((s, ci) => {
        const left = L.rtl ? r.x + r.w - acc - cw[ci] : r.x + acc;
        const startCol = ci === 0;
        const phys: CanvasTextAlign = startCol !== L.rtl ? "left" : "right";
        const x = phys === "left" ? left + 1 : left + cw[ci] - 1;
        const t = startCol ? fitIso(p, s, cw[ci] - 2, size, ri === 0 ? 600 : 400) : s;
        T(e, t, x, y + rh * 0.68, { size, weight: ri === 0 ? 600 : 400, align: phys });
        acc += cw[ci];
      });
      hline(g, r.x, r.x + r.w, y + rh, SOFT, 0.15);
    }
    y += rh;
  }
  return y;
}

/** fit() for text that may hold isolates (a cut must not leave one open). */
function fitIso(p: Pen, s: string, w: number, size: number, weight: number): string {
  font(p.e.g, size, weight);
  if (p.e.g.measureText(s).width <= w) return s;
  let t = s;
  while (t.length > 3 && p.e.g.measureText(t).width > w) t = t.slice(0, -2);
  const open = (t.match(/[⁦⁧⁨]/g) ?? []).length - (t.match(/⁩/g) ?? []).length;
  return `${t}${"⁩".repeat(Math.max(0, open))}…`;
}

// ------------------------------------------------------------------ sentences

/** The plain-language reading of the facts: only what the numbers show. */
export function energySentences(L: Lang, f: EnergyFacts): string[] {
  const { E, A } = strs(L);
  const out: string[] = [];
  const kwh = (v: number) => num(L, v);
  if (f.totalKWh > 0) {
    out.push(f.eui !== null
      ? fill(E.sTotal, { total: kwh(f.totalKWh), eui: num(L, f.eui, 1), area: num(L, f.conditionedArea, 1), floor: num(L, f.floorArea, 1) })
      : fill(E.sTotalNoEui, { total: kwh(f.totalKWh), floor: num(L, f.floorArea, 1) }));
  }
  if (f.electricityKWh > 0 && f.electricityPerM2 !== null) out.push(fill(E.sElec, { kwh: kwh(f.electricityKWh), perM2: num(L, f.electricityPerM2, 1) }));
  if (f.mode === "hvac") {
    if (f.cooling.electricityKWh > 0 && f.cooling.shareOfElectricityPct !== null) out.push(fill(E.sCoolElec, { pct: pct(L, f.cooling.shareOfElectricityPct), kwh: kwh(f.cooling.electricityKWh) }));
    if (f.heating.electricityKWh > 0 && f.heating.shareOfElectricityPct !== null) out.push(fill(E.sHeatElec, { pct: pct(L, f.heating.shareOfElectricityPct), kwh: kwh(f.heating.electricityKWh) }));
  }
  if (f.mode === "ideal-loads") out.push(fill(E.sIdeal, { c: kwh(f.cooling.kWh), h: kwh(f.heating.kWh) }));
  if (f.endUses.length > 1) {
    const top = f.endUses[0];
    out.push(fill(E.sLargest, { use: useLabel(f, top, E, A), pct: pct(L, top.sharePct) }));
  }
  if (f.mode === "hvac" && f.deliveredCoolingKWh !== null) out.push(fill(E.sDelivered, { c: kwh(f.deliveredCoolingKWh), h: kwh(f.deliveredHeatingKWh ?? 0) }));
  const first = f.topRooms[0];
  if (first && f.roomCount > 1) {
    if (f.rankBy === "cooling" && first.coolingSharePct !== null && first.coolingKWh !== null) out.push(fill(E.sTopCool, { room: name(L, first.name), pct: pct(L, first.coolingSharePct), kwh: kwh(first.coolingKWh) }));
    else if (f.rankBy === "temperature" && Number.isFinite(first.maxOperativeC)) out.push(fill(E.sTopHot, { room: name(L, first.name), t: num(L, first.maxOperativeC, 1) }));
  }
  if (f.mode !== "free-running" && f.unmetHours.cooling > 0) {
    out.push(fill(E.sUnmet, { h: num(L, f.unmetHours.cooling) }));
    if (isCooler(f)) out.push(A.unmetEvapNote);
  }
  return out;
}

const isCooler = (f: EnergyFacts) => f.system.id === "evaporative-wood-wool" || f.system.id === "evaporative-honeycomb";

function figures(L: Lang, f: EnergyFacts, E: EStrings): [string, string][] {
  const rows: [string, string][] = [
    [E.fTotal, fill(E.vKWh, { v: num(L, f.totalKWh) })],
    [E.fElec, fill(E.vKWh, { v: num(L, f.electricityKWh) })],
  ];
  if (f.eui !== null) rows.push([E.fEui, fill(E.vKWhM2, { v: num(L, f.eui, 1) })]);
  if (f.electricityPerM2 !== null) rows.push([E.fElecM2, fill(E.vKWhM2, { v: num(L, f.electricityPerM2, 1) })]);
  rows.push([E.fFloor, fill(E.floorValue, { floor: num(L, f.floorArea, 1), area: num(L, f.conditionedArea, 1) })]);
  if (f.mode !== "free-running") {
    rows.push([E.fPeak, fill(E.vPairKW, { c: num(L, f.peaks.coolingKW, 2), h: num(L, f.peaks.heatingKW, 2) })]);
    if (f.peaks.hvacElectricityKW !== null) rows.push([E.fPeakElec, fill(E.vKW, { v: num(L, f.peaks.hvacElectricityKW, 2) })]);
    rows.push([E.fUnmet, fill(E.vPair, { c: num(L, f.unmetHours.cooling), h: num(L, f.unmetHours.heating) })]);
  }
  if (f.waterM3 !== null) rows.push([E.fWater, fill(E.vWater, { v: num(L, f.waterM3, 1) })]);
  return rows;
}

function settingsRows(L: Lang, f: EnergyFacts, E: EStrings, A: AStrings): [string, string][] {
  const both = (b: { en: string; ar: string }) => (L.rtl ? b.ar : b.en);
  return [
    [E.setSystem, both(f.system)],
    [E.setProgram, both(f.program)],
    [E.setConstruction, both(f.construction)],
    [E.setTerrain, A.terrainNames[f.terrain]],
    [E.setClimate, iso(L, f.climateLabel)],
    [E.setEngine, iso(L, `EnergyPlus ${f.engineVersion}`)],
  ];
}

// ------------------------------------------------------------------ pages

function indicative(p: Pen, r: Rect, y: number, E: EStrings, withEstimate: boolean): number {
  return barBlock(p, r, y, (inner, yy, pen) => {
    yy = P(pen, E.indicativeTitle, inner, yy, 3.1, { weight: 600, color: ACCENT });
    yy = P(pen, E.indicative, inner, yy, 2.7, { weight: 600 });
    if (withEstimate) yy = P(pen, E.estimate, inner, yy, 2.4, { color: MUTED });
    return yy;
  });
}

function factsPage(e: PageEnv, f: EnergyFacts) {
  const { L } = e;
  const { E, A } = strs(L);
  chrome(e, E.title);
  const c = content(e);
  const land = landscape(e);
  const sentences = energySentences(L, f);
  const notes: string[] = [];
  if (f.mode === "hvac") notes.push(fill(A.designLine, { h: num(L, f.design.heatingC, 1), c: num(L, f.design.coolingC, 1), wb: num(L, f.design.coolingWetBulbC, 1) }));
  if (isCooler(f) && f.coolerShutOffRh !== null) notes.push(fill(A.coolerRhLine, { rh: num(L, f.coolerShutOffRh) }));
  notes.push(A.method[4]);

  /** Lays the page out at text scale k; returns whether it fits. */
  const layout = (p: Pen): boolean => {
    const bottom = c.y + c.h;
    const [colA, colB] = land ? cols(e, c, [1, 1], 10) : [c, c];
    // Column A (or the top of the portrait page): indicative note, the reading, key figures.
    let y = indicative(p, colA, colA.y, E, true);
    y = H(p, E.meaningTitle, colA, y + 1);
    for (const s of sentences) y = P(p, `•  ${s}`, colA, y, 2.55) + 0.6 * p.k;
    y += 3 * p.k;
    let yA: number, yB: number;
    if (land) {
      y = H(p, E.figuresTitle, colA, y);
      yA = defs(p, colA, y, figures(L, f, E));
      yB = colB.y;
    } else {
      // Portrait: key figures and the chart side by side.
      const [fa, fb] = cols(e, { ...c, y, h: bottom - y }, [1, 1], 8);
      let y1 = H(p, E.figuresTitle, fa, y);
      y1 = defs(p, fa, y1, figures(L, f, E), 2.35);
      const y2 = f.endUses.length ? useBars(p, fb, y, f, E, A) : y;
      yA = Math.max(y1, y2) + 4 * p.k;
      yB = yA;
    }
    // Column B (or the rest of the portrait page): chart (A3), rooms, settings.
    const rB = land ? colB : c;
    let yb = yB;
    if (land && f.endUses.length) yb = useBars(p, rB, yb, f, E, A) + 4 * p.k;
    if (f.topRooms.length) {
      yb = H(p, f.rankBy === "cooling" ? E.roomsCoolTitle : E.roomsHotTitle, rB, yb);
      yb = roomTable(p, rB, yb, f, E, A) + 1;
      if (f.roomCount > f.topRooms.length) yb = P(p, fill(E.roomsShown, { n: num(L, f.topRooms.length), total: num(L, f.roomCount) }), rB, yb, 2.2, { color: MUTED });
      if (f.missing.length) yb = P(p, fill(A.roomsSkipped, { names: f.missing.map((m) => name(L, m)).join(A.listSep) }), rB, yb, 2.2, { color: ACCENT });
      yb = P(p, E.roomsNote, rB, yb, 2.2, { color: MUTED }) + 4 * p.k;
    }
    yb = H(p, E.settingsTitle, rB, yb, 3.1);
    yb = defs(p, rB, yb, settingsRows(L, f, E, A), 2.35);
    yb = P(p, f.settingsSource === "project" ? E.settingsProject : E.settingsDefault, rB, yb + 0.5, 2.2, { color: MUTED });
    for (const n of notes) yb = P(p, n, rB, yb + 0.6 * p.k, 2.1, { color: MUTED });
    return Math.max(land ? yA : 0, yb) <= bottom + 0.01;
  };

  let k = 1;
  while (k > 0.55 && !layout({ e, k, draw: false })) k = Math.round((k - 0.05) * 100) / 100;
  if (!layout({ e, k, draw: false })) console.warn(`booklet: the energy page overflows at ${Math.round(k * 100)} % text size`);
  layout({ e, k, draw: true });
}

function skippedPage(e: PageEnv, x: Extract<BookletEnergy, { ok: false }>) {
  const { L } = e;
  const { E } = strs(L);
  chrome(e, E.title);
  const c = content(e);
  const r = landscape(e) ? { ...c, w: c.w * 0.6, x: L.rtl ? c.x + c.w * 0.4 : c.x } : c;
  const p: Pen = { e, k: 1, draw: true };
  let y = P(p, E.skippedLead, r, r.y + 2, 4, { weight: 600 }) + 3;
  y = barBlock(p, r, y, (inner, yy, pen) => P(pen, energySkipText(x, L.rtl), inner, yy, 2.9));
  y = P(p, E.skippedAfter, r, y, 2.5, { color: MUTED }) + 6;
  indicative(p, r, y, E, false);
}
