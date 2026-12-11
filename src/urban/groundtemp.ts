/**
 * Ground and paving surface temperature (urban stage U4): a 1-D transient conduction model per
 * ground cell, driven by the shortwave the cell receives (shade-aware, from the ray engine), the
 * sky and surroundings' longwave, convection and (grass, water) evaporation.
 *
 * Method (own code from the published equations):
 * - Layers from the surface down to `depth` (2 m): the profile's top layer(s), then moist soil.
 *   Nodes sit on the surface, on every layer boundary and in between, spaced 4 mm at the surface
 *   and at both faces of every layer, growing by 1.25 per node towards the layer's middle (the
 *   bottom layer only from its top); the bottom node is held at the
 *   period's deep-soil temperature (annual mean air temperature of the climate file).
 * - Backward-Euler (fully implicit) finite volumes on the nodes, 5-minute steps, tridiagonal
 *   solve. The surface balance is linearised around the latest estimate and solved twice per step.
 * - Surface balance (W/m², positive into the ground):
 *     q = α·G + ε·[F_sky·IR + (1 − F_sky)·σ·T_air⁴] − ε·σ·T_s⁴ − h_c·(T_s − T_air) − LE
 *   G: incident shortwave on the cell (hour mean); α = 1 − albedo; ε: thermal emissivity;
 *   IR: the climate file's horizontal infrared from the sky; F_sky: the cell's cosine-weighted sky
 *   view (obstructions radiate as black bodies at air temperature, as in EnergyPlus' exterior
 *   longwave with ground and air at air temperature).
 * - Convection: EnergyPlus' DOE-2 exterior model (Engineering Reference, "Outside Surface Heat
 *   Balance"): h_c = h_n + R_f·(sqrt(h_n² + (a·V^b)²) − h_n), windward a = 3.26, b = 0.89; h_n from
 *   Walton: surface warmer than the air (upward-facing) 9.482·|ΔT|^⅓ / (7.238 − |cos Σ|), cooler
 *   1.810·|ΔT|^⅓ / (1.382 + |cos Σ|); R_f by roughness class (Walton 1981). V: the climate file's
 *   10 m wind brought to `windHeight` with the EnergyPlus / ASHRAE power-law profile
 *   V = V_met·(δ_met/z_met)^α_met·(z/δ)^α (met station open country α 0.14, δ 270 m, z 10 m).
 * - Evaporation (grass and water only): LE = (ρ_a·c_p/γ)·(e_s(T_s) − e_a) / (r_a + r_s), with
 *   r_a = ρ_a·c_p / h_c (the convective coefficient as a heat-transfer conductance) and r_s the
 *   surface resistance: grass 50 s/m by day and 200 s/m at night (ASCE-EWRI 2005 standardized
 *   short reference crop, irrigated), water 0. Saturation pressure: Tetens. Dew (LE < 0) is allowed.
 * - Water is one well-mixed layer (a pool or fountain basin), over moist soil.
 */
import { ROUGHNESS_MULTIPLIER, type EnergyRoughness } from "../materials/energy";

export const SIGMA = 5.670374419e-8;

export interface GroundLayer {
  /** Thermal conductivity W/m·K, density kg/m³, specific heat J/kg·K. */
  k: number;
  rho: number;
  c: number;
  /** Thickness m (the last layer is extended to the model depth). */
  thickness: number;
  /** Well-mixed (water): one node, no internal temperature gradient. */
  mixed?: boolean;
}

export interface GroundProfile {
  /** Top first. */
  layers: GroundLayer[];
  /** Shortwave absorptance (1 − albedo). */
  solAbs: number;
  /** Thermal emissivity. */
  emissivity: number;
  /**
   * Shortwave reflectance where it is not 1 − solAbs: glass, whose transmitted share is neither
   * absorbed nor reflected (seen from outside, only this part comes back). Used by outdoor comfort.
   */
  solRefl?: number;
  /** Solar transmittance (glass): the share of sunlight and skylight that passes (outdoor comfort, glass on rays). */
  solTrans?: number;
  roughness: EnergyRoughness;
  /**
   * Inside boundary of a wall or roof: the last node exchanges heat with indoor air at t (°C)
   * through a combined inside film h (W/m²K). Absent: ground, held at bottomT at the model depth.
   * With it the model depth is the build-up's own thickness. `outdoor`: the inside face is outdoors
   * (a free-standing element): it exchanges with the outdoor air of each time step instead of t.
   */
  inner?: { t: number; h: number; outdoor?: boolean };
  /**
   * Shortwave absorbed below the surface: per entry, the share of the incident shortwave G taken up
   * at the outer face of layer `layer` (the inner pane of a double glazing unit, ISO 15099 / EN 410
   * per-pane absorptance). The surface node takes `solAbs` only.
   */
  innerAbs?: { layer: number; share: number }[];
  /** Evaporating surface: grass (irrigated lawn) or open water; none for dry surfaces. */
  evaporation: "none" | "grass" | "water";
}

/** Hourly weather for the run hours (index 0 = the first hour of spin-up). EPW convention: value at the end of the hour. */
export interface GroundWeather {
  /** Air temperature °C. */
  tAir: ArrayLike<number>;
  /** Relative humidity %. */
  rh: ArrayLike<number>;
  /** Station pressure Pa. */
  pressure: ArrayLike<number>;
  /** 10 m wind m/s. */
  wind: ArrayLike<number>;
  /** Horizontal infrared radiation from the sky W/m². */
  ir: ArrayLike<number>;
  /** 1 when the sun is up during the hour (grass surface resistance day/night). */
  day: ArrayLike<number>;
  /** Air temperature at the end of the hour before the first run hour (°C), for interpolation. */
  tAir0?: number;
}

export interface GroundOptions {
  /** Model depth m (default 2). */
  depth?: number;
  /** Temperature held at the model depth °C. */
  bottomT: number;
  /** Time step s (default 300, must divide 3600): 10 min differed from 1 min by up to 0.21 K on a hot day, 5 min by about 0.1 K (tested, limit 0.15 K). */
  dt?: number;
  /** Height where the wind is taken for convection, m (default 1.1). */
  windHeight?: number;
  /** Site terrain: power-law exponent and boundary-layer thickness (default "Suburbs": 0.22, 370 m). */
  terrain?: { alpha: number; delta: number };
  /** Initial temperature of all nodes (default: linear from the first air temperature to bottomT). */
  initial?: number;
  /**
   * Warm-up as in EnergyPlus: the first day of the run is repeated, from the initial profile, until
   * no node changes by more than 0.01 K from one repeat to the next, at most this many times
   * (default 0, none). Gives a start in step with the material's own daily cycle.
   */
  warmupDays?: number;
  /** Mesh: first node spacing m (default 0.004) and growth per node (default 1.25); for convergence checks. */
  mesh?: { first: number; growth: number };
  /** Fixed convection coefficient W/m²K in place of the DOE-2 model (checks against closed-form solutions). */
  fixedConvection?: number;
  /** Cosine of the surface tilt from straight up (default 1: ground, flat roof; 0: wall). */
  cosTilt?: number;
  /** Per run hour, 1 when the surface faces the wind (within 90° of its outward normal), 0 leeward (default: all windward). */
  windward?: ArrayLike<number>;
  /**
   * Longwave from the surroundings above air temperature W/m² (before the surface's emissivity), by
   * hour of day 0–23 (run hour 0 is 00:00), the same every day of the run: the coupling pass of
   * outdoor comfort (review S3), where the first pass took everything that is not sky at air
   * temperature.
   */
  lwExtra?: ArrayLike<number>;
}

/** ASHRAE terrain classes (EnergyPlus Engineering Reference, wind speed profile). */
export const TERRAIN = {
  open: { alpha: 0.14, delta: 270 },
  suburbs: { alpha: 0.22, delta: 370 },
  city: { alpha: 0.33, delta: 460 },
} as const;

/** The 10 m (open country) wind brought to height z over a terrain class. */
export function localWind(v10: number, z: number, terrain: { alpha: number; delta: number } = TERRAIN.suburbs): number {
  if (!(v10 > 0)) return 0;
  return v10 * Math.pow(270 / 10, 0.14) * Math.pow(Math.max(z, 0.01) / terrain.delta, terrain.alpha);
}

/** MoWiTT forced-convection constants (Yazdanian & Klems 1994; Booten et al. 2012 a values, as EnergyPlus). */
export const MOWITT = { windward: { a: 3.26, b: 0.89 }, leeward: { a: 3.55, b: 0.617 } } as const;

/**
 * DOE-2 exterior convection coefficient (W/m²K), as EnergyPlus. cosTilt: cosine of the tilt of
 * the outward normal from straight up (1 ground or roof, 0 wall, −1 soffit). Natural part
 * (Walton): enhanced when the surface is warmer than the air and faces up, or cooler and faces
 * down; reduced otherwise; a vertical wall uses ASHRAE's 1.31·|ΔT|^⅓ (9.482/7.238 and 1.810/1.382 both round to it). Forced part: MoWiTT,
 * windward or leeward (a surface within about 11° of horizontal is always windward).
 */
export function convectionDOE2(tSurf: number, tAir: number, wind: number, rf: number, cosTilt = 1, windward = true): number {
  const dT = tAir - tSurf; // EnergyPlus sign: air minus surface
  const a3 = Math.cbrt(Math.abs(dT));
  const c = Math.abs(cosTilt);
  const enhanced = (dT < 0 && cosTilt > 0) || (dT > 0 && cosTilt < 0);
  const hn = dT === 0 || c < 1e-6 ? 1.31 * a3 : enhanced ? (9.482 * a3) / (7.238 - c) : (1.81 * a3) / (1.382 + c);
  const m = windward || c >= 0.98 ? MOWITT.windward : MOWITT.leeward;
  const f = m.a * Math.pow(Math.max(wind, 0), m.b);
  const hg = Math.sqrt(hn * hn + f * f);
  return hn + rf * (hg - hn);
}

/** Saturation vapour pressure over water, Pa (Tetens, as in FAO-56 eq. 11). */
export function satPressure(tC: number): number {
  return 610.8 * Math.exp((17.27 * tC) / (tC + 237.3));
}

/** Node layout: depths, capacities per unit area (J/m²K) and conductances between nodes (W/m²K). */
export interface GroundMesh { z: Float64Array; cap: Float64Array; cond: Float64Array }

export function groundMesh(profile: GroundProfile, depth = 2, first = 0.004, growth = 1.25): GroundMesh {
  const inner = !!profile.inner;
  // A wall or roof is its own build-up, inside face included; the ground runs to the model depth.
  if (inner) depth = profile.layers.reduce((s, l) => s + l.thickness, 0);
  const z: number[] = [0];
  const capHalf: [number, number][] = []; // per interval: rho*c*dz/2 to each end
  const cond: number[] = [];
  let top = 0;
  profile.layers.forEach((l, li) => {
    // The last layer (the substrate) always ends at the model depth, whatever its stated thickness.
    const bottom = li === profile.layers.length - 1 ? (depth > top + 1e-3 ? depth : top + l.thickness) : Math.min(depth, top + l.thickness);
    if (bottom <= top + 1e-9) return;
    const t = bottom - top;
    let cuts: number[];
    if (l.mixed) cuts = [t];
    else {
      // Grow from the top face (and, except for the bottom layer, from the bottom face too): 4 mm, x1.25,
      // so every boundary between materials is finely resolved; the fixed-temperature bottom is not.
      // With an inside film the last layer is refined at both faces like any other.
      const lastLayer = li === profile.layers.length - 1 && !inner;
      const steps: number[] = [];
      let s = first, acc = 0;
      const span = lastLayer ? t : t / 2;
      while (acc + s < span) { steps.push(s); acc += s; s *= growth; }
      cuts = [];
      let p = 0;
      for (const d of steps) { p += d; cuts.push(p); }
      if (lastLayer) cuts.push(t);
      else {
        const rest = t - 2 * acc;
        if (rest > 1e-9) { p += rest; cuts.push(p); }
        for (let i = steps.length - 1; i >= 0; i--) { p += steps[i]; cuts.push(p); }
      }
      cuts[cuts.length - 1] = t;
    }
    let prev = 0;
    for (const cpos of cuts) {
      const dz = cpos - prev;
      if (dz <= 1e-12) continue;
      const k = l.mixed ? 1e3 : l.k; // well mixed: no internal resistance
      cond.push(k / dz);
      capHalf.push([(l.rho * l.c * dz) / 2, (l.rho * l.c * dz) / 2]);
      z.push(top + cpos);
      prev = cpos;
    }
    top = bottom;
  });
  const n = z.length;
  const cap = new Float64Array(n);
  capHalf.forEach(([a, b], i) => { cap[i] += a; cap[i + 1] += b; });
  return { z: Float64Array.from(z), cap, cond: Float64Array.from(cond) };
}

export interface GroundRunResult {
  /** Hour-mean surface temperature °C per run hour. */
  surface: Float64Array;
  /** Hour-mean surface fluxes W/m²: absorbed shortwave, net longwave, convection, latent (signed as gains to the surface), and conduction from the surface node downwards. */
  balance?: { sw: Float64Array; lw: Float64Array; conv: Float64Array; latent: Float64Array; cond: Float64Array };
}

/**
 * Runs one cell. `shortwave[h]`: incident shortwave on the surface W/m² (hour mean); `skyView`:
 * the cell's cosine-weighted sky view (1 = open ground). Returns the hour-mean surface temperature.
 */
export function groundSurfaceTemperature(
  profile: GroundProfile, weather: GroundWeather, shortwave: ArrayLike<number>, skyView: number, opt: GroundOptions,
  withBalance = false,
): GroundRunResult {
  const mesh = groundMesh(profile, opt.depth ?? 2, opt.mesh?.first, opt.mesh?.growth);
  const n = mesh.z.length, last = n - 1;
  const dt = opt.dt ?? 300;
  if (!(dt > 0) || 3600 % dt !== 0) throw new Error(`Ground model time step ${dt} s must divide one hour`);
  const steps = 3600 / dt;
  const H = shortwave.length;
  const zWind = opt.windHeight ?? 1.1;
  const terrain = opt.terrain ?? TERRAIN.suburbs;
  const rf = ROUGHNESS_MULTIPLIER[profile.roughness].rf;
  const eps = profile.emissivity, alpha = profile.solAbs;
  const fSky = Math.min(1, Math.max(0, skyView));
  const cosTilt = opt.cosTilt ?? 1;
  // EnergyPlus: of a tilted surface's sky view, the share β = √((1 + cos Σ)/2) radiates at the sky
  // temperature and the rest near the horizon at air temperature (β = 1 for a horizontal surface).
  const skyLw = fSky * Math.sqrt(Math.max(0, (1 + cosTilt) / 2));
  const inner = profile.inner;
  // Nodes that take a share of the shortwave below the surface (on a layer's outer face).
  const absNode: number[] = [], absShare: number[] = [];
  for (const e of profile.innerAbs ?? []) {
    const depth = profile.layers.slice(0, e.layer).reduce((s, l) => s + l.thickness, 0);
    let best = 0;
    for (let i = 1; i < n; i++) if (Math.abs(mesh.z[i] - depth) < Math.abs(mesh.z[best] - depth)) best = i;
    absNode.push(best); absShare.push(e.share);
  }
  const T = new Float64Array(n);
  const t0 = weather.tAir0 ?? weather.tAir[0];
  for (let i = 0; i < n; i++) {
    const f = mesh.z[i] / mesh.z[last];
    const tEndProfile = inner ? (inner.outdoor ? t0 : inner.t) : opt.bottomT;
    T[i] = opt.initial ?? t0 + (tEndProfile - t0) * f;
  }
  if (!inner) T[last] = opt.bottomT;
  // Tridiagonal scratch.
  const a = new Float64Array(n), b = new Float64Array(n), c = new Float64Array(n), d = new Float64Array(n), cp = new Float64Array(n), dp = new Float64Array(n);
  const surface = new Float64Array(H);
  const bal = withBalance ? { sw: new Float64Array(H), lw: new Float64Array(H), conv: new Float64Array(H), latent: new Float64Array(H), cond: new Float64Array(H) } : undefined;
  let tPrevHour = t0;
  const runHour = (h: number, record: boolean) => {
    const tEnd = weather.tAir[h];
    const G = Math.max(0, shortwave[h]);
    const ir = weather.ir[h];
    const wind = localWind(weather.wind[h], zWind, terrain);
    const p = weather.pressure[h] > 0 ? weather.pressure[h] : 101325;
    const ea = (satPressure(tEnd) * Math.min(100, Math.max(0, weather.rh[h]))) / 100;
    const windward = opt.windward ? opt.windward[h] !== 0 : true;
    const lwMore = opt.lwExtra ? eps * opt.lwExtra[h % 24] : 0;
    const rs = profile.evaporation === "water" ? 0 : profile.evaporation === "grass" ? (weather.day[h] ? 50 : 200) : Infinity;
    let sumT = 0;
    for (let s = 1; s <= steps; s++) {
      const ta = tPrevHour + ((tEnd - tPrevHour) * s) / steps;
      const taK = ta + 273.15;
      const lwIn = eps * (skyLw * ir + (1 - skyLw) * SIGMA * taK ** 4) + lwMore;
      // Air properties for the latent term.
      const rhoA = p / (287.05 * taK), cpA = 1005;
      const gamma = (cpA * p) / (0.622 * 2.45e6); // Pa/K
      const flux = (ts: number) => {
        const tsK = ts + 273.15;
        const hc = opt.fixedConvection ?? convectionDOE2(ts, ta, wind, rf, cosTilt, windward);
        let le = 0, dle = 0;
        if (rs !== Infinity && hc > 0) {
          const ra = (rhoA * cpA) / hc;
          const k = (rhoA * cpA) / gamma / (ra + rs);
          const es = satPressure(ts);
          le = k * (es - ea);
          dle = k * ((es * 17.27 * 237.3) / ((ts + 237.3) ** 2));
        }
        const q = alpha * G + lwIn - eps * SIGMA * tsK ** 4 - hc * (ts - ta) - le;
        const dq = -4 * eps * SIGMA * tsK ** 3 - hc - dle;
        return { q, dq, hc, le };
      };
      let guess = T[0];
      const old = Float64Array.from(T);
      for (let it = 0; it < 2; it++) {
        const { q, dq } = flux(guess);
        // Node 0: cap0/dt (T0' - T0) = cond0 (T1' - T0') + q + dq (T0' - guess)
        for (let i = 0; i < n; i++) {
          if (i === last && !inner) { a[i] = 0; b[i] = 1; c[i] = 0; d[i] = opt.bottomT; continue; }
          if (i === last && inner) {
            const kw = mesh.cond[i - 1], ci = mesh.cap[i] / dt;
            a[i] = -kw; c[i] = 0; b[i] = ci + kw + inner.h; d[i] = ci * old[i] + inner.h * (inner.outdoor ? ta : inner.t);
            continue;
          }
          const kw = i > 0 ? mesh.cond[i - 1] : 0, ke = mesh.cond[i];
          const ci = mesh.cap[i] / dt;
          a[i] = -kw; c[i] = -ke; b[i] = ci + kw + ke; d[i] = ci * old[i];
          if (i === 0) { b[i] -= dq; d[i] += q - dq * guess; }
        }
        for (let k = 0; k < absNode.length; k++) d[absNode[k]] += absShare[k] * G;
        // Thomas algorithm.
        cp[0] = c[0] / b[0]; dp[0] = d[0] / b[0];
        for (let i = 1; i < n; i++) {
          const m = b[i] - a[i] * cp[i - 1];
          cp[i] = c[i] / m; dp[i] = (d[i] - a[i] * dp[i - 1]) / m;
        }
        T[last] = dp[last];
        for (let i = last - 1; i >= 0; i--) T[i] = dp[i] - cp[i] * T[i + 1];
        guess = T[0];
      }
      sumT += T[0];
      if (bal && record) {
        const ts = T[0], tsK = ts + 273.15, f = flux(ts);
        bal.sw[h] += (alpha * G) / steps;
        bal.lw[h] += (lwIn - eps * SIGMA * tsK ** 4) / steps;
        bal.conv[h] += (-f.hc * (ts - ta)) / steps;
        bal.latent[h] += -f.le / steps;
        bal.cond[h] += (mesh.cond[0] * (T[0] - T[1])) / steps; // into the ground below the surface node
      }
    }
    if (record) surface[h] = sumT / steps;
    tPrevHour = tEnd;
  };
  const warm = Math.max(0, Math.floor(opt.warmupDays ?? 0));
  if (warm > 0 && H >= 24) {
    const prev = new Float64Array(n);
    for (let w = 0; w < warm; w++) {
      prev.set(T);
      tPrevHour = w === 0 ? t0 : weather.tAir[23];
      for (let h = 0; h < 24; h++) runHour(h, false);
      let change = 0;
      for (let i = 0; i < n; i++) change = Math.max(change, Math.abs(T[i] - prev[i]));
      if (change < 0.01) break;
    }
    tPrevHour = t0;
  }
  for (let h = 0; h < H; h++) runHour(h, true);
  return bal ? { surface, balance: bal } : { surface };
}
