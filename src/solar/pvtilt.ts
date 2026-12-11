/**
 * Optimum fixed tilt of a PV panel for a latitude (pure, no UI).
 *
 * Jacobson, M.Z., Jadhav, V. (2018). World estimates of PV optimal tilt angles and ratios of
 * sunlight incident upon tilted and tracked PV panels relative to horizontal panels. Solar
 * Energy 169, 55-66: the fit tilt = 1.3793 + phi (1.2011 + phi (-0.014404 + 0.000080509 phi)),
 * phi = |latitude| in degrees, valid for 0 < phi <= 65 (the value at 65° is used beyond).
 */
export function optimumTilt(latitude: number): number {
  const p = Math.min(65, Math.abs(latitude));
  return Math.min(90, Math.max(0, 1.3793 + p * (1.2011 + p * (-0.014404 + 0.000080509 * p))));
}
