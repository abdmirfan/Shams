/**
 * Registry of analysis panels added in V2 (daylight, PV, urban, comfort maps,
 * and the energy and report panels of the other build threads).
 *
 * app.ts (and later the ribbon) reads ANALYSES once and shows one entry per
 * module under its tab, so a new analysis is added here and never by editing
 * app.ts. A module's settings are saved in the project under
 * ProjectState.analyses[module.id] (getSettings / applySettings).
 *
 * Ownership: this file belongs to the V2 analyses thread. Other threads add
 * their modules by appending one import + one entry (announced merge).
 */
import type * as THREE from "three";
import type { Site } from "../../site";
import type { Viewport } from "../../viewport/viewport";
import type { startTask } from "../progress";
import type { ResultExport } from "../results";
import { daylightModule } from "./daylight";
import { pvModule } from "./pv";
import type { HostServices } from "./services";
import { skyModule } from "./sky";
import { domesModule } from "./domes";
import { solarAccessModule } from "./solaraccess";
import { groundTempModule } from "./groundtemp";
import { comfortMapModule } from "./comfortmap";
import { treesModule } from "./trees";
import { crossVentModule } from "./ventilation";
import { SHADING_MODULE } from "../../architect/shading/module";
import { CONDENSATION_MODULE } from "../../architect/condensation/module";
import { FUTURE_MODULE } from "../../architect/future/module";
import { CARBON_MODULE } from "../../architect/carbon/module";
import { OVERHEATING_MODULE } from "../../architect/overheating/module";
import { COMPLIANCE_MODULE } from "../../architect/compliance/module";
import { BRIDGES_MODULE } from "../../architect/bridges/module";
import { POWERCUT_MODULE } from "../../architect/powercut/module";
import { ANNUAL_MODULE } from "../../architect/annual/module";
import { BOOKLET_MODULE } from "../../architect/booklet/module";
import { MASSING_MODULE } from "../../architect/massing/module";
import { CODEPACKS_MODULE } from "../../architect/codepacks/module";
import { isAnalysisHidden } from "./hidden";

export type AnalysisTab = "model" | "sun" | "climate" | "daylight" | "energy" | "urban" | "comfort" | "reports";

/** What a panel may use from the app. Everything is read through functions so it is always current. */
export interface AnalysisHost {
  viewport: Viewport;
  /** Root of the imported model (analysis + context layers), or null before import. */
  model(): THREE.Object3D | null;
  /** The site, its north angle (degrees counter-clockwise from +Y) and the climate release in use. */
  site(): { site: Site; north: number; release?: string | null };
  /** Starts a progress task (bottom bar, Cancel). */
  startTask: typeof startTask;
  /** Asks the app to redraw this panel (after the panel's state changed). */
  rerenderPanel(): void;
  /** Asks for a viewport frame. */
  requestRender(): void;
  /** Marks the project as changed (autosave, title star). */
  markDirty(): void;
  /** Optional app services (climate, glass pick, preview, file save...): ./services.ts, owned by the main build. */
  services: HostServices;
}

export interface AnalysisPanel {
  /** Draws the side panel into `el` (called again on every rerenderPanel). */
  render(el: HTMLElement): void;
  /** The panel is shown (true) or another tool took the screen (false): show or hide results and legend, keep them. */
  setActive?(on: boolean): void;
  /** The shared side panel now shows something else: stop drawing into it (late results and model changes must not repaint it). */
  leavePanel?(): void;
  /** Free GPU objects, listeners and workers. */
  dispose(): void;
  /**
   * Period of the result on screen, for the 3D header, when it has its own (a chosen day, the whole
   * year); null when there is no result or it follows the time bar's moment.
   */
  headerLabel?(): string | null;
  /** Data for Export (map sheet, PNG, CSV) when a result is on screen. */
  exportData?(): ResultExport | null;
  /** The model, its roles, materials or the site changed: results are stale. */
  onModelChange?(): void;
  /** Settings to save in the project (plain JSON). */
  getSettings?(): unknown;
  /** Settings read from a project (may come from an older version: validate). */
  applySettings?(s: unknown): void;
  /**
   * A run is in progress on the model on screen. Required: the live link never replaces the
   * model while any panel says true, so a panel that forgot it would lose its run to an update.
   */
  isRunning(): boolean;
}

export interface AnalysisModule {
  /** Stable id, also the key in ProjectState.analyses. */
  id: string;
  tab: AnalysisTab;
  /** Name in the current UI language. */
  title(): string;
  /** Shorter name for the ribbon button when the title is long (the title stays its tooltip). */
  shortTitle?(): string;
  create(host: AnalysisHost): AnalysisPanel;
}

/** Every V2 analysis module, hidden ones included, in display order within each tab. */
export const ALL_ANALYSES: AnalysisModule[] = [pvModule, domesModule, daylightModule, skyModule, solarAccessModule, treesModule, groundTempModule, comfortMapModule, crossVentModule, SHADING_MODULE, CONDENSATION_MODULE, FUTURE_MODULE, OVERHEATING_MODULE, COMPLIANCE_MODULE, CARBON_MODULE, BRIDGES_MODULE, ANNUAL_MODULE, POWERCUT_MODULE, BOOKLET_MODULE, MASSING_MODULE, CODEPACKS_MODULE];

/** The analysis panels Noor shows (ALL_ANALYSES without the hidden ones, ./hidden.ts). */
export const ANALYSES: AnalysisModule[] = ALL_ANALYSES.filter((m) => !isAnalysisHidden(m.id));
