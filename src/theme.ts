/**
 * Theme: Light / Dark / System. One place decides the colours that 3D code
 * (grid, sun-path lines, edges, shadows, canvas labels) needs. The page chrome
 * is styled by CSS variables under html[data-theme].
 *
 * Two flags are separate on purpose:
 *  - the chrome theme (data-theme on <html>), and
 *  - whether the viewport backdrop is dark (data-vp on <html>). Arctic is
 *    always light, Rendered follows its sky, the other modes follow the theme.
 */
export type ThemePref = "light" | "dark" | "system";
export type Theme = "light" | "dark";

const KEY = "shams.theme";
const mq = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
const listeners = new Set<() => void>();

let pref: ThemePref = (() => {
  const v = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
  return v === "light" || v === "dark" || v === "system" ? v : "system";
})();
let backdropDark: boolean | null = null; // null: follow the theme
let forceLight = false; // thumbnail capture: draw 3D content for a light backdrop

export const themePref = () => pref;
export const theme = (): Theme => (pref === "system" ? (mq?.matches ? "dark" : "light") : pref);

/** True when the 3D viewport backdrop is dark (lines and labels must then be light). */
export function viewportDark(): boolean {
  if (forceLight) return false;
  return backdropDark ?? theme() === "dark";
}

function apply() {
  const root = document.documentElement;
  root.dataset.theme = theme();
  root.dataset.vp = (backdropDark ?? theme() === "dark") ? "dark" : "light";
}
function emit() {
  apply();
  listeners.forEach((f) => f());
}

export function setThemePref(p: ThemePref) {
  pref = p;
  localStorage.setItem(KEY, p);
  emit();
}
/** The display mode tells the theme module what the viewport backdrop is (true dark, false light, null follow theme). */
export function setBackdropDark(v: boolean | null) {
  if (v === backdropDark) return;
  backdropDark = v;
  emit();
}
/** Thumbnails keep their own light background: draw the 3D content for it while capturing. */
export function setCaptureLight(v: boolean) {
  if (v === forceLight) return;
  const before = viewportDark();
  forceLight = v;
  if (viewportDark() !== before) listeners.forEach((f) => f());
}
export const onTheme = (f: () => void) => listeners.add(f);
mq?.addEventListener("change", () => {
  if (pref === "system") emit();
});
apply();

export interface ViewColors {
  gridMinor: number; gridMajor: number;
  ring: number; tick: number; altCircle: number; monthArc: number; solstice: number; analemma: number;
  labelCard: string; labelDeg: string;
  edgeMain: number; edgeMainOpacity: number; edgeWire: number;
  shadow: number; shadowOpacity: number;
}
const LIGHT: ViewColors = {
  gridMinor: 0x7d8694, gridMajor: 0x5d6573,
  ring: 0x3b4250, tick: 0x5a6270, altCircle: 0x9aa3b0, monthArc: 0xe0892b, solstice: 0xc4521c, analemma: 0x6f7a8c,
  labelCard: "#1d2430", labelDeg: "#5a6270",
  edgeMain: 0x2b2f36, edgeMainOpacity: 0.75, edgeWire: 0x1d2430,
  shadow: 0x1d2430, shadowOpacity: 0.28,
};
const DARK: ViewColors = {
  gridMinor: 0x8d97a8, gridMajor: 0xa7b0bf,
  ring: 0xc3cad6, tick: 0x9aa4b4, altCircle: 0x7f8999, monthArc: 0xf0a24a, solstice: 0xff8a4d, analemma: 0x9aa6ba,
  labelCard: "#eef1f5", labelDeg: "#aab3c1",
  edgeMain: 0xdfe4ec, edgeMainOpacity: 0.7, edgeWire: 0xe6eaf0,
  shadow: 0x000000, shadowOpacity: 0.55,
};
export const viewColors = (): ViewColors => (viewportDark() ? DARK : LIGHT);
