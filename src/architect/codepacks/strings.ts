/** Code-pack panel strings, English and Arabic. Pure data (testable without a DOM). */
import type { Element, Status } from "./types";
import type { NoVerdict } from "./envelope";

export interface KStrings {
  title: string;
  intro: string;
  primary: string;
  extras: string;
  buildingType: string;
  buildingTypes: Record<"dwelling" | "nonDwelling", string>;
  constructionsTitle: string;
  constructionsHint: string;
  elements: Record<Element, string>;
  zoneTitle: string;
  zoneLine: string;
  zoneNoRain: string;
  zoneCaveat: string;
  zoneFailed: string;
  zoneLoading: string;
  counts: string;
  hidden: string;
  statuses: Record<Status, string>;
  colRequirement: string;
  colLimit: string;
  colNoor: string;
  colResult: string;
  meets: string;
  exceeds: string;
  provisional: string;
  wouldMeet: string;
  wouldExceed: string;
  zoneMargin: string;
  noVerdict: Record<NoVerdict, string>;
  notYet: string;
  superseded: string;
  candidate: string;
  noRows: string;
  defaultsBody: string[];
  /** Same, while the daylight, overheating and green-building tools are hidden (src/ui/analyses/hidden.ts). */
  defaultsBodyHidden: string[];
  /** Pack summaries without the names of the hidden tools, by pack id. */
  summaryHidden: Record<string, string>;
  rejected: string;
  footer: string;
  refsTitle: string;
  refsPack: string;
  refsDefault: string;
  refsNoRow: string;
  refsRow: string;
  noPackChosen: string;
  sourceLink: string;
}

export const EN: KStrings = {
  title: "Code packs",
  intro: "Choose which building codes this project is checked against. Each requirement names its code, edition and clause. Values checked against the official PDF give a plain verdict; values transcribed but not yet checked give a provisional one; the others are listed greyed with the reason.",
  primary: "Code pack",
  extras: "Also check",
  buildingType: "Building type",
  buildingTypes: { dwelling: "Dwelling (home)", nonDwelling: "Other than a dwelling" },
  constructionsTitle: "Constructions checked",
  constructionsHint: "From Noor's material library; the default is the energy model's typical Iraqi set. U-values by ISO 6946 (glazing: EN 673 centre of glass).",
  elements: { wall: "External wall", roof: "Roof", exposedFloor: "Floor over outside air", groundFloor: "Ground floor", window: "Window glazing", rooflight: "Rooflight glazing", door: "External door", partyWall: "Party wall", roofPitched: "Pitched roof" },
  zoneTitle: "Climate zone",
  zoneLine: "ASHRAE 169 climate zone {zone} (CDD10 {cdd}, HDD18 {hdd}, from {label}).",
  zoneNoRain: "The climate file has no precipitation: the moist/dry letter is not determined.",
  zoneCaveat: "Definitions of IECC 2021 Table C301.3; daily means from the hourly file; one typical year, not a 30-year normal.",
  zoneFailed: "Climate zone not available: {why}",
  zoneLoading: "Reading the climate file…",
  counts: "{v} verified from official PDF · {t} transcribed, source check pending · {p} need a purchased standard · {n} not yet transcribed · {u} source not available",
  hidden: "{n} requirements do not apply to this building type or option and are not shown.",
  statuses: { verified: "verified from official PDF", "transcribed-pending": "transcribed, source check pending", "needs-purchase": "needs purchased standard", "not-transcribed": "not yet transcribed", "source-unavailable": "source not available" },
  colRequirement: "Requirement",
  colLimit: "Limit",
  colNoor: "Noor's value",
  colResult: "Result",
  meets: "meets (this element)",
  exceeds: "exceeds (this element)",
  provisional: "provisional: pending check against the official PDF",
  wouldMeet: "would meet once in force (this element)",
  wouldExceed: "would exceed once in force (this element)",
  zoneMargin: "Precipitation {p} mm against the dry limit {lim} mm: {letter} by {m} mm.",
  noVerdict: {
    status: "no verdict: value not verified",
    info: "requirement only (Noor does not compute it)",
    noValue: "no Noor value for this row",
    groundFloor: "no verdict: the code means the floor U with the ground (ISO 13370); Noor's is the layers only",
    wholeWindow: "no verdict: the code limits the whole window with its frame; Noor's is centre of glass",
    needsWwr: "no verdict: depends on the window-to-wall ratio, not known here yet",
    superseded: "no verdict: this edition has been replaced",
  },
  notYet: "takes effect {date}",
  superseded: "replaced from {date}",
  candidate: "unconfirmed reading: {v} ({seen})",
  noRows: "No requirements apply.",
  defaultsBody: [
    "Noor's built-in checks run with the values documented in each panel (green-building pre-checks, overheating, condensation).",
    "No envelope limits are checked. Choose a code pack to see its requirements.",
  ],
  defaultsBodyHidden: [
    "Noor's built-in checks run with the values documented in each panel (condensation).",
    "No envelope limits are checked. Choose a code pack to see its requirements.",
  ],
  summaryHidden: {
    "noor-defaults": "The checks as Noor ships them: ISO 13788 with the values documented in each panel. No envelope limits.",
    us: "ASHRAE 90.1 / 55 / 62.1 (paid), IECC 2021; ASHRAE 169 climate zone computed from the project climate.",
    "eu-uk": "England's Approved Documents L (2021 and 2026 editions) and O, EN 16798-1, ISO 13788, BREEAM.",
  },
  rejected: "Pack \"{id}\" was not loaded: its file failed validation.",
  footer: "Pre-design check computed by Noor from published values. Not a compliance certificate or a certification review; confirm the code's current edition and legal status with the authority. No endorsement by any code body is implied.",
  refsTitle: "Code references",
  refsPack: "{key}: {value} from {code}, {edition}, {clause} ({status}).",
  refsDefault: "{key}: Noor's default {value} is used ({basis}).",
  refsNoRow: "No active code pack defines this value.",
  refsRow: "{pack}: {code}, {edition}, {clause}: {status}",
  noPackChosen: "Active code pack: Noor defaults.",
  sourceLink: "source",
};

export const AR: KStrings = {
  title: "حِزم الكودات",
  intro: "اختر كودات البناء التي يُفحص هذا المشروع وفقها. كل متطلب يذكر الكود والإصدار والبند. القيم المطابقة مع ملف PDF الرسمي تعطي حكماً صريحاً؛ والمنقولة غير المطابقة بعد تعطي حكماً مؤقتاً؛ وتُعرض البقية باهتة مع السبب.",
  primary: "حزمة الكود",
  extras: "افحص أيضاً",
  buildingType: "نوع المبنى",
  buildingTypes: { dwelling: "مسكن", nonDwelling: "غير سكني" },
  constructionsTitle: "المقاطع المفحوصة",
  constructionsHint: "من مكتبة مواد نور؛ الافتراضي هو المجموعة العراقية النموذجية لنموذج الطاقة. معامل U وفق ISO 6946 (الزجاج: EN 673 وسط اللوح).",
  elements: { wall: "جدار خارجي", roof: "سقف", exposedFloor: "أرضية فوق هواء خارجي", groundFloor: "أرضية على التربة", window: "زجاج النوافذ", rooflight: "زجاج الفتحات السقفية", door: "باب خارجي", partyWall: "جدار مشترك", roofPitched: "سقف مائل" },
  zoneTitle: "المنطقة المناخية",
  zoneLine: "المنطقة المناخية وفق ASHRAE 169: {zone} (CDD10 {cdd}، HDD18 {hdd}، من {label}).",
  zoneNoRain: "ملف المناخ لا يحوي هطولاً: حرف الرطوبة/الجفاف غير محدد.",
  zoneCaveat: "تعريفات IECC 2021 الجدول C301.3؛ المعدلات اليومية من الملف الساعي؛ سنة نموذجية واحدة لا معدل 30 سنة.",
  zoneFailed: "المنطقة المناخية غير متاحة: {why}",
  zoneLoading: "قراءة ملف المناخ…",
  counts: "{v} محققة من ملف PDF الرسمي · {t} منقولة بانتظار المطابقة مع المصدر · {p} تحتاج معياراً مشترى · {n} لم تُنقل بعد · {u} المصدر غير متاح",
  hidden: "{n} متطلبات لا تنطبق على نوع المبنى أو الخيار المختار ولم تُعرض.",
  statuses: { verified: "محققة من ملف PDF الرسمي", "transcribed-pending": "منقولة، بانتظار المطابقة مع المصدر", "needs-purchase": "تحتاج شراء المعيار", "not-transcribed": "لم تُنقل بعد", "source-unavailable": "المصدر غير متاح" },
  colRequirement: "المتطلب",
  colLimit: "الحد",
  colNoor: "قيمة نور",
  colResult: "النتيجة",
  meets: "يستوفي (هذا العنصر)",
  exceeds: "يتجاوز (هذا العنصر)",
  provisional: "مؤقت: بانتظار المطابقة مع ملف PDF الرسمي",
  wouldMeet: "سيستوفي عند سريانه (هذا العنصر)",
  wouldExceed: "سيتجاوز عند سريانه (هذا العنصر)",
  zoneMargin: "الهطول {p} ملم مقابل حد الجفاف {lim} ملم: {letter} بفارق {m} ملم.",
  noVerdict: {
    status: "لا حكم: القيمة غير محققة",
    info: "متطلب فقط (لا يحسبه نور)",
    noValue: "لا قيمة من نور لهذا السطر",
    groundFloor: "لا حكم: الكود يقصد معامل U للأرضية مع التربة (ISO 13370)؛ قيمة نور للطبقات فقط",
    wholeWindow: "لا حكم: الكود يحدّ النافذة كاملة مع إطارها؛ قيمة نور لوسط الزجاج",
    needsWwr: "لا حكم: يعتمد على نسبة النوافذ إلى الجدار، وهي غير معروفة هنا بعد",
    superseded: "لا حكم: استُبدل هذا الإصدار",
  },
  notYet: "يسري من {date}",
  superseded: "استُبدل من {date}",
  candidate: "قراءة غير مؤكدة: {v} ({seen})",
  noRows: "لا متطلبات منطبقة.",
  defaultsBody: [
    "تعمل فحوص نور المدمجة بالقيم الموثّقة في كل لوحة (فحوص المباني الخضراء، الحرارة الزائدة، التكاثف).",
    "لا تُفحص حدود الغلاف. اختر حزمة كود لعرض متطلباتها.",
  ],
  defaultsBodyHidden: [
    "تعمل فحوص نور المدمجة بالقيم الموثّقة في كل لوحة (التكاثف).",
    "لا تُفحص حدود الغلاف. اختر حزمة كود لعرض متطلباتها.",
  ],
  summaryHidden: {
    "noor-defaults": "الفحوص كما يقدّمها نور: ISO 13788 بالقيم الموثّقة في كل لوحة. لا حدود للغلاف.",
    us: "ASHRAE 90.1 / 55 / 62.1 (مدفوعة)، IECC 2021؛ المنطقة المناخية ASHRAE 169 محسوبة من مناخ المشروع.",
    "eu-uk": "الوثائق المعتمدة L (إصداري 2021 و2026) وO في إنجلترا، وEN 16798-1، وISO 13788، وBREEAM.",
  },
  rejected: "لم تُحمّل الحزمة \"{id}\": فشل ملفها في التحقق.",
  footer: "فحص أولي للتصميم حسبه نور من قيم منشورة. ليس شهادة مطابقة ولا مراجعة اعتماد؛ تأكد من الإصدار النافذ للكود ووضعه القانوني لدى الجهة المختصة. لا يُقصد أي تأييد من جهة إصدار الكود.",
  refsTitle: "مراجع الكودات",
  refsPack: "{key}: {value} من {code}، {edition}، {clause} ({status}).",
  refsDefault: "{key}: تُستخدم قيمة نور الافتراضية {value} ({basis}).",
  refsNoRow: "لا تعرّف أي حزمة نشطة هذه القيمة.",
  refsRow: "{pack}: {code}، {edition}، {clause}: {status}",
  noPackChosen: "حزمة الكود النشطة: افتراضات نور.",
  sourceLink: "المصدر",
};

export const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ""));
/** Left-to-right isolate: numbers, units, clause ids and code names inside Arabic text. */
export const iso = (s: string) => `\u2066${s}\u2069`;
/**
 * The isolate where it is needed: only in Arabic text, and only around text that is not itself
 * Arabic (an Arabic code name such as م.ب.ع 501 needs none). English output stays plain (copy, CSV).
 */
export const isoFor = (lang: "en" | "ar") => (s: string) => (lang === "ar" && !/[\u0600-\u06FF]/.test(s) ? iso(s) : s);
