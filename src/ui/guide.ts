/**
 * "Preparing your model": an in-app guide that shows how to export a model for
 * the best accuracy. Opened from the Projects screen and the Model panel as a
 * large window (same dialog style as the Methods page). A second native window
 * was not used: the dialog works the same in the desktop app and the browser,
 * needs no extra permission in src-tauri, and follows the app's language and theme.
 * The text lives in guide-content.ts (English and Arabic).
 */
import { lang as appLang, onLang } from "../i18n";
import { GUIDE_LANG_KEY, guideToggleLabel, otherGuideLang, resolveGuideLang, type GuideLang } from "./guide-lang";
import { h } from "./dom";
import { diagramSvg } from "./guide-diagrams";
import { guideContent, GUIDE_SECTION_IDS, type Block, type GuideSectionId } from "./guide-content";
import { rich, showMethods } from "./methods";

let dlg: HTMLDialogElement | null = null;

/** The guide's own language: the last choice made with its toggle, else the app language. */
const lang = (): GuideLang => resolveGuideLang(localStorage.getItem(GUIDE_LANG_KEY), appLang());

/** Switches the guide's language in place, keeping the reader at the same section. */
function toggleLang() {
  const body = dlg?.querySelector<HTMLElement>(".m-body");
  let id: string | null = null, frac = 0;
  if (body) {
    const top = body.getBoundingClientRect().top;
    for (const sec of body.querySelectorAll<HTMLElement>(".m-sec")) {
      const r = sec.getBoundingClientRect();
      if (r.bottom > top + 8) { id = sec.id; frac = Math.max(0, (top - r.top) / Math.max(1, r.height)); break; }
    }
  }
  localStorage.setItem(GUIDE_LANG_KEY, otherGuideLang(lang()));
  render();
  const nb = dlg?.querySelector<HTMLElement>(".m-body");
  const sec = id ? dlg?.querySelector<HTMLElement>(`#${id}`) : null;
  if (nb && sec) nb.scrollTop += sec.getBoundingClientRect().top - nb.getBoundingClientRect().top + frac * sec.offsetHeight;
}

function blockEl(b: Block): HTMLElement {
  switch (b.k) {
    case "p": return h("p", {}, ...rich(b.t));
    case "note": return h("p", { class: "g-note" }, ...rich(b.t));
    case "h4": return h("h4", {}, b.t);
    case "ul": return h("ul", {}, ...b.items.map((x) => h("li", {}, ...rich(x))));
    case "ol": return h("ol", {}, ...b.items.map((x) => h("li", {}, ...rich(x))));
    case "table": return h("div", { class: "m-tablewrap" }, h("table", { class: "m-table g-table" },
      h("thead", {}, h("tr", {}, ...b.head.map((c) => h("th", { scope: "col" }, c)))),
      h("tbody", {}, ...b.rows.map((r) => h("tr", {}, ...r.map((c) => h("td", {}, ...rich(c)))))),
    ));
    case "svg": {
      const fig = h("figure", { class: "g-fig" }, h("div", { class: "g-svg", dir: "ltr" }), h("figcaption", {}, ...rich(b.cap)));
      (fig.firstChild as HTMLElement).innerHTML = diagramSvg(b.id, lang()); // static markup drawn in guide-diagrams.ts
      fig.setAttribute("role", "img");
      fig.setAttribute("aria-label", b.cap.replace(/\[\[|\]\]/g, ""));
      return fig;
    }
    case "methods": return h("p", {}, h("button", { class: "linklike", type: "button", onclick: () => showMethods(b.section) }, b.t));
  }
}

function build(): HTMLElement[] {
  const L = guideContent[lang()];
  const toc = h("nav", { class: "m-toc", "aria-label": L.contents },
    h("b", {}, L.contents),
    ...L.sections.map((s) => h("a", { href: `#guide-${s.id}`, onclick: (e: Event) => { e.preventDefault(); scrollTo(s.id); } }, s.title)),
  );
  const body = h("div", { class: "m-content" },
    h("p", {}, L.intro),
    ...L.sections.map((s) => h("section", { class: "m-sec", id: `guide-${s.id}`, "aria-labelledby": `guide-${s.id}-h` },
      h("h3", { id: `guide-${s.id}-h` }, s.title), ...s.blocks.map(blockEl))),
  );
  return [
    h("header", { class: "m-head" },
      h("h2", {}, L.title),
      h("div", { class: "spacer" }),
      h("button", { class: "btn g-lang", type: "button", lang: otherGuideLang(lang()), onclick: toggleLang }, guideToggleLabel(lang())),
      h("button", { class: "btn", onclick: () => window.print() }, L.print),
      h("button", { class: "btn primary", onclick: () => dlg?.close() }, L.close),
    ),
    h("div", { class: "m-body" }, toc, body),
  ];
}

function scrollTo(id: GuideSectionId) {
  dlg?.querySelector(`#guide-${id}`)?.scrollIntoView({ block: "start" });
}

function render() {
  if (!dlg) return;
  dlg.replaceChildren(...build());
  dlg.setAttribute("aria-label", guideContent[lang()].title);
  dlg.dir = lang() === "ar" ? "rtl" : "ltr";
  dlg.lang = lang();
}

onLang(() => {
  if (!dlg?.open || localStorage.getItem(GUIDE_LANG_KEY)) return; // once chosen, the guide keeps its own language
  const top = dlg.querySelector(".m-body")?.scrollTop ?? 0;
  render();
  const nb = dlg.querySelector(".m-body");
  if (nb) nb.scrollTop = top;
});

/** Opens the guide, scrolled to a section when one is given. */
export function showGuide(section?: GuideSectionId) {
  if (dlg?.open) { if (section) scrollTo(section); return; }
  dlg = h("dialog", { class: "methods guide" }) as HTMLDialogElement;
  dlg.addEventListener("close", () => { dlg?.remove(); dlg = null; });
  render();
  document.body.append(dlg);
  dlg.showModal();
  if (section) scrollTo(section);
}

/** Label of the button that opens the guide, in the current language. */
export const guideButtonLabel = () => guideContent[appLang()].button;
export { GUIDE_SECTION_IDS };
