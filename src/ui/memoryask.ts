/**
 * "Open anyway?" for a model that needs more memory than Noor uses without asking (import error
 * needsMemoryOk; noor-core import/mod.rs Budget). Open anyway imports again with the core's hard
 * cap, which the core works out itself; Cancel (or Escape) leaves everything as it was.
 */
import { fmt, t } from "../i18n";
import { h } from "./dom";

/** Asks the user; resolves true for Open anyway. `params`: the error's {gb, freeGb}. */
export function askOpenAnyway(params: Record<string, string | number>): Promise<boolean> {
  const T = t().memoryAsk;
  return new Promise((resolve) => {
    let yes = false;
    const title = h("h3", { id: "memory-ask-title" }, T.title);
    const dlg = h("dialog", { class: "about", "aria-labelledby": "memory-ask-title" },
      title,
      h("p", {}, fmt(T.body, params)),
      h("p", { class: "small muted" }, T.slow),
      h("div", { class: "row-buttons", style: "justify-content: flex-end" },
        // Cancel comes first and takes the focus: Enter never opens the model by accident.
        h("button", { class: "btn", onclick: () => dlg.close() }, T.cancel),
        h("button", { class: "btn primary", onclick: () => { yes = true; dlg.close(); } }, T.openAnyway),
      ),
    ) as HTMLDialogElement;
    dlg.addEventListener("close", () => {
      dlg.remove();
      resolve(yes);
    });
    document.body.append(dlg);
    dlg.showModal();
  });
}
