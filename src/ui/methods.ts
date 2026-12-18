/**
 * "Methods and validation": what each analysis does, its sources, assumptions
 * and limits, and how it was checked. Opened from the Projects screen and from
 * the "How is this calculated?" link in each analysis panel.
 * The text lives in methods-content.ts (English and Arabic).
 */
import { lang, onLang, t } from "../i18n";
import { h } from "./dom";
import { methodsContent, SECTION_IDS as ALL_SECTION_IDS, SOURCES, type Section, type SectionId } from "./methods-content";
import { isMethodsSectionHidden } from "./analyses/hidden";
import { TREE_EDITS_AR, TREE_EDITS_EN, treeTextHidden, withoutTreeText } from "./methods-trees";
import { hiddenTextEdits } from "./methods-hidden";

/** Sections shown: not those of hidden analyses (src/ui/analyses/hidden.ts). */
const SECTION_IDS: SectionId[] = ALL_SECTION_IDS.filter((id) => !isMethodsSectionHidden(id));
import { materialSourceItems, materialsMethodsExtra } from "./methods-materials";
import { FORMULAS, FORMULA_LABELS, type Eq, type Sym } from "./methods-formulas";
import { MATHML } from "./methods-formulas.mathml";
import { diagram } from "./methods-diagrams";

let dlg: HTMLDialogElement | null = null;
let target: SectionId | null = null;

/** Text with [[...]] runs shown left-to-right in their own bidi isolate. */
export function rich(s: string): (Node | string)[] {
  return s.split(/\[\[(.+?)\]\]/).map((part, i) => (i % 2 ? h("bdi", { dir: "ltr" }, part) : part));
}

/** MathML of a TeX string, rendered ahead of time (tools/methods/render-math.mjs); the TeX itself if missing. */
function math(tex: string, display: boolean): Node {
  const m = MATHML[(display ? "D" : "I") + tex];
  if (!m) return h("code", { dir: "ltr" }, tex);
  const tpl = document.createElement("template");
  tpl.innerHTML = m;
  return tpl.content.firstChild ?? h("code", { dir: "ltr" }, tex);
}

function symbolRow(w: Sym, ar: boolean): HTMLElement {
  return h("tr", {},
    h("td", { class: "m-sym", dir: "ltr" }, math(w.tex, false)),
    h("td", {}, ...rich(ar ? w.ar : w.en)),
    h("td", { class: "m-unit", dir: "ltr" }, w.unit ?? ""),
  );
}

function equationEl(e: Eq, no: string, ar: boolean, F: (typeof FORMULA_LABELS)["en" | "ar"]): HTMLElement {
  const card = h("div", { class: "m-eq" },
    h("div", { class: "m-eq-head" }, h("span", { class: "m-eq-title" }, ar ? e.ar : e.en), h("span", { class: "m-eq-no", dir: "ltr" }, `(${no})`)),
    h("div", { class: "m-eq-math", dir: "ltr" }, math(e.tex, true)),
  );
  if (e.where?.length) {
    card.append(h("table", { class: "m-where" },
      h("thead", {}, h("tr", {}, h("th", { scope: "col" }, F.symbol), h("th", { scope: "col" }, F.meaning), h("th", { scope: "col" }, F.unit))),
      h("tbody", {}, ...e.where.map((w) => symbolRow(w, ar))),
    ));
  }
  const note = ar ? e.noteAr : e.noteEn;
  if (note) card.append(h("p", { class: "m-eq-note" }, ...rich(note)));
  return card;
}

/** The "Equations" block of a section: optional diagram, then numbered equation cards in groups. */
function formulasEl(id: SectionId): HTMLElement[] {
  const f = FORMULAS[id];
  if (!f) return [];
  const ar = lang() === "ar";
  const F = FORMULA_LABELS[ar ? "ar" : "en"];
  const secNo = SECTION_IDS.indexOf(id) + 1;
  let n = 0;
  const out: HTMLElement[] = [h("h4", {}, F.equations)];
  if (f.diagram) {
    const cap = F.figures[f.diagram];
    out.push(h("figure", { class: "m-fig" }, diagram(f.diagram, cap.replace(/\[\[|\]\]/g, "")), h("figcaption", {}, ...rich(cap))));
  }
  for (const g of f.groups) {
    out.push(h("div", { class: "m-eqgroup" }, h("h5", {}, ar ? g.ar : g.en), ...g.eqs.map((e) => equationEl(e, `${secNo}.${++n}`, ar, F))));
  }
  return out;
}

function sectionEl(s: Section, L: (typeof methodsContent)["en"]) {
  const lab = L.labels;
  const el = h("section", { class: "m-sec", id: `methods-${s.id}`, "aria-labelledby": `methods-${s.id}-h` },
    h("h3", { id: `methods-${s.id}-h` }, s.title),
    h("h4", {}, lab.method), h("p", {}, ...rich(s.method)),
    ...formulasEl(s.id),
    h("h4", {}, lab.sources), h("ul", { class: "m-src" }, ...(s.id === "materials" ? materialSourceItems() : s.sources.map((k) => h("li", { dir: "ltr" }, SOURCES[k])))),
    h("h4", {}, lab.limits), h("ul", {}, ...s.limits.map((x) => h("li", {}, ...rich(x)))),
  );
  if (s.validation) {
    const v = s.validation;
    el.append(
      h("h4", {}, lab.validation),
      h("div", { class: "m-tablewrap" }, h("table", { class: "m-table" },
        h("thead", {}, h("tr", {}, ...v.head.map((c) => h("th", { scope: "col" }, c)))),
        h("tbody", {}, ...v.rows.map((r) => h("tr", {}, ...r.map((c) => h("td", {}, ...rich(c)))))),
      )),
      ...(v.note ? [h("p", { class: "small m-note" }, ...rich(v.note))] : []),
    );
  }
  if (s.extra?.length) el.append(...s.extra.map((x) => h("p", {}, ...rich(x))));
  if (s.id === "materials") el.append(...materialsMethodsExtra()); // every material with its value, status, sources and notes
  if (s.id === "weather") {
    el.append(h("h4", {}, L.weather.creditTitle), h("p", { class: "small m-credit", dir: "ltr" }, L.weather.credit));
  }
  return el;
}

function build(): HTMLElement[] {
  const T = t().methods;
  // Text about hidden tools (trees, daylight, energy) is edited out while they are hidden (review ACC-10).
  const edits = [...(treeTextHidden() ? (lang() === "ar" ? TREE_EDITS_AR : TREE_EDITS_EN) : []), ...hiddenTextEdits(lang())];
  const L = edits.length ? withoutTreeText(methodsContent[lang()], edits) : methodsContent[lang()];
  const byId = new Map(L.sections.map((s) => [s.id, s]));
  const toc = h("nav", { class: "m-toc", "aria-label": L.contents },
    h("b", {}, L.contents),
    ...SECTION_IDS.map((id) => h("a", {
      href: `#methods-${id}`,
      onclick: (e: Event) => { e.preventDefault(); scrollTo(id); },
    }, byId.get(id)!.title)),
    ...(L.planned.items.length ? [h("a", { href: "#methods-planned", onclick: (e: Event) => { e.preventDefault(); scrollTo("planned"); } }, L.planned.title)] : []),
  );
  const body = h("div", { class: "m-content" },
    h("p", {}, L.intro),
    h("p", {}, ...rich(FORMULA_LABELS[lang() === "ar" ? "ar" : "en"].intro)),
    ...SECTION_IDS.map((id) => sectionEl(byId.get(id)!, L)),
    ...(L.planned.items.length ? [h("section", { class: "m-sec", id: "methods-planned" },
      h("h3", {}, L.planned.title),
      h("ul", {}, ...L.planned.items.map((x) => h("li", {}, x))),
    )] : []),
  );
  return [
    h("header", { class: "m-head" },
      h("h2", {}, T.title),
      h("div", { class: "spacer" }),
      h("button", { class: "btn", onclick: () => window.print() }, L.labels.print),
      h("button", { class: "btn primary", onclick: () => dlg?.close() }, T.close),
    ),
    h("div", { class: "m-body" }, toc, body),
  ];
}

function scrollTo(id: SectionId | "planned" | null) {
  if (!dlg || !id) return;
  dlg.querySelector(`#methods-${id}`)?.scrollIntoView({ block: "start" });
}

function render() {
  if (!dlg) return;
  dlg.replaceChildren(...build());
  dlg.setAttribute("aria-label", t().methods.title);
  dlg.dir = lang() === "ar" ? "rtl" : "ltr";
}

onLang(() => {
  if (!dlg?.open) return;
  const body = dlg.querySelector(".m-body");
  const top = body?.scrollTop ?? 0;
  render();
  const nb = dlg.querySelector(".m-body");
  if (nb) nb.scrollTop = top;
});

/** Opens the page, scrolled to a section when one is given. */
export function showMethods(section?: SectionId) {
  target = section ?? null;
  if (dlg?.open) { scrollTo(target); return; }
  dlg = h("dialog", { class: "methods" }) as HTMLDialogElement;
  dlg.addEventListener("close", () => { dlg?.remove(); dlg = null; });
  render();
  document.body.append(dlg);
  dlg.showModal();
  scrollTo(target);
}

/** The small "How is this calculated?" link for an analysis panel. */
export function methodsLink(section: SectionId) {
  return h("button", { class: "linklike", type: "button", onclick: () => showMethods(section) }, t().methods.link);
}
