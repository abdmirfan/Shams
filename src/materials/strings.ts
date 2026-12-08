/**
 * Words of the material UI, English and Arabic (Modern Standard). Kept with
 * the materials module so the library and its UI travel together.
 */
import { lang } from "../i18n";
import type { Category, PropertyKey, ValueStatus } from "./types";
import type { AssignMethod } from "./scene";

const EN = {
  title: "Materials",
  hint: "Every surface gets a material from the library: from the IFC material, the material or layer name, glass, colour, or a stated default. The way it was chosen is shown beside it.",
  target: "Material",
  help: "Click an object to give it the chosen material. Shift+drag a box or lasso to give it to many. Choose \"Automatic\" to take clicked materials away.",
  search: "Search materials (English or Arabic)",
  automatic: "Automatic",
  details: "Sources",
  newMaterial: "New material…",
  inUse: "In use (by area)",
  none: "No surfaces.",
  byLayer: "Material of a layer",
  byLayerHint: "Overrides the automatic choice for the whole layer; clicked objects still win.",
  clickedOne: "{n} object set by clicking",
  clickedMany: "{n} objects set by clicking",
  reset: "Reset",
  library: "Library {v}",
  fromDefault: "no sourced value: stated default {v} used",
  tip: "Material: {name} ({how})",
  mixed: "mixed",
  unsourced: "Not found in any primary source (not shipped):",
  status: "Status",
  sources: "Sources",
  notes: "Notes",
  property: "Property",
  value: "Value",
  close: "Close",
  glazing: "Glazing build-up (outside first)",
  gap: "air gap {mm} mm",
  custom: "Your material",
  customTitle: "New material",
  customHint: "Give the source of each value you type (book or report, table or page). Values without a source are not saved.",
  nameEn: "Name (English)",
  nameAr: "Name (Arabic)",
  category: "Category",
  source: "Source",
  where: "Table / page",
  personal: "Also keep it in my library (this computer)",
  save: "Save",
  cancel: "Cancel",
  invalid: "Give a name and at least one value with its source.",
  dropped: "Materials could not be put back on layers whose objects changed: {layers}",
  unknownIds: "Unknown materials were dropped: {ids}",
  pdfStamp: "Material library Noor {v} (materials are recorded with the project; this result does not use them yet)",
};
type MaterialStrings = typeof EN;

const AR: MaterialStrings = {
  title: "المواد",
  hint: "يأخذ كل سطح مادة من المكتبة: من مادة IFC، أو اسم المادة أو الطبقة، أو الزجاج، أو اللون، أو قيمة افتراضية معلنة. وتظهر طريقة الاختيار بجانبها.",
  target: "مادة",
  help: "انقر جسماً لتعطيه المادة المختارة. اسحب مع Shift مستطيلاً أو حبلاً لتعطيها لأجسام كثيرة. اختر «تلقائي» لإزالة المواد المعيّنة بالنقر.",
  search: "ابحث في المواد (بالعربية أو الإنكليزية)",
  automatic: "تلقائي",
  details: "المصادر",
  newMaterial: "مادة جديدة…",
  inUse: "المستخدمة (حسب المساحة)",
  none: "لا توجد سطوح.",
  byLayer: "مادة الطبقة",
  byLayerHint: "تحل محل الاختيار التلقائي للطبقة كلها؛ والأجسام المعيّنة بالنقر تبقى لها الأولوية.",
  clickedOne: "جسم واحد معيّن بالنقر",
  clickedMany: "{n} أجسام معيّنة بالنقر",
  reset: "إعادة",
  library: "المكتبة {v}",
  fromDefault: "لا توجد قيمة موثّقة: استُعملت القيمة الافتراضية المعلنة {v}",
  tip: "المادة: {name} ({how})",
  mixed: "مختلطة",
  unsourced: "لم تُوجد في أي مصدر أولي (غير مضمّنة):",
  status: "الحالة",
  sources: "المصادر",
  notes: "ملاحظات",
  property: "الخاصية",
  value: "القيمة",
  close: "إغلاق",
  glazing: "تركيب الزجاج (من الخارج)",
  gap: "فجوة هواء {mm} ملم",
  custom: "مادتك",
  customTitle: "مادة جديدة",
  customHint: "اذكر مصدر كل قيمة تكتبها (كتاب أو تقرير، والجدول أو الصفحة). القيم بلا مصدر لا تُحفظ.",
  nameEn: "الاسم (بالإنكليزية)",
  nameAr: "الاسم (بالعربية)",
  category: "الصنف",
  source: "المصدر",
  where: "الجدول / الصفحة",
  personal: "احفظها أيضاً في مكتبتي (هذا الحاسوب)",
  save: "حفظ",
  cancel: "إلغاء",
  invalid: "اكتب اسماً وقيمة واحدة على الأقل مع مصدرها.",
  dropped: "تعذّر إرجاع المواد إلى طبقات تغيّرت أجسامها: {layers}",
  unknownIds: "حُذفت مواد غير معروفة: {ids}",
  pdfStamp: "مكتبة المواد Noor {v} (المواد محفوظة مع المشروع؛ ولا تستعملها هذه النتيجة بعد)",
};

export const mt = (): MaterialStrings => (lang() === "ar" ? AR : EN);

const METHOD: Record<AssignMethod, [string, string]> = {
  ifc: ["IFC material", "مادة IFC"],
  name: ["material name", "اسم المادة"],
  layer: ["layer name", "اسم الطبقة"],
  transparency: ["transparency", "الشفافية"],
  colour: ["colour", "اللون"],
  default: ["stated default", "افتراضي معلن"],
  clicked: ["clicked", "بالنقر"],
  layerSet: ["layer setting", "إعداد الطبقة"],
};
export const methodLabel = (m: AssignMethod) => METHOD[m][lang() === "ar" ? 1 : 0];

const PROPS: Record<PropertyKey, [string, string]> = {
  visRefl: ["Visible reflectance", "الانعكاسية المرئية"],
  specularity: ["Specularity", "اللمعان (الانعكاس المرآوي)"],
  roughness: ["Roughness", "الخشونة"],
  solAbs: ["Solar absorptance", "الامتصاصية الشمسية"],
  emissivity: ["Thermal emissivity", "الانبعاثية الحرارية"],
  vt: ["Visible transmittance (VT)", "النفاذية المرئية (VT)"],
  shgc: ["Solar heat gain coefficient (SHGC)", "معامل الكسب الحراري الشمسي (SHGC)"],
  uValue: ["U value (centre of glass)", "قيمة U (مركز الزجاج)"],
  solTrans: ["Solar transmittance", "النفاذية الشمسية"],
  solReflOut: ["Solar reflectance, outside", "الانعكاسية الشمسية من الخارج"],
  visReflOut: ["Visible reflectance, outside", "الانعكاسية المرئية من الخارج"],
  conductivity: ["Thermal conductivity λ", "الموصلية الحرارية λ"],
  density: ["Density ρ", "الكثافة ρ"],
  specificHeat: ["Specific heat c", "الحرارة النوعية c"],
  mu: ["Vapour resistance factor μ", "معامل مقاومة بخار الماء μ"],
  openness: ["Openness", "نسبة الفتحات"],
};
export const propLabel = (k: PropertyKey) => PROPS[k][lang() === "ar" ? 1 : 0];
export const PROPERTY_ORDER = Object.keys(PROPS) as PropertyKey[];

const STATUS: Record<ValueStatus, [string, string]> = {
  checked: ["checked in the source", "مُراجَعة في المصدر"],
  cited: ["cited (table to be re-checked)", "منقولة (يُراجَع الجدول لاحقاً)"],
  derived: ["derived by a standard method", "محسوبة بطريقة قياسية"],
  convention: ["stated convention", "اصطلاح معلن"],
};
export const statusLabel = (s: ValueStatus) => STATUS[s][lang() === "ar" ? 1 : 0];

const CATS: Record<Category, [string, string]> = {
  masonry: ["Masonry", "البناء بالطابوق والبلوك"],
  concrete: ["Concrete", "الخرسانة"],
  plaster: ["Plaster and mortar", "اللبخ والمونة"],
  stone: ["Stone", "الحجر"],
  finish: ["Finishes", "الإكساء"],
  wood: ["Wood", "الخشب"],
  screen: ["Screens", "المشربيات والشناشيل"],
  metal: ["Metal", "المعادن"],
  insulation: ["Insulation", "العزل"],
  membrane: ["Membranes", "الأغشية العازلة"],
  glazing: ["Glazing", "الزجاج"],
  ground: ["Ground", "الأرض"],
  fill: ["Fill", "الردم"],
  generic: ["Generic defaults", "القيم العامة الافتراضية"],
};
export const categoryLabel = (c: Category) => CATS[c][lang() === "ar" ? 1 : 0];
export const CATEGORY_ORDER = Object.keys(CATS) as Category[];
