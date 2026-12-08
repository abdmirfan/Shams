/**
 * One progress card for every long task (standing rule "the app never
 * freezes", docs/ladybug-parity.md section 11).
 *
 * Cards stack in the bottom corner of the 3D view. They are not modal: the
 * view under and around them keeps taking the mouse, so the model can be
 * orbited while a task runs. Each card shows the task, its stage, a percent
 * bar (or an animated bar when the amount of work is unknown), the time
 * left once it can be estimated, and Cancel.
 *
 *   const task = startTask(t().tasks.sunHours, { onCancel: () => ctrl.abort() });
 *   task.update(t().tasks.stageRays, 0.4);   // stage label + fraction (null = unknown)
 *   task.done();
 */
import { fmt, t } from "../i18n";
import { h } from "./dom";

export interface TaskHandle {
  /** Stage label and fraction done (0..1; null or omitted = unknown: animated bar). */
  update(stage: string, fraction?: number | null): void;
  /** Removes the card. */
  done(): void;
}

let host: HTMLElement | null = null;

/** Where the cards go (the 3D view element). Call once at start-up. */
export function setTaskHost(el: HTMLElement) {
  // Not a live region itself: the percent changes many times a second. Each card's `say` line is
  // the live part, updated on a new stage and every 10 % (review N5).
  host = h("div", { class: "tasks" });
  el.append(host);
}

/** Seconds left, or null while it cannot be estimated (too early, or no fraction). Pure: tested in test/progress.test.ts. */
export function estimateLeft(elapsedS: number, fraction: number | null | undefined): number | null {
  if (fraction == null || !(fraction > 0.03) || fraction >= 1 || elapsedS < 1) return null;
  return (elapsedS / fraction) * (1 - fraction);
}

/** "about 40 s left" / "about 3 min left" in the UI language. */
export function leftText(seconds: number): string {
  const T = t().tasks;
  const v = seconds < 60 ? fmt(T.seconds, { n: Math.max(1, Math.round(seconds / 5) * 5 || 1) }) : fmt(T.minutes, { n: Math.round(seconds / 60) });
  return fmt(T.left, { t: v });
}

export function startTask(title: string, opts: { onCancel?: () => void } = {}): TaskHandle {
  const stageEl = h("div", { class: "task-stage" }, t().tasks.working);
  const pctEl = h("span", { class: "task-pct", "aria-hidden": "true" });
  const sayEl = h("span", { class: "sr-only", role: "status", "aria-live": "polite" });
  // The live region goes into the page empty; its first text is set a moment later, so screen
  // readers that only announce changes to a region they already know hear the first stage too (N-f).
  let said = "";
  let live = false;
  const say = (text: string) => { if (text !== said) { said = text; if (live) sayEl.textContent = text; } };
  setTimeout(() => { live = true; sayEl.textContent = said; }, 50);
  const etaEl = h("span", { class: "task-eta" });
  const bar = h("div", { class: "bar" });
  const track = h("div", { class: "progress indeterminate" }, bar);
  const card = h("div", { class: "task-card" },
    h("div", { class: "task-head" }, h("strong", {}, title), pctEl, sayEl),
    stageEl,
    track,
    h("div", { class: "task-foot" }, etaEl,
      ...(opts.onCancel ? [h("button", { class: "btn small", type: "button", onclick: () => { cancelBtnClicked(); } }, t().tasks.cancel)] : []),
    ),
  );
  let cancelled = false;
  const cancelBtnClicked = () => {
    if (cancelled) return;
    cancelled = true;
    stageEl.textContent = t().tasks.cancelling;
    say(t().tasks.cancelling);
    opts.onCancel?.();
  };
  host?.append(card);
  const t0 = performance.now();
  let shownEta = -1;
  let lastEtaAt = 0;
  return {
    update(stage, fraction) {
      if (cancelled) return;
      if (stageEl.textContent !== stage) stageEl.textContent = stage;
      const known = fraction != null && Number.isFinite(fraction);
      say(known ? `${stage} ${Math.floor(Math.min(1, Math.max(0, fraction!)) * 10) * 10}%` : stage);
      track.classList.toggle("indeterminate", !known);
      if (!known) { pctEl.textContent = ""; etaEl.textContent = ""; bar.style.width = ""; return; }
      const f = Math.min(1, Math.max(0, fraction!));
      bar.style.width = `${(f * 100).toFixed(1)}%`;
      pctEl.textContent = `${Math.floor(f * 100)}%`;
      const now = performance.now();
      if (now - lastEtaAt < 500) return; // the estimate changes twice a second at most
      lastEtaAt = now;
      const left = estimateLeft((now - t0) / 1000, f);
      if (left == null) { etaEl.textContent = ""; return; }
      shownEta = shownEta < 0 ? left : 0.6 * shownEta + 0.4 * left;
      etaEl.textContent = leftText(shownEta);
    },
    done() {
      card.remove();
    },
  };
}
