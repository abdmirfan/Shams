/**
 * Material UI: the picker of the "Material" target of the Assign tool, the
 * Materials section of the Model panel (in use, per layer, reset), the source
 * detail dialog (the only place, with the Methods page, where ranges across
 * sources are shown) and the form for custom materials.
 */
import type * as THREE from "three";
import { fmt, lang } from "../i18n";
import type { ImportReport } from "../import/types";
import { objectCount } from "../import/objectroles";
import { allMaterials, formatValue, getMaterial, LIBRARY_VERSION, MATERIAL_SOURCES, newCustomId, saveCustomMaterial, searchMaterials } from "../materials/library";
import { effectiveValue, materialsInUse, objectMaterial } from "../materials/scene";
import { categoryLabel, CATEGORY_ORDER, methodLabel, mt, PROPERTY_ORDER, propLabel, statusLabel } from "../materials/strings";
import type { Category, Material, PropertyKey, PropertyValue } from "../materials/types";
import type { AssignTool } from "../viewport/assign";
import { h } from "./dom";

export const materialName = (id: string): string => {
  const m = getMaterial(id);
  return m ? (lang() === "ar" ? m.names.ar : m.names.en) : id;
};

/** Text for the hover tip while the Material target is on. */
export function materialTip(root: THREE.Object3D, layer: string, index: number): string {
  const om = objectMaterial(root, layer, index);
  if (!om) return "";
  const how = methodLabel(om.method) + (om.mixed ? ` · ${mt().mixed}` : "");
  return fmt(mt().tip, { name: materialName(om.id), how });
}

/** <option>s of every material, grouped by category, optionally filtered. */
function options(list: Material[], selected: string | null, withAuto: boolean): (HTMLOptionElement | HTMLOptGroupElement)[] {
  const out: (HTMLOptionElement | HTMLOptGroupElement)[] = [];
  if (withAuto) out.push(h("option", { value: "", selected: selected === null }, mt().automatic));
  for (const cat of CATEGORY_ORDER) {
    const ms = list.filter((m) => m.category === cat);
    if (!ms.length) continue;
    out.push(h("optgroup", { label: categoryLabel(cat) },
      ...ms.map((m) => h("option", { value: m.id, selected: m.id === selected }, (lang() === "ar" ? m.names.ar : m.names.en) + (m.custom ? ` · ${mt().custom}` : "")))));
  }
  return out;
}

let lastQuery = "";

/** Picker of the "Material" target: search (English or Arabic), list, sources, new material. */
export function materialPicker(assign: AssignTool): HTMLElement {
  const T = mt();
  const list = h("select", { class: "material-list", size: 8, "aria-label": T.target }) as HTMLSelectElement;
  const fill = (q: string) => list.replaceChildren(...options(searchMaterials(q, allMaterials()), assign.material, true));
  fill(lastQuery);
  list.addEventListener("change", () => assign.setMaterial(list.value || null)); // the panel is redrawn: the query is kept
  const search = h("input", { type: "search", class: "material-search", placeholder: T.search, "aria-label": T.search, value: lastQuery }) as HTMLInputElement;
  search.addEventListener("input", () => { lastQuery = search.value; fill(search.value); });
  return h("div", { class: "material-picker" },
    search,
    list,
    h("div", { class: "row-buttons" },
      h("button", { class: "btn", disabled: !assign.material, onclick: () => assign.material && showMaterialDetail(assign.material) }, T.details),
      h("button", { class: "btn", onclick: () => showCustomMaterialForm((id) => assign.setMaterial(id)) }, T.newMaterial),
    ),
    h("p", { class: "muted small" }, T.help),
  );
}

/** The Materials section of the Model panel. */
export function materialsSection(root: THREE.Object3D, report: ImportReport, assign: AssignTool, rerender: () => void): HTMLElement {
  const T = mt();
  const el = h("div", { class: "materials" }, h("h3", {}, T.title), h("p", { class: "muted small" }, T.hint));

  // In use, by area: worked out when opened (it walks every triangle once; cached per layer after that).
  const use = h("details", { class: "materials-use" }, h("summary", {}, T.inUse));
  use.addEventListener("toggle", () => {
    if (!use.open || use.dataset.filled) return;
    use.dataset.filled = "1";
    const rows = materialsInUse(root);
    const total = rows.reduce((k, u) => k + u.area, 0) || 1;
    const table = h("table", { class: "materials-table small" });
    for (const u of rows.slice(0, 20)) {
      const how = Object.entries(u.byMethod).sort((x, y) => (y[1] ?? 0) - (x[1] ?? 0)).slice(0, 2)
        .map(([k, v]) => `${methodLabel(k as never)} ${Math.round((100 * (v ?? 0)) / (u.area || 1))} %`).join(", ");
      table.append(h("tr", {},
        h("td", {}, h("button", { class: "linklike", onclick: () => showMaterialDetail(u.id) }, materialName(u.id))),
        h("td", { class: "num" }, `${Math.round((100 * u.area) / total)} %`),
        h("td", { class: "muted" }, how)));
    }
    use.append(rows.length ? table : h("p", { class: "muted small" }, T.none));
  });
  el.append(use);

  // Clicked materials: count and reset.
  const clicked = Object.values(report.objectMaterials ?? {}).reduce((k, m) => k + Object.keys(m).length, 0);
  if (clicked) {
    el.append(h("p", { class: "muted small" }, fmt(clicked === 1 ? T.clickedOne : T.clickedMany, { n: clicked }), " · ",
      h("button", { class: "linklike", onclick: () => { assign.clearMaterials(); rerender(); } }, T.reset)));
  }

  // Per-layer material.
  const layers = h("details", { class: "materials-layers", open: !!report.layerMaterials && Object.keys(report.layerMaterials).length > 0 },
    h("summary", {}, T.byLayer), h("p", { class: "muted small" }, T.byLayerHint));
  const all = allMaterials();
  for (const layer of report.layers) {
    if (!objectCount(root, layer) && !report.layerTriangles?.[layer]) continue;
    const sel = h("select", { "aria-label": `${T.byLayer}: ${layer}` }, ...options(all, report.layerMaterials?.[layer] ?? null, true)) as HTMLSelectElement;
    sel.addEventListener("change", () => { assign.setLayerMaterial(layer, sel.value || null); rerender(); });
    layers.append(h("div", { class: "field" }, h("span", { title: layer }, layer), sel));
  }
  el.append(layers, h("p", { class: "muted small" }, fmt(T.library, { v: LIBRARY_VERSION })));
  return el;
}

/** Source detail: every property with its one value, status, sources and (here only) the notes with ranges. */
export function showMaterialDetail(id: string) {
  const T = mt();
  const m = getMaterial(id);
  if (!m) return;
  const rows: HTMLElement[] = [];
  for (const k of PROPERTY_ORDER) {
    const p = m.props[k];
    if (p) {
      rows.push(h("tr", {},
        h("th", {}, propLabel(k)),
        h("td", { class: "num", dir: "ltr" }, formatValue(k, p.value)),
        h("td", {}, statusLabel(p.status)),
        h("td", {}, ...sourceList(p)),
      ));
      if (p.note) rows.push(h("tr", { class: "note" }, h("td", { colspan: 4, class: "muted small" }, p.note)));
    }
  }
  const missing = (m.unsourced ?? []).filter((k) => !m.props[k]);
  const fallback = missing.map((k) => {
    const e = effectiveValue(m.id, k);
    return e ? `${propLabel(k)}: ${fmt(T.fromDefault, { v: formatValue(k, e.value) })}` : propLabel(k);
  });
  const dlg = h("dialog", { class: "material-detail" },
    h("h3", {}, lang() === "ar" ? m.names.ar : m.names.en, h("span", { class: "muted small", dir: "ltr" }, ` · ${m.id}`)),
    h("p", { class: "muted small" }, lang() === "ar" ? m.names.en : m.names.ar, " · ", categoryLabel(m.category)),
    m.note ? h("p", { class: "small" }, m.note) : null,
    h("table", { class: "materials-table small" },
      h("tr", {}, h("th", {}, T.property), h("th", {}, T.value), h("th", {}, T.status), h("th", {}, T.sources)),
      ...rows),
    m.glazing ? h("p", { class: "small" }, `${T.glazing}: `, m.glazing.panes.map((p, i) =>
      p.name + (i < m.glazing!.gaps.length ? ` + ${fmt(T.gap, { mm: Math.round(m.glazing!.gaps[i] * 1000) })} + ` : "")).join("")) : null,
    missing.length ? h("p", { class: "small" }, T.unsourced, " ", fallback.join(" · ")) : null,
    h("form", { method: "dialog" }, h("button", { class: "btn primary" }, T.close)),
  ) as HTMLDialogElement;
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

function sourceList(p: PropertyValue): HTMLElement[] {
  return p.sources.map((s) => {
    const src = MATERIAL_SOURCES[s.id];
    const text = src ? src.citation : s.id; // custom materials keep the citation the user typed
    return h("div", { class: "material-source", dir: "ltr" },
      src?.url ? h("a", { href: src.url, target: "_blank", rel: "noopener" }, text) : text,
      s.where ? h("span", { class: "muted" }, ` — ${s.where}`) : null);
  });
}

const CUSTOM_PROPS: PropertyKey[] = ["visRefl", "solAbs", "emissivity", "conductivity", "density", "specificHeat", "mu", "vt", "shgc", "uValue"];

/** Form for a custom material: names, category, and values each with its source. Saved in the project. */
export function showCustomMaterialForm(onSaved: (id: string) => void) {
  const T = mt();
  const en = h("input", { type: "text", maxLength: 120 }) as HTMLInputElement;
  const ar = h("input", { type: "text", maxLength: 120, dir: "rtl" }) as HTMLInputElement;
  const cat = h("select", {}, ...CATEGORY_ORDER.filter((c) => c !== "generic").map((c) => h("option", { value: c }, categoryLabel(c)))) as HTMLSelectElement;
  const personal = h("input", { type: "checkbox" }) as HTMLInputElement;
  const err = h("p", { class: "warn", hidden: true }, T.invalid);
  const inputs = CUSTOM_PROPS.map((k) => ({
    k,
    v: h("input", { type: "number", step: "any", class: "num", dir: "ltr" }) as HTMLInputElement,
    src: h("input", { type: "text", maxLength: 300, placeholder: T.source }) as HTMLInputElement,
    where: h("input", { type: "text", maxLength: 300, placeholder: T.where }) as HTMLInputElement,
  }));
  const dlg = h("dialog", { class: "material-detail" },
    h("h3", {}, T.customTitle),
    h("p", { class: "muted small" }, T.customHint),
    h("div", { class: "field" }, h("label", {}, T.nameEn), en),
    h("div", { class: "field" }, h("label", {}, T.nameAr), ar),
    h("div", { class: "field" }, h("label", {}, T.category), cat),
    h("table", { class: "materials-table small" },
      h("tr", {}, h("th", {}, T.property), h("th", {}, T.value), h("th", {}, T.source), h("th", {}, T.where)),
      ...inputs.map((i) => h("tr", {}, h("th", {}, propLabel(i.k)), h("td", {}, i.v), h("td", {}, i.src), h("td", {}, i.where)))),
    h("label", { class: "small" }, personal, " ", T.personal),
    err,
    h("div", { class: "row-buttons" },
      h("button", { class: "btn", onclick: () => dlg.close() }, T.cancel),
      h("button", {
        class: "btn primary",
        onclick: () => {
          const props: Partial<Record<PropertyKey, PropertyValue>> = {};
          for (const i of inputs) {
            const v = i.v.valueAsNumber;
            if (!Number.isFinite(v) || !i.src.value.trim()) continue;
            props[i.k] = { value: v, status: "checked", sources: [{ id: i.src.value.trim(), where: i.where.value.trim() }] };
          }
          const name = en.value.trim() || ar.value.trim();
          const m: Material = { id: newCustomId(name), names: { en: en.value.trim(), ar: ar.value.trim() }, category: cat.value as Category, props, custom: true };
          if (!name || !Object.keys(props).length) { err.hidden = false; return; }
          try {
            saveCustomMaterial(m, personal.checked);
          } catch {
            err.hidden = false;
            return;
          }
          dlg.close();
          onSaved(m.id);
        },
      }, T.save),
    ),
  ) as HTMLDialogElement;
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}
