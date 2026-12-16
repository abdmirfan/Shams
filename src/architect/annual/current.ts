/**
 * The open energy panel's settings (the project's saved ones), for the site booklet's energy page.
 * Set by ANNUAL_MODULE (module.ts) while its panel exists; undefined otherwise. A file of its own so
 * the booklet reads it without importing the panel.
 */
let current: (() => unknown) | null = null;

export const savedAnnualSettings = (): unknown => current?.();

/** Registers the panel's settings reader; returns the function that unregisters it. */
export function setAnnualSettingsSource(fn: () => unknown): () => void {
  current = fn;
  return () => { if (current === fn) current = null; };
}
