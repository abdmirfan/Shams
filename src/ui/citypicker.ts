/** City picker: a small search box over a list, Baghdad first then alphabetical in the current language. */
import { lang, t } from "../i18n";
import { sortedSites } from "../site";
import { h } from "./dom";

export function cityPicker(selectedId: string, onPick: (id: string) => void): HTMLElement {
  const T = t();
  const L = lang();
  const sites = sortedSites(L);
  const select = h("select", {
    "aria-label": T.site.city,
    onchange: (e: Event) => onPick((e.target as HTMLSelectElement).value),
  }) as HTMLSelectElement;
  const fill = (q: string) => {
    const needle = q.trim().toLowerCase();
    const cur = select.value || selectedId;
    select.replaceChildren();
    for (const s of sites) {
      const hit = !needle || s.name.en.toLowerCase().includes(needle) || s.name.ar.includes(needle);
      if (hit || s.id === cur) select.append(h("option", { value: s.id, selected: s.id === cur }, s.name[L]));
    }
  };
  fill("");
  const search = h("input", {
    type: "search", class: "city-search", placeholder: T.site.citySearch, "aria-label": T.site.citySearch,
    oninput: (e: Event) => fill((e.target as HTMLInputElement).value),
  });
  return h("div", { class: "city-picker" }, search, select);
}
