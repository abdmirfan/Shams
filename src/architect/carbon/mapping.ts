/**
 * Noor library material → carbon data mapping. For each built-in material: the CLF product
 * types to look for in the bundled CLF file, suggested ÖKOBAUDAT search terms (German names
 * of the generic datasets, then English), or an explicit "no data" with the reason.
 *
 * Nothing here is a number. A factor is only ever taken from a source the user can see
 * (CLF row, ÖKOBAUDAT dataset UUID, or the user's own value with its source text), and the
 * panel always shows its region beside it. Iraqi production differs from North American
 * (CLF) and German (ÖKOBAUDAT) averages; the notes below say how, and the user can override
 * any material with a value per kg, m³, m² or m²·RSI.
 *
 * CLF defaults (2025 report, Tables ES.1/ES.2): brick → clay brick; hollow and solid block →
 * normal-weight CMU f'm 2000 psi, the lowest strength listed (Iraqi blocks are low-strength
 * infill units); plain concrete → USA national 3000 psi (≈ 21 MPa, Iraqi C20/C25 practice);
 * reinforced → USA national 4000 psi (≈ 28 MPa, nearest to C30); steel → hot-rolled sections,
 * fabricated; aluminium → painted extrusions (Iraqi window frames are mostly powder-coated);
 * EPS Type I; XPS ≤ 25 psi (wall/roof board); bitumen → SBS-modified membrane (CLF parent
 * category); single glazing → flat glass; ceramic tile; softwood → softwood lumber (parent).
 */
export interface Bilingual { en: string; ar: string }

export interface CarbonMapping {
  /** CLF product types / categories to match (any pattern; all words of a pattern must appear). */
  clf: string[];
  /**
   * CLF entry id used by default (and by "auto"), chosen as the closest match to Iraqi practice;
   * the reason is in the comment on each line. The user can pick any other CLF row.
   */
  clfDefault?: string;
  /** Suggested ÖKOBAUDAT search terms (German names first). */
  oekobaudat: string[];
  /** Why there is no dataset (the material is then "no data" until the user gives a value). */
  noData?: Bilingual;
  /** Regional caveat shown next to any imported value. */
  iraq?: Bilingual;
}

const IRAQ_BRICK: Bilingual = {
  en: "Iraqi fired-clay brick (tabouk) is fired in Hoffmann and clamp kilns on heavy fuel oil or gas; published regional averages range widely (Olsson et al. 2025, global brick study: about 0.25 kgCO2e/kg in China, 0.52 in India, 0.86 in Africa; that paper is CC BY-NC-ND and its numbers are not used as factors). A North American or German value may be far from an Iraqi kiln: check it, or enter a local EPD value.",
  ar: "يُحرق الطابوق العراقي في أفران هوفمان والأفران المكشوفة بالنفط الأسود أو الغاز، والمتوسطات الإقليمية المنشورة متباعدة جداً (أولسون وآخرون 2025، دراسة عالمية للطابوق: نحو 0.25 كغم مكافئ CO2/كغم في الصين و0.52 في الهند و0.86 في أفريقيا؛ الدراسة مرخّصة CC BY-NC-ND ولا تُستعمل أرقامها معاملاتٍ). قد تبتعد القيمة الأمريكية الشمالية أو الألمانية كثيراً عن فرن عراقي: راجعها أو أدخل قيمة من بيان بيئي محلي.",
};
const IRAQ_CEMENT: Bilingual = {
  en: "Cement-based: Iraqi cement plants differ from North American and German ones in kiln fuel and clinker ratio, which drive most of the footprint. Treat imported values as indicative; enter a local value when one is available.",
  ar: "مادة إسمنتية: تختلف معامل الإسمنت العراقية عن الأمريكية الشمالية والألمانية في وقود الفرن ونسبة الكلنكر، وهما مصدر معظم الانبعاثات. القيم المستوردة استرشادية؛ أدخل قيمة محلية عند توفرها.",
};
const IRAQ_JUSS: Bilingual = {
  en: "Juss is gypsum calcined locally, often in small oil- or gas-fired kilns. No dataset represents it; a German gypsum plaster dataset is only a rough stand-in.",
  ar: "الجص يُشوى محلياً، غالباً في أفران صغيرة تعمل بالنفط أو الغاز. لا توجد مجموعة بيانات تمثّله؛ بيانات لياسة الجبس الألمانية بديل تقريبي فقط.",
};
const IRAQ_TERRAZZO: Bilingual = {
  en: "Iraqi terrazzo (mosaic tile) is cement with marble chips, pressed locally. No dataset matches it directly; a concrete or cement-tile dataset is a stand-in, and its cement content dominates.",
  ar: "الكاشي الموزائيك العراقي إسمنت مع كسر الرخام يُكبس محلياً. لا توجد مجموعة بيانات مطابقة؛ بيانات الخرسانة أو البلاط الإسمنتي بديل، ومحتوى الإسمنت هو الغالب.",
};
const IRAQ_STONE: Bilingual = {
  en: "Quarried and cut in Iraq: quarrying and sawing energy and the transport distance decide the footprint more than the stone type.",
  ar: "يُقلع ويُقطع في العراق: طاقة القلع والنشر ومسافة النقل تحدد الانبعاثات أكثر من نوع الحجر.",
};

const GLASS_NOTE: Bilingual = {
  en: "Glazing is not a layer of the library's constructions; give a value per m² of glazing unit if you add it to a bill of quantities.",
  ar: "الزجاج ليس طبقة في إنشاءات المكتبة؛ أدخل قيمة لكل م² من وحدة الزجاج إن أضفته إلى جدول الكميات.",
};

const noData = (en: string, ar: string): CarbonMapping => ({ clf: [], oekobaudat: [], noData: { en, ar } });
const SITE = noData("Site surface, not a building product: no embodied-carbon dataset applies.", "سطح موقع وليس منتجاً إنشائياً: لا تنطبق عليه بيانات الكربون المتجسد.");
const GENERIC = noData("Placeholder material for unassigned surfaces: it has no composition, so it has no carbon value. Assign a real material or construction.", "مادة افتراضية للأسطح غير المعيّنة: ليس لها تركيب ولذلك لا قيمة كربون لها. عيّن مادة أو إنشاءً حقيقياً.");

export const CARBON_MAP: Record<string, CarbonMapping> = {
  "brick-solid": { clf: ["clay brick"], clfDefault: "masonry-clay-brick", oekobaudat: ["Mauerziegel", "Vormauerziegel", "clay brick"], iraq: IRAQ_BRICK },
  "brick-perforated": { clf: ["clay brick"], clfDefault: "masonry-clay-brick", oekobaudat: ["Hochlochziegel", "Mauerziegel", "perforated brick"], iraq: IRAQ_BRICK },
  "brick-farshi": { clf: ["clay brick", "thin brick"], clfDefault: "masonry-clay-brick", oekobaudat: ["Ziegel", "Klinker", "clay tile"], iraq: IRAQ_BRICK },
  "mortar-cement": { clf: ["mortar"], oekobaudat: ["Zementmörtel", "Mauermörtel", "Estrich", "cement mortar"], iraq: IRAQ_CEMENT },
  "block-hollow-200": { clf: ["concrete masonry unit", "cmu"], clfDefault: "masonry-cmu-usa-normal-weight-f-m-2000psi", oekobaudat: ["Betonstein", "Hohlblockstein", "concrete block"], iraq: IRAQ_CEMENT },
  "block-solid": { clf: ["concrete masonry unit", "cmu"], clfDefault: "masonry-cmu-usa-normal-weight-f-m-2000psi", oekobaudat: ["Betonstein", "Vollstein", "concrete block"], iraq: IRAQ_CEMENT },
  "concrete-plain": { clf: ["ready mix concrete", "ready-mix concrete"], clfDefault: "ready-mixed-concrete-usa-national-3000-psi", oekobaudat: ["Transportbeton C20/25", "Transportbeton C25/30", "ready-mixed concrete"], iraq: IRAQ_CEMENT },
  "concrete-reinforced": {
    clf: ["ready mix concrete", "ready-mix concrete"], clfDefault: "ready-mixed-concrete-usa-national-4000-psi", oekobaudat: ["Transportbeton C30/37", "Bewehrungsstahl", "reinforced concrete"],
    iraq: {
      en: IRAQ_CEMENT.en + " The library material is concrete with 1 % steel by volume: a concrete-only factor leaves out the reinforcement; add it as a user value or a separate line.",
      ar: IRAQ_CEMENT.ar + " مادة المكتبة خرسانة مع 1 % حديد حجماً: معامل الخرسانة وحدها يُسقط حديد التسليح؛ أضفه قيمةً خاصة أو سطراً منفصلاً.",
    },
  },
  "plaster-juss": { clf: ["gypsum plaster"], oekobaudat: ["Gipsputz", "Gips-Putz", "gypsum plaster"], iraq: IRAQ_JUSS },
  "plaster-cement": { clf: ["cement plaster", "stucco"], oekobaudat: ["Zementputz", "Kalkzementputz", "cement render"], iraq: IRAQ_CEMENT },
  "limestone-helan": { clf: ["stone cladding", "natural stone"], oekobaudat: ["Naturstein", "Kalkstein", "natural stone"], iraq: IRAQ_STONE },
  "limestone-hard": { clf: ["stone cladding", "natural stone"], oekobaudat: ["Naturstein", "Kalkstein", "natural stone"], iraq: IRAQ_STONE },
  marble: { clf: ["natural stone flooring", "stone cladding"], oekobaudat: ["Naturstein", "Marmor", "marble"], iraq: IRAQ_STONE },
  "marble-mosul": { clf: ["natural stone flooring", "stone cladding"], oekobaudat: ["Naturstein", "natural stone"], iraq: IRAQ_STONE },
  terrazzo: { clf: ["terrazzo"], oekobaudat: ["Terrazzo", "Betonwerkstein", "terrazzo"], iraq: IRAQ_TERRAZZO },
  "tile-ceramic": { clf: ["ceramic tile"], clfDefault: "finishes-ceramic-tile", oekobaudat: ["Keramische Fliesen", "Steinzeugfliesen", "ceramic tile"] },
  "timber-hard": { clf: ["hardwood"], oekobaudat: ["Schnittholz Laubholz", "hardwood"], iraq: { en: "Hardwood used in Iraq is mostly imported; add the transport legs for A4.", ar: "الخشب الصلد المستعمل في العراق مستورد في الغالب؛ أضف مراحل النقل لحساب A4." } },
  "timber-soft": { clf: ["softwood lumber"], clfDefault: "wood-softwood-lumber", oekobaudat: ["Schnittholz Nadelholz", "Konstruktionsvollholz", "softwood lumber"], iraq: { en: "Softwood used in Iraq is imported; add the transport legs for A4.", ar: "الخشب اللين المستعمل في العراق مستورد؛ أضف مراحل النقل لحساب A4." } },
  shanasheel: { clf: ["hardwood"], oekobaudat: ["Schnittholz Laubholz", "hardwood"], iraq: { en: "Screen of hardwood: the factor applies to the wood only (openness reduces the quantity, which a per-kg value does not see; enter the wood volume per m² as a user value if needed).", ar: "ستارة من الخشب الصلد: ينطبق المعامل على الخشب فقط (الفتحات تقلّل الكمية وهذا لا يظهر في معامل لكل كغم؛ أدخل حجم الخشب لكل م² قيمةً خاصة عند الحاجة)." } },
  mashrabiya: { clf: ["hardwood"], oekobaudat: ["Schnittholz Laubholz", "hardwood"], iraq: { en: "Turned-wood lattice: as shanasheel, the factor applies to the wood only.", ar: "مشبك خشب مخروط: كالشناشيل، ينطبق المعامل على الخشب فقط." } },
  steel: { clf: ["hot-rolled structural steel sections", "steel"], clfDefault: "steel-hot-rolled-sections-fabricated", oekobaudat: ["Baustahl", "Stahlprofil", "Bewehrungsstahl", "steel section"] },
  aluminium: { clf: ["aluminum extrusions", "aluminium"], clfDefault: "aluminum-aluminum-extrusions-painted", oekobaudat: ["Aluminiumprofil", "Aluminium Strangpressprofil", "aluminium profile"] },
  eps: { clf: ["expanded polystyrene", "eps"], clfDefault: "insulation-expanded-polystyrene-eps-type-i", oekobaudat: ["EPS", "Polystyrol-Partikelschaum", "expanded polystyrene"] },
  xps: { clf: ["extruded polystyrene", "xps"], clfDefault: "insulation-extruded-polystyrene-xps-board-25-psi", oekobaudat: ["XPS", "Polystyrol-Extruderschaum", "extruded polystyrene"] },
  "bitumen-membrane": { clf: ["bitumen", "modified bitumen", "asphalt"], clfDefault: "cladding-and-roofing-sbs-modified-bitumen-roofing-membrane", oekobaudat: ["Bitumenbahn", "Polymerbitumenbahn", "bitumen membrane"] },
  "soil-fill": noData("Local soil used as roof fill: no production process, so no A1-A3 dataset. Its transport (A4) is counted from its mass when transport legs are set.", "تراب محلي للتسطيح: لا عملية إنتاج له، فلا بيانات A1-A3. يُحسب نقله (A4) من كتلته عند تحديد مراحل النقل."),
  "ground-soil-dry": SITE,
  "ground-sand": { clf: [], oekobaudat: ["Sand", "Kies", "sand"], iraq: { en: "Used as fill under floors; river sand is dug locally.", ar: "يُستعمل دفناً تحت الأرضيات؛ رمل النهر يُستخرج محلياً." } },
  "asphalt-new": { clf: [], oekobaudat: ["Asphalt", "Gussasphalt", "asphalt"] },
  "asphalt-aged": { clf: [], oekobaudat: ["Asphalt", "asphalt"] },
  "paving-concrete": { clf: [], oekobaudat: ["Betonpflaster", "Betonwerkstein", "concrete paving"], iraq: IRAQ_CEMENT },
  "paving-light": { clf: [], oekobaudat: ["Betonpflaster", "Weißzement", "concrete paving"], iraq: IRAQ_CEMENT },
  grass: SITE,
  water: SITE,
  "generic-wall": GENERIC, "generic-roof": GENERIC, "generic-soffit": GENERIC, "generic-ground": GENERIC, "generic-context": GENERIC,
  "generic-interior-wall": GENERIC, "generic-floor": GENERIC, "generic-ceiling": GENERIC, "generic-window": GENERIC,
  "glass-single-clear": { clf: ["flat glass"], clfDefault: "openings-flat-glass", oekobaudat: ["Floatglas", "float glass"], iraq: GLASS_NOTE },
  "glass-single-bronze": { clf: ["flat glass"], clfDefault: "openings-flat-glass", oekobaudat: ["Floatglas", "float glass"], iraq: GLASS_NOTE },
  "glass-single-green": { clf: ["flat glass"], clfDefault: "openings-flat-glass", oekobaudat: ["Floatglas", "float glass"], iraq: GLASS_NOTE },
  "glass-double-clear": { clf: ["insulating glass"], oekobaudat: ["Isolierglas", "Mehrscheiben-Isolierglas", "insulating glass"], iraq: GLASS_NOTE },
  "glass-double-bronze": { clf: ["insulating glass"], oekobaudat: ["Isolierglas", "insulating glass"], iraq: GLASS_NOTE },
  "glass-double-green": { clf: ["insulating glass"], oekobaudat: ["Isolierglas", "insulating glass"], iraq: GLASS_NOTE },
  "glass-double-lowe": { clf: ["insulating glass"], oekobaudat: ["Isolierglas", "Wärmeschutzglas", "insulating glass"], iraq: GLASS_NOTE },
};

/** Mapping of a material; custom (user) materials have none and need a user value. */
export const carbonMapping = (id: string): CarbonMapping | undefined => CARBON_MAP[id];
