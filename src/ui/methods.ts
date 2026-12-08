/**
 * "Methods and validation": what each analysis does, its sources, assumptions
 * and limits, and how it was checked. Opened from the Projects screen and from
 * the "How is this calculated?" link in each analysis panel.
 * The text lives in methods-content.ts (English and Arabic).
 */
import { lang, onLang, t } from "../i18n";
import { h } from "./dom";
import { methodsContent, SECTION_IDS, SOURCES, type Section, type SectionId } from "./methods-content";
import { materialSourceItems, materialsMethodsExtra } from "./methods-materials";

let dlg: HTMLDialogElement | null = null;
let target: SectionId | null = null;

/** Text with [[...]] runs shown left-to-right in their own bidi isolate. */
export function rich(s: string): (Node | string)[] {
  return s.split(/\[\[(.+?)\]\]/).map((part, i) => (i % 2 ? h("bdi", { dir: "ltr" }, part) : part));
}

function sectionEl(s: Section, L: (typeof methodsContent)["en"]) {
  const lab = L.labels;
  const el = h("section", { class: "m-sec", id: `methods-${s.id}`, "aria-labelledby": `methods-${s.id}-h` },
    h("h3", { id: `methods-${s.id}-h` }, s.title),
    h("h4", {}, lab.method), h("p", {}, ...rich(s.method)),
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
  const L = methodsContent[lang()];
  const byId = new Map(L.sections.map((s) => [s.id, s]));
  const toc = h("nav", { class: "m-toc", "aria-label": L.contents },
    h("b", {}, L.contents),
    ...SECTION_IDS.map((id) => h("a", {
      href: `#methods-${id}`,
      onclick: (e: Event) => { e.preventDefault(); scrollTo(id); },
    }, byId.get(id)!.title)),
    h("a", { href: "#methods-planned", onclick: (e: Event) => { e.preventDefault(); scrollTo("planned"); } }, L.planned.title),
  );
  const body = h("div", { class: "m-content" },
    h("p", {}, L.intro),
    ...SECTION_IDS.map((id) => sectionEl(byId.get(id)!, L)),
    h("section", { class: "m-sec", id: "methods-planned" },
      h("h3", {}, L.planned.title),
      h("ul", {}, ...L.planned.items.map((x) => h("li", {}, x))),
    ),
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
