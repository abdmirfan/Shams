/** Panel control for the legend range (automatic or fixed min-max) and number of colour bands; see analysis/legendrange.ts. */
import { LEGEND_STEPS_MAX, cleanLegendRange, type LegendRangeSetting } from "../analysis";
import { t } from "../i18n";
import { h } from "./dom";

/**
 * `current` is edited by copy: `onChange` gets the new setting. `autoRange` (the legend of the
 * automatic range on screen, if any) fills min and max when the user switches to a fixed range.
 */
export function legendRangeControl(current: LegendRangeSetting, autoRange: { min: number; max: number } | null, onChange: (s: LegendRangeSetting) => void, disabled = false): HTMLElement {
  const T = t().legendRange;
  const s = current;
  const num = (value: number, on: (v: number) => void) => h("input", {
    type: "number", class: "num", value: String(value), step: "any", disabled,
    onchange: (e: Event) => { const v = Number((e.target as HTMLInputElement).value); if (Number.isFinite(v)) on(v); },
  });
  // Keep an invalid min-max as typed (so it can be corrected); applyLegendRange ignores it until max > min.
  const emit = (n: LegendRangeSetting) => onChange({ ...n, steps: cleanLegendRange({ steps: n.steps }).steps });
  const mode = h("select", {
    disabled,
    onchange: (e: Event) => {
      const fixed = (e.target as HTMLSelectElement).value === "fixed";
      if (fixed && autoRange) {
        const lo = autoRange?.min ?? 0, hi = autoRange && autoRange.max > lo ? autoRange.max : lo + 1;
        emit({ ...s, mode: "fixed", min: lo, max: hi });
      } else emit({ ...s, mode: fixed ? "fixed" : "auto" });
    },
  },
  h("option", { value: "auto", selected: s.mode === "auto" }, T.auto),
  h("option", { value: "fixed", selected: s.mode === "fixed" }, T.fixed));
  return h("details", { class: "legend-range", open: s.mode === "fixed" || s.steps > 0 },
    h("summary", {}, T.title),
    h("label", { class: "field" }, T.range, mode),
    ...(s.mode === "fixed" ? [
      h("div", { class: "field" }, h("span", {}, T.minMax), h("span", { class: "pair" }, num(s.min, (v) => emit({ ...s, min: v })), "–", num(s.max, (v) => emit({ ...s, max: v })))),
      ...(s.max <= s.min ? [h("p", { class: "warn small" }, T.invalid)] : []),
    ] : []),
    h("label", { class: "field" }, T.steps, h("input", {
      type: "number", class: "num", min: "0", max: String(LEGEND_STEPS_MAX), step: "1", value: String(s.steps), disabled,
      onchange: (e: Event) => { const v = Number((e.target as HTMLInputElement).value); if (Number.isFinite(v)) emit({ ...s, steps: v }); },
    })),
    h("p", { class: "muted small" }, T.hint),
  );
}
