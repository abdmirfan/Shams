/**
 * Shading devices to an IFC4 file (STEP physical file written directly, no
 * library): one IfcShadingDevice per element, geometry as an IfcFacetedBrep
 * (closed six-face shell, the same box as the .3dm export), metres, Z up,
 * contained in a "Noor shading" storey under a site and building.
 *
 * PredefinedType (IFC4 IfcShadingDeviceTypeEnum has JALOUSIE, SHUTTER, AWNING,
 * USERDEFINED, NOTDEFINED): louvres -> JALOUSIE; overhangs, fins and screens ->
 * USERDEFINED with ObjectType OVERHANG / FIN / SCREEN. Pset_ShadingDeviceCommon
 * carries IsExternal and, for screens, SolarTransmittance = openness.
 * Revit imports IfcShadingDevice as a generic model; Rhino reads it via its IFC importer.
 */
import type { Vec3 } from "./frame";
import { BOX_QUADS, elementBox, type DeviceSet } from "./export3dm";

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

/** STEP string literal with ISO 10303-21 escapes (\X2\ for non-ASCII, e.g. Arabic names). */
export function stepString(s: string): string {
  let out = "", wide: number[] = [];
  const flush = () => {
    if (wide.length) out += "\\X2\\" + wide.map((u) => u.toString(16).toUpperCase().padStart(4, "0")).join("") + "\\X0\\";
    wide = [];
  };
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c >= 32 && c < 127) {
      flush();
      out += ch === "'" ? "''" : ch === "\\" ? "\\\\" : ch;
    } else if (c > 0xffff) wide.push(((c - 0x10000) >> 10) + 0xd800, ((c - 0x10000) & 0x3ff) + 0xdc00);
    else wide.push(c);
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
}

const TYPE_OF: Record<string, [string, string | null]> = {
  louvres: ["JALOUSIE", null],
  overhang: ["USERDEFINED", "OVERHANG"],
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
  const ctx = add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${axis},$)`);
  const body = add(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,${ctx},$,.MODEL_VIEW.,$)`);
  const len = add("IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)");
  const area = add("IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)");
  const vol = add("IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)");
  const ang = add("IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)");
  const units = add(`IFCUNITASSIGNMENT((${len},${area},${vol},${ang}))`);
  const project = add(`IFCPROJECT('${guid()}',$,${stepString("Noor shading devices")},$,$,$,$,(${ctx}),${units})`);
  const sitePl = add(`IFCLOCALPLACEMENT($,${axis})`);
  const site = add(`IFCSITE('${guid()}',$,'Site',$,$,${sitePl},$,$,.ELEMENT.,$,$,$,$,$)`);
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
      const c = elementBox(set.frame, e).map(toFile);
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
    "FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');",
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
