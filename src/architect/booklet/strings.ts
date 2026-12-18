/**
 * Strings of the site-analysis booklet (panel and PDF pages), English and Arabic (Modern
 * Standard Arabic, Western digits). Pure data; the Arabic table is typed from the English one
 * and test/architect-booklet.test.ts checks that both have the same keys and placeholders.
 * Month names, compass points and Givoni zone names come from the app's tables (src/i18n).
 * {x} marks a value filled in by fill(); numbers are wrapped in bidi isolates by format.ts.
 */
import type { AltTitleId, ExtraId, GuidelineId } from "./guidelines";
import type { RecGroup, RecId } from "./mahoney";

export interface BStrings {
  title: string;
  intro: string;
  /** The intro when the booklet will analyse the open model. */
  introModel: string;
  // panel
  titleBlock: string;
  project: string;
  author: string;
  university: string;
  supervisors: string;
  stage: string;
  stagePlaceholder: string;
  includeTitleBlock: string;
  format: string;
  formats: { booklet: string; board: string };
  boardIntro: string;
  orientation: string;
  orientations: { portrait: string; landscape: string };
  boardPapers: { A2: string; A1: string; B1: string };
  buildBoard: string;
  boardQualities: { "150": string; "300": string };
  front: string;
  frontAuto: string;
  frontDirs: string[];
  frontNote: string;
  date: string;
  paper: string;
  papers: { A4: string; A3: string };
  language: string;
  languages: { ui: string; en: string; ar: string };
  quality: string;
  qualities: { "150": string; "300": string };
  build: string;
  building: string;
  stages: { climate: string; compute: string; page: string; pdf: string };
  cancelled: string;
  saved: string;
  notSaved: string;
  failed: string;
  workerFailed: string;
  noClimate: string;
  climateUsed: string;
  contents: string;
  summary: string;
  noModelNeeded: string;
  // page chrome
  pageOf: string;
  // page 1
  coverSub: string;
  location: string;
  city: string;
  lat: string;
  lon: string;
  elevation: string;
  timeZone: string;
  climateFile: string;
  sunPath: string;
  sunPathNote: string;
  keyDays: string;
  sunrise: string;
  noon: string;
  sunset: string;
  noonAlt: string;
  /** Short date "21 {m}". */
  day21: string;
  // page 2
  tempTitle: string;
  tempChart: string;
  rhChart: string;
  legMeanMax: string;
  legMeanMin: string;
  legMax: string;
  legMin: string;
  legMean: string;
  legRhMax: string;
  legRhMin: string;
  heatTitle: string;
  colMonth: string;
  colMaxMean: string;
  colMinMean: string;
  colHottest: string;
  colRh: string;
  colRain: string;
  colH40: string;
  colH45: string;
  colH50: string;
  year: string;
  hottestHour: string;
  coldestHour: string;
  pctTitle: string;
  cool04: string;
  cool1: string;
  cool2: string;
  heat996: string;
  heat99: string;
  pctNote: string;
  typicalNote: string;
  // page 3
  windTitle: string;
  shamal: string;
  shamalLine: string;
  prevailingLine: string;
  meanLine: string;
  windNote: string;
  // page 4
  radTitle: string;
  radChart: string;
  radUnit: string;
  facades: { N: string; E: string; S: string; W: string; H: string };
  radNote: string;
  annual: string;
  // page 5
  psyTitle: string;
  psyShare: string;
  psyNote: string;
  comfortLine: string;
  outsideLine: string;
  // page 6
  mahTitle: string;
  mahT1: string;
  amt: string;
  amr: string;
  meanRange: string;
  rhAvg: string;
  rhMaxRow: string;
  rhMinRow: string;
  hg: string;
  dayLimits: string;
  nightLimits: string;
  dayStress: string;
  nightStress: string;
  stressH: string;
  stressC: string;
  stressO: string;
  indicators: string;
  total: string;
  indicatorNames: { H1: string; H2: string; H3: string; A1: string; A2: string; A3: string };
  recsTitle: string;
  recGroups: Record<RecGroup, string>;
  recs: Record<RecId, string>;
  noRec: string;
  mahNote: string;
  // page 7
  guideTitle: string;
  guideIntro: string;
  because: string;
  rule: string;
  mahoneyRec: string;
  guides: Record<GuidelineId, { title: string; text: string }>;
  extras: Record<ExtraId, string>;
  altTitles: Record<AltTitleId, string>;
  // page 8
  creditsTitle: string;
  dataTitle: string;
  methodsTitle: string;
  rasterNote: string;
  methods: string[];
  thresholdsTitle: string;
  thresholds: string;
  refsTitle: string;
  futureNote: string;
  /** 16 compass points from north, clockwise, as words for prose. */
  compass: string[];
  /** Separator between items of a list. */
  listSep: string;
}

export const EN: BStrings = {
  title: "Site analysis booklet",
  intro: "A ready-to-print climate study of the site: sun path, temperature and heat extremes, seasonal winds, radiation on each wall, the psychrometric chart, the Mahoney tables and design guidelines drawn from them. Open a 3D model to add pages on how this climate meets your building.",
  introModel: "A ready-to-print study of how the site's climate meets your building: sun hours, solar radiation and sky view on its walls and roof, the wind on its façades and solar electricity on its roof; then the climate of the site (sun path, temperatures, winds, psychrometric chart, Mahoney tables) and the design guidelines drawn from it.",
  titleBlock: "Title block",
  project: "Project",
  author: "Student / author",
  university: "University",
  supervisors: "Supervisor(s)",
  stage: "Stage",
  stagePlaceholder: "e.g. Concept, Developed design, Final",
  includeTitleBlock: "Print the title block",
  format: "Format",
  formats: { booklet: "Booklet (A4 / A3 pages)", board: "Analysis board (one sheet)" },
  boardIntro: "One large sheet with every analysis graphic and little text, for pinning up or presenting.",
  orientation: "Orientation",
  orientations: { portrait: "Portrait", landscape: "Landscape" },
  boardPapers: { A2: "A2 (420 × 594 mm)", A1: "A1 (594 × 841 mm)", B1: "B1 (707 × 1000 mm)" },
  buildBoard: "Make board",
  front: "Front of the building faces",
  frontAuto: "Automatic (the most open side, usually the street)",
  frontDirs: ["North", "North-east", "East", "South-east", "South", "South-west", "West", "North-west"],
  frontNote: "Every picture of the building looks at its front, from 45° to the left and to the right.",
  boardQualities: { "300": "300 DPI (print quality)", "150": "150 DPI (quick draft, smaller file)" },
  date: "Date",
  paper: "Paper",
  papers: { A4: "A4 portrait", A3: "A3 landscape" },
  language: "Booklet language",
  languages: { ui: "Same as the app", en: "English", ar: "العربية" },
  quality: "Resolution",
  qualities: { "150": "150 DPI (smaller file)", "300": "300 DPI (print; about 20 MB on A3)" },
  build: "Make booklet (PDF)",
  building: "Making the site booklet",
  stages: { climate: "Reading the climate file", compute: "Computing", page: "Drawing page {n} of {total}", pdf: "Writing the PDF" },
  cancelled: "Cancelled.",
  saved: "Saved: {where}",
  notSaved: "The booklet was made but not saved (the save dialog was cancelled).",
  failed: "The booklet could not be made: {why}",
  workerFailed: "The booklet's background worker could not start, so nothing was computed. Restart Noor and try again.",
  noClimate: "No climate file is available for this site.",
  climateUsed: "Climate file: {label}",
  contents: "Pages (the guidelines can take more than one)",
  summary: "Key numbers",
  noModelNeeded: "Works from the project's climate file alone; no model is needed.",
  pageOf: "page {n} of {total}",
  coverSub: "Climate and site analysis",
  location: "Location",
  city: "City",
  lat: "Latitude",
  lon: "Longitude",
  elevation: "Elevation",
  timeZone: "Time zone",
  climateFile: "Climate file",
  sunPath: "Sun path (stereographic, true north up)",
  sunPathNote: "Lines: the sun on the 21st of each month; dots: whole hours of local standard time ({utc}). Altitude rings every 10°; azimuth clockwise from true north. NOAA solar position (Meeus).",
  keyDays: "Sun times",
  sunrise: "Sunrise",
  noon: "Solar noon",
  sunset: "Sunset",
  noonAlt: "Noon altitude",
  day21: "21 {m}",
  tempTitle: "Temperature, humidity and heat",
  tempChart: "Dry-bulb temperature by month (°C)",
  rhChart: "Relative humidity by month (%)",
  legMeanMax: "Mean daily maximum",
  legMeanMin: "Mean daily minimum",
  legMax: "Highest hour",
  legMin: "Lowest hour",
  legMean: "Monthly mean",
  legRhMax: "Mean daily maximum RH",
  legRhMin: "Mean daily minimum RH",
  heatTitle: "Monthly values and hours of heat",
  colMonth: "Month",
  colMaxMean: "Mean max °C",
  colMinMean: "Mean min °C",
  colHottest: "Highest °C",
  colRh: "Mean RH %",
  colRain: "Rain mm",
  colH40: "h ≥ 40 °C",
  colH45: "h ≥ 45 °C",
  colH50: "h ≥ 50 °C",
  year: "Year",
  hottestHour: "Hottest hour of the typical year: {t} °C on {date}, {time}",
  coldestHour: "Coldest hour of the typical year: {t} °C on {date}, {time}",
  pctTitle: "Design-day style percentiles (this file)",
  cool04: "Exceeded 0.4 % of the year (≈ 35 h)",
  cool1: "Exceeded 1 % (≈ 88 h)",
  cool2: "Exceeded 2 % (≈ 175 h)",
  heat996: "Only 0.4 % of hours colder (99.6 %)",
  heat99: "Only 1 % of hours colder (99 %)",
  pctNote: "Definition as in ASHRAE Handbook – Fundamentals (2021) ch. 14: the dry-bulb temperature exceeded (cooling) or not reached (heating) by that share of the 8760 hours. ASHRAE derives its design values from many years of hourly records; these come from the single typical year of this file, so they are not ASHRAE design values.",
  typicalNote: "A typical year (ISO 15927-4) is built from typical months, so it under-represents rare extremes: the hottest hour here is not a record high. Use measured records for peak design loads.",
  windTitle: "Seasonal wind",
  shamal: "Shamal sectors (WNW–NW–NNW, outlined)",
  shamalLine: "From the shamal sectors: {p} of hours, mean {v} m/s",
  prevailingLine: "Prevailing: {dir} ({p} of hours)",
  meanLine: "Mean speed {v} m/s · calm {c}",
  windNote: "Bars point to where the wind comes from. Speed bands as on the app's wind rose; calm below 0.5 m/s. Shamal: the persistent summer north-westerly over Iraq (Yu, Notaro, Kalashnikova & Garay 2016); the WNW–NNW band is Noor's choice for highlighting it. ERA5 wind is a ~30 km mean at 10 m over open ground: streets and courtyards are calmer.",
  radTitle: "Solar radiation on walls and roof",
  radChart: "Monthly irradiation on unobstructed surfaces (kWh/m²)",
  radUnit: "kWh/m²",
  facades: { N: "North wall", E: "East wall", S: "South wall", W: "West wall", H: "Roof (horizontal)" },
  radNote: "Cumulative sky of each month from the file's hourly direct and diffuse irradiance: Perez all-weather sky (Perez, Seals & Michalsky 1993) on 145 Tregenza patches, direct sun shared among the four nearest patches as in Radiance gendaymtx; ground reflectance 0.2. Surfaces face true north, east, south and west with nothing around them: real streets and neighbours reduce these values.",
  annual: "Year",
  psyTitle: "Psychrometric chart and Givoni strategies",
  psyShare: "Share of the year's hours each strategy makes comfortable (hours outside the comfort zone that fall in the strategy's zone)",
  psyNote: "Givoni (1992) chart for hot developing countries, as in the app's Climate panel; zones overlap, so the shares do not add up. Every hour of the year is plotted.",
  comfortLine: "Comfortable without any strategy: {p} of hours",
  outsideLine: "Outside every zone: {h} too cold, {c} too hot or humid",
  mahTitle: "Mahoney tables",
  mahT1: "Climate by month",
  amt: "Annual mean temperature (AMT)",
  amr: "Annual mean range (AMR)",
  meanRange: "Mean range K",
  rhAvg: "Average RH %",
  rhMaxRow: "Mean max RH %",
  rhMinRow: "Mean min RH %",
  hg: "Humidity group",
  dayLimits: "Day comfort °C",
  nightLimits: "Night comfort °C",
  dayStress: "Day stress",
  nightStress: "Night stress",
  stressH: "H",
  stressC: "C",
  stressO: "–",
  indicators: "Indicators",
  total: "Total",
  indicatorNames: {
    H1: "H1 air movement essential",
    H2: "H2 air movement desirable",
    H3: "H3 rain protection necessary",
    A1: "A1 thermal storage necessary",
    A2: "A2 outdoor sleeping desirable",
    A3: "A3 protection from cold",
  },
  recsTitle: "Schedule of recommendations (Table 5)",
  recGroups: { layout: "Layout", spacing: "Spacing", air: "Air movement", openings: "Openings", walls: "Walls", roofs: "Roofs", sleeping: "Outdoor sleeping", rain: "Rain protection" },
  recs: {
    1: "Buildings oriented on an east–west axis (long sides facing north and south) to reduce exposure to sun",
    2: "Compact courtyard planning",
    3: "Open spacing for breeze penetration",
    4: "As 3, but with protection from hot and cold wind",
    5: "Compact layout of estates",
    6: "Rooms single-banked, permanent provision for air movement",
    7: "Double-banked rooms, temporary provision for air movement",
    8: "No air movement requirement",
    9: "Large openings, 40–80 % of north and south walls",
    10: "Very small openings, 10–20 %",
    11: "Medium openings, 20–40 %",
    12: "Light walls, short time lag",
    13: "Heavy external and internal walls",
    14: "Light, insulated roofs",
    15: "Heavy roofs, over 8 h time lag",
    16: "Space for outdoor sleeping required",
    17: "Protection from heavy rain necessary",
  },
  noRec: "not indicated",
  mahNote: "United Nations (1971) Climate and House Design, ST/SOA/93, Tables 1–5; Koenigsberger et al. (1973). Inputs from this file: mean daily maximum and minimum temperature and RH (the tables' morning and afternoon readings), monthly rainfall. H = hot, C = cold, – = comfortable. Humidity groups: 1 below 30 %, 2 30–50 %, 3 50–70 %, 4 above 70 % average RH.",
  guideTitle: "Design guidelines for this site",
  guideIntro: "Each guideline is shown only because the numbers of this site support it; the numbers and the rule it rests on are given with it.",
  because: "From this site:",
  rule: "Rule:",
  mahoneyRec: "Mahoney recommendation {n}",
  guides: {
    orientation: {
      title: "Long sides to the north and south",
      text: "In summer unobstructed west and east walls receive {sW} and {sE} kWh/m², a south wall only {sS}; in winter the south receives the most ({wS}). Face the long façades and most glazing north and south; keep east and west walls short and mostly solid.",
    },
    courtyard: {
      title: "Compact courtyard plan",
      text: "Heat storage is needed in {A1} months and protection from cold in only {A3}: group the rooms compactly around courtyards.",
    },
    southOverhang: {
      title: "Overhang over south windows",
      text: "In the overheated hours ({months}) the sun is in front of the south wall for {hours} h. An overhang of {ratio} × the window height ({depth} m for a {h} m window, as wide as the window plus side fins) keeps it off in all of them; at noon on 21 December (sun {decAlt}° high) it lets the sun onto {sunlit} % of the window.",
    },
    ewScreens: {
      title: "Vertical screens, not overhangs, on east and west",
      text: "In the shading period ({months}) east and west sun comes in low (vertical shadow angle down to {vsaE}° and {vsaW}°): an overhang would have to project {rE} × and {rW} × the window height. Use movable or angled vertical louvres, mashrabiya or shutters, and keep these windows small.",
    },
    mass: {
      title: "Heavy walls and roof",
      text: "The day–night swing averages {range} K in {A1} months, so heat storage pays (walls: {wallRecText}; roof: {roofRecText}). Mass alone makes {massPct} % of the year's hours comfortable.",
    },
    nightVent: {
      title: "Night ventilation of a heavy building",
      text: "Shade and close by day, open at night to flush the stored heat: {hours} h ({pct} % of the year) become comfortable. In {nHot} months ({hot}) the mean daily maximum is above Givoni's limit of about 36 °C, so they need other cooling as well.",
    },
    evap: {
      title: "Evaporative cooling",
      text: "The air is dry enough for water to cool it in {hours} h ({pct} % of the year): fountains, wetted screens, evaporative coolers. Above 44 °C ({over44} h here) it is beyond Givoni's limit.",
    },
    windCatcher: {
      title: "Wind catcher (malqaf / badgir) facing {dir}",
      text: "Summer wind comes most often from {dir} ({dirPct} % of hours, {shamal} % shamal), at {speed} m/s on average. Open a wind catcher towards {dir}, ideally over water, to bring it down into the rooms.",
    },
    outdoorSleep: {
      title: "Space for sleeping outdoors",
      text: "Nights are hot, or mild after a hot day, with dry air in {A2} months ({months}): provide a roof terrace or courtyard for sleeping outdoors.",
    },
    openings: {
      title: "Window size",
      text: "With A1 = {A1} and A3 = {A3} months, Mahoney gives recommendation {rec}: {recText}.",
    },
    airMovement: {
      title: "Air movement",
      text: "H1 = {H1} and H2 = {H2} months: {recText}.",
    },
    winterSun: {
      title: "Let the winter sun in",
      text: "Days are below comfort in {A3} months ({months}); passive solar heating covers {solarPct} % of the year's hours. In winter the south wall receives {wS} kWh/m², the north {wN}.",
    },
  },
  extras: {
    orientationMahoney: "The Mahoney tables agree (A1 = {A1}, A3 = {A3} months).",
    overhangTrade: "Shading 90 % of those hours needs only {ratio90} × ({depth90} m) and lets in {sunlit90} % at winter noon.",
    winterSunOk: "The south overhang ({ratio} ×) still lets the sun onto {sunlit} % of a south window at noon on 21 December.",
    winterSunLow: "But the fixed south overhang ({ratio} ×) lets it onto only {sunlit} % of the window at noon on 21 December: use a movable or seasonal shade (awning, louvres, deciduous trees) instead.",
    winterSunNoShade: "No overheated hours call for a south overhang here, so south glazing can take the winter sun.",
  },
  altTitles: { massLightRoof: "Heavy walls, light insulated roof" },
  creditsTitle: "Data credits and methods",
  dataTitle: "Data",
  methodsTitle: "Methods",
  rasterNote: "The pages of this booklet are images: their text cannot be searched, selected or copied. Every number can be made again in Noor from the climate file named above.",
  methods: [
    "Temperature and humidity: monthly means of the 24 hourly values of each day (daily maximum and minimum, then averaged over the month). Hours of heat count hourly records at or above 40, 45 and 50 °C.",
    "Sun path: NOAA solar position equations (after Meeus, Astronomical Algorithms), refraction included, local standard time.",
    "Wind: 16 sectors centred on north, calm below 0.5 m/s, seasons December–February, March–May, June–August, September–November.",
    "Radiation: Perez all-weather sky (Perez, Seals & Michalsky 1993) per hour on 145 Tregenza sky patches, summed per month (the same cumulative sky as the app's Radiation study, checked against Radiance gendaymtx within about 1 % per patch); unobstructed vertical and horizontal surfaces; ground reflectance 0.2.",
    "Psychrometrics: ASHRAE Handbook – Fundamentals (2017) ch. 1 at the file's mean station pressure; Givoni (1992) zones for hot developing countries.",
    "Mahoney tables: United Nations (1971) ST/SOA/93, Tables 1–5, and Koenigsberger et al. (1973). Average RH is the mean of the mean daily maximum and minimum RH; H1 needs a mean range below 10 K, A2 (second case) above 10 K; for A1 the tables do not say how to treat a range of exactly 10 K; Noor counts it as 10 K or more, as the University of Wisconsin-Milwaukee reproduction of the tables does.",
    "Overhangs: shadow-angle method (Olgyay & Olgyay 1957) on the overheated period hour by hour: every hour of the file above the Mahoney day comfort limit of its month with the sun up, sampled every 15 minutes, sun within 45° of the wall's normal. The threshold and the 45° limit are Noor's choices.",
  ],
  thresholdsTitle: "Noor's own thresholds",
  thresholds: "A Givoni strategy is written up when it covers at least {strategy} % of the year's hours; a wind catcher when the summer prevailing direction has at least {wind} % of the hours; east/west overhangs are called impractical above {ratio} × the window height; the example window is {h} m high. These thresholds are Noor's choices, not part of the cited methods.",
  refsTitle: "Rules cited in the guidelines",
  futureNote: "This booklet uses the project's future weather file.",
  compass: ["north", "north-north-east", "north-east", "east-north-east", "east", "east-south-east", "south-east", "south-south-east", "south", "south-south-west", "south-west", "west-south-west", "west", "west-north-west", "north-west", "north-north-west"],
  listSep: ", ",
};

export const AR: BStrings = {
  title: "كرّاسة تحليل الموقع",
  intro: "دراسة مناخية للموقع جاهزة للطباعة: مسار الشمس، ودرجات الحرارة وموجات الحر، والرياح في كل فصل، والإشعاع على كل جدار، والمخطط السايكرومتري، وجداول ماهوني، وإرشادات تصميمية مستخلصة منها. افتح نموذجًا ثلاثي الأبعاد لتضاف صفحات عن أثر هذا المناخ في مبناك.",
  introModel: "دراسة جاهزة للطباعة لأثر مناخ الموقع في مبناك: ساعات الشمس والإشعاع الشمسي ورؤية السماء على جدرانه وسقفه، والرياح على واجهاته، والكهرباء الشمسية على سطحه؛ ثم مناخ الموقع (مسار الشمس، ودرجات الحرارة، والرياح، والمخطط السايكرومتري، وجداول ماهوني) والإرشادات التصميمية المستخلصة منه.",
  titleBlock: "بيانات الغلاف",
  project: "المشروع",
  author: "الطالب / المؤلف",
  university: "الجامعة",
  supervisors: "المشرف / المشرفون",
  stage: "المرحلة",
  stagePlaceholder: "مثلاً: الفكرة الأولية، التطوير، النهائي",
  includeTitleBlock: "طباعة بيانات الغلاف",
  format: "الشكل",
  formats: { booklet: "كتيّب (صفحات A4 / A3)", board: "لوحة تحليل (ورقة واحدة)" },
  boardIntro: "ورقة كبيرة واحدة تضم كل رسومات التحليل بنص قليل، للتعليق أو العرض.",
  orientation: "الاتجاه",
  orientations: { portrait: "عمودي", landscape: "أفقي" },
  boardPapers: { A2: "A2 (⁦420 × 594 mm⁩)", A1: "A1 (⁦594 × 841 mm⁩)", B1: "B1 (⁦707 × 1000 mm⁩)" },
  buildBoard: "إنشاء اللوحة",
  front: "الواجهة الأمامية للمبنى تواجه",
  frontAuto: "تلقائي (الجهة الأكثر انفتاحًا، عادةً جهة الشارع)",
  frontDirs: ["الشمال", "الشمال الشرقي", "الشرق", "الجنوب الشرقي", "الجنوب", "الجنوب الغربي", "الغرب", "الشمال الغربي"],
  frontNote: "كل صور المبنى تنظر إلى واجهته الأمامية، من زاوية 45° يسارها ويمينها.",
  boardQualities: { "300": "300 نقطة/بوصة (جودة الطباعة)", "150": "150 نقطة/بوصة (مسودة سريعة، ملف أصغر)" },
  date: "التاريخ",
  paper: "الورق",
  papers: { A4: "A4 عمودي", A3: "A3 أفقي" },
  language: "لغة الكرّاسة",
  languages: { ui: "لغة البرنامج نفسها", en: "English", ar: "العربية" },
  quality: "الدقة",
  qualities: { "150": "150 نقطة/بوصة (ملف أصغر)", "300": "300 نقطة/بوصة (للطباعة؛ نحو ⁦20 MB⁩ على A3)" },
  build: "إنشاء الكرّاسة (PDF)",
  building: "إنشاء كرّاسة الموقع",
  stages: { climate: "قراءة الملف المناخي", compute: "الحساب", page: "رسم الصفحة {n} من {total}", pdf: "كتابة ملف PDF" },
  cancelled: "أُلغي.",
  saved: "حُفظ: {where}",
  notSaved: "أُنشئت الكرّاسة لكنها لم تُحفظ (أُلغيت نافذة الحفظ).",
  failed: "تعذّر إنشاء الكرّاسة: {why}",
  workerFailed: "تعذّر تشغيل العملية الخلفية للكرّاسة، فلم يُحسب شيء. أعد تشغيل نور وحاول مرة أخرى.",
  noClimate: "لا يتوفر ملف مناخي لهذا الموقع.",
  climateUsed: "الملف المناخي: {label}",
  contents: "الصفحات (قد تأخذ الإرشادات أكثر من صفحة)",
  summary: "أرقام رئيسية",
  noModelNeeded: "تعمل من الملف المناخي للمشروع وحده؛ لا حاجة إلى نموذج.",
  pageOf: "صفحة {n} من {total}",
  coverSub: "تحليل المناخ والموقع",
  location: "الموقع",
  city: "المدينة",
  lat: "خط العرض",
  lon: "خط الطول",
  elevation: "الارتفاع",
  timeZone: "المنطقة الزمنية",
  climateFile: "الملف المناخي",
  sunPath: "مسار الشمس (إسقاط مجسامي، الشمال الحقيقي إلى الأعلى)",
  sunPathNote: "الخطوط: الشمس في اليوم 21 من كل شهر؛ النقاط: الساعات الكاملة بالتوقيت المحلي القياسي ({utc}). حلقات الارتفاع كل 10°؛ السمت باتجاه عقارب الساعة من الشمال الحقيقي. موقع الشمس بمعادلات NOAA (ميوس).",
  keyDays: "أوقات الشمس",
  sunrise: "الشروق",
  noon: "الظهر الشمسي",
  sunset: "الغروب",
  noonAlt: "ارتفاع الظهر",
  day21: "21 {m}",
  tempTitle: "الحرارة والرطوبة وموجات الحر",
  tempChart: "درجة الحرارة الجافة حسب الشهر (°م)",
  rhChart: "الرطوبة النسبية حسب الشهر (%)",
  legMeanMax: "متوسط العظمى اليومية",
  legMeanMin: "متوسط الصغرى اليومية",
  legMax: "أعلى ساعة",
  legMin: "أدنى ساعة",
  legMean: "المتوسط الشهري",
  legRhMax: "متوسط الرطوبة العظمى اليومية",
  legRhMin: "متوسط الرطوبة الصغرى اليومية",
  heatTitle: "القيم الشهرية وساعات الحر",
  colMonth: "الشهر",
  colMaxMean: "متوسط العظمى °م",
  colMinMean: "متوسط الصغرى °م",
  colHottest: "الأعلى °م",
  colRh: "متوسط الرطوبة %",
  colRain: "المطر مم",
  colH40: "ساعات ≥ 40 °م",
  colH45: "ساعات ≥ 45 °م",
  colH50: "ساعات ≥ 50 °م",
  year: "السنة",
  hottestHour: "أحرّ ساعة في السنة النموذجية: {t} °م في {date}، {time}",
  coldestHour: "أبرد ساعة في السنة النموذجية: {t} °م في {date}، {time}",
  pctTitle: "نسب مئوية على نمط أيام التصميم (لهذا الملف)",
  cool04: "تُتجاوز في 0.4 % من السنة (نحو 35 ساعة)",
  cool1: "تُتجاوز في 1 % (نحو 88 ساعة)",
  cool2: "تُتجاوز في 2 % (نحو 175 ساعة)",
  heat996: "0.4 % فقط من الساعات أبرد (99.6 %)",
  heat99: "1 % فقط من الساعات أبرد (99 %)",
  pctNote: "التعريف كما في دليل ASHRAE – الأساسيات (2021) الفصل 14: درجة الحرارة الجافة التي تتجاوزها (للتبريد) أو لا تبلغها (للتدفئة) تلك النسبة من ساعات السنة البالغة 8760. تستخرج ASHRAE قيمها التصميمية من سجلات ساعية لسنوات كثيرة؛ أما هذه فمن السنة النموذجية الواحدة في هذا الملف، فليست قيم ASHRAE التصميمية.",
  typicalNote: "تُبنى السنة النموذجية (ISO 15927-4) من أشهر نموذجية، فهي لا تمثل القيم المتطرفة النادرة تمثيلاً كافيًا: أحرّ ساعة هنا ليست رقمًا قياسيًا. استعمل السجلات المقيسة لأحمال التصميم القصوى.",
  windTitle: "الرياح في الفصول",
  shamal: "قطاعات الشمال (غ ش غ – ش غ – ش ش غ، بإطار)",
  shamalLine: "من قطاعات رياح الشمال: {p} من الساعات، بمتوسط {v} م/ث",
  prevailingLine: "السائدة: {dir} ({p} من الساعات)",
  meanLine: "متوسط السرعة {v} م/ث · سكون {c}",
  windNote: "تشير الأعمدة إلى الجهة التي تهب منها الرياح. فئات السرعة كما في وردة الرياح في البرنامج؛ السكون دون 0.5 م/ث. رياح الشمال: الرياح الشمالية الغربية الدائمة صيفًا فوق العراق (Yu وNotaro وKalashnikova وGaray 2016)؛ ونطاق غ ش غ – ش ش غ اختيار من نور لإبرازها. رياح ERA5 متوسط لمساحة نحو 30 كم على ارتفاع 10 م فوق أرض مكشوفة: الشوارع والأفنية أهدأ.",
  radTitle: "الإشعاع الشمسي على الجدران والسقف",
  radChart: "الإشعاع الشهري على سطوح مكشوفة (كيلوواط ساعة/م²)",
  radUnit: "كيلوواط ساعة/م²",
  facades: { N: "الجدار الشمالي", E: "الجدار الشرقي", S: "الجدار الجنوبي", W: "الجدار الغربي", H: "السقف (أفقي)" },
  radNote: "سماء تراكمية لكل شهر من الإشعاع المباشر والمنتشر الساعي في الملف: نموذج Perez لكل الأحوال الجوية (Perez وSeals وMichalsky 1993) على 145 رقعة من رقع Tregenza، وتوزَّع الشمس المباشرة على أقرب أربع رقع كما في gendaymtx من Radiance؛ انعكاسية الأرض 0.2. السطوح تواجه الشمال والشرق والجنوب والغرب الحقيقية ولا شيء حولها: الشوارع والجيران الحقيقيون يخفّضون هذه القيم.",
  annual: "السنة",
  psyTitle: "المخطط السايكرومتري واستراتيجيات جيفوني",
  psyShare: "نسبة ساعات السنة التي تجعلها كل استراتيجية مريحة (الساعات خارج منطقة الراحة الواقعة في منطقة الاستراتيجية)",
  psyNote: "مخطط جيفوني (1992) للبلدان النامية الحارة، كما في لوحة المناخ في البرنامج؛ المناطق متداخلة فلا تُجمع النسب. رُسمت كل ساعات السنة.",
  comfortLine: "مريحة دون أي استراتيجية: {p} من الساعات",
  outsideLine: "خارج كل المناطق: {h} باردة جدًا، {c} حارة أو رطبة جدًا",
  mahTitle: "جداول ماهوني",
  mahT1: "المناخ حسب الشهر",
  amt: "المتوسط السنوي لدرجة الحرارة (AMT)",
  amr: "المدى السنوي المتوسط (AMR)",
  meanRange: "المدى المتوسط ك",
  rhAvg: "متوسط الرطوبة %",
  rhMaxRow: "متوسط الرطوبة العظمى %",
  rhMinRow: "متوسط الرطوبة الصغرى %",
  hg: "مجموعة الرطوبة",
  dayLimits: "راحة النهار °م",
  nightLimits: "راحة الليل °م",
  dayStress: "إجهاد النهار",
  nightStress: "إجهاد الليل",
  stressH: "ح",
  stressC: "ب",
  stressO: "–",
  indicators: "المؤشرات",
  total: "المجموع",
  indicatorNames: {
    H1: "H1 حركة الهواء ضرورية",
    H2: "H2 حركة الهواء مرغوبة",
    H3: "H3 الحماية من المطر ضرورية",
    A1: "A1 الخزن الحراري ضروري",
    A2: "A2 النوم في الخارج مرغوب",
    A3: "A3 الحماية من البرد",
  },
  recsTitle: "جدول التوصيات (الجدول 5)",
  recGroups: { layout: "التخطيط", spacing: "التباعد", air: "حركة الهواء", openings: "الفتحات", walls: "الجدران", roofs: "السقوف", sleeping: "النوم في الخارج", rain: "الحماية من المطر" },
  recs: {
    1: "توجيه المباني على محور شرق–غرب (الواجهات الطويلة نحو الشمال والجنوب) لتقليل التعرض للشمس",
    2: "تخطيط متضام حول أفنية",
    3: "تباعد مفتوح لنفاذ النسيم",
    4: "كما في 3، مع الحماية من الرياح الحارة والباردة",
    5: "تخطيط متضام للمجمعات السكنية",
    6: "غرف في صف واحد، مع توفير دائم لحركة الهواء",
    7: "غرف في صفين، مع توفير مؤقت لحركة الهواء",
    8: "لا حاجة إلى حركة الهواء",
    9: "فتحات كبيرة، 40–80 % من الجدارين الشمالي والجنوبي",
    10: "فتحات صغيرة جدًا، 10–20 %",
    11: "فتحات متوسطة، 20–40 %",
    12: "جدران خفيفة، تأخر زمني قصير",
    13: "جدران خارجية وداخلية ثقيلة",
    14: "سقوف خفيفة معزولة",
    15: "سقوف ثقيلة، تأخر زمني أكثر من 8 ساعات",
    16: "يلزم مكان للنوم في الخارج",
    17: "تلزم الحماية من الأمطار الغزيرة",
  },
  noRec: "غير مطلوبة",
  mahNote: "الأمم المتحدة (1971) Climate and House Design، ST/SOA/93، الجداول 1–5؛ Koenigsberger وآخرون (1973). المدخلات من هذا الملف: متوسط درجة الحرارة والرطوبة العظمى والصغرى اليومية (قراءتا الصباح وبعد الظهر في الجداول)، والمطر الشهري. ح = حار، ب = بارد، – = مريح. مجموعات الرطوبة: 1 أقل من 30 %، 2 من 30 إلى 50 %، 3 من 50 إلى 70 %، 4 أكثر من 70 % متوسط رطوبة.",
  guideTitle: "إرشادات تصميمية لهذا الموقع",
  guideIntro: "لا يظهر الإرشاد إلا لأن أرقام هذا الموقع تؤيده؛ وتُذكر معه الأرقام والقاعدة التي يستند إليها.",
  because: "من هذا الموقع:",
  rule: "القاعدة:",
  mahoneyRec: "توصية ماهوني {n}",
  guides: {
    orientation: {
      title: "الواجهات الطويلة نحو الشمال والجنوب",
      text: "في الصيف يتلقى الجداران الغربي والشرقي المكشوفان {sW} و{sE} كيلوواط ساعة/م²، والجنوبي {sS} فقط؛ وفي الشتاء يتلقى الجنوبي أكثرها ({wS}). اجعل الواجهات الطويلة ومعظم الزجاج نحو الشمال والجنوب، والجدارين الشرقي والغربي قصيرين ومصمتين في معظمهما.",
    },
    courtyard: {
      title: "تخطيط متضام حول فناء",
      text: "يلزم الخزن الحراري في {A1} أشهر والحماية من البرد في {A3} فقط: اجمع الغرف متضامّة حول الأفنية.",
    },
    southOverhang: {
      title: "مظلة أفقية فوق النوافذ الجنوبية",
      text: "في الساعات شديدة الحرارة ({months}) تكون الشمس أمام الجدار الجنوبي {hours} ساعة. مظلة تبرز {ratio} × ارتفاع النافذة ({depth} م لنافذة ارتفاعها {h} م، بعرض النافذة مع زعانف جانبية) تحجبها في كل تلك الساعات؛ وتسمح ظهر 21 كانون الأول (ارتفاع الشمس {decAlt}°) بوصول الشمس إلى {sunlit} % من النافذة.",
    },
    ewScreens: {
      title: "ستائر رأسية لا مظلات أفقية في الشرق والغرب",
      text: "في فترة التظليل ({months}) تكون شمس الشرق والغرب منخفضة (زاوية الظل الرأسية حتى {vsaE}° و{vsaW}°): فالمظلة الأفقية يجب أن تبرز {rE} × و{rW} × ارتفاع النافذة. استعمل شرائح رأسية متحركة أو مائلة، أو مشربية، أو مصاريع، واجعل هذه النوافذ صغيرة.",
    },
    mass: {
      title: "جدران وسقف ثقيلة",
      text: "الفرق بين النهار والليل {range} ك في المتوسط في {A1} أشهر، فالخزن الحراري مجدٍ (الجدران: {wallRecText}؛ السقف: {roofRecText}). والكتلة وحدها تجعل {massPct} % من ساعات السنة مريحة.",
    },
    nightVent: {
      title: "تهوية ليلية لمبنى ثقيل",
      text: "ظلّل وأغلق نهارًا، وافتح ليلاً لطرد الحرارة المخزونة: فتصبح {hours} ساعة ({pct} % من السنة) مريحة. وفي {nHot} أشهر ({hot}) يتجاوز متوسط العظمى اليومية حد جيفوني (نحو 36 °م) فيلزم تبريد آخر معها.",
    },
    evap: {
      title: "التبريد التبخيري",
      text: "الهواء جاف بما يكفي ليبرّده الماء في {hours} ساعة ({pct} % من السنة): نوافير، ستائر مبللة، مبردات تبخيرية. وفوق 44 °م ({over44} ساعة هنا) يخرج عن حد جيفوني.",
    },
    windCatcher: {
      title: "ملقف (بادكير) نحو {dir}",
      text: "تهب رياح الصيف أكثر ما تهب من {dir} ({dirPct} % من الساعات، و{shamal} % من قطاعات رياح الشمال)، بمتوسط {speed} م/ث. افتح ملقفًا نحو {dir}، ويحسن فوق ماء، لينزلها إلى الغرف.",
    },
    outdoorSleep: {
      title: "مكان للنوم في الخارج",
      text: "الليالي حارة، أو معتدلة بعد نهار حار، مع هواء جاف في {A2} أشهر ({months}): وفّر سطحًا أو فناء للنوم في الخارج.",
    },
    openings: {
      title: "مساحة النوافذ",
      text: "مع A1 = {A1} وA3 = {A3} أشهر، يعطي ماهوني التوصية {rec}: {recText}.",
    },
    airMovement: {
      title: "حركة الهواء",
      text: "H1 = {H1} وH2 = {H2} أشهر: {recText}.",
    },
    winterSun: {
      title: "أدخل شمس الشتاء",
      text: "النهار دون الراحة في {A3} أشهر ({months})؛ ويغطي التسخين الشمسي السلبي {solarPct} % من ساعات السنة. في الشتاء يتلقى الجدار الجنوبي {wS} كيلوواط ساعة/م²، والشمالي {wN}.",
    },
  },
  extras: {
    orientationMahoney: "وجداول ماهوني توافق ذلك (A1 = {A1}، A3 = {A3} أشهر).",
    overhangTrade: "أما تظليل 90 % من تلك الساعات فيكفيه {ratio90} × ({depth90} م)، ويُدخل {sunlit90} % ظهر الشتاء.",
    winterSunOk: "والمظلة الجنوبية ({ratio} ×) تسمح مع ذلك بوصول الشمس إلى {sunlit} % من النافذة الجنوبية ظهر 21 كانون الأول.",
    winterSunLow: "لكن المظلة الجنوبية الثابتة ({ratio} ×) لا تسمح بوصولها إلا إلى {sunlit} % من النافذة ظهر 21 كانون الأول: استعمل بدلها ظلة متحركة أو موسمية (مظلة قماشية، شرائح، أشجار متساقطة الأوراق).",
    winterSunNoShade: "لا تستدعي الساعات شديدة الحرارة هنا مظلة جنوبية، فيستطيع الزجاج الجنوبي أن يأخذ شمس الشتاء.",
  },
  altTitles: { massLightRoof: "جدران ثقيلة وسقف خفيف معزول" },
  creditsTitle: "مصادر البيانات وطرق الحساب",
  dataTitle: "البيانات",
  methodsTitle: "طرق الحساب",
  rasterNote: "صفحات هذه الكرّاسة صور: لا يمكن البحث في نصها ولا تحديده ولا نسخه. ويمكن إعادة حساب كل رقم فيها في نور من الملف المناخي المذكور أعلاه.",
  methods: [
    "الحرارة والرطوبة: متوسطات شهرية للقيم الساعية الأربع والعشرين في كل يوم (العظمى والصغرى اليومية، ثم متوسطها على الشهر). ساعات الحر تعدّ السجلات الساعية عند 40 و45 و50 °م أو فوقها.",
    "مسار الشمس: معادلات NOAA لموقع الشمس (عن ميوس، Astronomical Algorithms)، مع الانكسار الجوي، بالتوقيت المحلي القياسي.",
    "الرياح: 16 قطاعًا يتوسطها الشمال، والسكون دون 0.5 م/ث، والفصول كانون الأول–شباط وآذار–أيار وحزيران–آب وأيلول–تشرين الثاني.",
    "الإشعاع: سماء Perez لكل الأحوال الجوية (Perez وSeals وMichalsky 1993) لكل ساعة على 145 رقعة من رقع Tregenza، مجموعة لكل شهر (السماء التراكمية نفسها في دراسة الإشعاع في البرنامج، وقد طوبقت مع gendaymtx من Radiance بفرق نحو 1 % لكل رقعة)؛ سطوح رأسية وأفقية مكشوفة؛ انعكاسية الأرض 0.2.",
    "السايكرومتري: دليل ASHRAE – الأساسيات (2017) الفصل 1 عند متوسط الضغط الجوي في الملف؛ ومناطق جيفوني (1992) للبلدان النامية الحارة.",
    "جداول ماهوني: الأمم المتحدة (1971) ST/SOA/93، الجداول 1–5، وKoenigsberger وآخرون (1973). متوسط الرطوبة هو متوسط الرطوبة العظمى والصغرى اليومية؛ يتطلب H1 مدى متوسطًا أقل من 10 ك، وA2 (الحالة الثانية) أكثر من 10 ك؛ وتترك الجداول المدى 10 ك بالضبط غير محدد للمؤشر A1، فيُعدّ هنا 10 ك أو أكثر كما في نسخة جامعة ويسكونسن-ميلووكي من الجداول.",
    "المظلات: طريقة زوايا الظل (Olgyay وOlgyay 1957) على الفترة شديدة الحرارة ساعةً بساعة: كل ساعة في الملف فوق حد راحة النهار عند ماهوني لشهرها والشمس فوق الأفق، بعينات كل 15 دقيقة، والشمس في حدود 45° من عمود الجدار. الحد وزاوية 45° اختيار من نور.",
  ],
  thresholdsTitle: "حدود اختارها نور",
  thresholds: "تُكتب استراتيجية جيفوني إذا غطت {strategy} % على الأقل من ساعات السنة؛ والملقف إذا كان للاتجاه السائد صيفًا {wind} % على الأقل من الساعات؛ وتُعدّ المظلات الشرقية والغربية غير عملية فوق {ratio} × ارتفاع النافذة؛ ونافذة المثال ارتفاعها {h} م. هذه الحدود اختيار من نور، وليست جزءًا من الطرق المذكورة.",
  refsTitle: "القواعد المذكورة في الإرشادات",
  futureNote: "تستعمل هذه الكرّاسة ملف الطقس المستقبلي للمشروع.",
  compass: ["الشمال", "الشمال-الشمال الشرقي", "الشمال الشرقي", "الشرق-الشمال الشرقي", "الشرق", "الشرق-الجنوب الشرقي", "الجنوب الشرقي", "الجنوب-الجنوب الشرقي", "الجنوب", "الجنوب-الجنوب الغربي", "الجنوب الغربي", "الغرب-الجنوب الغربي", "الغرب", "الغرب-الشمال الغربي", "الشمال الغربي", "الشمال-الشمال الغربي"],
  listSep: "، ",
};

export const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`));
