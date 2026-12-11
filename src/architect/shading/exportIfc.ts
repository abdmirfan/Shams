/**
 * Shading devices to an IFC4 file (STEP physical file written directly, no
 * library): one IfcShadingDevice per element, geometry as an IfcFacetedBrep
 * (closed six-face shell, the same box as the .3dm export), metres, Z up,
 * contained in a "Noor shading" storey under a site and building.
 *
 * PredefinedType (IFC4 IfcShadingDeviceTypeEnum: JALOUSIE, SHUTTER, AWNING,
 * USERDEFINED, NOTDEFINED; AWNING is "a device extending from the top of a
 * window or door to provide protection from the sun"): overhangs -> AWNING,
 * louvres -> JALOUSIE; fins and screens -> USERDEFINED with ObjectType FIN /
 * SCREEN. Pset_ShadingDeviceCommon carries IsExternal and, for screens,
 * SolarTransmittance = openness. Every shell's faces point outward (positive
 * volume) whatever the frame's handedness or the file mapping (review B2).
 * The header declares the IFC4 Design Transfer View, which includes
 * IfcFacetedBrep (the Reference View does not). The geometric context's
 * TrueNorth and the site's RefLatitude / RefLongitude come from the site.
 * Revit imports IfcShadingDevice as a generic model; Rhino reads it via its IFC importer.
 */
import type { Vec3 } from "./frame";
import { BOX_QUADS, elementBox, northInFile, outwardBox, type DeviceSet, type GeoOptions } from "./export3dm";

const B64 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";

/** IFC compressed GUID (22 chars) from 16 bytes. */
export function ifcGuid(bytes: Uint8Array): string {
  if (bytes.length !== 16) throw new RangeError("IFC GUID needs 16 bytes");
  const num = (offset: number, len: number) => { let n = 0; for (let i = 0; i < len; i++) n = n * 256 + bytes[offset + i]; return n; };
  const enc = (n: number, chars: number) => { let s = ""; for (let i = 0; i < chars; i++) { s = B64[n % 64] + s; n = Math.floor(n / 64); } return s; };
  let out = enc(num(0, 1), 2);
  for (let i = 1; i < 16; i += 3) out += enc(num(i, 3), 4);
  return out;
}

function randomGuid(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  return ifcGuid(b);
}

/**
 * STEP string literal with ISO 10303-21 escapes: \X2\ (4 hex digits per character) for
 * non-ASCII characters of the Basic Multilingual Plane, e.g. Arabic names, and \X4\ (8 hex
 * digits) for characters beyond it (emoji, rare CJK), never UTF-16 surrogates.
 */
export function stepString(s: string): string {
  let out = "", wide: number[] = [], kind = 0;
  const flush = () => {
    if (wide.length) out += `\\X${kind}\\` + wide.map((u) => u.toString(16).toUpperCase().padStart(kind * 2, "0")).join("") + "\\X0\\";
    wide = [];
  };
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c >= 32 && c < 127) {
      flush();
      out += ch === "'" ? "''" : ch === "\\" ? "\\\\" : ch;
      continue;
    }
    const k = c > 0xffff ? 4 : 2;
    if (k !== kind) flush();
    kind = k;
    wide.push(c);
  }
  flush();
  return `'${out}'`;
}

const real = (v: number) => {
  if (!Number.isFinite(v)) throw new RangeError("non-finite coordinate");
  const s = (Math.abs(v) < 5e-13 ? 0 : v).toPrecision(12).replace(/0+(e|$)/, "$1").replace(/\.(e|$)/, ".$1");
  return s.includes(".") ? s.replace(/e/, "E") : s.replace(/e/, ".E") + (s.includes("e") ? "" : ".");
};

export interface IfcOptions {
  fileName?: string;
  /** ISO timestamp for FILE_NAME (default now); fixed in tests for reproducible output. */
  timestamp?: string;
  /** GUID source (default random); tests pass a counter. */
  guid?: () => string;
  toFile?: (p: Vec3) => Vec3;
  /** True north and site location (TrueNorth, RefLatitude, RefLongitude). */
  geo?: GeoOptions;
}

/** IfcCompoundPlaneAngleMeasure (degrees, minutes, seconds, millionths of a second; all one sign). */
export function compoundAngle(deg: number): string {
  const sign = deg < 0 ? -1 : 1;
  let us = Math.round(Math.abs(deg) * 3600e6);
  const d = Math.floor(us / 3600e6); us -= d * 3600e6;
  const m = Math.floor(us / 60e6); us -= m * 60e6;
  const sec = Math.floor(us / 1e6); us -= sec * 1e6;
  return `(${[d, m, sec, us].map((v) => String(sign * v).replace(/^-0$/, "0")).join(",")})`;
}

const TYPE_OF: Record<string, [string, string | null]> = {
  louvres: ["JALOUSIE", null],
  overhang: ["AWNING", null],
  fins: ["USERDEFINED", "FIN"],
  screen: ["USERDEFINED", "SCREEN"],
};

export function devicesToIfc(sets: DeviceSet[], o: IfcOptions = {}): string {
  const guid = o.guid ?? randomGuid;
  const toFile = o.toFile ?? ((p: Vec3) => p);
  const lines: string[] = [];
  let id = 0;
  const add = (s: string) => { lines.push(`#${++id}=${s};`); return `#${id}`; };
  const origin = add("IFCCARTESIANPOINT((0.,0.,0.))");
  const zDir = add("IFCDIRECTION((0.,0.,1.))");
  const xDir = add("IFCDIRECTION((1.,0.,0.))");
  const axis = add(`IFCAXIS2PLACEMENT3D(${origin},${zDir},${xDir})`);
  const geo = o.geo ?? {};
  let north = "$";
  if (geo.northDeg != null) {
    // TrueNorth is a 2D direction in the XY plane of a Z-up context: written only when north maps
    // to a horizontal direction (toFile keeps Z up, see zUpFileAxes), otherwise left unset.
    const n = northInFile(geo.northDeg, toFile), l = Math.hypot(n[0], n[1]);
    if (l > 1e-6 && Math.abs(n[2]) < 1e-6) north = add(`IFCDIRECTION((${real(n[0] / l)},${real(n[1] / l)}))`);
  }
  const ctx = add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${axis},${north})`);
  const body = add(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,${ctx},$,.MODEL_VIEW.,$)`);
  const len = add("IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)");
  const area = add("IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)");
  const vol = add("IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)");
  const ang = add("IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)");
  const units = add(`IFCUNITASSIGNMENT((${len},${area},${vol},${ang}))`);
  const project = add(`IFCPROJECT('${guid()}',$,${stepString("Noor shading devices")},$,$,$,$,(${ctx}),${units})`);
  const sitePl = add(`IFCLOCALPLACEMENT($,${axis})`);
  const ll = geo.lat != null && geo.lon != null && Number.isFinite(geo.lat) && Number.isFinite(geo.lon);
  const site = add(`IFCSITE('${guid()}',$,'Site',$,$,${sitePl},$,$,.ELEMENT.,${ll ? compoundAngle(geo.lat!) : "$"},${ll ? compoundAngle(geo.lon!) : "$"},$,$,$)`);
  const bldPl = add(`IFCLOCALPLACEMENT(${sitePl},${axis})`);
  const bld = add(`IFCBUILDING('${guid()}',$,'Building',$,$,${bldPl},$,$,.ELEMENT.,$,$,$)`);
  const stPl = add(`IFCLOCALPLACEMENT(${bldPl},${axis})`);
  const storey = add(`IFCBUILDINGSTOREY('${guid()}',$,'Noor shading',$,$,${stPl},$,$,.ELEMENT.,0.)`);
  add(`IFCRELAGGREGATES('${guid()}',$,$,$,${project},(${site}))`);
  add(`IFCRELAGGREGATES('${guid()}',$,$,$,${site},(${bld}))`);
  add(`IFCRELAGGREGATES('${guid()}',$,$,$,${bld},(${storey}))`);
  const devices: string[] = [];
  const external = add("IFCPROPERTYSINGLEVALUE('IsExternal',$,IFCBOOLEAN(.T.),$)");
  const commonPlain = add(`IFCPROPERTYSET('${guid()}',$,'Pset_ShadingDeviceCommon',$,(${external}))`);
  const plain: string[] = [];
  for (const set of sets) {
    for (const e of set.elements) {
      const t = TYPE_OF[e.kind];
      if (!t) continue; // reveals are part of the wall, not a device
      const c = outwardBox(elementBox(set.frame, e).map(toFile));
      const pts = c.map((p) => add(`IFCCARTESIANPOINT((${real(p[0])},${real(p[1])},${real(p[2])}))`));
      const faces = BOX_QUADS.map((q) => {
        const loop = add(`IFCPOLYLOOP((${q.map((i) => pts[i]).join(",")}))`);
        const bound = add(`IFCFACEOUTERBOUND(${loop},.T.)`);
        return add(`IFCFACE((${bound}))`);
      });
      const shell = add(`IFCCLOSEDSHELL((${faces.join(",")}))`);
      const brep = add(`IFCFACETEDBREP(${shell})`);
      const rep = add(`IFCSHAPEREPRESENTATION(${body},'Body','Brep',(${brep}))`);
      const pds = add(`IFCPRODUCTDEFINITIONSHAPE($,$,(${rep}))`);
      const pl = add(`IFCLOCALPLACEMENT(${stPl},${axis})`);
      const dev = add(`IFCSHADINGDEVICE('${guid()}',$,${stepString(`${set.name} ${e.kind}`)},$,${t[1] ? `'${t[1]}'` : "$"},${pl},${pds},$,.${t[0]}.)`);
      devices.push(dev);
      if (e.tau > 0) {
        const tr = add(`IFCPROPERTYSINGLEVALUE('SolarTransmittance',$,IFCPOSITIVERATIOMEASURE(${real(e.tau)}),$)`);
        const ps = add(`IFCPROPERTYSET('${guid()}',$,'Pset_ShadingDeviceCommon',$,(${external},${tr}))`);
        add(`IFCRELDEFINESBYPROPERTIES('${guid()}',$,$,$,(${dev}),${ps})`);
      } else plain.push(dev);
    }
  }
  if (plain.length) add(`IFCRELDEFINESBYPROPERTIES('${guid()}',$,$,$,(${plain.join(",")}),${commonPlain})`);
  if (devices.length) add(`IFCRELCONTAINEDINSPATIALSTRUCTURE('${guid()}',$,$,$,(${devices.join(",")}),${storey})`);
  const ts = o.timestamp ?? new Date().toISOString().slice(0, 19);
  return [
    "ISO-10303-21;",
    "HEADER;",
    "FILE_DESCRIPTION(('ViewDefinition [DesignTransferView_V1.0]'),'2;1');",
    `FILE_NAME(${stepString(o.fileName ?? "noor-shading.ifc")},'${ts}',(''),(''),'Noor','Noor','');`,
    "FILE_SCHEMA(('IFC4'));",
    "ENDSEC;",
    "DATA;",
    ...lines,
    "ENDSEC;",
    "END-ISO-10303-21;",
    "",
  ].join("\n");
}
