/** Saved settings of the site-booklet panel (ProjectState.analyses.siteBooklet). */
export interface BookletSettings {
  v: 1;
  paper: "A4" | "A3";
  dpi: 150 | 300;
  /** "ui": the app's language when the booklet is made. */
  lang: "ui" | "en" | "ar";
  project: string;
  author: string;
  university: string;
  /** Free text; empty = today's date when the booklet is made. */
  date: string;
  /** Analyse the model on screen (building pages) when there is one. */
  model: boolean;
  /** Supervisor name(s), free text. */
  supervisors: string;
  /** Design stage, free text. */
  stage: string;
  /** Print the title block; false = the user left it off. */
  titleBlock: boolean;
  /** Multi-page booklet, or one analysis board sheet. */
  format: "booklet" | "board";
  boardPaper: "A2" | "A1" | "B1";
  boardOrientation: "portrait" | "landscape";
}

export function defaultSettings(): BookletSettings {
  return { v: 1, paper: "A4", dpi: 150, lang: "ui", project: "", author: "", university: "", date: "", model: true,
    supervisors: "", stage: "", titleBlock: true, format: "booklet", boardPaper: "A1", boardOrientation: "landscape" };
}

const text = (v: unknown) => (typeof v === "string" ? v.slice(0, 200) : "");

export function normalizeSettings(s: unknown): BookletSettings {
  const d = defaultSettings();
  if (!s || typeof s !== "object") return d;
  const o = s as Record<string, unknown>;
  return {
    v: 1,
    paper: o.paper === "A3" ? "A3" : "A4",
    dpi: o.dpi === 300 ? 300 : 150,
    lang: o.lang === "en" || o.lang === "ar" ? o.lang : "ui",
    project: text(o.project),
    author: text(o.author),
    university: text(o.university),
    date: text(o.date),
    model: o.model !== false,
    supervisors: text(o.supervisors),
    stage: text(o.stage),
    titleBlock: o.titleBlock !== false,
    format: o.format === "board" ? "board" : "booklet",
    boardPaper: o.boardPaper === "A2" || o.boardPaper === "B1" ? o.boardPaper : "A1",
    boardOrientation: o.boardOrientation === "portrait" ? "portrait" : "landscape",
  };
}
