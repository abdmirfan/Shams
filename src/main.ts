import "./styles.css";
import { lang, setLang } from "./i18n";
import { App } from "./ui/app";

setLang(lang()); // applies dir="rtl" for Arabic before the first paint
const app = new App(document.getElementById("app")!);
// Handy for debugging in the WebView devtools.
(window as unknown as { shams: App }).shams = app;
