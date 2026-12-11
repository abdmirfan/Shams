/** About Noor: logo, version, what it is, data credits and third-party licences. */
import lockupLight from "../assets/brand/lockup-light.svg";
import lockupDark from "../assets/brand/lockup-dark.svg";
import { APP_VERSION } from "../project/format";
import { t } from "../i18n";
import { theme } from "../theme";
import { h } from "./dom";

const LIBS = "three.js, three-mesh-bvh, rhino3dm, fflate, @xmldom/xmldom, meshoptimizer (MIT) · web-ifc (MPL-2.0, unmodified) · Draco decoder (Apache-2.0) · Tauri (MIT/Apache-2.0)";

export function showAbout() {
  const T = t().about;
  const dlg = h("dialog", { class: "about" },
    h("img", { class: "about-lockup", src: theme() === "dark" ? lockupDark : lockupLight, alt: "Noor", height: 64 }),
    h("p", { class: "about-ver" }, `${T.version} ${APP_VERSION}`),
    h("p", {}, T.what),
    h("h4", {}, T.dataTitle),
    h("p", { class: "small" }, T.era5),
    h("p", { class: "small" }, T.cmip6),
    h("h4", {}, T.libsTitle),
    h("p", { class: "small", dir: "ltr" }, LIBS),
    h("p", { class: "small muted" }, T.owner),
    h("form", { method: "dialog" }, h("button", { class: "btn primary" }, T.close)),
  ) as HTMLDialogElement;
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}
