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
  sCloud: string;
  /** Model spread line under a value: {min}, {max}, {n}. */
  spread: string;
  ppUnit: string;
  tenthsUnit: string;
  hoursUnit: string;
  /** Description of the run: {scenario} {period} {baseline} {n}, plus descScreened when screened. */
  desc: string;
  descScreened: string;
  /** Short month labels for the chart ticks. */
  monthTicks: string[];
  workerFailed: string;
  creditTitle: string;
  /** Credit shown before a run: {by} and {cc0} are licence links. */
  creditIntro: string;
  creditFull: string;
  creditRun: string;
  save: string;
  useForProject: string;
  backToToday: string;
  inUse: string;
  otherInUse: string;
  status: Record<"building" | "applied" | "notApplied" | "failed" | "retry", string>;
  saved: string;
  notesTitle: string;
  notes: string[];
  months: string[];
}

export const EN: FStrings = {
  title: "Future climate",
  intro: "Today's typical year of this site, shifted to a future period with CMIP6 climate-model changes.",
  scenario: "Scenario",
  scenarios: { ssp245: "SSP2-4.5 (middle)", ssp585: "SSP5-8.5 (high emissions)" },
  horizon: "Time horizon",
  horizons: { "2050": "2050s (2041–2070)", "2080": "2080s (2071–2100)" },
  ensemble: "Model set",
  ensembles: { screened: "Screened: transient climate response (TCR) in the IPCC AR6 likely range, 1.4–2.2 K", all: "All licensed models" },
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
  legendBase: "Today (2011–2025)",
  legendFuture: "Future",
  summaryTitle: "Year summary",
  sMeanChange: "Mean temperature change",
  sHottest: "Hottest-month mean: change",
  sHours35: "Hours above 35 °C",
  sHours40: "Hours above 40 °C",
  sRH: "Relative humidity: change",
  sSolar: "Solar radiation: ratio to today",
  sWind: "Wind speed: ratio to today",
  sCloud: "Total sky cover: change",
  spread: "{n} models: {min} to {max}",
  ppUnit: "percentage points",
  tenthsUnit: "tenths",
  hoursUnit: "h",
  desc: "{scenario}, {period} against {baseline}: mean of {n} CMIP6 models",
  descScreened: ", screened by transient climate response (TCR) 1.4–2.2 K",
  monthTicks: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  workerFailed: "The background calculation (Web Worker) could not start, so nothing was calculated. Restart Noor; if this keeps happening, report it.",
  creditTitle: "Data and credits",
  creditIntro: "Uses CMIP6 climate-model output (the CMIP6 multi-model ensemble, Eyring et al. 2016), licensed CC BY 4.0 ({by}); GISS-E2-1-G: CC0 1.0 ({cc0}). Changed by Noor: monthly change factors applied to today's typical year (morphing). The models' institutions and data citations, and the WCRP/ESGF acknowledgement, are listed below and in the saved file's credits.",
  creditFull: "Institutions, data citations and acknowledgement",
  creditRun: "Credit written into the saved file",
  save: "Save future weather file (.epw)",
  useForProject: "Use this future climate for the project",
  backToToday: "Back to today's climate",
  inUse: "The project uses this future climate ({label}): {status}",
  otherInUse: "The project uses another future climate ({label}). Choosing \"Use\" replaces it.",
  status: { building: "being made", applied: "in use by every analysis", notApplied: "not applied here (other site or climate release)", failed: "cannot be made in this version of Noor; today's file is used", retry: "could not be made just now; today's file is used. Choose \"Use\" again to retry" },
  saved: "Saved: {where}",
  notesTitle: "What this is, and what it is not",
  notes: [
    "Morphing shifts and stretches today's typical year by the monthly change of the CMIP6 model ensemble (Belcher et al. 2005).",
    "It keeps today's weather sequence: extremes change only as much as the monthly mean and the daily range; how often and how long hot spells occur stays as today. No urban heat island is added.",
    "The baseline is 2011–2025, the ERA5 typical-year window: the change is relative to today, not to pre-industrial times. A 15-year baseline adds some sampling noise (about 0.1 K in the ensemble mean).",
    "Screened ensemble: some CMIP6 models warm faster than the IPCC AR6 assessment of transient climate response (TCR) allows (\"hot models\"). Keeping only models whose TCR is in the AR6 likely range (1.4–2.2 K) follows Hausfather et al. (2022). The screen is on TCR, not on equilibrium climate sensitivity.",
    "Cloud cover moves with the models' cloud change (clt); radiation is scaled by their solar change; the dew point is recomputed from the new temperature and humidity.",
    "The models disagree: the range under the temperature values is the spread of the individual models.",
    "A future file is a projection, not a forecast.",
  ],
  months: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
};

export const AR: FStrings = {
  title: "المناخ المستقبلي",
  intro: "السنة النموذجية الحالية لهذا الموقع بعد إزاحتها إلى فترة مستقبلية بتغيّرات نماذج المناخ CMIP6.",
  scenario: "السيناريو",
  scenarios: { ssp245: "SSP2-4.5 (متوسط)", ssp585: "SSP5-8.5 (انبعاثات مرتفعة)" },
  horizon: "الأفق الزمني",
  horizons: { "2050": "خمسينيات هذا القرن (\u20662041–2070\u2069)", "2080": "ثمانينيات هذا القرن (\u20662071–2100\u2069)" },
  ensemble: "مجموعة النماذج",
  ensembles: { screened: "منتقاة: الاستجابة المناخية العابرة (TCR) ضمن المدى المرجّح في تقرير IPCC AR6، \u20661.4–2.2 K\u2069", all: "كل النماذج المرخّصة" },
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
  legendBase: "اليوم (\u20662011–2025\u2069)",
  legendFuture: "المستقبل",
  summaryTitle: "ملخص السنة",
  sMeanChange: "تغيّر متوسط درجة الحرارة",
  sHottest: "تغيّر متوسط أشد الشهور حرّاً",
  sHours35: "الساعات فوق 35 درجة مئوية",
  sHours40: "الساعات فوق 40 درجة مئوية",
  sRH: "تغيّر الرطوبة النسبية",
  sSolar: "الإشعاع الشمسي: نسبته إلى اليوم",
  sWind: "سرعة الرياح: نسبتها إلى اليوم",
  sCloud: "تغيّر الغطاء الغيمي الكلي",
  spread: "{n} نموذجاً: من {min} إلى {max}",
  ppUnit: "نقطة مئوية",
  tenthsUnit: "أعشار",
  hoursUnit: "ساعة",
  desc: "{scenario}، الفترة {period} مقارنةً بالفترة {baseline}: متوسط {n} نموذجاً من نماذج CMIP6",
  descScreened: "، منتقاة بالاستجابة المناخية العابرة (TCR) \u20661.4–2.2 K\u2069",
  monthTicks: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"],
  workerFailed: "تعذّر تشغيل الحساب في الخلفية (Web Worker)، فلم يُحسب شيء. أعد تشغيل نور، وإذا تكرر ذلك فأبلغ عنه.",
  creditTitle: "البيانات والإسناد",
  creditIntro: "يستخدم مخرجات نماذج المناخ CMIP6 (مجموعة نماذج CMIP6، Eyring وآخرون 2016) المرخّصة بموجب CC BY 4.0 ({by})؛ والنموذج GISS-E2-1-G بموجب CC0 1.0 ({cc0}). غيّرها نور: عوامل تغيّر شهرية طُبّقت على السنة النموذجية الحالية (التحويل). المؤسسات المنتجة للنماذج والاستشهادات بالبيانات وشكر WCRP/ESGF مذكورة أدناه وفي إسناد الملف المحفوظ.",
  creditFull: "المؤسسات والاستشهادات بالبيانات والشكر",
  creditRun: "الإسناد المكتوب في الملف المحفوظ",
  save: "حفظ الملف المناخي المستقبلي (.epw)",
  useForProject: "استخدام هذا المناخ المستقبلي للمشروع",
  backToToday: "العودة إلى مناخ اليوم",
  inUse: "يستخدم المشروع هذا المناخ المستقبلي ({label}): {status}",
  otherInUse: "يستخدم المشروع مناخًا مستقبليًا آخر ({label}). اختيار «استخدام» يستبدله.",
  status: { building: "قيد الإنشاء", applied: "مستخدم في كل التحليلات", notApplied: "غير مطبق هنا (موقع أو إصدار مناخي آخر)", failed: "لا يمكن إنشاؤه في هذا الإصدار من نور؛ يُستخدم ملف اليوم", retry: "تعذر إنشاؤه الآن؛ يُستخدم ملف اليوم. اختر «استخدام» مرة أخرى لإعادة المحاولة" },
  saved: "تم الحفظ: {where}",
  notesTitle: "ما هذا وما ليس هو",
  notes: [
    "تُزاح السنة النموذجية الحالية وتُمدَّد بالتغيّر الشهري لمتوسط مجموعة نماذج CMIP6 (Belcher وآخرون 2005).",
    "يُحافظ على تسلسل الطقس الحالي: تتغيّر القيم القصوى بقدر تغيّر المتوسط الشهري والمدى اليومي فقط، ويبقى تكرار موجات الحر ومدتها كما هما اليوم. لا تُضاف جزيرة حرارة حضرية.",
    "خط الأساس هو \u20662011–2025\u2069، نافذة السنة النموذجية في ERA5: التغيّر نسبةً إلى اليوم لا إلى ما قبل العصر الصناعي. يضيف خط أساس من 15 سنة بعض الضجيج الإحصائي (نحو \u20660.1 K\u2069 في متوسط المجموعة).",
    "المجموعة المنتقاة: بعض نماذج CMIP6 تسخن أسرع مما يسمح به تقييم تقرير IPCC AR6 للاستجابة المناخية العابرة (TCR) (\"النماذج الحارّة\"). إبقاء النماذج التي تقع استجابتها العابرة ضمن المدى المرجّح في AR6 (\u20661.4–2.2 K\u2069) يتبع Hausfather وآخرين (2022). الانتقاء بالاستجابة العابرة لا بحساسية المناخ التوازنية.",
    "يتغيّر الغطاء الغيمي بتغيّر الغيوم في النماذج (clt)، ويُضرب الإشعاع بتغيّر الإشعاع الشمسي فيها، ويُعاد حساب نقطة الندى من درجة الحرارة والرطوبة الجديدتين.",
    "النماذج تختلف فيما بينها: المدى تحت قيم درجة الحرارة هو انتشار النماذج المنفردة.",
    "الملف المستقبلي إسقاط وليس تنبؤاً.",
  ],
  months: ["كانون الثاني", "شباط", "آذار", "نيسان", "أيار", "حزيران", "تموز", "آب", "أيلول", "تشرين الأول", "تشرين الثاني", "كانون الأول"],
};

export function fill(s: string, vars: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
}
