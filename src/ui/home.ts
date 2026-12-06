/**
 * Project browser: the start screen, shown on launch and from the "Projects" button.
 * Recent and autosaved projects as cards, search, and the New / Open actions.
 */
import { fmt, lang, onLang, t } from "../i18n";
import type { ProjectStorage, RecentEntry } from "../project/storage";
import { SITES } from "../site";
import { theme, onTheme } from "../theme";
import lockupLight from "../assets/brand/lockup-light.svg";
import lockupDark from "../assets/brand/lockup-dark.svg";
import iconLight from "../assets/brand/icon-light.svg";
import iconDark from "../assets/brand/icon-dark.svg";
import { showAbout } from "./about";
import { clear, h } from "./dom";

/** City in the current language when it is a built-in site. */
const cityOf = (e: RecentEntry) => SITES.find((s) => s.id === e.siteId)?.name[lang()] ?? e.city;

export interface HomeActions {
  newProject(): void;
  openProject(): void;
  openModel(): void;
  openRecent(entry: RecentEntry): void;
}

export class Home {
  readonly el: HTMLElement;
  private entries: RecentEntry[] = [];
  private query = "";
  private note = "";
  private opener: HTMLElement | null = null;

  constructor(private storage: ProjectStorage, private actions: HomeActions, private canClose: () => boolean) {
    this.el = h("div", { class: "home", role: "dialog", "aria-modal": "true", hidden: true });
    this.el.addEventListener("keydown", (e) => {
      if (e.code === "Escape" && this.canClose()) {
        e.stopPropagation();
        this.hide();
      }
    });
    onLang(() => this.isOpen && this.render());
    onTheme(() => this.isOpen && this.render());
  }

  get isOpen() {
    return !this.el.hidden;
  }

  async show(note = "") {
    this.opener = document.activeElement as HTMLElement | null;
    this.note = note;
    this.query = "";
    this.el.hidden = false;
    await this.reload();
    (this.el.querySelector(".home-search") as HTMLInputElement | null)?.focus();
  }

  hide() {
    this.el.hidden = true;
    this.opener?.focus?.();
  }

  async reload() {
    try {
      this.entries = await this.storage.listRecent();
    } catch (e) {
      console.warn("recent list failed", e);
      this.entries = [];
    }
    this.render();
  }

  setNote(note: string) {
    this.note = note;
    this.render();
  }

  private matches(e: RecentEntry) {
    const q = this.query.trim().toLowerCase();
    return !q || e.name.toLowerCase().includes(q) || cityOf(e).toLowerCase().includes(q) || e.city.toLowerCase().includes(q);
  }

  private render() {
    const T = t();
    const el = this.el;
    // Keep typing focus when re-rendering on input.
    const hadFocus = document.activeElement?.classList.contains("home-search");
    clear(el);
    el.setAttribute("aria-label", T.home.title);

    const search = h("input", {
      class: "home-search", type: "search", value: this.query, placeholder: T.home.search, "aria-label": T.home.search,
      oninput: (e: Event) => {
        this.query = (e.target as HTMLInputElement).value;
        this.renderGrid();
      },
    });
    const head = h("header", { class: "home-head" },
      h("div", { class: "brand" }, h("img", { class: "brand-lockup", src: theme() === "dark" ? lockupDark : lockupLight, alt: T.appName, height: 48 }), h("span", { class: "home-title" }, T.home.title)),
      h("div", { class: "spacer" }),
      h("button", { class: "btn", onclick: () => showAbout() }, t().about.button),
      this.canClose() ? h("button", { class: "btn", onclick: () => this.hide() }, T.home.close) : null,
    );
    const actions = h("div", { class: "home-actions" },
      h("button", { class: "btn primary", onclick: () => { this.hide(); this.actions.newProject(); } }, T.home.newProject),
      h("button", { class: "btn", onclick: () => this.actions.openProject() }, T.home.openProject),
      h("button", { class: "btn", onclick: () => { this.hide(); this.actions.openModel(); } }, T.home.openModel),
    );
    this.grid = h("div", { class: "home-body" });
    el.append(
      h("div", { class: "home-inner" },
        head,
        actions,
        h("div", { class: "home-bar" }, h("h2", {}, T.home.recent), h("span", { class: "muted small" }, T.home.sortRecent), h("div", { class: "spacer" }), search),
        this.note ? h("p", { class: "warn", role: "status" }, this.note) : null,
        this.grid,
      ),
    );
    this.renderGrid();
    if (hadFocus) search.focus();
  }

  private grid!: HTMLElement;

  private renderGrid() {
    const T = t();
    clear(this.grid);
    if (!this.entries.length) {
      this.grid.append(h("div", { class: "home-empty" }, h("img", { class: "home-empty-icon", "aria-hidden": "true", alt: "", src: theme() === "dark" ? iconDark : iconLight, width: 72, height: 72 }), h("h3", {}, T.home.emptyTitle), h("p", { class: "muted" }, T.home.emptyHint)));
      return;
    }
    const shown = this.entries.filter((e) => this.matches(e));
    if (!shown.length) {
      this.grid.append(h("p", { class: "muted", role: "status" }, T.home.noMatches));
      return;
    }
    const list = h("ul", { class: "home-grid" });
    for (const e of shown) list.append(this.card(e));
    this.grid.append(list);
  }

  private card(e: RecentEntry) {
    const T = t();
    const when = new Date(e.modified).toLocaleString(lang() === "ar" ? "ar-IQ" : undefined, { dateStyle: "medium", timeStyle: "short" });
    const thumb = e.thumbnail
      ? h("img", { class: "home-thumb", src: e.thumbnail, alt: "", loading: "lazy" })
      : h("div", { class: "home-thumb none" }, T.home.noThumb);
    const open = h("button", {
      class: "home-open", "aria-label": fmt(T.home.cardLabel, { name: e.name, city: cityOf(e), d: when }) + (e.autosave ? `, ${T.home.autosaved}` : ""),
      onclick: () => this.actions.openRecent(e),
    },
      h("div", { class: "home-thumb-wrap" }, thumb, e.autosave ? h("span", { class: "badge" }, T.home.autosaved) : null),
      h("div", { class: "home-meta" }, h("b", { class: "home-name", title: e.name }, e.name), h("span", { class: "muted" }, cityOf(e)), h("span", { class: "muted small" }, fmt(T.home.savedOn, { d: when }))),
    );
    const buttons = h("div", { class: "home-card-actions" },
      h("button", { class: "btn small-act", onclick: () => this.actions.openRecent(e) }, T.home.open),
      e.path && this.storage.native ? h("button", { class: "btn small-act", onclick: () => void this.storage.reveal(e.id) }, T.home.showInFolder) : null,
      h("button", {
        class: "btn small-act", onclick: async () => {
          await this.storage.removeRecent(e.id);
          this.entries = this.entries.filter((x) => x.id !== e.id);
          this.note = T.home.removedNote;
          this.render();
        },
      }, T.home.remove),
    );
    return h("li", { class: "home-card" }, open, buttons);
  }
}
