/**
 * Settings dialog (Projects screen). For now: the folder for simulation runs (src/engines/runner.ts).
 * The folder is picked in the app's own system dialog (pickEngineRoot); the page never names a path.
 */
import { engineStatus, pickEngineRoot, setEngineRoot, type EngineStatus } from "../engines/runner";
import { fmt, t } from "../i18n";
import { clear, h } from "./dom";

export function showSettings() {
  const T = t().settings;
  const body = h("div", {});
  let note: { text: string; error: boolean } | null = null;
  let busy = false;

  const render = (st: EngineStatus | null) => {
    clear(body);
    body.append(h("h4", {}, T.engineTitle), h("p", { class: "small muted" }, T.engineWhat));
    if (!st) {
      body.append(h("p", { class: "small" }, T.desktopOnly));
      return;
    }
    body.append(
      st.root
        ? h("p", { class: "small" }, fmt(T.current, { p: "" }), h("span", { dir: "ltr" }, st.root), ` (${st.chosen ? T.isChosen : T.isDefault})`)
        : h("p", { class: "small warn" }, fmt(T.none, { e: st.error ?? "" })),
    );
    const act = (run: () => Promise<string | null>) => async () => {
      if (busy) return;
      busy = true;
      try {
        const p = await run();
        if (p != null) note = { text: fmt(T.changed, { p }), error: false };
      } catch (e) {
        note = { text: fmt(T.failed, { e: e instanceof Error ? e.message : String(e) }), error: true };
      } finally {
        busy = false;
        render(await engineStatus());
      }
    };
    body.append(
      h("div", { class: "row-buttons" },
        h("button", { class: "btn", onclick: act(() => pickEngineRoot(T.pickTitle)) }, T.choose),
        st.chosen ? h("button", { class: "btn", onclick: act(() => setEngineRoot(null)) }, T.useDefault) : null,
      ),
    );
    if (note) body.append(h("p", { class: note.error ? "small error" : "small", role: "status" }, note.text));
  };

  const dlg = h("dialog", { class: "about settings", "aria-label": T.title },
    h("h3", {}, T.title),
    body,
    h("form", { method: "dialog" }, h("button", { class: "btn primary" }, T.close)),
  ) as HTMLDialogElement;
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  void engineStatus().then(render, () => render(null));
}
