/**
 * Carbon panel (architect tools, tab "reports"): bill of quantities and embodied results on top,
 * operational carbon below, then (collapsed) materials and data sources, transport, assumptions,
 * method and credits. The maths is in compute.ts / operational.ts, the wording in format.ts and
 * strings.ts. The calculation is a few hundred multiplications (well under 1 ms), so it runs here;
 * the only slow step is the ÖKOBAUDAT download, which is asynchronous network I/O.
 */
import { keepScroll } from "../keepscroll";
import { clear, h } from "../../ui/dom";
import { lang, onLang } from "../../i18n";
import { CONSTRUCTIONS, getConstruction, getMaterial, prop } from "../../materials/library";
import { boqCarbon, type BoqResult, type LayerIssue } from "./compute";
import { CLF, clfFactor, clfMatches, type ClfEntry } from "./clf";
import { CARBON_CREDITS } from "./credits";
import { coverageNotes, fsi, iso, kg, missingMaterials, num, opRows, resultRows, sourceLines, summedLabel, unitText, EMBODIED } from "./format";
import { carbonMapping } from "./mapping";
import { OekobaudatClient, OekobaudatError, oekobaudatFactor, type OekobaudatDataset, type SearchHit } from "./oekobaudat";
import { IRAQ_GRID_2024, IRAQ_TD_LOSSES, operationalCarbon, DIESEL_CO2_KG_PER_TJ, DIESEL_WTT_KG_PER_GJ } from "./operational";
import { datasetIndex, resolveFactor, type Resolution } from "./resolve";
import { defaultSettings, normalizeSettings, type CarbonSettings, type MaterialChoice } from "./settings";
import { AR, EN, fill, type KStrings } from "./strings";
import { DESNZ_2026_TRANSPORT, isDefaultFactor } from "./transport";
import { UNIT_KINDS, type CarbonFactor, type SimulatedEnergyHook, type TransportMode, type UnitKind } from "./types";

export const kstr = (): KStrings => (lang() === "ar" ? AR : EN);

export interface CarbonDeps {
  /** ÖKOBAUDAT client with the app's local cache and HTTP access (default: in-memory cache, window.fetch). */
  oekobaudat?: OekobaudatClient;
  /** Simulated annual energy from the engines thread, when it exists. */
  simulatedEnergy?: SimulatedEnergyHook;
  onEdit?(): void;
}

interface SearchState { term: string; busy: boolean; hits: SearchHit[] | null; error: string | null; all: boolean }

const field = "display:flex;flex-direction:column;align-items:stretch;gap:4px";
const numIn = (value: number | null, onset: (v: number | null) => void, attrs: Record<string, unknown> = {}) =>
  h("input", {
    type: "number", value: value == null ? "" : String(value), style: "width:100%;min-width:0", ...attrs,
    onchange: (e: Event) => { const t = (e.target as HTMLInputElement).value.trim(); const v = Number(t); onset(t === "" || !Number.isFinite(v) ? null : v); },
  });

export class CarbonPanel {
  private s: CarbonSettings = defaultSettings();
  private root: HTMLElement | null = null;
  private readonly client: OekobaudatClient;
  private datasets = new Map<string, OekobaudatDataset>();
  private search = new Map<string, SearchState>();
  private open = new Set<string>();
  private simulated: { annualKwh: number; label: string } | null = null;
  private langSet: Set<() => void> | null = null;
  private readonly langFn = () => { if (!this.disposed && this.root) this.build(); };
  private disposed = false;
  private loaded: Promise<void> | null = null;

  constructor(private deps: CarbonDeps = {}) {
    this.client = deps.oekobaudat ?? new OekobaudatClient();
  }

  getSettings(): CarbonSettings { return JSON.parse(JSON.stringify(this.s)) as CarbonSettings; }

  applySettings(s: unknown) {
    this.s = normalizeSettings(s, (id) => !!getConstruction(id));
    if (this.root) this.build();
  }

  /** Material library or model changed: recompute (the simulated energy may have changed too). */
  refresh() { this.simulated = null; void this.loadSimulated(); if (this.root) this.build(); }

  setActive(on: boolean) { if (on) this.refresh(); }

  /** No model run: the panel uses only the library and its own inputs. */
  isRunning() { return false; }

  renderPanel(el: HTMLElement) {
    this.root = el;
    this.disposed = false;
    if (!this.langSet) this.langSet = onLang(this.langFn) as unknown as Set<() => void>;
    this.loaded ??= this.client.all().then((list) => { this.datasets = datasetIndex(list); }).catch(() => undefined).then(() => this.loadSimulated());
    void this.loaded.then(() => { if (!this.disposed && this.root) this.build(); });
    this.build();
  }

  dispose() {
    this.disposed = true;
    this.langSet?.delete(this.langFn);
    this.langSet = null;
  }

  private async loadSimulated() {
    if (!this.deps.simulatedEnergy) return;
    try { this.simulated = await this.deps.simulatedEnergy(); } catch { this.simulated = null; }
  }

  private changed() {
    this.deps.onEdit?.();
    this.build();
  }

  private resolve(id: string): Resolution {
    return resolveFactor(id, this.s.choices[id], { oekobaudat: this.datasets });
  }

  private factorOf = (id: string): CarbonFactor | null => { const r = this.resolve(id); return r.status === "ok" ? r.factor : null; };

  /** The current embodied result (also used by tests and export). */
  compute(): BoqResult {
    return boqCarbon(this.s.boq, getConstruction, (id, k) => prop(id, k), this.factorOf, this.s.transport, this.s.floorArea);
  }

  private details(key: string, title: string, ...body: (Node | string | null | false)[]) {
    return h("details", { open: this.open.has(key), ontoggle: (e: Event) => { if ((e.target as HTMLDetailsElement).open) this.open.add(key); else this.open.delete(key); } },
      h("summary", {}, title), ...body);
  }

  private build() {
    keepScroll(this.root, () => this.rebuild());
  }

  private rebuild() {
    const root = this.root;
    if (!root) return;
    const T = kstr();
    const ar = lang() === "ar";
    const cname = (id: string) => { const c = getConstruction(id); return c ? (ar ? c.names.ar : c.names.en) : id; };
    const mname = (id: string) => { const m = getMaterial(id); return m ? (ar ? m.names.ar : m.names.en) : id; };
    clear(root);
    const r = this.compute();
    root.append(
      h("h2", {}, T.title),
      h("p", { class: "muted small" }, T.intro),
      h("h3", {}, T.boqTitle),
      this.boqInputs(T, ar),
      h("h3", {}, T.results),
      this.embodiedResults(r, T, cname, mname),
      h("h3", {}, T.opTitle),
      this.operational(T),
      this.details("materials", T.materialsTitle, h("p", { class: "muted small" }, T.materialsHint), this.materials(r, T, mname)),
      this.details("transport", T.transportTitle, this.transport(T)),
      this.details("op", T.opDetails, this.opOptions(T)),
      this.details("method", T.methodTitle, h("p", { class: "muted small" }, T.method)),
      this.details("credits", T.creditsTitle, h("ul", { class: "muted small", "data-role": "carbon-credits" }, ...CARBON_CREDITS.map((c) => h("li", {}, c.text)))),
    );
  }

  private boqInputs(T: KStrings, ar: boolean): HTMLElement {
    const box = h("div", { class: "carbon-boq" });
    this.s.boq.forEach((line, i) => {
      const sel = h("select", { style: "width:100%;min-width:0", "aria-label": T.construction, onchange: (e: Event) => { line.construction = (e.target as HTMLSelectElement).value; this.changed(); } },
        ...CONSTRUCTIONS.map((c) => h("option", { value: c.id, selected: c.id === line.construction }, ar ? c.names.ar : c.names.en)));
      box.append(h("div", { style: "display:grid;grid-template-columns:1fr 6em auto;gap:6px;align-items:end;margin-bottom:6px" },
        h("label", { style: field }, h("span", {}, T.construction), sel),
        h("label", { style: field }, h("span", {}, T.area), numIn(line.area, (v) => { line.area = Math.max(0, v ?? 0); this.changed(); }, { min: 0, step: "any" })),
        h("button", { type: "button", onclick: () => { this.s.boq.splice(i, 1); this.changed(); } }, T.removeLine)));
    });
    box.append(
      h("button", { type: "button", onclick: () => { this.s.boq.push({ construction: CONSTRUCTIONS[0].id, area: 10 }); this.changed(); } }, T.addLine),
      h("label", { style: field + ";margin-top:6px" }, h("span", {}, T.floorArea),
        numIn(this.s.floorArea, (v) => { this.s.floorArea = v != null && v > 0 ? v : null; this.changed(); }, { min: 0, step: "any" })),
      h("p", { class: "muted small" }, T.floorAreaHint),
    );
    return box;
  }

  private embodiedResults(r: BoqResult, T: KStrings, cname: (id: string) => string, mname: (id: string) => string): HTMLElement {
    const el = h("div", { class: "carbon-results", role: "status", "aria-live": "polite" });
    if (!r.lines.length) { el.append(h("p", { class: "muted" }, T.noLines)); return el; }
    const rows = resultRows(r, cname, T);
    const sumHead = r.summed.length ? fill(T.colTotal, { modules: iso(summedLabel(r)) }) : T.colTotalNone;
    el.append(
      h("p", { class: "muted small" }, `${T.unitKg}`),
      // The table is wider than the side panel: it scrolls inside its own box, never past the panel.
      h("div", { class: "carbon-table-wrap", "data-role": "carbon-table-wrap", style: "max-width:100%;overflow-x:auto" },
        h("table", { class: "carbon-table", style: "white-space:nowrap" },
          h("thead", {}, h("tr", {}, ...[T.colConstruction, T.colArea, ...EMBODIED, sumHead, T.colD].map((t) => h("th", { scope: "col" }, t)))),
          h("tbody", {}, ...rows.map((w) => h("tr", {}, h("th", { scope: "row", style: "white-space:normal" }, w.name), h("td", {}, w.area), ...w.cells.map((c) => h("td", {}, c)), h("td", {}, h("strong", {}, w.total)), h("td", {}, w.d)))))));
    if (!r.summed.length) el.append(h("p", { class: "warn", role: "note", "data-role": "carbon-novalue" }, T.noValueYet));
    else el.append(h("p", { class: "muted small", "data-role": "carbon-summed" }, fill(T.totalNote, { modules: iso(summedLabel(r)) })));
    const missing = missingMaterials(r);
    if (missing.length) el.append(h("p", { class: "warn", role: "note" }, fill(T.missingData, { names: missing.map((id) => fsi(mname(id))).join(T.listSep) })));
    const cov = coverageNotes(r, mname, T);
    if (cov.incomplete.length) el.append(h("div", { class: "warn", role: "note", "data-role": "carbon-incomplete" }, h("p", {}, T.incomplete), h("ul", { class: "small" }, ...cov.incomplete.map((t) => h("li", {}, t)))));
    // Fine print (modules not declared, A4, D, and every source) folds away under the sources title.
    const notes: HTMLElement[] = [];
    if (cov.notDeclared.length && r.summed.length) notes.push(h("p", { class: "muted small", "data-role": "carbon-notdeclared" }, fill(T.notDeclared, { modules: iso(cov.notDeclared.join(", ")) })));
    if (!r.lines.some((l) => l.carbon.parts.some((p) => p.values.A4 != null))) notes.push(h("p", { class: "muted small" }, T.a4Off));
    notes.push(h("p", { class: "muted small" }, T.dNote));
    const src = sourceLines(r, mname, T);
    if (src.length) notes.push(h("ul", { class: "muted small", "data-role": "carbon-sources" }, ...src.map((s) => h("li", {}, s))));
    el.append(this.details("sources", T.sourcesTitle, ...notes));
    return el;
  }

  // ------------------------------------------------------------ materials
  private materials(r: BoqResult, T: KStrings, mname: (id: string) => string): HTMLElement {
    const box = h("div", { class: "carbon-materials" });
    if (CLF.status !== "converted" || !CLF.entries.length) box.append(h("p", { class: "muted small" }, T.clfEmpty));
    const mass = new Map<string, number>();
    const issues = new Map<string, Set<LayerIssue>>();
    for (const l of r.lines) for (const p of l.carbon.parts) {
      mass.set(p.material, (mass.get(p.material) ?? 0) + (p.mass ?? 0) * l.line.area);
      const s = issues.get(p.material) ?? new Set<LayerIssue>(); p.issues.forEach((i) => s.add(i)); issues.set(p.material, s);
    }
    for (const id of mass.keys()) box.append(this.materialRow(id, mass.get(id)!, [...(issues.get(id) ?? [])], T, mname));
    return box;
  }

  private setChoice(id: string, c: MaterialChoice) { this.s.choices[id] = c; this.changed(); }

  private materialRow(id: string, totalMass: number, issues: LayerIssue[], T: KStrings, mname: (id: string) => string): HTMLElement {
    const ar = lang() === "ar";
    const map = carbonMapping(id);
    const choice = this.s.choices[id] ?? { source: "auto" };
    const res = this.resolve(id);
    const row = h("div", { class: "carbon-material", "data-material": id, style: "border-top:1px solid var(--line, #8884);padding:6px 0" });
    row.append(h("strong", {}, mname(id)), h("span", { class: "muted small" }, ` · ${iso(num(totalMass))} ${T.units.kg}`));
    // What is used now, with source and region.
    if (res.status === "ok") {
      const f = res.factor;
      row.append(h("p", { class: "small", "data-role": "factor" },
        `${T.colFactor}: ${kg(f.values["A1-A3"] ?? null, T)} / ${unitText(f.unit, T)} · ${fsi(f.source.label)} · ${fsi(f.source.version)} · ${fsi(f.source.attribution)}`),
        h("p", { class: "muted small" }, fill(T.regionNote, { region: fsi(f.source.region) })));
      if (f.source.kind === "oekobaudat" && f.source.retrieved) row.append(h("p", { class: "muted small" }, fill(T.oekoCached, { date: iso(f.source.retrieved.slice(0, 10)) })));
    } else {
      const msg = res.status === "none" ? T.status[res.reason]
        : res.status === "needsFetch" ? T.status.needsFetch
        : res.status === "userIncomplete" ? fill(T.status.userIncomplete, { needs: res.needs.map((n) => T.userNeeds[n]).join(T.listSep) })
        : fill(T.status.badUnit, { label: fsi(res.label) });
      row.append(h("p", { class: res.status === "none" && res.reason === "noData" ? "muted small" : "warn small", "data-role": "factor-status" }, msg));
    }
    for (const i of issues) if (i !== "noFactor") row.append(h("p", { class: "warn small" }, T.issues[i]));
    if (map?.noData) row.append(h("p", { class: "muted small" }, ar ? map.noData.ar : map.noData.en));
    if (map?.iraq) row.append(h("p", { class: "muted small" }, ar ? map.iraq.ar : map.iraq.en));

    const kinds: MaterialChoice["source"][] = ["auto", "clf", "oekobaudat", "user", "none"];
    const label: Record<MaterialChoice["source"], string> = { auto: T.choiceAuto, clf: T.choiceClf, oekobaudat: T.choiceOeko, user: T.choiceUser, none: T.choiceNone };
    const sel = h("select", {
      style: "width:100%;min-width:0", "aria-label": T.choice,
      onchange: (e: Event) => {
        const k = (e.target as HTMLSelectElement).value as MaterialChoice["source"];
        // Starts empty and unusable: no value counts until a positive number and its source are entered.
        if (k === "user") this.setChoice(id, { source: "user", value: null, unit: "kg", amount: 1, note: "", region: "" });
        else if (k === "clf") { const first = clfMatches(map?.clf ?? [], CLF, map?.clfDefault)[0] ?? CLF.entries[0]; this.setChoice(id, first ? { source: "clf", id: first.id } : { source: "none" }); }
        else if (k === "oekobaudat") { this.open.add(`oeko:${id}`); this.build(); }
        else this.setChoice(id, { source: k } as MaterialChoice);
      },
    }, ...kinds.map((k) => h("option", { value: k, selected: k === choice.source }, label[k])));
    row.append(h("label", { style: field }, h("span", { class: "small" }, T.choice), sel));

    if (choice.source === "clf") {
      const opts = CLF.entries;
      row.append(h("select", { style: "width:100%;min-width:0", "aria-label": T.clfRows, onchange: (e: Event) => this.setChoice(id, { source: "clf", id: (e.target as HTMLSelectElement).value }) },
        // Grouped by category (365 rows); the mapping's matches come first in their own group.
        ...clfGroups(opts, clfMatches(map?.clf ?? [], CLF, map?.clfDefault), T.clfSuggested).map(([label, list]) =>
          h("optgroup", { label }, ...list.map((e) => h("option", { value: e.id, selected: e.id === choice.id, disabled: !clfFactor(e) }, `${e.productType} · ${e.geography} · ${e.declaredUnit}`))))));
    }
    if (choice.source === "user") row.append(this.userInputs(id, choice, T));
    if (choice.source === "oekobaudat" || this.open.has(`oeko:${id}`)) row.append(this.oekoSearch(id, map?.oekobaudat ?? [], T, choice));
    return row;
  }

  private userInputs(id: string, c: Extract<MaterialChoice, { source: "user" }>, T: KStrings): HTMLElement {
    const upd = (p: Partial<typeof c>) => this.setChoice(id, { ...c, ...p });
    return h("div", { style: "display:grid;grid-template-columns:1fr 1fr;gap:6px" },
      h("label", { style: field }, h("span", { class: "small" }, T.userValue), numIn(c.value, (v) => upd({ value: v }), { min: 0, step: "any", "aria-invalid": c.value == null || c.value <= 0 ? "true" : null })),
      h("label", { style: field }, h("span", { class: "small" }, T.userUnit),
        h("select", { onchange: (e: Event) => upd({ unit: (e.target as HTMLSelectElement).value as UnitKind }) },
          ...UNIT_KINDS.map((u) => h("option", { value: u, selected: u === c.unit }, T.units[u])))),
      h("label", { style: field }, h("span", { class: "small" }, T.userAmount), numIn(c.amount, (v) => upd({ amount: v && v > 0 ? v : 1 }), { min: 0, step: "any" })),
      h("label", { style: field }, h("span", { class: "small" }, T.userRegion), h("input", { type: "text", value: c.region, onchange: (e: Event) => upd({ region: (e.target as HTMLInputElement).value.slice(0, 80) }) })),
      h("label", { style: field + ";grid-column:1/-1" }, h("span", { class: "small" }, T.userNote), h("input", { type: "text", value: c.note, "aria-invalid": c.note.trim() ? null : "true", onchange: (e: Event) => upd({ note: (e.target as HTMLInputElement).value.slice(0, 300) }) })),
      h("p", { class: "muted small", style: "grid-column:1/-1" }, T.userHint));
  }

  private oekoSearch(id: string, terms: string[], T: KStrings, choice: MaterialChoice): HTMLElement {
    const st = this.search.get(id) ?? { term: terms[0] ?? "", busy: false, hits: null, error: null, all: false };
    this.search.set(id, st);
    const box = h("div", { class: "carbon-oeko", style: "margin-top:4px" });
    if (!this.client.online) {
      box.append(h("p", { class: "muted small", "data-role": "oeko-unavailable" }, T.oekoNotInBuild));
      return box;
    }
    const input = h("input", { type: "search", value: st.term, list: `carbon-terms-${id}`, style: "width:100%;min-width:0", onchange: (e: Event) => { st.term = (e.target as HTMLInputElement).value; } });
    box.append(
      h("label", { style: field }, h("span", { class: "small" }, T.oekoSearch), input),
      h("datalist", { id: `carbon-terms-${id}` }, ...terms.map((t) => h("option", { value: t }))),
      h("label", { class: "toggle small" }, h("input", { type: "checkbox", checked: st.all, onchange: (e: Event) => { st.all = (e.target as HTMLInputElement).checked; } }), h("span", {}, T.oekoShowAll)),
      h("button", { type: "button", disabled: st.busy, onclick: () => { st.term = input.value; void this.runSearch(st); } }, T.oekoSearchBtn),
      h("p", { class: "muted small" }, T.oekoUntested),
    );
    if (st.busy) box.append(h("p", { class: "muted small" }, st.hits ? T.oekoFetching : T.oekoSearching));
    if (st.error) box.append(h("p", { class: "warn small", role: "alert" }, st.error));
    if (st.hits && !st.busy) {
      if (!st.hits.length) box.append(h("p", { class: "muted small" }, fill(T.oekoNoHits, { term: st.term })));
      else box.append(h("ul", { class: "small" }, ...st.hits.map((hit) => h("li", {},
        `${hit.name} · ${hit.geo} · ${hit.refYear} · ${hit.version} `,
        h("button", { type: "button", onclick: () => void this.useDataset(id, hit, st) }, T.oekoUse)))));
    }
    if (choice.source === "oekobaudat") {
      const ds = this.datasets.get(`${choice.uuid}@${choice.version}`);
      if (ds && ds.scenarios.length > 1) {
        box.append(h("label", { style: field }, h("span", { class: "small" }, T.oekoScenario),
          h("select", { onchange: (e: Event) => this.setChoice(id, { ...choice, scenario: (e.target as HTMLSelectElement).value }) },
            ...ds.scenarios.map((s) => h("option", { value: s, selected: s === (choice.scenario ?? ds.scenarios[0]) }, s)))));
      }
      if (!ds) box.append(h("button", { type: "button", onclick: () => void this.useDataset(id, { uuid: choice.uuid, version: choice.version } as SearchHit, st) }, T.oekoUse));
    }
    return box;
  }

  private async runSearch(st: SearchState) {
    st.busy = true; st.error = null; st.hits = null; this.build();
    try { st.hits = (await this.client.search(st.term, { all: st.all })).hits; } catch (e) { st.error = errorText(e, kstr()); }
    st.busy = false;
    if (!this.disposed) this.build();
  }

  private async useDataset(id: string, hit: Pick<SearchHit, "uuid" | "version">, st: SearchState) {
    st.busy = true; st.error = null; this.build();
    try {
      const ds = await this.client.dataset(hit.uuid, hit.version || undefined);
      this.datasets = datasetIndex([...new Set(this.datasets.values()), ds]);
      if (!oekobaudatFactor(ds)) throw new Error(fill(kstr().status.badUnit, { label: ds.name }));
      st.busy = false;
      this.open.delete(`oeko:${id}`);
      this.setChoice(id, { source: "oekobaudat", uuid: ds.uuid, version: ds.version });
      return;
    } catch (e) { st.error = errorText(e, kstr()); }
    st.busy = false;
    if (!this.disposed) this.build();
  }

  // ------------------------------------------------------------ transport
  private transport(T: KStrings): HTMLElement {
    const box = h("div", {}, h("p", { class: "muted small" }, T.transportHint));
    this.s.transport.forEach((leg, i) => {
      box.append(h("div", { style: "display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:6px" },
        h("label", { style: field }, h("span", { class: "small" }, T.mode),
          h("select", { onchange: (e: Event) => { const wasDefault = isDefaultFactor(leg.factor, leg.factorSource); leg.mode = (e.target as HTMLSelectElement).value as TransportMode; if (wasDefault) useDefault(leg); this.changed(); } },
            ...(["road", "rail", "sea"] as TransportMode[]).map((m) => h("option", { value: m, selected: m === leg.mode }, T.modes[m])))),
        h("label", { style: field }, h("span", { class: "small" }, T.distance), numIn(leg.km, (v) => { leg.km = Math.max(0, v ?? 0); this.changed(); }, { min: 0, step: "any" })),
        h("label", { style: field }, h("span", { class: "small" }, T.tkmFactor), numIn(leg.factor, (v) => { leg.factor = v != null && v >= 0 ? v : null; this.changed(); }, { min: 0, step: "any" })),
        h("label", { style: field }, h("span", { class: "small" }, T.tkmSource), h("input", { type: "text", value: leg.factorSource, onchange: (e: Event) => { leg.factorSource = (e.target as HTMLInputElement).value.slice(0, 300); this.changed(); } })),
        h("button", { type: "button", style: "justify-self:start", onclick: () => { useDefault(leg); this.changed(); } }, T.useDesnz),
        h("button", { type: "button", style: "justify-self:start", onclick: () => { this.s.transport.splice(i, 1); this.changed(); } }, T.removeLine)));
    });
    box.append(h("button", { type: "button", onclick: () => { this.s.transport.push({ mode: "road", km: 0, factor: DESNZ_2026_TRANSPORT.road.factor, factorSource: DESNZ_2026_TRANSPORT.road.source }); this.changed(); } }, T.addLeg));
    return box;
  }

  // ------------------------------------------------------------ operational
  private kwh(): { kwh: number | null; simulated: boolean } {
    const o = this.s.operational;
    if (o.useSimulated && this.simulated) return { kwh: this.simulated.annualKwh, simulated: true };
    return { kwh: o.annualKwh, simulated: false };
  }

  private operational(T: KStrings): HTMLElement {
    const o = this.s.operational;
    const box = h("div", { class: "carbon-op", role: "status", "aria-live": "polite" });
    const k = this.kwh();
    if (k.simulated && this.simulated) box.append(h("p", { class: "small" }, fill(T.simulated, { kwh: iso(`${num(this.simulated.annualKwh)} kWh`), label: this.simulated.label })));
    else box.append(h("label", { style: field }, h("span", {}, T.annualKwh), numIn(o.annualKwh, (v) => { o.annualKwh = v != null && v >= 0 ? v : null; this.changed(); }, { min: 0, step: "any" })), h("p", { class: "muted small" }, T.annualKwhHint));
    box.append(h("label", { style: field }, h("span", {}, T.genShare), numIn(Math.round(o.generatorShare * 1000) / 10, (v) => { o.generatorShare = Math.min(1, Math.max(0, (v ?? 0) / 100)); this.changed(); }, { min: 0, max: 100, step: "any" })));
    if (k.kwh == null) { box.append(h("p", { class: "muted" }, T.opNoKwh)); return box; }
    const r = operationalCarbon({ ...o, annualKwh: k.kwh });
    box.append(h("table", { class: "carbon-table" },
      h("thead", {}, h("tr", {}, ...[T.colScenario, T.colPerYear, fill(T.colStudy, { years: iso(String(o.studyYears)) })].map((t) => h("th", { scope: "col" }, t)))),
      h("tbody", {}, ...opRows(r, o.generatorShare, T).map((w) => h("tr", {}, h("th", { scope: "row" }, w.label), h("td", {}, w.perYear), h("td", {}, w.study))))));
    // English source text is isolated so its parentheses keep their order inside Arabic lines.
    const gridSrc = o.gridOverride != null ? T.gridOverride : iso(`${IRAQ_GRID_2024.source}, ${IRAQ_GRID_2024.licence}` + (o.includeLosses ? `; ÷ (1 − ${IRAQ_TD_LOSSES.value}) technical losses` : ""));
    box.append(
      h("p", { class: "muted small", "data-role": "grid-source" }, fill(T.gridFactor, { x: iso(`${num(r.gridPerKwh, 3)} kgCO2e/kWh`), source: gridSrc })),
      h("p", { class: "muted small", "data-role": "generator-source" }, fill(T.genFactor, {
        x: iso(`${num(r.generator.perKwh, 3)} kgCO2e/kWh`), perL: iso(`${num(r.generator.perLitre, 3)} kgCO2e/L`), lpk: iso(`${num(o.litresPerKwh, 2)} L/kWh`),
        source: iso(`${DIESEL_CO2_KG_PER_TJ.source}${o.includeUpstream ? `; ${DIESEL_WTT_KG_PER_GJ.source}` : ""}`),
      })),
      h("p", { class: o.includeUpstream || o.gridOverride != null ? "muted small" : "warn small", "data-role": "op-scope" }, o.includeUpstream ? T.scopeLifecycle : T.scopeMismatch),
      h("p", { class: "muted small" }, fill(T.litres, { x: iso(`${num(r.litresPerYear)} L`) })),
      h("p", { class: "muted small" }, T.noDecarb),
    );
    return box;
  }

  private opOptions(T: KStrings): HTMLElement {
    const o = this.s.operational;
    const check = (label: string, v: boolean, set: (b: boolean) => void) =>
      h("label", { class: "toggle" }, h("input", { type: "checkbox", checked: v, onchange: (e: Event) => { set((e.target as HTMLInputElement).checked); this.changed(); } }), h("span", {}, label));
    return h("div", {},
      h("label", { style: field }, h("span", {}, `${T.litresPerKwh} (${T.assumption})`), numIn(o.litresPerKwh, (v) => { if (v != null && v > 0) o.litresPerKwh = v; this.changed(); }, { min: 0.05, step: 0.01 })),
      h("label", { style: field }, h("span", {}, `${T.density} (${T.assumption})`), numIn(o.dieselDensity, (v) => { if (v != null && v > 0.7 && v < 1) o.dieselDensity = v; this.changed(); }, { min: 0.7, max: 1, step: 0.005 })),
      check(T.includeLosses, o.includeLosses, (b) => { o.includeLosses = b; }),
      h("p", { class: "muted small", "data-role": "losses-note" }, T.lossesNote),
      check(T.includeUpstream, o.includeUpstream, (b) => { o.includeUpstream = b; }),
      h("label", { style: field }, h("span", {}, T.sector),
        h("select", { onchange: (e: Event) => { o.generatorSector = (e.target as HTMLSelectElement).value as "energy" | "residential"; this.changed(); } },
          ...(["residential", "energy"] as const).map((s) => h("option", { value: s, selected: s === o.generatorSector }, T.sectors[s])))),
      h("label", { style: field }, h("span", {}, T.gridOverride), numIn(o.gridOverride, (v) => { o.gridOverride = v != null && v >= 0 ? v : null; this.changed(); }, { min: 0, step: "any" })),
      h("label", { style: field }, h("span", {}, T.studyYears), numIn(o.studyYears, (v) => { if (v != null && v >= 1) o.studyYears = Math.round(v); this.changed(); }, { min: 1, step: 1 })),
      this.deps.simulatedEnergy ? check(T.useSimulated, o.useSimulated, (b) => { o.useSimulated = b; }) : null,
    );
  }
}

/** User-facing text of a failed ÖKOBAUDAT request: unreachable, error answer, or unusable answer. */
export function errorText(e: unknown, T: KStrings): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (e instanceof OekobaudatError) {
    if (e.kind === "http") return fill(T.oekoHttp, { why: msg });
    if (e.kind === "data" || e.kind === "request") return fill(T.oekoBad, { why: msg });
    if (e.kind === "offline") return T.oekoNotInBuild;
  }
  return fill(T.oekoFailed, { why: msg });
}

/** Fills a leg with the DESNZ 2026 default of its mode. */
function useDefault(leg: { mode: TransportMode; factor: number | null; factorSource: string }): void {
  const d = DESNZ_2026_TRANSPORT[leg.mode];
  leg.factor = d.factor;
  leg.factorSource = d.source;
}

/** CLF rows for the picker: the suggested rows first, then every row grouped by category. */
function clfGroups(all: readonly ClfEntry[], suggested: readonly ClfEntry[], suggestedLabel: string): [string, ClfEntry[]][] {
  const groups: [string, ClfEntry[]][] = suggested.length ? [[suggestedLabel, [...suggested]]] : [];
  const by = new Map<string, ClfEntry[]>();
  for (const e of all) { if (suggested.includes(e)) continue; const k = e.category || "—"; by.set(k, [...(by.get(k) ?? []), e]); }
  for (const [k, list] of by) groups.push([k, list]);
  return groups;
}
