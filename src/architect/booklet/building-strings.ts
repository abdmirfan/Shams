/**
 * Strings of the booklet's building pages (building study, its pictures and explanations), English
 * and Arabic. {x} marks a value filled in by fill(). Every explanation sentence states only what
 * the study's numbers show; building-text.ts decides which sentences apply.
 */
import type { GroupKey } from "./building";

export interface BuildingStrings {
  // panel
  includeModel: string;
  includeModelNote: string;
  noModel: string;
  stages: { grid: string; sun: string; radiation: string; sky: string; images: string; energy: string };
  skipped: { noGeometry: string; noRender: string };
  contentsBuilding: string[];
  contentsClimate: string;
  // cover
  coverTitle: string;
  coverSub: string;
  coverCaption: string;
  findingsTitle: string;
  findings: {
    hotWall: string;
    roof: string;
    winterWall: string;
    groundShade: string;
    groundSky: string;
  };
  studyLine: string;
  // names
  groups: Record<GroupKey, string>;
  /** "the west-facing walls" in a sentence. */
  walls: Record<GroupKey, string>;
  // pictures
  viewSW: string;
  viewNE: string;
  legendSun: string;
  legendSunZero: string;
  /** Under the legend when neighbouring buildings are drawn see-through. */
  ghostNote: string;
  /** Under the wind page's note when the roses carry the building. */
  windRosePlan: string;
  legendRad: string;
  legendSvf: string;
  // tables
  colPart: string;
  colArea: string;
  colJun: string;
  colDec: string;
  colSummer: string;
  colWinter: string;
  colSummerTotal: string;
  colMean: string;
  colMin: string;
  // sun page
  sunTitle: string;
  sunP: { jun: string; dec: string; decNoSun: string; groundJun: string; groundDec: string };
  // radiation page
  radTitle: string;
  summer: string;
  winter: string;
  radP: { summer: string; winter: string; winterMore: string; total: string; roof: string };
  // sky page
  skyTitle: string;
  skyCaption: string;
  skyP: { walls: string; ground: string; low: string; meaning: string };
  // notes on the climate pages
  forBuilding: string;
  climateTitle: string;
  climateIntro: string;
  notes: { temp: string; wind: string; windNone: string; rad: string };
  radCompareTitle: string;
  colOpen: string;
  colYours: string;
  colShare: string;
  // guidelines
  inYourBuilding: string;
  guideNotes: { orientation: string; southOverhang: string; ewScreens: string; winterSun: string; windCatcher: string; windCatcherOpen: string };
  // methods
  methodsTitle: string;
  methods: string[];
  methodsThresholds: string;
}

export const EN: BuildingStrings = {
  includeModel: "Analyse the model in the booklet",
  includeModelNote: "Runs sun hours, solar radiation and sky view on the model on screen and puts the pictures and their meaning in the booklet. Takes longer on large models.",
  noModel: "No model is open: the booklet will hold the site's climate pages only.",
  stages: { grid: "Building study: analysis grid", sun: "Building study: sun hours", radiation: "Building study: solar radiation", sky: "Building study: sky view", images: "Building study: pictures {n} of {total}", energy: "Building study: energy" },
  skipped: { noGeometry: "The model has no surfaces to analyse: the booklet holds the site's climate pages only.", noRender: "The pictures could not be drawn here: the building pages show the numbers without pictures." },
  contentsBuilding: ["Your building and key findings", "Sun on your building", "Solar radiation on your building", "Sky view of your building"],
  contentsClimate: "The site's climate (with what it means for your building)",
  coverTitle: "How the climate meets your building",
  coverSub: "{city} · climate file {label}",
  coverCaption: "Your model with the sun path, seen from the south-west",
  findingsTitle: "Key findings for this building",
  findings: {
    hotWall: "In summer (June–August) {walls} receive the most sun of all walls: {v} kWh/m², {k} × {lowWalls} ({w} kWh/m²). Shade them first.",
    roof: "The roof receives {v} kWh/m² in summer, {k} × the most exposed walls: it is the surface most exposed to the summer sun.",
    winterWall: "In winter (December–February) {walls} receive the most sun: {v} kWh/m², with {h} h of direct sun on 21 December.",
    groundShade: "On 21 June {p} of the ground around the building gets less than {x} h of direct sun.",
    groundSky: "At 1.1 m above the ground around the building, the sky view factor averages {svf} (1 = open sky).",
  },
  studyLine: "Every picture and number of these pages comes from Noor's Sun Hours, Radiation and Sky view engines run on this model: {cells} analysis points, cells of {cell} m.",
  groups: { N: "North", NE: "North-east", E: "East", SE: "South-east", S: "South", SW: "South-west", W: "West", NW: "North-west", roof: "Roof", down: "Undersides", ground: "Ground around" },
  walls: {
    N: "the north-facing walls", NE: "the north-east-facing walls", E: "the east-facing walls", SE: "the south-east-facing walls",
    S: "the south-facing walls", SW: "the south-west-facing walls", W: "the west-facing walls", NW: "the north-west-facing walls",
    roof: "the roof", down: "the undersides", ground: "the ground around the building",
  },
  viewSW: "from the south-west",
  viewNE: "from the north-east",
  legendSun: "Direct sun hours",
  legendSunZero: "0 h",
  ghostNote: "Neighbouring buildings are drawn see-through. Their shadows are in the results.",
  windRosePlan: "Your building sits in the middle of each rose, seen from above with north up (not to the roses' scale): each bar points at the side of the building the wind comes from.",
  legendRad: "kWh/m²",
  legendSvf: "Sky view factor",
  colPart: "Part",
  colArea: "Area (m²)",
  colJun: "21 Jun (h)",
  colDec: "21 Dec (h)",
  colSummer: "Summer (kWh/m²)",
  colWinter: "Winter (kWh/m²)",
  colSummerTotal: "Summer total (MWh)",
  colMean: "Mean",
  colMin: "Lowest",
  sunTitle: "Sun on your building",
  sunP: {
    jun: "On 21 June the roof gets {roof} h of direct sun on average. Of the walls, {topWalls} get the most ({top} h) and {lowWalls} the least ({low} h).",
    dec: "On 21 December the roof gets {roof} h. Of the walls, {topWalls} get the most ({top} h) and {lowWalls} the least ({low} h).",
    decNoSun: "{walls} get no direct sun at all on 21 December.",
    groundJun: "On 21 June {p} of the ground around the building gets less than {x} h of direct sun: these are the places shaded through the hot day.",
    groundDec: "On 21 December {p} of the ground around the building gets at least {x} h of direct sun: these are the places with winter sun.",
  },
  radTitle: "Solar radiation on your building",
  summer: "Summer (June–August)",
  winter: "Winter (December–February)",
  radP: {
    summer: "From June to August {topWalls} receive the most sun per square metre ({top} kWh/m²) and {lowWalls} the least ({low} kWh/m²).",
    winter: "From December to February {topWalls} receive the most ({top} kWh/m²) and {lowWalls} the least ({low} kWh/m²).",
    winterMore: "{walls} receive more sun in winter than in summer, because the summer sun stands high above them: windows there let winter sun in and are easy to shade in summer.",
    total: "Counting each direction's wall area, {walls} collect the most solar energy in summer: {mwh} MWh on {area} m² of wall.",
    roof: "The roof receives {v} kWh/m² in summer, more than any wall.",
  },
  skyTitle: "Sky view of your building",
  skyCaption: "Sky view factor: the share of the sky dome a surface sees (1 = open sky). Ground values at 1.1 m above the ground.",
  skyP: {
    walls: "The walls see {walls} of the sky on average (a lone wall in the open sees 0.5) and the roof {roof}.",
    ground: "At 1.1 m above the ground around the building the sky view factor averages {mean}; the lowest is {min}.",
    low: "{p} of the ground around the building sees less than half of the sky: courtyards, gaps and the foot of walls.",
    meaning: "A surface that sees less sky is shaded for longer by day, and also loses its heat to the cold night sky more slowly.",
  },
  forBuilding: "What this means for your building",
  climateTitle: "The site's climate",
  climateIntro: "The pages that follow describe the climate of the site; each ends with what it means for this building.",
  notes: {
    temp: "During these hot months {walls} ({v} kWh/m² from June to August) and the roof ({r} kWh/m²) take the most sun of this building: shading and insulation there reduce the heat that enters.",
    wind: "In summer the wind comes most often from the {dir} ({pct} of hours). This building has {area} m² of walls facing within 45° of it: openings there take in the prevailing wind, and openings in the walls facing away ({opp} m²) let it out.",
    windNone: "In summer the wind comes most often from the {dir} ({pct} of hours). This building has no walls facing within 45° of it.",
    rad: "The table compares the open walls of this page with this building's walls, which its own form and the surroundings in the model partly shade.",
  },
  radCompareTitle: "Your building's walls in summer",
  colOpen: "Open wall",
  colYours: "Your building",
  colShare: "Share",
  inYourBuilding: "In your building:",
  guideNotes: {
    orientation: "{ns} of the wall area faces north or south and {ew} faces east or west. The east and west walls receive {ewv} kWh/m² in summer, the south walls {sv}.",
    southOverhang: "the south-facing walls receive {summer} kWh/m² in summer and {winter} kWh/m² in winter, on {area} m² of wall.",
    ewScreens: "the east- and west-facing walls ({area} m²) receive {v} kWh/m² in summer, with {h} h of direct sun on 21 June.",
    winterSun: "the south-facing walls get {h} h of direct sun on 21 December on average.",
    windCatcher: "the roof's sky view factor is {svf} (1 = fully open): parapets and neighbouring buildings close part of it, so the wind catcher's mouth should rise above them to catch the {dir} wind.",
    windCatcherOpen: "the roof is open to the sky (sky view factor {svf}), so a wind catcher there catches the {dir} wind without rising high.",
  },
  methodsTitle: "Building study",
  methods: [
    "Building study: Noor's own engines on the model, one grid for every map: analysis surfaces and the ground outside the buildings (on top of the model's own ground slab when it has one), cells of {cell} m (the tools' automatic size). Every mesh blocks the sun and sky except glass marked as letting sunlight through; trees in the scene count through their crowns.",
    "Sun hours (Sun Hours tool): direct sun on 21 June and 21 December, 4 samples per hour, NOAA sun positions.",
    "Radiation (Radiation tool): total radiation for 1 June – 31 August and 1 December – 28 February, Perez all-weather sky on 145 Tregenza patches from the climate file, ground reflectance 0.2; a cell's value is the larger of its two faces.",
    "Sky view (Sky view tool): sky view factor, 2048 rays per cell, cosine-weighted for surfaces; ground points 1.1 m above the ground; tree crowns in leaf.",
    "Façade directions: a cell faces the side of its face that sees more sky and ground (so a reversed face counts on its outer side). Faces within 60° of vertical up are roof, within 60° of vertical down are undersides, the rest are walls in eight 45° sectors of true north. Values per direction are area-weighted means.",
    "Pictures: Noor's 3D export renderer, parallel views from the south-west and the north-east at 30° above the horizon; one colour scale for both days and one for both seasons.",
  ],
  methodsThresholds: "Noor's own thresholds in the building pages: a wall direction is described when it holds at least {share} of the wall area; the ground counts as shaded on 21 June below {shade} h of direct sun and as having winter sun on 21 December from {winter} h; \"less than half the sky\" is a sky view factor below {svf}; the roof counts as open to the wind from a sky view factor of {roof}; walls facing the wind are those within 45° of its direction.",
};

export const AR: BuildingStrings = {
  includeModel: "حلّل النموذج في الكرّاسة",
  includeModelNote: "يحسب ساعات الشمس والإشعاع الشمسي ونسبة رؤية السماء على النموذج المعروض، ويضع الصور ومعناها في الكرّاسة. يستغرق وقتًا أطول مع النماذج الكبيرة.",
  noModel: "لا يوجد نموذج مفتوح: ستضم الكرّاسة صفحات مناخ الموقع فقط.",
  stages: { grid: "دراسة المبنى: شبكة التحليل", sun: "دراسة المبنى: ساعات الشمس", radiation: "دراسة المبنى: الإشعاع الشمسي", sky: "دراسة المبنى: رؤية السماء", images: "دراسة المبنى: الصورة {n} من {total}", energy: "دراسة المبنى: الطاقة" },
  skipped: { noGeometry: "ليس في النموذج سطوح للتحليل: تضم الكرّاسة صفحات مناخ الموقع فقط.", noRender: "تعذّر رسم الصور هنا: تعرض صفحات المبنى الأرقام بلا صور." },
  contentsBuilding: ["مبناك وأهم النتائج", "الشمس على مبناك", "الإشعاع الشمسي على مبناك", "رؤية السماء في مبناك"],
  contentsClimate: "مناخ الموقع (مع ما يعنيه لمبناك)",
  coverTitle: "كيف يلاقي المناخ مبناك",
  coverSub: "{city} · ملف المناخ {label}",
  coverCaption: "نموذجك مع مسار الشمس، منظورًا من الجنوب الغربي",
  findingsTitle: "أهم النتائج لهذا المبنى",
  findings: {
    hotWall: "في الصيف (حزيران–آب) تتلقى {walls} أكبر قدر من الشمس بين الجدران: {v} كيلوواط ساعة/م²، أي {k} × {lowWalls} ({w} كيلوواط ساعة/م²). ظلّلها أولًا.",
    roof: "يتلقى السقف {v} كيلوواط ساعة/م² في الصيف، أي {k} × أكثر الجدران تعرضًا: فهو أكثر السطوح تعرضًا لشمس الصيف.",
    winterWall: "في الشتاء (كانون الأول–شباط) تتلقى {walls} أكبر قدر من الشمس: {v} كيلوواط ساعة/م²، مع {h} ساعة من الشمس المباشرة في 21 كانون الأول.",
    groundShade: "في 21 حزيران يحصل {p} من الأرض المحيطة بالمبنى على أقل من {x} ساعة من الشمس المباشرة.",
    groundSky: "على ارتفاع 1.1 م فوق الأرض المحيطة بالمبنى يبلغ متوسط نسبة رؤية السماء {svf} (1 = سماء مكشوفة).",
  },
  studyLine: "كل صورة ورقم في هذه الصفحات من محركات نور لساعات الشمس والإشعاع ورؤية السماء على هذا النموذج: {cells} نقطة تحليل، بخلايا {cell} م.",
  groups: { N: "الشمال", NE: "الشمال الشرقي", E: "الشرق", SE: "الجنوب الشرقي", S: "الجنوب", SW: "الجنوب الغربي", W: "الغرب", NW: "الشمال الغربي", roof: "السقف", down: "السطوح السفلية", ground: "الأرض المحيطة" },
  walls: {
    N: "الجدران المواجهة للشمال", NE: "الجدران المواجهة للشمال الشرقي", E: "الجدران المواجهة للشرق", SE: "الجدران المواجهة للجنوب الشرقي",
    S: "الجدران المواجهة للجنوب", SW: "الجدران المواجهة للجنوب الغربي", W: "الجدران المواجهة للغرب", NW: "الجدران المواجهة للشمال الغربي",
    roof: "السقف", down: "السطوح السفلية", ground: "الأرض المحيطة بالمبنى",
  },
  viewSW: "من الجنوب الغربي",
  viewNE: "من الشمال الشرقي",
  legendSun: "ساعات الشمس المباشرة",
  legendSunZero: "0 ساعة",
  ghostNote: "المباني المجاورة مرسومة شفّافة، وظلالها محسوبة في النتائج.",
  windRosePlan: "مبناك في وسط كل وردة، منظورًا إليه من الأعلى والشمال إلى الأعلى (ليس بمقياس الوردة): كل عمود يشير إلى جهة المبنى التي تأتي منها الرياح.",
  legendRad: "كيلوواط ساعة/م²",
  legendSvf: "نسبة رؤية السماء",
  colPart: "الجزء",
  colArea: "المساحة (م²)",
  colJun: "21 حزيران (ساعة)",
  colDec: "21 كانون الأول (ساعة)",
  colSummer: "الصيف (كيلوواط ساعة/م²)",
  colWinter: "الشتاء (كيلوواط ساعة/م²)",
  colSummerTotal: "مجموع الصيف (ميغاواط ساعة)",
  colMean: "المتوسط",
  colMin: "الأدنى",
  sunTitle: "الشمس على مبناك",
  sunP: {
    jun: "في 21 حزيران يحصل السقف على {roof} ساعة من الشمس المباشرة في المتوسط. ومن الجدران تحصل {topWalls} على أكثرها ({top} ساعة) و{lowWalls} على أقلها ({low} ساعة).",
    dec: "في 21 كانون الأول يحصل السقف على {roof} ساعة. ومن الجدران تحصل {topWalls} على أكثرها ({top} ساعة) و{lowWalls} على أقلها ({low} ساعة).",
    decNoSun: "لا تصل الشمس المباشرة إطلاقًا إلى {walls} في 21 كانون الأول.",
    groundJun: "في 21 حزيران يحصل {p} من الأرض المحيطة بالمبنى على أقل من {x} ساعة من الشمس المباشرة: هذه هي الأماكن المظللة طوال النهار الحار.",
    groundDec: "في 21 كانون الأول يحصل {p} من الأرض المحيطة بالمبنى على {x} ساعة على الأقل من الشمس المباشرة: هذه هي الأماكن المشمسة شتاءً.",
  },
  radTitle: "الإشعاع الشمسي على مبناك",
  summer: "الصيف (حزيران–آب)",
  winter: "الشتاء (كانون الأول–شباط)",
  radP: {
    summer: "من حزيران إلى آب تتلقى {topWalls} أكبر قدر من الشمس لكل متر مربع ({top} كيلوواط ساعة/م²) و{lowWalls} أقل قدر ({low} كيلوواط ساعة/م²).",
    winter: "من كانون الأول إلى شباط تتلقى {topWalls} أكبر قدر ({top} كيلوواط ساعة/م²) و{lowWalls} أقل قدر ({low} كيلوواط ساعة/م²).",
    winterMore: "تتلقى {walls} شمسًا في الشتاء أكثر من الصيف، لأن شمس الصيف تكون عالية فوقها: النوافذ هناك تُدخل شمس الشتاء ويسهل تظليلها صيفًا.",
    total: "باحتساب مساحة جدران كل اتجاه، تجمع {walls} أكبر قدر من الطاقة الشمسية في الصيف: {mwh} ميغاواط ساعة على {area} م² من الجدران.",
    roof: "يتلقى السقف {v} كيلوواط ساعة/م² في الصيف، أكثر من أي جدار.",
  },
  skyTitle: "رؤية السماء في مبناك",
  skyCaption: "نسبة رؤية السماء: الجزء الذي يراه السطح من قبة السماء (1 = سماء مكشوفة). قيم الأرض على ارتفاع 1.1 م فوقها.",
  skyP: {
    walls: "ترى الجدران {walls} من السماء في المتوسط (الجدار المنفرد في العراء يرى 0.5)، ويرى السقف {roof}.",
    ground: "على ارتفاع 1.1 م فوق الأرض المحيطة بالمبنى يبلغ متوسط نسبة رؤية السماء {mean}، وأدناها {min}.",
    low: "يرى {p} من الأرض المحيطة بالمبنى أقل من نصف السماء: الأفنية والفجوات وأسفل الجدران.",
    meaning: "السطح الذي يرى سماءً أقل يبقى مظللًا مدة أطول في النهار، ويفقد حرارته إلى سماء الليل الباردة ببطء أكبر.",
  },
  forBuilding: "ما يعنيه هذا لمبناك",
  climateTitle: "مناخ الموقع",
  climateIntro: "تصف الصفحات التالية مناخ الموقع؛ وتنتهي كل منها بما يعنيه لهذا المبنى.",
  notes: {
    temp: "في هذه الأشهر الحارة تتلقى {walls} ({v} كيلوواط ساعة/م² من حزيران إلى آب) والسقف ({r} كيلوواط ساعة/م²) أكبر قدر من الشمس في هذا المبنى: التظليل والعزل هناك يقللان الحرارة الداخلة.",
    wind: "في الصيف تهب الرياح أكثر ما تهب من {dir} ({pct} من الساعات). في هذا المبنى {area} م² من الجدران تواجه هذا الاتجاه بفارق لا يزيد على 45 درجة: الفتحات فيها تستقبل الرياح السائدة، والفتحات في الجدران المقابلة لها ({opp} م²) تُخرجها.",
    windNone: "في الصيف تهب الرياح أكثر ما تهب من {dir} ({pct} من الساعات). ليس في هذا المبنى جدران تواجه هذا الاتجاه بفارق لا يزيد على 45 درجة.",
    rad: "يقارن الجدول الجدران المكشوفة في هذه الصفحة بجدران هذا المبنى، التي يظلل شكلُه وما حوله في النموذج جزءًا منها.",
  },
  radCompareTitle: "جدران مبناك في الصيف",
  colOpen: "جدار مكشوف",
  colYours: "مبناك",
  colShare: "النسبة",
  inYourBuilding: "في مبناك:",
  guideNotes: {
    orientation: "{ns} من مساحة الجدران تواجه الشمال أو الجنوب و{ew} تواجه الشرق أو الغرب. تتلقى الجدران الشرقية والغربية {ewv} كيلوواط ساعة/م² في الصيف، والجنوبية {sv}.",
    southOverhang: "تتلقى الجدران المواجهة للجنوب {summer} كيلوواط ساعة/م² في الصيف و{winter} كيلوواط ساعة/م² في الشتاء، على {area} م² من الجدران.",
    ewScreens: "تتلقى الجدران المواجهة للشرق والغرب ({area} م²) {v} كيلوواط ساعة/م² في الصيف، مع {h} ساعة من الشمس المباشرة في 21 حزيران.",
    winterSun: "تحصل الجدران المواجهة للجنوب على {h} ساعة من الشمس المباشرة في 21 كانون الأول في المتوسط.",
    windCatcher: "معامل رؤية السماء للسطح {svf} (1 = مكشوف تمامًا): تحجب الستائر والمباني المجاورة جزءًا منه، لذا ينبغي أن ترتفع فتحة الملقف فوقها لتلتقط الرياح القادمة من {dir}.",
    windCatcherOpen: "السطح مكشوف للسماء (معامل رؤية السماء {svf})، فيلتقط الملقف عليه الرياح القادمة من {dir} دون أن يرتفع كثيرًا.",
  },
  methodsTitle: "دراسة المبنى",
  methods: [
    "دراسة المبنى: محركات نور نفسها على النموذج، بشبكة واحدة لكل الخرائط: سطوح التحليل والأرض خارج المباني (فوق بلاطة الأرض في النموذج إن وُجدت)، بخلايا {cell} م (الحجم التلقائي في الأدوات). كل شبكة تحجب الشمس والسماء إلا الزجاج المعلَّم بأنه يُنفذ ضوء الشمس؛ والأشجار في المشهد تُحتسب عبر تيجانها.",
    "ساعات الشمس (أداة ساعات الشمس): الشمس المباشرة في 21 حزيران و21 كانون الأول، 4 عينات في الساعة، ومواقع الشمس من NOAA.",
    "الإشعاع (أداة الإشعاع): الإشعاع الكلي من 1 حزيران إلى 31 آب ومن 1 كانون الأول إلى 28 شباط، سماء Perez لكل الأحوال الجوية على 145 رقعة من رقع Tregenza من ملف المناخ، وانعكاسية الأرض 0.2؛ قيمة الخلية هي الأكبر بين وجهيها.",
    "رؤية السماء (أداة رؤية السماء): نسبة رؤية السماء بـ 2048 شعاعًا لكل خلية، موزونة بجيب التمام للسطوح؛ ونقاط الأرض على ارتفاع 1.1 م فوقها.",
    "اتجاهات الواجهات: تواجه الخلية جهة وجهها الذي يرى سماءً وأرضًا أكثر (فيُحتسب الوجه المقلوب على جهته الخارجية). الوجوه التي لا تبعد أكثر من 60° عن الرأسي إلى الأعلى سقف، وإلى الأسفل سطوح سفلية، والباقي جدران في ثمانية قطاعات من 45° حول الشمال الحقيقي. قيم كل اتجاه متوسطات موزونة بالمساحة.",
    "الصور: أداة التصدير ثلاثي الأبعاد في نور، مناظر متوازية من الجنوب الغربي والشمال الشرقي بزاوية 30° فوق الأفق؛ مقياس ألوان واحد لليومين وآخر للفصلين.",
  ],
  methodsThresholds: "حدود اختارها نور في صفحات المبنى: يُوصف اتجاه الجدران إذا ضمّ {share} على الأقل من مساحة الجدران؛ وتُعدّ الأرض مظللة في 21 حزيران إذا حصلت على أقل من {shade} ساعة من الشمس المباشرة، ومشمسة شتاءً في 21 كانون الأول من {winter} ساعات؛ و«أقل من نصف السماء» نسبة رؤية سماء دون {svf}؛ ويُعدّ السطح مكشوفًا للرياح من نسبة رؤية سماء {roof}؛ والجدران المواجهة للرياح هي التي يبعد اتجاهها عن اتجاه الرياح 45 درجة على الأكثر.",
};
