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
  weatherFile: string;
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
  weatherFile: "Weather file: {label}",
  failed: "The check could not be run: {why}",
  interstitialNone: "Interstitial condensation: none predicted in any month (vapour diffusion only, plain construction).",
  interstitialSome: "Interstitial condensation predicted (vapour diffusion only): water accumulates, at most {x} at {where}, in {month}.",
  driesOut: "By this method it dries out again within the 12-month cycle.",
  staysWet: "By this method it does not dry out: {x} remains at the end of the 12-month cycle.",
  mouldOk: "Surface mould criterion met for the plain construction, away from thermal bridges: f_Rsi = {f} is above the required f_Rsi,min = {fmin} (critical month: {month}). Corners, lintels and other thermal bridges need their own check.",
  mouldFail: "Surface mould criterion not met, even for the plain construction away from thermal bridges: risk of mould growth. f_Rsi = {f} is below the required f_Rsi,min = {fmin} (critical month: {month}).",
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
    "ISO 13788:2012 monthly Glaser method, vapour diffusion only: a screening of the plain construction, not a hygrothermal simulation (EN 15026). Outdoor: monthly means of the site's weather file (mean temperature, mean of the hourly vapour pressures). Indoor: heated to 20 °C in months colder than 20 °C; with summer cooling on, 24 °C at 50 % RH in months warmer than 26 °C; otherwise free-running, indoor temperature = outdoor. Indoor vapour pressure = outdoor + the upper limit of the humidity class (Annex A; clause 4.3.2, no safety factor), except in cooled months. The 12-month cycle starts as in clause 6.4.3. Surface mould: f_Rsi with Rsi = 0.25 m²K/W (clause 4.4.1) against a surface RH of 80 % (clause 5), in heated months; it applies to the plain construction, not to thermal bridges. Layers: steady conductivity and μ from the material library; the layer resistances add up to the ISO 6946 total resistance of the U-value shown (brick with mortar joints by the combined method), so the temperature profile and f_Rsi agree with that U; mortar joints are parallel vapour paths; air layers s_d = 0.01 m (clause 4.1); metals vapour-tight (s_d = 10 000 m). No rain, no solar gain, no capillary transport, no built-in moisture.",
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
    "5 - مباني خاصة مثل المغاسل ومعامل التخمير والمسابح",
  ],
  cooled: "تكييف هواء الداخل صيفاً",
  cooledHint: "مفعّل: 24 °م و50 % عندما يكون الشهر أدفأ من 26 °م. معطّل: بلا تبريد.",
  results: "النتائج",
  loading: "جارٍ قراءة ملف الطقس للموقع...",
  noClimate: "لا يتوفر ملف طقس لهذا الموقع.",
  weatherFile: "ملف الطقس: {label}",
  failed: "تعذّر إجراء الفحص: {why}",
  interstitialNone: "التكثف الخلالي: لا يُتوقَّع في أي شهر (انتشار البخار فقط، للعنصر بلا جسور حرارية).",
  interstitialSome: "التكثف الخلالي متوقَّع (انتشار البخار فقط): يتجمع الماء بحد أقصى {x} عند {where}، في {month}.",
  driesOut: "ووفق هذه الطريقة يجف من جديد خلال دورة الاثني عشر شهراً.",
  staysWet: "ووفق هذه الطريقة لا يجف: يبقى {x} في نهاية دورة الاثني عشر شهراً.",
  mouldOk: "معيار عفن السطح مستوفى للعنصر بعيداً عن الجسور الحرارية: f_Rsi = {f} أعلى من الحد المطلوب f_Rsi,min = {fmin} (الشهر الحرج: {month}). الزوايا والأعتاب والجسور الحرارية الأخرى تحتاج إلى فحص خاص بها.",
  mouldFail: "معيار عفن السطح غير مستوفى حتى للعنصر بعيداً عن الجسور الحرارية: خطر نمو العفن. f_Rsi = {f} أقل من الحد المطلوب f_Rsi,min = {fmin} (الشهر الحرج: {month}).",
  noHeated: "عفن السطح: لم يُفحص، فلا يحتاج أي شهر إلى تدفئة في هذا الموقع.",
  uValue: "معامل انتقال الحرارة U (ISO 6946): {x}",
  notCheckedMu: "لم يُفحص: معامل مقاومة بخار الماء μ غير متوفر لـ {names}. لم تُفترض أي قيمة.",
  notApplicableInterior: "لا ينطبق: فاصل داخلي (بلا وجه خارجي).",
  notApplicableGround: "لا ينطبق: ملامسة للأرض (راجع طريقة الملامسة للأرض في نموذج الطاقة).",
  tableTitle: "شهراً بشهر",
  colMonth: "الشهر",
  colMode: "النمط",
  colInside: "θi (°م)",
  colOutside: "θe (°م)",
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
    "طريقة غلاسر الشهرية وفق ISO 13788:2012، لانتشار البخار فقط: فحص أولي للعنصر بلا جسور حرارية، وليس محاكاة حرارية رطوبية (EN 15026). الخارج: المتوسطات الشهرية من ملف طقس الموقع (متوسط الحرارة، ومتوسط ضغوط البخار الساعية). الداخل: تدفئة إلى 20 °م في الأشهر الأبرد من 20 °م؛ ومع تفعيل التبريد الصيفي 24 °م ورطوبة نسبية 50 % في الأشهر الأدفأ من 26 °م؛ وفي غير ذلك بلا تكييف، وحرارة الداخل = حرارة الخارج. ضغط البخار الداخلي = الخارجي + الحد الأعلى لفئة الرطوبة (الملحق A؛ البند 4.3.2، بلا معامل أمان)، عدا أشهر التبريد. تبدأ دورة الاثني عشر شهراً وفق البند 6.4.3. عفن السطح: f_Rsi مع Rsi = 0.25 م²·ك/واط (البند 4.4.1) مقابل رطوبة سطح 80 % (البند 5)، في أشهر التدفئة؛ وينطبق على العنصر بلا جسور حرارية. الطبقات: توصيلية ثابتة ومعامل μ من مكتبة المواد؛ ومجموع مقاومات الطبقات يساوي المقاومة الكلية وفق ISO 6946 لقيمة U المعروضة (الطابوق مع فواصل المونة بالطريقة المركبة)، فيتفق توزيع الحرارة و f_Rsi مع U نفسها؛ فواصل المونة مسارات بخار متوازية؛ الفراغات الهوائية s_d = 0.01 م (البند 4.1)؛ المعادن مانعة للبخار (s_d = 10000 م). لا مطر ولا اكتساب شمسي ولا انتقال شعري ولا رطوبة إنشائية.",
  months: ["كانون الثاني", "شباط", "آذار", "نيسان", "أيار", "حزيران", "تموز", "آب", "أيلول", "تشرين الأول", "تشرين الثاني", "كانون الأول"],
};

/** Replaces {key} with vars[key]. */
export function fill(s: string, vars: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
}
