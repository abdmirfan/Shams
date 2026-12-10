/**
 * Small explanatory drawings for the Methods page equations, as inline SVG
 * (no images, no network). Labels are symbols only (α, A, n, s, δ, N ...),
 * the same in both languages; the captions come from the caller. Colours
 * follow the theme through CSS variables (styles.css, dialog.methods .m-fig).
 */
import { skyPatches } from "../analysis/sky";

const NS = "http://www.w3.org/2000/svg";
type Attrs = Record<string, string | number>;

function el(tag: string, attrs: Attrs = {}, text?: string): SVGElement {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text != null) e.textContent = text;
  return e;
}
const pts = (p: [number, number][]) => p.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
const label = (x: number, y: number, t: string, cls = "m-fig-lab", anchor = "middle") =>
  el("text", { x, y, class: cls, "text-anchor": anchor, "dominant-baseline": "middle" }, t);

function svg(w: number, h: number, title: string): SVGSVGElement {
  const s = el("svg", { viewBox: `0 0 ${w} ${h}`, role: "img", "aria-label": title, class: "m-fig-svg", direction: "ltr" }) as SVGSVGElement;
  s.append(el("title", {}, title));
  const defs = el("defs");
  for (const [id, cls] of [["m-arr", "m-fig-arrowhead"], ["m-arr-ray", "m-fig-arrowhead-ray"]]) {
    const m = el("marker", { id, viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" });
    m.append(el("path", { d: "M0,0 L10,5 L0,10 z", class: cls }));
    defs.append(m);
  }
  s.append(defs);
  return s;
}

/** Altitude α and azimuth A of the sun over the horizon, oblique view. */
function sunAngles(title: string): SVGSVGElement {
  const s = svg(340, 230, title);
  const cx = 170, cy = 160, R = 130, kY = 46, kZ = 125;
  const P = (X: number, Y: number, Z: number): [number, number] => [cx + R * X, cy - kY * Y - kZ * Z];
  const A = (135 * Math.PI) / 180, alt = (38 * Math.PI) / 180;
  const sun = P(Math.cos(alt) * Math.sin(A), Math.cos(alt) * Math.cos(A), Math.sin(alt));
  const foot = P(Math.cos(alt) * Math.sin(A), Math.cos(alt) * Math.cos(A), 0);
  // Dome outline and horizon.
  const dome: [number, number][] = [];
  for (let t = 0; t <= 180; t += 5) { const a = (t * Math.PI) / 180; dome.push([cx + R * Math.cos(a), cy - Math.hypot(kY, kZ) * Math.sin(a)]); }
  s.append(el("polyline", { points: pts(dome), class: "m-fig-thin" }));
  s.append(el("ellipse", { cx, cy, rx: R, ry: kY, class: "m-fig-ground" }));
  s.append(el("line", { x1: cx, y1: cy + kY, x2: cx, y2: cy - kY, class: "m-fig-faint" }));
  s.append(el("line", { x1: cx - R, y1: cy, x2: cx + R, y2: cy, class: "m-fig-faint" }));
  // Azimuth arc from north, clockwise.
  const az: [number, number][] = [];
  for (let t = 0; t <= 135; t += 5) { const a = (t * Math.PI) / 180; az.push(P(0.34 * Math.sin(a), 0.34 * Math.cos(a), 0)); }
  s.append(el("polyline", { points: pts(az), class: "m-fig-angle", "marker-end": "url(#m-arr)" }));
  // Altitude arc.
  const al: [number, number][] = [];
  const rA = 0.62;
  for (let t = 0; t <= 38; t += 2) { const a = (t * Math.PI) / 180; al.push(P(rA * Math.cos(a) * Math.sin(A), rA * Math.cos(a) * Math.cos(A), rA * Math.sin(a))); }
  s.append(el("polyline", { points: pts(al), class: "m-fig-angle" }));
  // Rays.
  s.append(el("line", { x1: cx, y1: cy, x2: foot[0], y2: foot[1], class: "m-fig-dash" }));
  s.append(el("line", { x1: foot[0], y1: foot[1], x2: sun[0], y2: sun[1], class: "m-fig-dash" }));
  s.append(el("line", { x1: cx, y1: cy, x2: sun[0], y2: sun[1], class: "m-fig-ray", "marker-end": "url(#m-arr-ray)" }));
  s.append(el("circle", { cx: sun[0], cy: sun[1], r: 9, class: "m-fig-sun" }));
  s.append(el("circle", { cx, cy, r: 2.5, class: "m-fig-dot" }));
  // Labels.
  s.append(label(cx, cy - kY - 10, "N"), label(cx + R + 10, cy, "E"), label(cx, cy + kY + 11, "S"), label(cx - R - 10, cy, "W"));
  const mid = (19 * Math.PI) / 180, lA = P(0.75 * Math.cos(mid) * Math.sin(A), 0.75 * Math.cos(mid) * Math.cos(A), 0.75 * Math.sin(mid));
  const azMid = (67 * Math.PI) / 180, lAz = P(0.46 * Math.sin(azMid), 0.46 * Math.cos(azMid), 0);
  s.append(label(lAz[0], lAz[1], "A", "m-fig-sym"), label(lA[0] + 6, lA[1], "α", "m-fig-sym"), label(sun[0] + 18, sun[1] - 12, "s", "m-fig-sym-b"));
  s.append(el("line", { x1: cx, y1: cy, x2: cx, y2: cy - kZ, class: "m-fig-faint" }));
  return s;
}

/** A grid cell, its normal, the ray start offset, and a free and a blocked ray. */
function rayCell(title: string): SVGSVGElement {
  const s = svg(340, 210, title);
  const gy = 170;
  s.append(el("line", { x1: 10, y1: gy, x2: 330, y2: gy, class: "m-fig-ground-line" }));
  for (let x = 30; x <= 310; x += 40) s.append(el("line", { x1: x, y1: gy, x2: x, y2: gy + 6, class: "m-fig-thin" }));
  s.append(el("rect", { x: 150, y: gy - 3, width: 40, height: 6, class: "m-fig-cell" }));
  const p: [number, number] = [170, gy];
  // Obstacle.
  s.append(el("rect", { x: 40, y: 70, width: 55, height: gy - 70, class: "m-fig-block" }));
  // Normal and offset.
  s.append(el("line", { x1: p[0], y1: p[1], x2: p[0], y2: p[1] - 58, class: "m-fig-normal", "marker-end": "url(#m-arr)" }));
  const o: [number, number] = [p[0], p[1] - 16];
  s.append(el("circle", { cx: o[0], cy: o[1], r: 2.5, class: "m-fig-dot" }));
  s.append(el("circle", { cx: p[0], cy: p[1], r: 3, class: "m-fig-dot" }));
  // Free ray to the sun (up right).
  const sun: [number, number] = [300, 30];
  s.append(el("line", { x1: o[0], y1: o[1], x2: sun[0] - 10, y2: sun[1] + 10, class: "m-fig-ray", "marker-end": "url(#m-arr-ray)" }));
  s.append(el("circle", { cx: sun[0], cy: sun[1], r: 10, class: "m-fig-sun" }));
  // Blocked ray (up left), stops at the obstacle.
  const hit: [number, number] = [95, o[1] - (75 * (o[1] - 20)) / (o[0] - 20)];
  s.append(el("line", { x1: o[0], y1: o[1], x2: hit[0], y2: hit[1], class: "m-fig-ray-blocked" }));
  s.append(el("line", { x1: hit[0], y1: hit[1], x2: 30, y2: 30, class: "m-fig-dash" }));
  s.append(el("circle", { cx: 26, cy: 26, r: 8, class: "m-fig-sun-off" }));
  s.append(el("path", { d: `M${hit[0] - 6},${hit[1] - 6} l12,12 m0,-12 l-12,12`, class: "m-fig-x" }));
  // Labels.
  s.append(label(p[0] + 12, p[1] + 14, "p", "m-fig-sym-b"), label(p[0] + 12, p[1] - 52, "n", "m-fig-sym-b"), label(p[0] - 10, p[1] - 8, "δ", "m-fig-sym"));
  s.append(label(238, 70, "s₁", "m-fig-sym-b"), label(262, 108, "V = 1", "m-fig-small", "start"));
  s.append(label(112, 74, "s₂", "m-fig-sym-b"), label(112, 52, "V = 0", "m-fig-small", "middle"));
  return s;
}

/** Plan of the 145 Tregenza patches, the sun, and the 4 patches that share its energy. */
function skyDome(title: string): SVGSVGElement {
  const s = svg(340, 250, title);
  const cx = 170, cy = 125, R = 105;
  const sky = skyPatches(1);
  const rad = (alt: number) => R * (1 - alt / (Math.PI / 2));
  // Sun at azimuth 160°, altitude 52°, and its 4 nearest patch centres.
  const sa = (160 * Math.PI) / 180, sl = (52 * Math.PI) / 180;
  const sv = [Math.cos(sl) * Math.sin(sa), Math.cos(sl) * Math.cos(sa), Math.sin(sl)];
  const dots = Array.from({ length: sky.count }, (_, i) => i).sort((a, b) => {
    const d = (k: number) => sky.vectors[3 * k] * sv[0] + sky.vectors[3 * k + 1] * sv[1] + sky.vectors[3 * k + 2] * sv[2];
    return d(b) - d(a);
  }).slice(0, 4);
  const near = new Set(dots);
  const xy = (alt: number, az: number): [number, number] => [cx + rad(alt) * Math.sin(az), cy - rad(alt) * Math.cos(az)];
  // Patch cells.
  for (const row of sky.rows.slice(0, -1)) {
    for (let j = 0; j < row.count; j++) {
      const i = row.first + j, w = (2 * Math.PI) / row.count;
      const a0 = sky.azimuth[i] - w / 2, a1 = sky.azimuth[i] + w / 2;
      const r0 = rad(row.low), r1 = rad(row.high);
      const large = 0;
      const p0 = [cx + r0 * Math.sin(a0), cy - r0 * Math.cos(a0)], p1 = [cx + r0 * Math.sin(a1), cy - r0 * Math.cos(a1)];
      const q1 = [cx + r1 * Math.sin(a1), cy - r1 * Math.cos(a1)], q0 = [cx + r1 * Math.sin(a0), cy - r1 * Math.cos(a0)];
      const d = `M${p0[0]},${p0[1]} A${r0},${r0} 0 ${large} 1 ${p1[0]},${p1[1]} L${q1[0]},${q1[1]} A${r1},${r1} 0 ${large} 0 ${q0[0]},${q0[1]} Z`;
      s.append(el("path", { d, class: near.has(i) ? "m-fig-patch-hit" : "m-fig-patch" }));
    }
  }
  const cap = sky.rows[sky.rows.length - 1];
  s.append(el("circle", { cx, cy, r: rad(cap.low), class: near.has(cap.first) ? "m-fig-patch-hit" : "m-fig-patch" }));
  for (const i of dots) { const [x, y] = xy(sky.altitude[i], sky.azimuth[i]); s.append(el("circle", { cx: x, cy: y, r: 2.2, class: "m-fig-dot" })); }
  const [sx, sy] = xy(sl, sa);
  s.append(el("circle", { cx: sx, cy: sy, r: 6, class: "m-fig-sun" }));
  s.append(label(cx, cy - R - 11, "N"), label(cx + R + 11, cy, "E"), label(cx, cy + R + 11, "S"), label(cx - R - 11, cy, "W"));
  s.append(label(sx - 14, sy - 14, "s", "m-fig-sym-b"));
  return s;
}

export type DiagramId = "sunAngles" | "rayCell" | "skyDome";
export function diagram(id: DiagramId, title: string): SVGSVGElement {
  return id === "sunAngles" ? sunAngles(title) : id === "rayCell" ? rayCell(title) : skyDome(title);
}
