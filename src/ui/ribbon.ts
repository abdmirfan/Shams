/**
 * Top ribbon: the analysis tools grouped under category tabs (replaces the
 * left rail). A tab only changes which tools the strip shows, as in Rhino and
 * Revit; clicking a tool opens its panel. The strip follows the open tool when
 * the app opens one by itself (for example Model after an import).
 *
 * The core tools come from app.ts; every module in the analysis registry
 * (analyses/index.ts) appears under its own `tab`, so a new analysis needs no
 * change here. Tabs with no tools are not shown.
 */
import type { AnalysisTab } from "./analyses/index";
import { h, clear } from "./dom";
import { RIBBON_ICONS } from "./ribbon-icons";

export type RibbonTab = "model" | AnalysisTab | "export";
/** Tab order, left to right (right to left in Arabic). */
export const RIBBON_TABS: readonly RibbonTab[] = ["model", "sun", "climate", "daylight", "energy", "urban", "comfort", "reports", "export"];

export interface RibbonItem {
  id: string;
  tab: RibbonTab;
  label: string;
  /** Shorter text on the button (the full label stays the tooltip). */
  short?: string;
  /** Key in RIBBON_ICONS. */
  icon: string;
}

/** Tools grouped by tab, in RIBBON_TABS order; empty tabs left out. Order within a tab is the order given. */
export function groupByTab(items: readonly RibbonItem[]): { tab: RibbonTab; items: RibbonItem[] }[] {
  return RIBBON_TABS.map((tab) => ({ tab, items: items.filter((i) => i.tab === tab) })).filter((g) => g.items.length > 0);
}

/** Icon of an analysis module by id (falls back to a grid). */
export const MODULE_ICONS: Record<string, string> = {
  skyDomes: "dome", pv: "pv", daylight: "window", sky: "skyview", solarAccess: "sunWindow", trees: "tree", groundTemp: "thermoSurface",
  outdoorComfort: "windPerson", crossVent: "ventHouse", shadingDesigner: "louvres", condensationCheck: "drop",
  futureClimate: "thermoAlert", overheatingCheck: "thermoHouse", greenPrechecks: "badgeCheck", carbon: "leaf",
  thermalBridges: "wallLayers", energyYear: "bolt", powerCut: "plug", siteBooklet: "book", massing: "cubeOut", codePacks: "clipboardCheck",
};

export function ribbonIcon(name: string, size = 22): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.6");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = RIBBON_ICONS[name] ?? RIBBON_ICONS.grid4; // fixed strings from ribbon-icons.ts only
  return svg;
}

export interface RibbonView {
  items: readonly RibbonItem[];
  /** Id of the open tool. */
  active: string;
  groupLabel(tab: RibbonTab): string;
  open(id: string): void;
}

/**
 * Draws the ribbon into `el`: every tool at once in one strip, in labelled groups with thin
 * dividers (Revit style), the group name under its buttons.
 */
export function renderRibbon(el: HTMLElement, v: RibbonView) {
  clear(el);
  const strip = h("div", { class: "ribbon-strip", role: "toolbar" });
  for (const g of groupByTab(v.items)) {
    const btns = h("div", { class: "ribbon-group-btns" });
    for (const i of g.items) {
      btns.append(
        h("button", {
          class: `ribbon-btn${i.id === v.active ? " active" : ""}`,
          title: i.label, "data-tool": i.id,
          "aria-pressed": i.id === v.active ? "true" : "false",
          onclick: () => v.open(i.id),
        }, ribbonIcon(i.icon, 19), h("span", { class: "ribbon-label" }, i.short ?? i.label)),
      );
    }
    const label = v.groupLabel(g.tab);
    strip.append(h("div", { class: "ribbon-group", role: "group", "aria-label": label, "data-group": g.tab }, btns, h("div", { class: "ribbon-group-label" }, label)));
  }
  el.append(strip);
  fit(el, strip);
}

/** Narrow window: buttons and labels shrink a step before the strip scrolls sideways. */
function fit(el: HTMLElement, strip: HTMLElement) {
  el.classList.remove("compact");
  if (strip.scrollWidth > strip.clientWidth + 1) el.classList.add("compact");
}
/** Re-fits the ribbon when the window changes size. */
export function watchRibbonFit(el: HTMLElement) {
  new ResizeObserver(() => { const s = el.querySelector<HTMLElement>(".ribbon-strip"); if (s) fit(el, s); }).observe(el);
}

const SVGNS = "http://www.w3.org/2000/svg";
/** Plan corner of the camera for each isometric (north up, as the views are named). */
const ISO_CORNER: Record<string, [number, number]> = { isoSW: [3.5, 20.5], isoSE: [20.5, 20.5], isoNE: [20.5, 3.5], isoNW: [3.5, 3.5] };

/**
 * Icon of a standard view: plan, elevation with its compass letter, isometric with a dot at the
 * camera's corner (north up), perspective. Never mirrored in Arabic: directions are the site's.
 */
export function viewIcon(view: string, letter = ""): SVGSVGElement {
  const corner = ISO_CORNER[view];
  const name = view === "top" ? "vTop" : view === "persp" ? "vPersp" : corner ? "vIso" : "vElev";
  const svg = ribbonIcon(name, 18);
  if (letter) {
    const tx = document.createElementNS(SVGNS, "text");
    tx.setAttribute("x", "12"); tx.setAttribute("y", "18.6"); tx.setAttribute("text-anchor", "middle");
    tx.setAttribute("font-size", "9.5"); tx.setAttribute("font-weight", "700"); tx.setAttribute("fill", "currentColor"); tx.setAttribute("stroke", "none");
    tx.textContent = letter;
    svg.append(tx);
  }
  if (corner) {
    const [x, y] = corner;
    const c = document.createElementNS(SVGNS, "circle");
    c.setAttribute("cx", String(x)); c.setAttribute("cy", String(y)); c.setAttribute("r", "2"); c.setAttribute("fill", "currentColor");
    const l = document.createElementNS(SVGNS, "path");
    l.setAttribute("d", `M${x} ${y}L${x + (12 - x) * 0.3} ${y + (12 - y) * 0.3}`);
    svg.append(c, l);
  }
  return svg;
}
