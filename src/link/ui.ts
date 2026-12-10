/**
 * "Live link" block of the Model panel (desktop app only): start / stop,
 * what is connected, the last update, the link code to paste into a plugin,
 * true north from the source, and "Load linked model" when another model is
 * on screen. Strings: t().link (EN + AR).
 */
import { fmt, lang, t } from "../i18n";
import { h } from "../ui/dom";
import type { LinkController } from "./controller";

const SOURCE: Record<string, string> = { rhino: "Rhino", revit: "Revit", test: "Test" };

function clock(ms: number) {
  return new Date(ms).toLocaleTimeString(lang() === "ar" ? "ar-IQ" : "en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function copy(text: string, btn: HTMLButtonElement) {
  const T = t().link;
  const done = () => { btn.textContent = T.copied; setTimeout(() => (btn.textContent = T.copy), 1500); };
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, () => {});
}

export function linkSection(c: LinkController): HTMLElement {
  const T = t().link;
  const s = c.status;
  const el = h("section", { class: "link-block" }, h("h3", {}, T.title));
  if (!s.running) {
    el.append(
      h("p", { class: "muted small" }, T.hint),
      h("button", { class: "btn wide", onclick: () => void c.start() }, T.start),
    );
    if (c.error) el.append(h("p", { class: "error small" }, c.error));
    return el;
  }
  const src = SOURCE[s.source] ?? s.source;
  let state: string;
  if (c.loading) state = T.loading;
  else if (s.receiving) state = fmt(T.receivingFrom, { app: src });
  else if (s.connected) state = fmt(T.connected, { app: s.app || src });
  else if (s.revision > 0) state = fmt(T.disconnected, { app: src });
  else state = T.waiting;
  el.append(h("p", { class: "small link-state", role: "status" }, h("span", { class: `link-dot ${s.connected ? "on" : ""}`, "aria-hidden": "true" }), state));
  if (s.revision > 0) {
    el.append(h("p", { class: "muted small" },
      h("bdi", {}, s.document || src), " · ",
      fmt(T.counts, { objects: s.objects.toLocaleString(), triangles: s.triangles.toLocaleString() }),
      s.lastUpdate ? ` · ${fmt(T.lastUpdate, { time: clock(s.lastUpdate) })}` : ""));
  }
  if (c.updateWaiting && !c.loading) {
    el.append(h("div", { class: "hint-card" },
      h("p", { class: "small" }, c.paused ? T.paused : c.following ? T.updateWaiting : T.otherModel),
      h("button", { class: "btn", onclick: () => c.loadNow() }, c.following ? T.updateNow : T.loadLinked)));
  }
  const north = c.sourceNorth;
  if (north !== null && c.following) {
    const same = Math.abs(((c.northNow() - north + 540) % 360) - 180) < 0.01;
    el.append(h("p", { class: "muted small" }, fmt(T.north, { app: src, deg: north.toFixed(2) }), " ",
      same ? T.northUsed : h("button", { class: "linklike", onclick: () => c.useSourceNorth() }, T.useNorth)));
  }
  if (c.lastCarry?.dropped) el.append(h("p", { class: "muted small" }, fmt(T.dropped, { n: c.lastCarry.dropped })));
  if (c.error) el.append(h("p", { class: "error small" }, c.error));
  else if (s.lastError) el.append(h("p", { class: "warn small" }, fmt(T.pluginError, { msg: s.lastError })));
  // The code to paste into a plugin that cannot find Noor by itself.
  const btn = h("button", { class: "btn small-btn" }, T.copy) as HTMLButtonElement;
  btn.addEventListener("click", () => copy(s.code, btn));
  el.append(
    h("p", { class: "muted small" }, T.codeHint),
    h("div", { class: "link-code-row" }, h("code", { class: "link-code", dir: "ltr" }, s.code), btn),
    h("button", { class: "btn", onclick: () => void c.stop() }, T.stop),
  );
  return el;
}
