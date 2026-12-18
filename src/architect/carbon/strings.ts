/**
 * Strings of the carbon panel, English and Arabic (Modern Standard Arabic, Western digits).
 * Pure data (no i18n import) so tests can compare the two tables. {x} marks a value filled by fill().
 */
export interface KStrings {
  title: string;
  /** Ribbon button label (the full title is its tooltip). */
  shortTitle: string;
  intro: string;
  boqTitle: string;
  construction: string;
  area: string;
  addLine: string;
  removeLine: string;
  floorArea: string;
  floorAreaHint: string;
  results: string;
  colConstruction: string;
  colArea: string;
  colTotal: string;
  colD: string;
  total: string;
  perFloor: string;
  perM2: string;
  unitKg: string;
  noLines: string;
  incomplete: string;
  incompleteModule: string;
  listSep: string;
  notDeclared: string;
  noValueYet: string;
  totalNote: string;
  colTotalNone: string;
  missingData: string;
  dNote: string;
  sourcesTitle: string;
  sourceLine: string;
  noValue: string;
  materialsTitle: string;
  materialsHint: string;
  colMaterial: string;
  colMass: string;
  colFactor: string;
  colSource: string;
  choice: string;
  choiceAuto: string;
  choiceClf: string;
  choiceOeko: string;
  choiceUser: string;
  choiceNone: string;
  status: { noData: string; chosenNone: string; noClf: string; unmapped: string; needsFetch: string; badUnit: string; userIncomplete: string };
  userNeeds: { value: string; source: string };
  userHint: string;
  clfEmpty: string;
  clfSuggested: string;
  clfRows: string;
  oekoSearch: string;
  oekoSearchBtn: string;
  oekoSearching: string;
  oekoNoHits: string;
  oekoUse: string;
  oekoFetching: string;
  oekoFailed: string;
  oekoShowAll: string;
  oekoScenario: string;
  oekoCached: string;
  oekoUntested: string;
  oekoHttp: string;
  oekoBad: string;
  oekoNotInBuild: string;
  userValue: string;
  userUnit: string;
  userAmount: string;
  userNote: string;
  userRegion: string;
  units: { kg: string; m3: string; m2: string; m2RSI: string };
  regionNote: string;
  issues: { noFactor: string; noDensity: string; noConductivity: string; perArea: string };
  transportTitle: string;
  transportHint: string;
  mode: string;
  modes: { road: string; rail: string; sea: string };
  distance: string;
  tkmFactor: string;
  tkmSource: string;
  useDesnz: string;
  addLeg: string;
  a4Off: string;
  opTitle: string;
  annualKwh: string;
  annualKwhHint: string;
  simulated: string;
  useSimulated: string;
  genShare: string;
  opNoKwh: string;
  colScenario: string;
  colPerYear: string;
  colStudy: string;
  scenGrid: string;
  scenGen: string;
  scenMix: string;
  gridFactor: string;
  genFactor: string;
  scopeLifecycle: string;
  scopeMismatch: string;
  lossesNote: string;
  litres: string;
  opDetails: string;
  litresPerKwh: string;
  assumption: string;
  density: string;
  includeLosses: string;
  includeUpstream: string;
  sector: string;
  sectors: { energy: string; residential: string };
  gridOverride: string;
  studyYears: string;
  noDecarb: string;
  methodTitle: string;
  method: string;
  creditsTitle: string;
}

export const EN: KStrings = {
  title: "Embodied and operational carbon",
  shortTitle: "Carbon",
  intro: "Carbon of the constructions you list (per m² and for the whole bill of quantities) and of the building's electricity. Each number shows where its factor comes from.",
  boqTitle: "Bill of quantities",
  construction: "Construction",
  area: "Area (m²)",
  addLine: "Add construction",
  removeLine: "Remove",
  floorArea: "Floor area (m², optional)",
  floorAreaHint: "Gives the results per m² of floor.",
  results: "Embodied carbon",
  colConstruction: "Construction",
  colArea: "Area",
  colTotal: "Sum {modules}",
  colTotalNone: "Sum",
  colD: "D (beyond)",
  total: "Total",
  perFloor: "Per m² of floor",
  perM2: "per m²",
  unitKg: "kgCO2e",
  noLines: "Add a construction and its area to start.",
  incomplete: "Incomplete: values marked ≥ leave out the materials below, which have no value for that module.",
  incompleteModule: "{module}: no value for {names}",
  listSep: ", ",
  notDeclared: "Not declared by any chosen source, shown as – and not counted: {modules}.",
  noValueYet: "No embodied carbon value yet: the results show – until a source is chosen for the materials (Materials and data sources).",
  totalNote: "The sum column adds {modules} only. A5 (construction) and B1-B7 (use stage) are not counted; D is shown beside it.",
  missingData: "No carbon value yet for: {names}. Choose a source under Materials and data sources.",
  dNote: "Module D (benefits beyond the life cycle) is shown separately and not added to the total (EN 15978).",
  sourcesTitle: "Sources of the values used",
  sourceLine: "{material}: {value} per {unit}. {label}; {version}; region: {region}. {attribution}",
  noValue: "no value",
  materialsTitle: "Materials and data sources",
  materialsHint: "Pick a source for each material. A North American (CLF) or German (ÖKOBAUDAT) average may differ from Iraqi production: the region is shown with every value, and you can enter your own value from a local EPD.",
  colMaterial: "Material",
  colMass: "kg per m² of construction",
  colFactor: "Factor",
  colSource: "Source",
  choice: "Data source",
  choiceAuto: "Automatic (bundled CLF row, if exactly one fits)",
  choiceClf: "CLF baseline row",
  choiceOeko: "ÖKOBAUDAT dataset (fetched)",
  choiceUser: "My own value",
  choiceNone: "No value",
  status: {
    noData: "No dataset applies to this material.",
    chosenNone: "No value chosen.",
    noClf: "No single CLF row fits; choose a source.",
    unmapped: "Custom material: enter your own value.",
    needsFetch: "The chosen ÖKOBAUDAT dataset is not in this computer's cache: fetch it again.",
    badUnit: "The declared unit of {label} cannot be converted; enter your own value.",
    userIncomplete: "My own value is not complete ({needs}): this material has no value until it is.",
  },
  userNeeds: { value: "enter a value above zero", source: "name its source" },
  userHint: "Your value covers A1-A3 only: C1-C4 and D stay empty (–) for this material.",
  clfEmpty: "The bundled CLF file holds no values in this build (the spreadsheet could not be converted yet).",
  clfSuggested: "Suggested for this material",
  clfRows: "CLF row",
  oekoSearch: "Search ÖKOBAUDAT generic datasets",
  oekoSearchBtn: "Search",
  oekoSearching: "Searching ÖKOBAUDAT…",
  oekoNoHits: "No generic dataset found for “{term}”.",
  oekoUse: "Use",
  oekoFetching: "Fetching the dataset…",
  oekoFailed: "ÖKOBAUDAT could not be reached: {why}",
  oekoShowAll: "Include manufacturer EPDs (not recommended)",
  oekoScenario: "End-of-life scenario",
  oekoCached: "Fetched {date}, kept on this computer only.",
  oekoUntested: "The ÖKOBAUDAT connection is new; please check the values against the ÖKOBAUDAT website.",
  oekoHttp: "ÖKOBAUDAT answered with an error: {why}",
  oekoBad: "The ÖKOBAUDAT answer cannot be used: {why}",
  oekoNotInBuild: "ÖKOBAUDAT can be searched only in the desktop app (this build has no network access to it). Datasets already in this computer's cache are still used.",
  userValue: "kgCO2e (A1-A3) per",
  userUnit: "Declared unit",
  userAmount: "Amount",
  userNote: "Source (EPD, report, page)",
  userRegion: "Region",
  units: { kg: "kg", m3: "m³", m2: "m² of product", m2RSI: "m² at RSI 1 m²K/W" },
  regionNote: "Region of this value: {region}.",
  issues: {
    noFactor: "no value",
    noDensity: "no density in the library: a per-kg value cannot be used",
    noConductivity: "no conductivity in the library: a per-RSI value cannot be used",
    perArea: "value per m² of product: the layer thickness is not taken into account",
  },
  transportTitle: "Transport to site (A4)",
  transportHint: "A4 = mass × distance × factor per tonne·km. Enter the distance of each leg. Each mode starts with the UK DESNZ 2026 factor including fuel production (well-to-tank): lorry 0.12715, rail 0.03274, sea 0.01621 kgCO2e per tonne·km. You can type your own factor and name its source.",
  mode: "Mode",
  modes: { road: "Road (lorry)", rail: "Rail", sea: "Sea" },
  distance: "Distance (km)",
  tkmFactor: "kgCO2e per tonne·km",
  tkmSource: "Factor source",
  useDesnz: "Use DESNZ 2026 factor",
  addLeg: "Add leg",
  a4Off: "A4 not counted (no transport leg with a distance and a factor).",
  opTitle: "Operational carbon (electricity)",
  annualKwh: "Electricity use (kWh per year)",
  annualKwhHint: "Enter the building's annual electricity until the energy simulation provides it.",
  simulated: "From the energy simulation: {kwh} ({label}).",
  useSimulated: "Use the simulated energy when available",
  genShare: "Share from diesel generators (%)",
  opNoKwh: "Enter the annual electricity use to see operational carbon.",
  colScenario: "Supply",
  colPerYear: "Per year",
  colStudy: "Over {years} years",
  scenGrid: "All from the grid",
  scenGen: "All from generators",
  scenMix: "Your mix ({pct} generators)",
  gridFactor: "Grid: {x}. {source}",
  genFactor: "Generator: {x} ({perL} × {lpk}, assumption). {source}",
  scopeLifecycle: "Like-for-like: the grid factor is a lifecycle intensity (Ember via Our World in Data) and the generator factor includes the diesel supply chain (well-to-tank). Generator manufacture is not included.",
  scopeMismatch: "Not like-for-like: the grid factor is a lifecycle intensity, but the generator counts diesel combustion only. Turn on the diesel supply chain (well-to-tank) under Assumptions and options to compare them.",
  lossesNote: "Grid losses: only technical losses are used, 22 % of generation (Iraq's first Biennial Transparency Report to the UNFCCC, 2025, section 1.4.3.3). The 52 % total loss in the Ministry of Electricity's 2025 statistics includes commercial losses (theft, unbilled supply): that electricity is used, not lost, so it does not belong in the factor at the point of use. Off by default: the grid factor is then per kWh generated.",
  litres: "Diesel: {x} per year.",
  opDetails: "Assumptions and options",
  litresPerKwh: "Litres of diesel per kWh",
  assumption: "assumption: edit it for your generator",
  density: "Diesel density (kg/L)",
  includeLosses: "Include technical grid losses (delivered electricity, ÷ (1 − 22 %), Iraq BTR 2025)",
  includeUpstream: "Include diesel supply chain (well-to-tank)",
  sector: "Generator CH4 and N2O factors",
  sectors: { energy: "IPCC energy industries (Table 2.2)", residential: "IPCC residential (Table 2.5)" },
  gridOverride: "Grid factor override (gCO2e/kWh, empty = 683.1)",
  studyYears: "Study period (years)",
  noDecarb: "Constant factors over the period: future changes of the grid are not modelled.",
  methodTitle: "Method and sources",
  method: "Embodied: for each layer, quantity per m² of construction in the factor's declared unit (mass = thickness × area share × library density; volume; area; or area × R for insulation per RSI) × the factor per module. Mortar joints count by their area share. A1-A3, C1, C2, C3, C4 and D come from the chosen source only where it gives them; a missing value is shown as – and named, never set to zero, and a total missing some materials is marked ≥. A5 and B1-B7 are not counted. A4 = mass × Σ(distance × factor per tonne·km). Operational: annual kWh × grid factor (Ember via Our World in Data, Iraq 2024, lifecycle intensity per kWh generated; optionally ÷ (1 − 22 %) technical losses) and/or generator factor (IPCC 2006 diesel combustion, CH4 and N2O at AR6 GWP100; DESNZ 2026 well-to-tank, on by default for a like-for-like comparison).",
  creditsTitle: "Data credits",
};

export const AR: KStrings = {
  title: "الكربون المتجسد والتشغيلي",
  shortTitle: "الكربون",
  intro: "كربون الإنشاءات التي تدرجها (لكل م² ولجدول الكميات كاملاً) وكربون كهرباء المبنى. يُظهر كل رقم مصدر معامله.",
  boqTitle: "جدول الكميات",
  construction: "الإنشاء",
  area: "المساحة (م²)",
  addLine: "إضافة إنشاء",
  removeLine: "حذف",
  floorArea: "مساحة الطوابق (م²، اختياري)",
  floorAreaHint: "لعرض النتائج لكل م² من مساحة الطوابق.",
  results: "الكربون المتجسد",
  colConstruction: "الإنشاء",
  colArea: "المساحة",
  colTotal: "مجموع {modules}",
  colTotalNone: "المجموع",
  colD: "D (خارج دورة الحياة)",
  total: "المجموع",
  perFloor: "لكل م² من الطوابق",
  perM2: "لكل م²",
  unitKg: "كغم مكافئ CO2",
  noLines: "أضف إنشاءً ومساحته للبدء.",
  incomplete: "غير مكتمل: القيم المعلَّمة بـ ≥ لا تشمل المواد أدناه، إذ لا قيمة لها في تلك الوحدة.",
  incompleteModule: "{module}: لا قيمة لـ {names}",
  listSep: "، ",
  notDeclared: "لم يعلنها أي مصدر مختار، فتظهر – ولا تُحسب: {modules}.",
  noValueYet: "لا توجد قيمة كربون متجسد بعد: تظهر النتائج – إلى أن يُختار مصدر للمواد (المواد ومصادر البيانات).",
  totalNote: "عمود المجموع يجمع {modules} فقط. لا تُحسب A5 (التشييد) ولا B1-B7 (مرحلة الاستعمال)؛ وتُعرض D بجانبه.",
  missingData: "لا توجد قيمة كربون بعد لـ: {names}. اختر مصدراً في قسم المواد ومصادر البيانات.",
  dNote: "الوحدة D (الفوائد خارج دورة الحياة) تُعرض منفصلة ولا تُضاف إلى المجموع (EN 15978).",
  sourcesTitle: "مصادر القيم المستعملة",
  sourceLine: "{material}: {value} لكل {unit}. {label}؛ {version}؛ المنطقة: {region}. {attribution}",
  noValue: "لا قيمة",
  materialsTitle: "المواد ومصادر البيانات",
  materialsHint: "اختر مصدراً لكل مادة. قد يختلف متوسط أمريكا الشمالية (CLF) أو المتوسط الألماني (ÖKOBAUDAT) عن الإنتاج العراقي: تُعرض المنطقة مع كل قيمة، ويمكنك إدخال قيمتك من بيان بيئي محلي.",
  colMaterial: "المادة",
  colMass: "كغم لكل م² من الإنشاء",
  colFactor: "المعامل",
  colSource: "المصدر",
  choice: "مصدر البيانات",
  choiceAuto: "تلقائي (صف CLF المرفق إن طابق صفٌّ واحد فقط)",
  choiceClf: "صف من خط أساس CLF",
  choiceOeko: "مجموعة بيانات ÖKOBAUDAT (مُنزَّلة)",
  choiceUser: "قيمتي الخاصة",
  choiceNone: "بلا قيمة",
  status: {
    noData: "لا تنطبق أي مجموعة بيانات على هذه المادة.",
    chosenNone: "لم تُختر قيمة.",
    noClf: "لا يطابق صفٌّ واحد من CLF؛ اختر مصدراً.",
    unmapped: "مادة خاصة: أدخل قيمتك.",
    needsFetch: "مجموعة بيانات ÖKOBAUDAT المختارة ليست في ذاكرة هذا الحاسوب: نزّلها مجدداً.",
    badUnit: "لا يمكن تحويل الوحدة المعلنة لـ {label}؛ أدخل قيمتك.",
    userIncomplete: "قيمتك الخاصة غير مكتملة ({needs}): لا قيمة لهذه المادة إلى أن تكتمل.",
  },
  userNeeds: { value: "أدخل قيمة أكبر من الصفر", source: "اذكر مصدرها" },
  userHint: "قيمتك تغطي A1-A3 فقط: تبقى C1-C4 وD فارغة (–) لهذه المادة.",
  clfEmpty: "ملف CLF المرفق لا يحوي قيماً في هذا الإصدار (لم يُحوَّل الجدول بعد).",
  clfSuggested: "المقترح لهذه المادة",
  clfRows: "صف CLF",
  oekoSearch: "البحث في مجموعات ÖKOBAUDAT العامة",
  oekoSearchBtn: "بحث",
  oekoSearching: "جارٍ البحث في ÖKOBAUDAT…",
  oekoNoHits: "لم توجد مجموعة بيانات عامة لـ «{term}».",
  oekoUse: "استعمال",
  oekoFetching: "جارٍ تنزيل مجموعة البيانات…",
  oekoFailed: "تعذّر الوصول إلى ÖKOBAUDAT: {why}",
  oekoShowAll: "تضمين بيانات المصنّعين البيئية (غير مستحسن)",
  oekoScenario: "سيناريو نهاية العمر",
  oekoCached: "نُزّلت في {date}، وتُحفظ على هذا الحاسوب فقط.",
  oekoUntested: "الاتصال بـ ÖKOBAUDAT جديد؛ يُرجى مطابقة القيم مع موقع ÖKOBAUDAT.",
  oekoHttp: "ردّ ÖKOBAUDAT بخطأ: {why}",
  oekoBad: "لا يمكن استعمال ردّ ÖKOBAUDAT: {why}",
  oekoNotInBuild: "البحث في ÖKOBAUDAT متاح في تطبيق سطح المكتب فقط (لا وصول شبكي إليه في هذا الإصدار). وتبقى مجموعات البيانات المحفوظة على هذا الحاسوب مستعملة.",
  userValue: "كغم مكافئ CO2 (A1-A3) لكل",
  userUnit: "الوحدة المعلنة",
  userAmount: "المقدار",
  userNote: "المصدر (بيان بيئي، تقرير، صفحة)",
  userRegion: "المنطقة",
  units: { kg: "كغم", m3: "م³", m2: "م² من المنتج", m2RSI: "م² عند مقاومة 1 م²·ك/واط" },
  regionNote: "منطقة هذه القيمة: {region}.",
  issues: {
    noFactor: "لا قيمة",
    noDensity: "لا كثافة في المكتبة: لا يمكن استعمال قيمة لكل كغم",
    noConductivity: "لا موصلية في المكتبة: لا يمكن استعمال قيمة لكل وحدة مقاومة",
    perArea: "قيمة لكل م² من المنتج: لا يُحسب سمك الطبقة",
  },
  transportTitle: "النقل إلى الموقع (A4)",
  transportHint: "A4 = الكتلة × المسافة × المعامل لكل طن·كم. أدخل مسافة كل مرحلة. تبدأ كل وسيلة بمعامل DESNZ 2026 البريطاني شاملاً إنتاج الوقود (من البئر إلى الخزان): شاحنة \u20660.12715\u2069، سكك حديد \u20660.03274\u2069، بحر \u20660.01621\u2069 كغم مكافئ CO2 لكل طن·كم. يمكنك كتابة معاملك الخاص وذكر مصدره.",
  mode: "الوسيلة",
  modes: { road: "طريق (شاحنة)", rail: "سكك حديد", sea: "بحر" },
  distance: "المسافة (كم)",
  tkmFactor: "كغم مكافئ CO2 لكل طن·كم",
  tkmSource: "مصدر المعامل",
  useDesnz: "استخدم معامل DESNZ 2026",
  addLeg: "إضافة مرحلة",
  a4Off: "A4 غير محسوب (لا توجد مرحلة نقل لها مسافة ومعامل).",
  opTitle: "الكربون التشغيلي (الكهرباء)",
  annualKwh: "استهلاك الكهرباء (كيلوواط·ساعة سنوياً)",
  annualKwhHint: "أدخل الكهرباء السنوية للمبنى إلى أن توفّرها محاكاة الطاقة.",
  simulated: "من محاكاة الطاقة: {kwh} ({label}).",
  useSimulated: "استعمال الطاقة المحاكاة عند توفرها",
  genShare: "حصة المولدات (الديزل) (%)",
  opNoKwh: "أدخل الاستهلاك السنوي للكهرباء لعرض الكربون التشغيلي.",
  colScenario: "التزويد",
  colPerYear: "سنوياً",
  colStudy: "خلال {years} سنة",
  scenGrid: "كله من الشبكة",
  scenGen: "كله من المولدات",
  scenMix: "مزيجك ({pct} مولدات)",
  gridFactor: "الشبكة: {x}. {source}",
  genFactor: "المولدة: {x} ({perL} × {lpk}، افتراض). {source}",
  scopeLifecycle: "مقارنة متكافئة: معامل الشبكة شدة انبعاث على امتداد دورة الحياة (Ember عبر Our World in Data)، ومعامل المولدة يشمل سلسلة إمداد الديزل (من البئر إلى الخزان). لا يشمل تصنيع المولدة.",
  scopeMismatch: "مقارنة غير متكافئة: معامل الشبكة على امتداد دورة الحياة، أما المولدة فتحسب احتراق الديزل فقط. فعّل سلسلة إمداد الديزل (من البئر إلى الخزان) في الافتراضات والخيارات للمقارنة.",
  lossesNote: "فواقد الشبكة: تُستعمل الفواقد الفنية فقط، 22 % من التوليد (تقرير الشفافية الأول كل سنتين للعراق إلى UNFCCC، 2025، البند 1.4.3.3). أما الفاقد الكلي 52 % في إحصاءات وزارة الكهرباء لعام 2025 فيشمل الفواقد التجارية (السرقة والتزويد غير المفوتر): تلك كهرباء مستهلكة لا مفقودة، فلا تدخل في المعامل عند نقطة الاستعمال. معطّل افتراضياً: معامل الشبكة حينها لكل كيلوواط·ساعة مولَّدة.",
  litres: "الديزل: {x} سنوياً.",
  opDetails: "الافتراضات والخيارات",
  litresPerKwh: "لترات الديزل لكل كيلوواط·ساعة",
  assumption: "افتراض: عدّله لمولدتك",
  density: "كثافة الديزل (كغم/لتر)",
  includeLosses: "تضمين الفواقد الفنية للشبكة (الكهرباء المسلَّمة، ÷ (1 − 22 %)، تقرير الشفافية العراقي 2025)",
  includeUpstream: "تضمين سلسلة إمداد الديزل (من البئر إلى الخزان)",
  sector: "معاملات CH4 وN2O للمولدة",
  sectors: { energy: "IPCC صناعات الطاقة (الجدول 2.2)", residential: "IPCC القطاع السكني (الجدول 2.5)" },
  gridOverride: "تجاوز معامل الشبكة (غم مكافئ CO2/كيلوواط·ساعة، فارغ = 683.1)",
  studyYears: "فترة الدراسة (سنوات)",
  noDecarb: "معاملات ثابتة خلال الفترة: لا تُنمذج تغيرات الشبكة المستقبلية.",
  methodTitle: "الطريقة والمصادر",
  method: "المتجسد: لكل طبقة، الكمية لكل م² من الإنشاء بالوحدة المعلنة للمعامل (الكتلة = السمك × حصة المساحة × كثافة المكتبة؛ أو الحجم؛ أو المساحة؛ أو المساحة × المقاومة للعزل) × المعامل لكل وحدة. تُحسب فواصل المونة بحصة مساحتها. تُؤخذ A1-A3 وC1 وC2 وC3 وC4 وD من المصدر المختار حيث يعطيها فقط؛ القيمة الناقصة تظهر – ويُذكر اسم المادة، ولا تُعدّ صفراً أبداً، والمجموع الذي تنقصه بعض المواد يُعلَّم بـ ≥. لا تُحسب A5 ولا B1-B7. A4 = الكتلة × مجموع (المسافة × المعامل لكل طن·كم). التشغيلي: الكيلوواط·ساعة السنوية × معامل الشبكة (Ember عبر Our World in Data، العراق 2024، شدة على امتداد دورة الحياة لكل كيلوواط·ساعة مولَّدة؛ واختيارياً ÷ (1 − 22 %) للفواقد الفنية) و/أو معامل المولدة (احتراق الديزل وفق IPCC 2006، وCH4 وN2O بمعاملات AR6 لمئة عام؛ ومن البئر إلى الخزان وفق DESNZ 2026، مفعّل افتراضياً لمقارنة متكافئة).",
  creditsTitle: "مصادر البيانات",
};

export function fill(s: string, vars: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
}
