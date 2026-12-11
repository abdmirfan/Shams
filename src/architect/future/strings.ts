/**
 * Strings of the future-climate panel, English and Arabic (Modern Standard Arabic, Western digits).
 * Pure data; the Arabic table is typed from the English one. {x} marks a value filled in by fill().
 */
export interface FStrings {
  title: string;
  intro: string;
  scenario: string;
  scenarios: { ssp245: string; ssp585: string };
  horizon: string;
  horizons: { "2050": string; "2080": string };
  ensemble: string;
  ensembles: { screened: string; all: string };
  modelsCount: string;
  modelsList: string;
  site: string;
  results: string;
  loading: string;
  failed: string;
  unknownCity: string;
  noBase: string;
  weatherFile: string;
  tableTitle: string;
  colMonth: string;
  colBase: string;
  colFuture: string;
  colChange: string;
  chartTitle: string;
  chartAlt: string;
  legendBase: string;
  legendFuture: string;
  summaryTitle: string;
  sMeanChange: string;
  sHottest: string;
  sHours35: string;
  sHours40: string;
  sRH: string;
  sSolar: string;
  sWind: string;
  hoursUnit: string;
  save: string;
  saved: string;
  notesTitle: string;
  notes: string[];
  attributionTitle: string;
  months: string[];
}

export const EN: FStrings = {
  title: "Future climate",
  intro: "Today's typical year of this site, shifted to a future period with CMIP6 climate-model changes.",
  scenario: "Scenario",
  scenarios: { ssp245: "SSP2-4.5 (middle)", ssp585: "SSP5-8.5 (high emissions)" },
  horizon: "Time horizon",
  horizons: { "2050": "2050s (2041-2070)", "2080": "2080s (2071-2100)" },
  ensemble: "Model set",
  ensembles: { screened: "Screened (climate sensitivity in the IPCC likely range)", all: "All licensed models" },
  modelsCount: "{n} models",
  modelsList: "Models used",
  site: "Site: {site}",
  results: "Results",
  loading: "Calculating...",
  failed: "The future weather could not be made: {why}",
  unknownCity: "No future-climate data for this site ({site}). Noor has climate-model changes only for its built-in Iraqi cities; no nearby city is used instead.",
  noBase: "Future file not available yet: the app cannot give the base weather file text.",
  weatherFile: "Base weather file: {label}",
  tableTitle: "Monthly mean dry-bulb temperature",
  colMonth: "Month",
  colBase: "Today ({u})",
  colFuture: "Future ({u})",
  colChange: "Change ({u})",
  chartTitle: "Monthly mean temperature, today and future",
  chartAlt: "Line chart of the 12 monthly mean temperatures, today and in the future",
  legendBase: "Today (2011-2025)",
  legendFuture: "Future",
  summaryTitle: "Year summary",
  sMeanChange: "Mean temperature change",
  sHottest: "Hottest-month mean: change",
  sHours35: "Hours above 35 °C",
  sHours40: "Hours above 40 °C",
  sRH: "Relative humidity: change",
  sSolar: "Solar radiation: ratio to today",
  sWind: "Wind speed: ratio to today",
  hoursUnit: "h",
  save: "Save future weather file (.epw)",
  saved: "Saved: {where}",
  notesTitle: "What this is, and what it is not",
  notes: [
    "Morphing shifts and stretches today's typical year by the monthly change of the CMIP6 model ensemble (Belcher et al. 2005).",
    "It keeps today's weather sequence. It adds no new extremes, no change in the frequency of heatwaves and no urban heat island.",
    "The baseline is 2011-2025, the ERA5 typical-year window: the change is relative to today, not to pre-industrial times.",
    "Screened ensemble: some CMIP6 models warm too fast for the observed record (\"hot models\"). Keeping only models whose transient climate response is in the IPCC AR6 likely range (1.4-2.2 K) follows Hausfather et al. (2022).",
    "A future file is a projection, not a forecast.",
  ],
  attributionTitle: "Attribution",
  months: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
};

export const AR: FStrings = {
  title: "المناخ المستقبلي",
  intro: "السنة النموذجية الحالية لهذا الموقع بعد إزاحتها إلى فترة مستقبلية بتغيّرات نماذج المناخ CMIP6.",
  scenario: "السيناريو",
  scenarios: { ssp245: "SSP2-4.5 (متوسط)", ssp585: "SSP5-8.5 (انبعاثات مرتفعة)" },
  horizon: "الأفق الزمني",
  horizons: { "2050": "خمسينيات هذا القرن (2041-2070)", "2080": "ثمانينيات هذا القرن (2071-2100)" },
  ensemble: "مجموعة النماذج",
  ensembles: { screened: "منتقاة (حساسية المناخ ضمن المدى المرجّح للهيئة IPCC)", all: "كل النماذج المرخّصة" },
  modelsCount: "{n} نموذجاً",
  modelsList: "النماذج المستخدمة",
  site: "الموقع: {site}",
  results: "النتائج",
  loading: "جارٍ الحساب...",
  failed: "تعذّر إنشاء الطقس المستقبلي: {why}",
  unknownCity: "لا توجد بيانات مناخ مستقبلي لهذا الموقع ({site}). لدى نور تغيّرات نماذج المناخ لمدنها العراقية المضمّنة فقط، ولا تُستخدم مدينة قريبة بدلاً منها.",
  noBase: "الملف المناخي المستقبلي غير متاح بعد: لا يستطيع التطبيق تقديم نص ملف الطقس الأساسي.",
  weatherFile: "ملف الطقس الأساسي: {label}",
  tableTitle: "المتوسط الشهري لدرجة حرارة الهواء",
  colMonth: "الشهر",
  colBase: "اليوم ({u})",
  colFuture: "المستقبل ({u})",
  colChange: "التغيّر ({u})",
  chartTitle: "المتوسط الشهري لدرجة الحرارة، اليوم والمستقبل",
  chartAlt: "مخطط خطي للمتوسطات الشهرية الاثني عشر لدرجة الحرارة اليوم وفي المستقبل",
  legendBase: "اليوم (2011-2025)",
  legendFuture: "المستقبل",
  summaryTitle: "ملخص السنة",
  sMeanChange: "تغيّر متوسط درجة الحرارة",
  sHottest: "تغيّر متوسط أشد الشهور حرّاً",
  sHours35: "الساعات فوق 35 درجة مئوية",
  sHours40: "الساعات فوق 40 درجة مئوية",
  sRH: "تغيّر الرطوبة النسبية",
  sSolar: "الإشعاع الشمسي: نسبته إلى اليوم",
  sWind: "سرعة الرياح: نسبتها إلى اليوم",
  hoursUnit: "ساعة",
  save: "حفظ الملف المناخي المستقبلي (.epw)",
  saved: "تم الحفظ: {where}",
  notesTitle: "ما هذا وما ليس هو",
  notes: [
    "تُزاح السنة النموذجية الحالية وتُمدَّد بالتغيّر الشهري لمتوسط مجموعة نماذج CMIP6 (Belcher وآخرون 2005).",
    "يُحافظ على تسلسل الطقس الحالي. لا تُضاف قيم قصوى جديدة، ولا تغيّر في تكرار موجات الحر، ولا جزيرة حرارة حضرية.",
    "خط الأساس هو 2011-2025، نافذة السنة النموذجية في ERA5: التغيّر نسبةً إلى اليوم لا إلى ما قبل العصر الصناعي.",
    "المجموعة المنتقاة: بعض نماذج CMIP6 تسخن أسرع مما يسمح به السجل المرصود (\"النماذج الحارّة\"). إبقاء النماذج التي تقع استجابتها المناخية الانتقالية ضمن المدى المرجّح في تقرير IPCC AR6 (1.4-2.2 كلفن) يتبع Hausfather وآخرين (2022).",
    "الملف المستقبلي إسقاط وليس تنبؤاً.",
  ],
  attributionTitle: "الإسناد",
  months: ["كانون الثاني", "شباط", "آذار", "نيسان", "أيار", "حزيران", "تموز", "آب", "أيلول", "تشرين الأول", "تشرين الثاني", "كانون الأول"],
};

export function fill(s: string, vars: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
}
