/**
 * Pure formatting of a thermal-bridge result (no DOM, no i18n import, so tests run in node):
 * result lines, the flanking-element rows, the H_tb lines and the SVG of the section.
 * Only numbers are wrapped in ⁦…⁩ (LRI…PDI); unit words stay in the sentence's direction.
 */
import type { BridgeResult, Plot } from "./compute";
import type { Required } from "./criterion";
import { THETA_E, THETA_I } from "./junctions";
import { fill, type BStrings } from "./strings";

export const iso = (s: string) => `⁦${s}⁩`;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Fixed decimals with a real minus sign; "–" when not finite. */
export function num(x: number, d: number): string {
  if (!Number.isFinite(x)) return "–";
  const s = Math.abs(x).toFixed(d);
  return (x < 0 && Number(s) !== 0 ? "−" : "") + s;
}

export interface Line { kind: "ok" | "warn" | "info"; text: string }

/** ψ (both systems), L2D and the ground U. */
export function psiLines(r: BridgeResult, T: BStrings): Line[] {
  const out: Line[] = [
    { kind: "info", text: fill(T.psiExt, { x: iso(num(r.psiExt, 3)) }) },
    { kind: "info", text: fill(T.psiInt, { x: iso(num(r.psiInt, 3)) }) },
    { kind: "info", text: fill(T.l2d, { x: iso(num(r.L2D, 3)) }) },
  ];
  if (r.info?.Ug != null) out.push({ kind: "info", text: fill(T.ug, { x: iso(num(r.info.Ug, 3)) }) });
  if (r.info?.edgeInsulation != null) out.push({ kind: "warn", text: fill(T.edgeClamped, { x: iso(num(r.info.edgeInsulation * 1000, 0)) }) });
  return out;
}

/**
 * An error in the user's language: the known failures (bad input, weather file, solver) have
 * their own sentences; anything else is shown as its own message, isolated.
 */
export function errorText(e: unknown, T: BStrings): string {
  const msg = e instanceof Error ? e.message : String(e);
  const name = e instanceof Error ? e.name : "";
  let m: RegExpMatchArray | null;
  if ((m = msg.match(/^no weather data in month (\d+)/))) return fill(T.errors.weatherMonth, { month: T.months[Number(m[1]) - 1] ?? iso(m[1]) });
  if (/must be > 0/.test(msg)) return T.errors.dimension;
  if (/did not converge/.test(msg)) return T.errors.converge;
  if (/no boundary condition/.test(msg)) return T.errors.island;
  if ((m = msg.match(/^no conductivity for material "(.*)"/))) return fill(T.errors.conductivity, { id: iso(m[1]) });
  if ((m = msg.match(/^unknown construction "(.*)"/))) return fill(T.errors.construction, { id: iso(m[1]) });
  if (name === "BridgeWorkerError" || /^thermal-bridge worker failed/.test(msg)) return T.errors.worker;
  return fill(T.errors.other, { msg: iso(msg) });
}

export interface FlankRow { name: string; U: string; lExt: string; lInt: string }

export function flankRows(r: BridgeResult, T: BStrings): FlankRow[] {
  return r.flanks.map((f) => ({ name: T.flankNames[f.key], U: iso(num(f.U, 3)), lExt: iso(num(f.lExt, 3)), lInt: iso(num(f.lInt, 3)) }));
}

/**
 * f_Rsi of the junction and its verdict against the site's requirement.
 * @param req the required f_Rsi,min (null: no heated month); undefined while it is being worked out, or an Error when it could not be (weather file, climate).
 */
export function fRsiLines(r: BridgeResult, req: Required | null | undefined | Error, T: BStrings): Line[] {
  const f = iso(num(r.fRsi, 3));
  const out: Line[] = [{ kind: "info", text: fill(T.fRsi, { f, t: iso(num(THETA_E + r.fRsi * (THETA_I - THETA_E), 1)) }) }];
  if (req instanceof Error) out.push({ kind: "warn", text: fill(T.fRsiUnavailable, { why: errorText(req, T) }) });
  else if (req === undefined) out.push({ kind: "info", text: T.fRsiPending });
  else if (req === null) out.push({ kind: "info", text: T.fRsiNoHeating });
  else if (req) {
    const ok = r.fRsi > req.fMin;
    out.push({ kind: ok ? "ok" : "warn", text: fill(ok ? T.fRsiOk : T.fRsiFail, { f, fmin: iso(num(req.fMin, 3)), month: T.months[req.month] ?? "" }) });
    out.push({ kind: "info", text: fill(T.fRsiCond, { x: iso(num(req.fCond, 3)) }) });
  }
  return out;
}

/** The heat-loss coefficient added by the junction, H_tb = ψ l, against the plain wall's U A. */
export function htbLines(r: BridgeResult, dims: "external" | "internal", length: number, wallArea: number, T: BStrings): Line[] {
  const psi = dims === "external" ? r.psiExt : r.psiInt;
  const H = psi * length;
  const wall = r.flanks.find((f) => f.key === "wall");
  const out: Line[] = [{ kind: "info", text: fill(T.htb, { psi: iso(num(psi, 3)), l: iso(num(length, 2)), h: iso(num(H, 2)) }) }];
  if (wall && wallArea > 0) {
    const HA = wall.U * wallArea;
    out.push({ kind: "info", text: fill(T.htbWall, { u: iso(num(wall.U, 3)), a: iso(num(wallArea, 1)), h: iso(num(HA, 2)) }) });
    // Shown as information only: there is no standard limit on this share to warn against.
    out.push({ kind: "info", text: fill(T.htbShare, { p: iso(num((100 * H) / HA, 1)) }) });
  }
  out.push({ kind: "info", text: T.htbExplain });
  return out;
}

export function meshLine(r: BridgeResult, T: BStrings): Line[] {
  const out: Line[] = [{
    kind: "info",
    text: fill(T.meshLine, {
      n: iso(String(r.nodes)),
      c: iso(r.meshChange == null ? "–" : num(100 * r.meshChange, 2)),
      d: iso(r.meshPsiChange == null ? "–" : num(r.meshPsiChange, 4)),
      b: iso(r.balance.toExponential(0)),
      ms: iso(String(Math.round(r.ms))),
    }),
  }];
  if (r.meshChange != null && r.meshChange > 0.01) out.push({ kind: "warn", text: T.meshWarn });
  return out;
}

/** Colour of a temperature on a cold-to-warm ramp (0 °C blue .. 20 °C red). */
const STOPS: [number, [number, number, number]][] = [
  [0, [44, 123, 182]], [5, [171, 217, 233]], [10, [255, 255, 191]], [15, [253, 174, 97]], [20, [215, 25, 28]],
];
export function tempColor(t: number): string {
  const v = Math.min(20, Math.max(0, t));
  for (let k = 1; k < STOPS.length; k++) {
    if (v <= STOPS[k][0]) {
      const [a, ca] = STOPS[k - 1], [b, cb] = STOPS[k];
      const u = (v - a) / (b - a);
      const c = ca.map((x, i) => Math.round(x + u * (cb[i] - x)));
      return `#${c.map((x) => x.toString(16).padStart(2, "0")).join("")}`;
    }
  }
  return "#d7191c";
}

/**
 * SVG of the section: temperature colours (0.5 °C bands), material edges, isotherms every 2 °C,
 * the lowest inside-surface point, and a colour bar. y up in the model, down in the SVG.
 */
export function sectionSvg(p: Plot, minAt: [number, number] | null, T: BStrings): string {
  const { view, nx, ny, temps } = p;
  const W = view.x1 - view.x0, H = view.y1 - view.y0;
  const S = 300 / Math.max(W, H);
  const pw = W * S, ph = H * S, barH = 34;
  const X = (x: number) => ((x - view.x0) * S).toFixed(1);
  const Y = (y: number) => ((view.y1 - y) * S).toFixed(1);
  const cw = pw / nx, ch = ph / ny;
  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${pw.toFixed(0)} ${(ph + barH).toFixed(0)}" width="100%" role="img" aria-label="${esc(T.pictureAlt)}" direction="ltr" style="max-width:${pw.toFixed(0)}px;color:inherit">`);
  // Cells, merged along rows into runs of the same 0.5 °C band.
  for (let j = 0; j < ny; j++) {
    const y = ph - (j + 1) * ch;
    let i = 0;
    while (i < nx) {
      const t = temps[i + j * nx];
      if (!Number.isFinite(t)) { i++; continue; }
      const band = Math.round(t * 2) / 2;
      let k = i + 1;
      while (k < nx && Number.isFinite(temps[k + j * nx]) && Math.round(temps[k + j * nx] * 2) / 2 === band) k++;
      parts.push(`<rect x="${(i * cw).toFixed(1)}" y="${y.toFixed(1)}" width="${((k - i) * cw + 0.3).toFixed(1)}" height="${(ch + 0.3).toFixed(1)}" fill="${tempColor(band)}"/>`);
      i = k;
    }
  }
  const iso2 = p.isotherms.map((l) => {
    const d: string[] = [];
    for (let s = 0; s + 3 < l.seg.length; s += 4) d.push(`M${X(l.seg[s])} ${Y(l.seg[s + 1])}L${X(l.seg[s + 2])} ${Y(l.seg[s + 3])}`);
    return `<path d="${d.join("")}" fill="none" stroke="#333" stroke-opacity="0.55" stroke-width="0.7"/>`;
  });
  parts.push(...iso2);
  const ed: string[] = [];
  for (let s = 0; s + 3 < p.edges.length; s += 4) ed.push(`M${X(p.edges[s])} ${Y(p.edges[s + 1])}L${X(p.edges[s + 2])} ${Y(p.edges[s + 3])}`);
  parts.push(`<path d="${ed.join("")}" fill="none" stroke="#000" stroke-opacity="0.8" stroke-width="0.8"/>`);
  if (minAt && minAt[0] >= view.x0 && minAt[0] <= view.x1 && minAt[1] >= view.y0 && minAt[1] <= view.y1) {
    parts.push(`<circle cx="${X(minAt[0])}" cy="${Y(minAt[1])}" r="5" fill="none" stroke="#000" stroke-width="1.6"/><circle cx="${X(minAt[0])}" cy="${Y(minAt[1])}" r="5" fill="none" stroke="#fff" stroke-width="0.6"/>`);
  }
  // Colour bar 0..20 °C.
  const by = ph + 8, bw = Math.min(200, pw - 40), bx = 20;
  for (let k = 0; k < 40; k++) parts.push(`<rect x="${(bx + (k * bw) / 40).toFixed(1)}" y="${by}" width="${(bw / 40 + 0.3).toFixed(1)}" height="8" fill="${tempColor((k + 0.5) / 2)}"/>`);
  const txt = `fill="currentColor" font-size="10"`;
  parts.push(`<text x="${bx}" y="${by + 20}" ${txt} text-anchor="middle">0</text><text x="${bx + bw / 2}" y="${by + 20}" ${txt} text-anchor="middle">10</text><text x="${bx + bw}" y="${by + 20}" ${txt} text-anchor="middle">20 ${esc(T.unitC)}</text>`);
  parts.push("</svg>");
  return parts.join("");
}
