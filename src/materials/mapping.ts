/**
 * Automatic material mapping on import. Each surface gets a library material
 * and the way it was chosen, in this order:
 *   1. IFC material (IfcMaterial, the layers of an IfcMaterialLayerSet,
 *      IfcMaterialList / constituents), first layer that matches;
 *   2. the source material name (OBJ usemtl, Rhino render material, glTF/DAE material);
 *   3. the layer name (not for IFC, whose layers are "storey / class");
 *   4. transparency (glass found by glass.ts: name, opacity < 0.9, IFC window);
 *   5. colour, last resort, only for upward faces at ground level (green = grass, blue = water, near-black = asphalt);
 *   6. a stated generic default by role and orientation (Honeybee-like reflectances, data.ts).
 * Keywords are English and Arabic (Modern Standard and common Iraqi words).
 * Pure functions: tested in test/materials.test.ts.
 */

export type MapMethod = "ifc" | "name" | "layer" | "transparency" | "colour" | "default";

export interface MapInput {
  ifcMaterials?: string[];
  /** IFC class of the element (IfcWall, IfcSlab, IfcRoof...). */
  ifcClass?: string;
  materialName?: string;
  layer?: string;
  /** IFC layers ("storey / class") are not matched by name. */
  layerIsIfc?: boolean;
  glass?: boolean;
  /** sRGB hex. */
  color?: number;
}

export interface MapResult { id: string; method: MapMethod; matched?: string }

interface Rule { id: string | ((ctx: RuleCtx) => string); re: RegExp }
interface RuleCtx { text: string; ifcClass: string }

const has = (re: RegExp, s: string) => re.test(s);
const ROOFISH = /ifcroof|ifcslab|ifccovering/i;

/** Glass names: which glazing (only used when the text names glass). */
function glazingFor(t: string): string {
  const dbl = has(/double|insulat|\bdgu\b|\bigu\b|\b\d+\s*[-/x]\s*\d+\s*[-/x]\s*\d+\b|مزدوج|دبل/i, t);
  if (has(/low[\s_-]?e\b|lowe|low emissiv|منخفض الانبعاث|لو ?اي/i, t)) return "glass-double-lowe";
  const bronze = has(/bronze|brown|برونز|بني|مدخن|smoked/i, t), green = has(/green|أخضر|اخضر/i, t);
  const tinted = has(/tint|ملون|ملوّن|عاكس/i, t);
  if (dbl) return bronze || (tinted && !green) ? "glass-double-bronze" : green ? "glass-double-green" : "glass-double-clear";
  if (bronze || (tinted && !green)) return "glass-single-bronze";
  if (green) return "glass-single-green";
  if (has(/single|clear|float|مفرد|شفاف/i, t)) return "glass-single-clear";
  return "generic-window";
}

/** Ordered: specific before general ("perforated brick" before "brick", "sandstone" before "sand"). */
const RULES: Rule[] = [
  { id: (c) => glazingFor(c.text), re: /glass|glazing|glazed|vitr|زجاج|low[\s_-]?e\b/i },
  { id: "shanasheel", re: /shan+a?sh[ei]+l|shanashil|شناشيل|شناشيل/i },
  { id: "mashrabiya", re: /mashrab|moucharab|مشربي/i },
  { id: "marble-mosul", re: /mosul|موصل|موصلي|مرمر/i },
  { id: "marble", re: /marble|marmor|رخام/i },
  { id: "terrazzo", re: /terraz+o|mosaic|موزائيك|موزاييك|موزايك|ترازو|كاشي/i },
  { id: "tile-ceramic", re: /ceramic|porcelain|سيراميك|بورسلين|بورسلان/i },
  { id: "brick-farshi", re: /farsh|فرشي/i },
  { id: "brick-perforated", re: /(brick|طابوق|طابوگ|آجر).*(perforat|hollow|cored|مثقب|مجوف)|(perforat|hollow|cored|مثقب|مجوف).*(brick|طابوق|آجر)/i },
  { id: "brick-solid", re: /brick|tab[o]?uk|tabuk|طابوق|طابوگ|طابوك|آجر/i },
  { id: "block-solid", re: /(block|بلوك|بلوگ).*(solid|مصمت)|(solid|مصمت).*(block|بلوك)/i },
  { id: "block-hollow-200", re: /\bcmu\b|block|blockwork|بلوك|بلوگ|طابوق كونكريتي/i },
  { id: "plaster-juss", re: /juss|\bjus\b|gyps|plasterboard|plaster board|drywall|جص|جبس|بورد جبسي/i },
  { id: "plaster-cement", re: /render|stucco|cement plaster|cement-plaster|لبخ|لياسة|بياض اسمنتي/i },
  { id: "mortar-cement", re: /mortar|screed|grout|مونة|مونه|سكريد|سمنت|اسمنت|إسمنت/i },
  { id: "plaster-juss", re: /plaster|بياض/i },
  { id: "concrete-reinforced", re: /reinforced|\brc\b|\brcc\b|مسلح|مسلّح/i },
  { id: (c) => (/ifcslab|ifccolumn|ifcbeam|ifcfooting|ifcpile|ifcroof/i.test(c.ifcClass) || /slab|column|beam|footing|foundation|بلاطة|عمود|جسر|أساس/i.test(c.text) ? "concrete-reinforced" : "concrete-plain"), re: /concrete|beton|béton|كونكريت|كونكريت|خرسان/i },
  { id: "limestone-helan", re: /helan|حلان/i },
  { id: "limestone-hard", re: /limestone|lime stone|sandstone|granite|stone|حجر|جيري|كرانيت|غرانيت/i },
  { id: "aluminium", re: /alumin|ألمنيوم|المنيوم|الومنيوم|ألومنيوم|المونيوم/i },
  { id: "steel", re: /steel|iron|metal|galvan|حديد|فولاذ|معدن|صلب/i },
  { id: "xps", re: /\bxps\b|extruded poly|بوليسترين مبثوق/i },
  { id: "eps", re: /\beps\b|polystyren|styro|insulation|ستايروبور|ستايرو|فلين|بوليسترين|عازل حراري|عزل حراري/i },
  { id: "timber-hard", re: /hardwood|\boak\b|teak|mahogany|بلوط|ساج|صاج|خشب صلد/i },
  { id: "timber-soft", re: /wood|timber|plywood|\bmdf\b|خشب|ابلكاش/i },
  { id: (c) => (ROOFISH.test(c.ifcClass) ? "bitumen-membrane" : /new|جديد/i.test(c.text) ? "asphalt-new" : "asphalt-aged"), re: /asphalt|tarmac|road|street|carriageway|إسفلت|اسفلت|شارع|طريق|قير الطرق/i },
  { id: "bitumen-membrane", re: /bitum|membrane|waterproof|felt|قير|عزل مائي|ممبرين/i },
  { id: (c) => (/light|white|فاتح|ابيض|أبيض/i.test(c.text) ? "paving-light" : "paving-concrete"), re: /paving|pavement|paver|sidewalk|footpath|plaza|رصيف|تبليط|مقرنص|ارصفة|أرصفة/i },
  { id: "grass", re: /grass|lawn|turf|عشب|ثيل|حشيش|مسطح اخضر/i },
  { id: "water", re: /water|pool|fountain|river|pond|lake|ماء|مسبح|نافورة|نهر|بركة|بحيرة/i },
  { id: "ground-sand", re: /\bsand\b|sandy|رمل|رملي/i },
  { id: (c) => (ROOFISH.test(c.ifcClass) || /roof|سطح|سقف/i.test(c.text) ? "soil-fill" : "ground-soil-dry"), re: /soil|earth|dirt|clay ground|تراب|تربة|طين/i },
];

/** Library id for a text (material name, IFC material, layer), or null. */
export function matchName(text: string | undefined, ifcClass = ""): string | null {
  if (!text) return null;
  const t = text.normalize("NFC");
  for (const r of RULES) if (r.re.test(t)) return typeof r.id === "string" ? r.id : r.id({ text: t, ifcClass });
  return null;
}

/** Colour of an upward face at ground level that clearly says grass, water or asphalt (last resort). */
export function matchColour(color: number | undefined): string | null {
  if (color == null || color === 0xdcdcd8) return null; // the importer's default grey says nothing
  const r = ((color >> 16) & 255) / 255, g = ((color >> 8) & 255) / 255, b = (color & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (max - min < 0.12) return lum < 0.12 ? "asphalt-aged" : null; // greys: only near-black
  if (g === max && g > r * 1.2 && g > b * 1.1) return "grass";
  if (b === max && b > r * 1.3 && b > g * 1.05) return "water";
  return null;
}

/** Steps 1-5. Returns null when only a generic default is left (step 6, which needs the face orientation). */
export function mapSource(input: MapInput): MapResult | null {
  const cls = input.ifcClass ?? "";
  for (const m of input.ifcMaterials ?? []) {
    const id = matchName(m, cls);
    if (id) return { id, method: "ifc", matched: m };
  }
  const byName = matchName(input.materialName, cls);
  if (byName) return { id: byName, method: "name", matched: input.materialName };
  if (!input.layerIsIfc) {
    const byLayer = matchName(input.layer, cls);
    if (byLayer) return { id: byLayer, method: "layer", matched: input.layer };
  }
  if (input.glass) return { id: "generic-window", method: "transparency" };
  return null;
}

export type GenericSurface = "wall" | "roof" | "soffit" | "ground";

/** Orientation class of a face from its world normal (Z up) and whether it lies at the bottom of the model. */
export function surfaceKind(nz: number, atGround: boolean): GenericSurface {
  if (nz > 0.7) return atGround ? "ground" : "roof";
  if (nz < -0.7) return "soffit";
  return "wall";
}

/** Step 6: the stated generic default. */
export function genericDefault(kind: GenericSurface, context: boolean, glass: boolean): string {
  if (glass) return "generic-window";
  if (context && kind !== "ground") return "generic-context";
  return kind === "wall" ? "generic-wall" : kind === "roof" ? "generic-roof" : kind === "soffit" ? "generic-soffit" : "generic-ground";
}

/** IFC class from an IFC layer name ("Level 1 / IfcWall"). */
export const ifcClassOfLayer = (layer: string): string => /(Ifc[A-Za-z]+)\s*$/.exec(layer)?.[1] ?? "";
