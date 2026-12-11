/**
 * Types of the carbon tool (embodied A1-A3 / A4 / C1-C4 / D and operational).
 * Plain data, no DOM: the calculation runs the same in tests and the app.
 *
 * Rule: a factor never travels without its source. Every number the panel shows
 * carries a FactorSource (who published it, version, region, where in the source).
 */

/**
 * EN 15978 / EN 15804 modules the tool reports. D is reported beside the total, never added to it.
 * A5 (construction) and B1-B7 (use stage) are not counted by this tool.
 */
export type Module = "A1-A3" | "A4" | "C1" | "C2" | "C3" | "C4" | "D";
export const MODULES: readonly Module[] = ["A1-A3", "A4", "C1", "C2", "C3", "C4", "D"];

/**
 * What one declared unit of a factor is, so a layer's quantity can be expressed in it:
 *  - kg:    mass (layer volume × library density);
 *  - m3:    volume (layer thickness × area);
 *  - m2:    area of product as declared, whatever the layer thickness (a warning is shown);
 *  - m2RSI: area at a thermal resistance of 1 m²K/W (CLF insulation unit): area × (thickness / λ).
 */
export type UnitKind = "kg" | "m3" | "m2" | "m2RSI";
export const UNIT_KINDS: readonly UnitKind[] = ["kg", "m3", "m2", "m2RSI"];

export interface DeclaredUnit {
  kind: UnitKind;
  /** Size of one declared unit in `kind` (e.g. 1000 for "1 metric ton" as kg). */
  amount: number;
  /** The unit exactly as the source wrote it. */
  raw: string;
}

export type SourceKind = "clf" | "oekobaudat" | "user";

export interface FactorSource {
  kind: SourceKind;
  /** Short display label, e.g. "CLF Material Baselines 2026, row 42". */
  label: string;
  /** Publisher and dataset version, e.g. "Carbon Leadership Forum, v2026 (rev. 2026-07-20)". */
  version: string;
  /** Region the value represents, e.g. "North America", "DE", or what the user typed. */
  region: string;
  /** Licence / attribution line to show next to the value. */
  attribution: string;
  /** Dataset UUID (ÖKOBAUDAT) or row reference (CLF). */
  ref?: string;
  url?: string;
  /** ISO date the value was fetched (ÖKOBAUDAT) or entered (user). */
  retrieved?: string;
}

/** GWP-total per declared unit, per module (only modules the source gives). */
export interface CarbonFactor {
  unit: DeclaredUnit;
  values: Partial<Record<Module, number>>;
  /** kg per declared unit where the source gives it (density or mass per unit); used for display only. */
  kgPerUnit?: number;
  /** Scenario label when the source gives several (ÖKOBAUDAT C/D scenarios). */
  scenario?: string;
  source: FactorSource;
}

/** One transport leg for A4: kgCO2e per tonne·km × distance. */
export type TransportMode = "road" | "rail" | "sea";
export interface TransportLeg {
  mode: TransportMode;
  km: number;
  /** kgCO2e per tonne·km; DESNZ 2026 default for the mode (transport.ts) or the user's value; null = not counted. */
  factor: number | null;
  /** Where the factor comes from (typed by the user, e.g. "DESNZ 2026, HGV all diesel, average laden"). */
  factorSource: string;
}

/**
 * Hook for the engines thread: the simulated annual energy of the project, when available.
 * Until it exists the panel uses the annual kWh typed by the user.
 */
export type SimulatedEnergyHook = () => Promise<{ annualKwh: number; label: string } | null>;
