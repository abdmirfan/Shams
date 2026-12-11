/**
 * Strings of the condensation check panel, English and Arabic (Modern Standard
 * Arabic, Western digits). Pure data (no i18n import), so tests can check that
 * both tables have the same keys. The Arabic table is typed from the English
 * one: a missing or extra key fails the type check. {x} marks a value filled
 * in by fill().
 */
export interface CStrings {
  title: string;
  intro: string;
  construction: string;
  humidity: string;
  humidityClasses: [string, string, string, string, string];
  cooled: string;
  cooledHint: string;
  results: string;
  loading: string;
  noClimate: string;
  failed: string;
  interstitialNone: string;
  interstitialSome: string;
  driesOut: string;
  staysWet: string;
  mouldOk: string;
  mouldFail: string;
  noHeated: string;
  uValue: string;
  notCheckedMu: string;
  notApplicableInterior: string;
  notApplicableGround: string;
  tableTitle: string;
  colMonth: string;
  colMode: string;
  colInside: string;
  colOutside: string;
  colWater: string;
  modes: { heated: string; cooled: string; free: string };
  chartTitle: string;
  chartTitleNear: string;
  chartAlt: string;
  axisSd: string;
  axisP: string;
  axisT: string;
  legendP: string;
  legendPsat: string;
  legendT: string;
  insideSide: string;
  outsideSide: string;
  insideSurface: string;
  outsideSurface: string;
  airCavity: string;
  vapourTight: string;
  methodTitle: string;
  method: string;
  months: string[];
}

export const EN: CStrings = {
  title: "Condensation check",
  intro: "Does water condense inside the wall or roof, and is the inside surface at risk of mould?",
  construction: "Construction",
  humidity: "Indoor humidity class (ISO 13788 Annex A)",
  humidityClasses: [
    "1 - Storage",
    "2 - Offices, dwellings with normal occupancy and ventilation",
    "3 - Buildings with unknown occupancy",
    "4 - Sports halls, kitchens, canteens",
    "5 - Special buildings such as laundries, breweries, swimming pools",
  ],
  cooled: "Interior air-conditioned in summer",
  cooledHint: "On: 24 °C at 50 % when the month is warmer than 26 °C. Off: not cooled.",
  results: "Results",
  loading: "Reading the site's weather file...",
  noClimate: "No weather file is available for this site.",
  failed: "The check could not be run: {why}",
  interstitialNone: "Interstitial condensation: none. The construction stays dry in every month.",
  interstitialSome: "Interstitial condensation: water accumulates, at most {x} at {where}, in {month}.",
  driesOut: "It dries out again by the end of the year.",
  staysWet: "It does not dry out: {x} remains at the end of the year.",
  mouldOk: "Surface mould: no risk. f_Rsi = {f} is above the required f_Rsi,min = {fmin} (critical month: {month}).",
  mouldFail: "Surface mould: risk of mould growth. f_Rsi = {f} is below the required f_Rsi,min = {fmin} (critical month: {month}).",
  noHeated: "Surface mould: not checked, no month needs heating at this site.",
  uValue: "U-value (ISO 6946): {x}",
  notCheckedMu: "Not checked: the water vapour resistance factor μ is missing for {names}. No value is assumed.",
  notApplicableInterior: "Not applicable: interior partition (no outdoor face).",
  notApplicableGround: "Not applicable: ground contact (see the ground-contact method of the energy model).",
  tableTitle: "Month by month",
  colMonth: "Month",
  colMode: "Mode",
  colInside: "θi (°C)",
  colOutside: "θe (°C)",
  colWater: "Water (kg/m²)",
  modes: { heated: "Heated", cooled: "Cooled", free: "Free-running" },
  chartTitle: "Critical month: {month}",
  chartTitleNear: "Month closest to condensation: {month}",
  chartAlt: "Temperature and vapour pressure across the layers in {month}",
  axisSd: "s_d = μ · d (m)",
  axisP: "Vapour pressure (Pa)",
  axisT: "Temperature (°C)",
  legendP: "Vapour pressure",
  legendPsat: "Saturation pressure",
  legendT: "Temperature",
  insideSide: "inside",
  outsideSide: "outside",
  insideSurface: "inside surface",
  outsideSurface: "outside surface",
  airCavity: "Air cavity",
  vapourTight: "vapour-tight, drawn shortened",
  methodTitle: "Method and assumptions",
  method:
    "ISO 13788 monthly Glaser method; screening, not a hygrothermal simulation (EN 15026). Monthly mean outdoor temperature and humidity come from the site's weather file; indoor vapour pressure from the humidity class; heated to 20 °C when the month is colder than 20 °C. Layers have steady conductivity and μ from the material library; mortar joints are parallel vapour paths. No rain, no solar gain, no capillary transport, no built-in moisture.",
  months: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
};

export const AR: typeof EN = {
  title: "فحص التكثف",
  intro: "هل يتكثف بخار الماء داخل الجدار أو السقف، وهل يتعرض السطح الداخلي لخطر العفن؟",
  construction: "العنصر الإنشائي",
  humidity: "فئة الرطوبة الداخلية (ISO 13788، الملحق A)",
  humidityClasses: [
    "1 - المخازن",
    "2 - المكاتب والمساكن ذات الإشغال والتهوية الاعتياديين",
    "3 - المباني ذات الإشغال غير المعروف",
    "4 - القاعات الرياضية والمطابخ والمطاعم",
    "5 - مباني خاصة مثل المغاسل ومعامل التخمير ومسابح السباحة",
  ],
  cooled: "تكييف هواء الداخل صيفاً",
  cooledHint: "مفعّل: 24 °م و50 % عندما يكون الشهر أدفأ من 26 °م. معطّل: بلا تبريد.",
  results: "النتائج",
  loading: "جارٍ قراءة ملف الطقس للموقع...",
  noClimate: "لا يتوفر ملف طقس لهذا الموقع.",
  failed: "تعذّر إجراء الفحص: {why}",
  interstitialNone: "التكثف الخلالي: لا يوجد. يبقى العنصر جافاً في كل الأشهر.",
  interstitialSome: "التكثف الخلالي: يتجمع الماء بحد أقصى {x} عند {where}، في {month}.",
  driesOut: "ويجف من جديد قبل نهاية السنة.",
  staysWet: "ولا يجف: يبقى {x} في نهاية السنة.",
  mouldOk: "عفن السطح: لا خطر. f_Rsi = {f} أعلى من الحد المطلوب f_Rsi,min = {fmin} (الشهر الحرج: {month}).",
  mouldFail: "عفن السطح: خطر نمو العفن. f_Rsi = {f} أقل من الحد المطلوب f_Rsi,min = {fmin} (الشهر الحرج: {month}).",
  noHeated: "عفن السطح: لم يُفحص، فلا يحتاج أي شهر إلى تدفئة في هذا الموقع.",
  uValue: "معامل انتقال الحرارة U (ISO 6946): {x}",
  notCheckedMu: "لم يُفحص: معامل مقاومة بخار الماء μ غير متوفر لـ {names}. لم تُفترض أي قيمة.",
  notApplicableInterior: "لا ينطبق: فاصل داخلي (بلا وجه خارجي).",
  notApplicableGround: "لا ينطبق: ملامسة للأرض (راجع طريقة الملامسة للأرض في نموذج الطاقة).",
  tableTitle: "شهراً بشهر",
  colMonth: "الشهر",
  colMode: "النمط",
  colInside: "θi (°C)",
  colOutside: "θe (°C)",
  colWater: "الماء (كغم/م²)",
  modes: { heated: "تدفئة", cooled: "تبريد", free: "بلا تكييف" },
  chartTitle: "الشهر الحرج: {month}",
  chartTitleNear: "الشهر الأقرب إلى التكثف: {month}",
  chartAlt: "الحرارة وضغط البخار عبر الطبقات في {month}",
  axisSd: "s_d = μ · d (م)",
  axisP: "ضغط البخار (باسكال)",
  axisT: "الحرارة (°م)",
  legendP: "ضغط البخار",
  legendPsat: "ضغط التشبع",
  legendT: "الحرارة",
  insideSide: "الداخل",
  outsideSide: "الخارج",
  insideSurface: "السطح الداخلي",
  outsideSurface: "السطح الخارجي",
  airCavity: "فراغ هوائي",
  vapourTight: "مانع للبخار، مرسوم مختصراً",
  methodTitle: "الطريقة والافتراضات",
  method:
    "طريقة غلاسر الشهرية وفق ISO 13788؛ فحص أولي وليس محاكاة حرارية رطوبية (EN 15026). تؤخذ المتوسطات الشهرية لحرارة الهواء الخارجي ورطوبته من ملف طقس الموقع، ويُحسب ضغط البخار الداخلي من فئة الرطوبة، مع تدفئة إلى 20 °م عندما يكون الشهر أبرد من 20 °م. للطبقات توصيلية حرارية ثابتة ومعامل μ من مكتبة المواد؛ وتُعامل فواصل المونة كمسارات بخار متوازية. لا مطر ولا اكتساب شمسي ولا انتقال شعري ولا رطوبة إنشائية.",
  months: ["كانون الثاني", "شباط", "آذار", "نيسان", "أيار", "حزيران", "تموز", "آب", "أيلول", "تشرين الأول", "تشرين الثاني", "كانون الأول"],
};

/** Replaces {key} with vars[key]. */
export function fill(s: string, vars: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
}
