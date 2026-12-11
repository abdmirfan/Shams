/**
 * Material library part of the Methods page: the full source list (with how
 * each was read) and, per material, the one value of each property, its
 * status, sources and the note with the range across sources and why the
 * value was chosen. Generated from the library data, so it cannot drift.
 */
import { lang } from "../i18n";
import { builtinMaterials, CONSTRUCTIONS, constructionU, formatValue, LIBRARY_VERSION, MATERIAL_SOURCES } from "../materials/library";
import { energyRoughness, ROUGHNESS_MULTIPLIER } from "../materials/energy";
import { categoryLabel, CATEGORY_ORDER, PROPERTY_ORDER, propLabel, statusLabel } from "../materials/strings";
import { AIR_GAP, surfaceResistances } from "../materials/uvalue";
import { h } from "./dom";

const L = {
  en: { list: "Library {v}: every material", constr: "Typical constructions (ISO 6946)", u: "U value", layers: "Layers, outside first", unsourced: "not found in a primary source", srcList: "Sources of the material library", rough: "Surface roughness for energy (EnergyPlus class)", interior: "room on both faces: Rsi on both sides", ground: "on the ground: no U shown (ISO 13370: depends on floor size and perimeter)", rLayers: "R of the layers", air: "air layer (ISO 6946 Table 8)" },
  ar: { list: "المكتبة {v}: كل المواد", constr: "تراكيب نموذجية (ISO 6946)", u: "قيمة U", layers: "الطبقات من الخارج", unsourced: "لم تُوجد في مصدر أولي", srcList: "مصادر مكتبة المواد", rough: "خشونة السطح لحساب الطاقة (صنف EnergyPlus)", interior: "غرفة على الوجهين: مقاومة سطحية داخلية على الجانبين", ground: "على التربة: لا تُعرض قيمة U (ISO 13370: تعتمد على مساحة الأرضية ومحيطها)", rLayers: "مقاومة الطبقات", air: "طبقة هواء (ISO 6946 جدول 8)" },
};

export function materialSourceItems(): HTMLElement[] {
  return Object.entries(MATERIAL_SOURCES).map(([id, s]) =>
    h("li", { dir: "ltr" }, `[${id}] ${s.citation}`, s.url ? h("span", {}, " ", h("a", { href: s.url, target: "_blank", rel: "noopener" }, s.url)) : null,
      s.access ? h("span", { class: "muted" }, ` — ${s.access}`) : null));
}

export function materialsMethodsExtra(): HTMLElement[] {
  const T = L[lang()];
  const name = (n: { en: string; ar: string }) => (lang() === "ar" ? n.ar : n.en);
  const out: HTMLElement[] = [h("h4", {}, T.list.replace("{v}", LIBRARY_VERSION))];
  for (const cat of CATEGORY_ORDER) {
    const ms = builtinMaterials().filter((m) => m.category === cat);
    if (!ms.length) continue;
    out.push(h("h5", {}, categoryLabel(cat)));
    for (const m of ms) {
      const rows: HTMLElement[] = [];
      for (const k of PROPERTY_ORDER) {
        const p = m.props[k];
        if (!p) continue;
        rows.push(h("tr", {},
          h("td", {}, propLabel(k)),
          h("td", { dir: "ltr" }, formatValue(k, p.value)),
          h("td", {}, statusLabel(p.status)),
          h("td", { dir: "ltr" }, p.sources.map((s) => `[${s.id}] ${s.where}`).join("; "), p.note ? h("div", { class: "small m-note" }, p.note) : null)));
      }
      const r = energyRoughness(m.id);
      rows.push(h("tr", {},
        h("td", {}, T.rough),
        h("td", { dir: "ltr" }, `${r.value} (Rf ${ROUGHNESS_MULTIPLIER[r.value].rf.toFixed(2)})`),
        h("td", {}, statusLabel(r.status)),
        h("td", { dir: "ltr" }, r.sources.map((s) => `[${s.id}] ${s.where}`).join("; "), r.note ? h("div", { class: "small m-note" }, r.note) : null)));
      const missing = (m.unsourced ?? []).filter((k) => !m.props[k]);
      out.push(h("details", { class: "m-material" },
        h("summary", {}, name(m.names), h("span", { class: "muted small", dir: "ltr" }, ` · ${m.id}`)),
        m.note ? h("p", { class: "small" }, m.note) : null,
        h("div", { class: "m-tablewrap" }, h("table", { class: "m-table small" }, h("tbody", {}, ...rows))),
        missing.length ? h("p", { class: "small muted" }, `${missing.map(propLabel).join(", ")}: ${T.unsourced}`) : null,
      ));
    }
  }
  out.push(h("h4", {}, T.constr));
  for (const c of CONSTRUCTIONS) {
    const u = constructionU(c);
    out.push(h("p", { class: "small" },
      h("b", {}, name(c.names)),
      ...(c.exposure === "ground"
        ? [` · ${T.rLayers} `, h("bdi", { dir: "ltr" }, `${(u.rTotal - surfaceResistances(c.kind, "ground")).toFixed(2)} m²K/W`)]
        : [` · ${T.u} `, h("bdi", { dir: "ltr" }, `${u.uValue.toFixed(2)} W/m²K`)]),
      c.exposure === "interior" || c.exposure === "ground" ? ` (${T[c.exposure]})` : "", ` · ${T.layers}: `,
      h("bdi", { dir: "ltr" }, c.layers.map((l) => `${l.material === AIR_GAP ? T.air : l.material} ${Math.round(l.thickness * 1000)} mm${l.bridge ? ` (+${Math.round(l.bridge.fraction * 100)} % ${l.bridge.material})` : ""}`).join(" | ")),
      h("br", {}), h("span", { class: "muted" }, c.note)));
  }
  return out;
}
