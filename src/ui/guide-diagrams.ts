/**
 * Small inline SVG diagrams for the "Preparing your model" guide, drawn here
 * (no external images). Colours come from CSS classes (styles.css, gd-*), so
 * they follow the light and dark themes. Text inside them is language-neutral
 * (layer names, N, axes); the caption carries the explanation.
 */
import type { DiagramId } from "./guide-content";

type L = "en" | "ar";
/** Words drawn inside the diagrams, per language. Layer names shown are ones the importer really reads as context (CONTEXT_WORDS) or glass (GLASS_WORDS). */
export const DIAGRAM_LABELS: Record<L, Record<string, string>> = {
  en: { bA: "Building_A", bB: "Building_B", ctx: "Context", terr: "Terrain", walls: "Walls", glass: "Glass", closed: "closed", open: "open", party: "party walls", north: "N (+Y)", east: "E (+X)", up: "Z up" },
  ar: { bA: "مبنى_أ", bB: "مبنى_ب", ctx: "محيط", terr: "موقع", walls: "جدران", glass: "زجاج", closed: "مغلق", open: "مفتوح", party: "جدار مشترك", north: "شمال (+Y)", east: "شرق (+X)", up: "Z لأعلى" },
};

const row = (y: number, cls: string, label: string) =>
  `<rect x="8" y="${y}" width="110" height="22" rx="4" class="gd-row"/><rect x="14" y="${y + 6}" width="10" height="10" rx="2" class="${cls}"/><text x="30" y="${y + 15}" class="gd-t">${label}</text>`;

const make = (K: Record<string, string>): Record<DiagramId, string> => ({
  layers: `<svg viewBox="0 0 340 150" role="img" aria-hidden="true">
    ${row(14, "gd-bld", K.bA)}${row(42, "gd-bld", K.bB)}${row(70, "gd-ctx", K.ctx)}${row(98, "gd-ctx", K.terr)}
    <rect x="140" y="8" width="192" height="134" rx="6" class="gd-frame"/>
    <rect x="152" y="20" width="44" height="30" class="gd-ctx"/><rect x="152" y="64" width="44" height="26" class="gd-ctx"/><rect x="152" y="104" width="44" height="26" class="gd-ctx"/>
    <rect x="212" y="30" width="46" height="50" class="gd-bld"/><rect x="266" y="30" width="54" height="34" class="gd-bld"/>
    <rect x="212" y="98" width="38" height="32" class="gd-ctx"/><rect x="262" y="84" width="58" height="46" class="gd-ctx"/>
  </svg>`,
  glass: `<svg viewBox="0 0 340 150" role="img" aria-hidden="true">
    ${row(14, "gd-wall", K.walls)}${row(42, "gd-glass", K.glass)}${row(70, "gd-ctx", K.ctx)}
    <rect x="140" y="8" width="192" height="134" rx="6" class="gd-frame"/>
    <rect x="156" y="22" width="160" height="110" class="gd-wall"/>
    <g class="gd-glass"><rect x="168" y="34" width="30" height="34"/><rect x="212" y="34" width="30" height="34"/><rect x="256" y="34" width="30" height="34"/><rect x="168" y="84" width="30" height="34"/><rect x="212" y="84" width="30" height="34"/><rect x="256" y="84" width="30" height="34"/></g>
  </svg>`,
  solids: `<svg viewBox="0 0 340 150" role="img" aria-hidden="true">
    <g class="gd-line">
      <polygon points="30,60 80,60 80,110 30,110" class="gd-wall"/><polygon points="30,60 50,42 100,42 80,60" class="gd-wall"/><polygon points="80,60 100,42 100,92 80,110" class="gd-wall"/>
      <polygon points="140,60 190,60 190,110 140,110" class="gd-wall"/><polygon points="190,60 210,42 210,92 190,110" class="gd-wall"/><polyline points="140,60 160,42 210,42" fill="none" stroke-dasharray="4 3"/>
      <rect x="250" y="70" width="26" height="40" class="gd-wall"/><rect x="276" y="70" width="26" height="40" class="gd-wall"/><rect x="302" y="70" width="26" height="40" class="gd-wall"/>
    </g>
    <text x="65" y="136" class="gd-t gd-mid">${K.closed}</text><text x="175" y="136" class="gd-t gd-mid">${K.open}</text><text x="289" y="136" class="gd-t gd-mid">${K.party}</text>
    <text x="65" y="26" class="gd-ok gd-mid">&#10003;</text><text x="175" y="26" class="gd-bad gd-mid">&#10007;</text><text x="289" y="26" class="gd-ok gd-mid">&#10003;</text>
  </svg>`,
  north: `<svg viewBox="0 0 340 150" role="img" aria-hidden="true">
    <rect x="110" y="40" width="120" height="70" class="gd-bld"/>
    <line x1="40" y1="130" x2="40" y2="40" class="gd-axis"/><polygon points="40,32 34,46 46,46" class="gd-arrow"/><text x="52" y="40" class="gd-t">${K.north}</text>
    <line x1="40" y1="130" x2="130" y2="130" class="gd-axis"/><polygon points="138,130 124,124 124,136" class="gd-arrow"/><text x="146" y="134" class="gd-t">${K.east}</text>
    <text x="270" y="90" class="gd-t">${K.up}</text>
  </svg>`,
});
const BY_LANG: Record<L, Record<DiagramId, string>> = { en: make(DIAGRAM_LABELS.en), ar: make(DIAGRAM_LABELS.ar) };

export function diagramSvg(id: DiagramId, lang: L = "en"): string {
  return BY_LANG[lang][id];
}
