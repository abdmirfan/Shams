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
  stages: { grid: string; sun: string; radiation: string; sky: string; solar: string; images: string; energy: string };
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
  /** Intercardinal points as the second word of a 16-point name (Arabic "الشمال الشمالي الغربي"). */
  groupsAdj: Record<"NE" | "SE" | "SW" | "NW", string>;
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
  colMar: string;
  colDec: string;
  colSummer: string;
  colWinter: string;
  colSummerTotal: string;
  colMean: string;
  colMin: string;
  // sun page
  sunTitle: string;
  sunP: { jun: string; mar: string; dec: string; decNoSun: string; groundJun: string; groundDec: string };
  /** Map caption of 21 March. */
  equinox: string;
  // radiation page
  radTitle: string;
  summer: string;
  winter: string;
  radP: { summer: string; winter: string; winterMore: string; total: string; roof: string };
  // wind page
  windTitle: string;
  windPlanCaption: string;
  windNoPlan: string;
  windLegend: { windward: string; leeward: string; side: string; arrow: string };
  colFacing: string;
  facing: { windward: string; leeward: string; side: string };
  speedTitle: string;
  colWhere: string;
  colSummerWind: string;
  colShamalWind: string;
  rowStation: string;
  rowRoof: string;
  rowHalf: string;
  speedNote: string;
  windP: { prevailing: string; shamal: string; windward: string; noWindward: string; cross: string; speed: string; speedTall: string; dust: string; winter: string; roses: string };
  // solar page
  pvTitle: string;
  pvMapTitle: string;
  pvLegend: string;
  pvLegendZero: string;
  pvFigures: string;
  pvRows: { roof: string; usable: string; panels: string; kWp: string; annual: string; specific: string; share: string };
  pvMonthly: string;
  pvUnits: { m2: string; kWp: string; kWh: string; perKWp: string };
  pvMonthlyUnit: string;
  pvIndicative: string;
  pvP: { area: string; rest: string; rack: string; all: string; yield: string; months: string; share: string; shareOver: string; tilt: string; dust: string };
  pvNone: string;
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
  methodsWind: string;
  methodsSolar: string;
}

export const EN: BuildingStrings = {
  includeModel: "Analyse the model in the booklet",
  includeModelNote: "Runs sun hours, solar radiation, sky view and solar energy on the model on screen and puts the pictures and their meaning in the booklet. Takes longer on large models.",
  noModel: "No model is open: the booklet will hold the site's climate pages only.",
  stages: { grid: "Building study: analysis grid", sun: "Building study: sun hours", radiation: "Building study: solar radiation", sky: "Building study: sky view", solar: "Building study: solar energy", images: "Building study: pictures {n} of {total}", energy: "Building study: energy" },
  skipped: { noGeometry: "The model has no surfaces to analyse: the booklet holds the site's climate pages only.", noRender: "The pictures could not be drawn here: the building pages show the numbers without pictures." },
  contentsBuilding: ["Your building and key findings", "Sun on your building", "Solar radiation on your building", "Sky view of your building", "Wind and your building", "Solar energy on your roof"],
  contentsClimate: "The site's climate (with what it means for your building)",
  coverTitle: "How the climate meets your building",
  coverSub: "{city} · climate file {label}",
  coverCaption: "Your model with the sun path, seen from the south-west",
  findingsTitle: "Key findings for this building",
  findings: {
    hotWall: "In the hot season (May–September) {walls} receive the most sun of all walls: {v} kWh/m², {k} × {lowWalls} ({w} kWh/m²). Shade them first.",
    roof: "The roof receives {v} kWh/m² from May to September, {k} × the most exposed walls: it is the surface most exposed to the hot-season sun.",
    winterWall: "In winter (December–February) {walls} receive the most sun: {v} kWh/m², with {h} h of direct sun on 21 December.",
    groundShade: "On 21 June {p} of the ground around the building gets less than {x} h of direct sun.",
    groundSky: "At 1.1 m above the ground around the building, the sky view factor averages {svf} (1 = open sky).",
  },
  studyLine: "Every picture and number of these pages comes from Noor's Sun Hours, Radiation, Sky view and Solar energy engines run on this model: {cells} analysis points, cells of {cell} m.",
  groupsAdj: { NE: "north-east", SE: "south-east", SW: "south-west", NW: "north-west" },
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
  colMar: "21 Mar (h)",
  colDec: "21 Dec (h)",
  colSummer: "May–Sep (kWh/m²)",
  colWinter: "Dec–Feb (kWh/m²)",
  colSummerTotal: "May–Sep total (MWh)",
  colMean: "Mean",
  colMin: "Lowest",
  sunTitle: "Sun on your building",
  sunP: {
    jun: "On 21 June the roof gets {roof} h of direct sun on average. Of the walls, {topWalls} get the most ({top} h) and {lowWalls} the least ({low} h).",
    mar: "On 21 March, the equinox (21 September is almost the same), the roof gets {roof} h. Of the walls, {topWalls} get the most ({top} h) and {lowWalls} the least ({low} h): the spring and autumn sun sits between the summer and winter ones.",
    dec: "On 21 December the roof gets {roof} h. Of the walls, {topWalls} get the most ({top} h) and {lowWalls} the least ({low} h).",
    decNoSun: "{walls} get no direct sun at all on 21 December.",
    groundJun: "On 21 June {p} of the ground around the building gets less than {x} h of direct sun: these are the places shaded through the hot day.",
    groundDec: "On 21 December {p} of the ground around the building gets at least {x} h of direct sun: these are the places with winter sun.",
  },
  equinox: "21 Mar (equinox)",
  radTitle: "Solar radiation on your building",
  summer: "Hot season (May–September)",
  winter: "Winter (December–February)",
  radP: {
    summer: "From May to September, the hot season, {topWalls} receive the most sun per square metre ({top} kWh/m²) and {lowWalls} the least ({low} kWh/m²).",
    winter: "From December to February {topWalls} receive the most ({top} kWh/m²) and {lowWalls} the least ({low} kWh/m²).",
    winterMore: "{walls} receive more sun per day in winter than in the hot season, because the summer sun stands high above them: windows there let winter sun in and are easy to shade in summer.",
    total: "Counting each direction's wall area, {walls} collect the most solar energy from May to September: {mwh} MWh on {area} m² of wall.",
    roof: "The roof receives {v} kWh/m² from May to September, more than any wall.",
  },
  windTitle: "Wind and your building",
  windPlanCaption: "Your building from above, north up, with the prevailing summer wind",
  windNoPlan: "Plan of the analysed walls, north up",
  windLegend: { windward: "Faces the wind (within 45°)", leeward: "Faces away from the wind", side: "Along the wind", arrow: "Prevailing summer wind" },
  colFacing: "To the summer wind",
  facing: { windward: "Faces it", leeward: "Faces away", side: "Along it" },
  speedTitle: "Wind speed at your building",
  colWhere: "Where",
  colSummerWind: "Summer (m/s)",
  colShamalWind: "Shamal hours (m/s)",
  rowStation: "Weather station, 10 m",
  rowRoof: "Roof, {h} m",
  rowHalf: "Mid-height, {h} m",
  speedNote: "Mean wind speeds. The file's 10 m wind over open country brought to each height over suburban ground with the ASHRAE power law (as EnergyPlus). Summer: the mean over all summer hours (June–August), calms included; shamal hours: the mean over the hours with wind from west-north-west to north-north-west.",
  windP: {
    prevailing: "In summer (June–August) the wind comes most often from the {dir} ({pct} of all hours, calms included).",
    shamal: "Wind from the shamal's quarter, west-north-west to north-north-west (the shamal is the north-westerly wind of the Iraqi summer), blows in {shamal} of the summer hours, at {v} m/s on average.",
    windward: "{area} m² of this building's walls face within 45° of that wind ({walls}): openings there take the wind in. {opp} m² face away from it ({lwalls}): openings there let it out.",
    noWindward: "None of this building's walls faces within 45° of that wind: it sweeps along the walls, so wing walls beside the windows or a wind catcher on the roof are needed to turn it inside.",
    cross: "For cross ventilation give each room one opening on a wall that faces the wind and one on a wall that faces away or along it, with a clear path between them; outlets as large as the inlets or larger give the most air flow.",
    speed: "At the roof ({h} m) the mean summer wind is about {vr} m/s, against {v10} m/s at the 10 m weather station in open country: the buildings around slow it, and at mid-height ({hh} m) it is {vh} m/s. A wind catcher catches more the higher its mouth stands.",
    speedTall: "At the roof ({h} m) the mean summer wind is about {vr} m/s, against {v10} m/s at the 10 m weather station in open country: up there it blows faster than at the station even over the slowing suburbs, while at mid-height ({hh} m) it is {vh} m/s. A wind catcher catches more the higher its mouth stands.",
    dust: "The shamal also brings dust, most of all in early summer: openings on the walls that face it need screens or louvres that close during dust storms, and trees or a wall on that side of the plot filter the wind before it reaches the building.",
    winter: "In winter (December–February) the wind comes most often from the {dir} ({pct} of hours) at {v} m/s on average: openings on that side should close tightly against the cold wind.",
    roses: "The seasonal wind roses, with this building in their middle, are on the page \"{page}\".",
  },
  pvTitle: "Solar energy on your roof",
  pvMapTitle: "Electricity from panels on the roof, per m² and year",
  pvLegend: "kWh/m²",
  pvLegendZero: "No panels",
  pvFigures: "Panels on the roof (indicative)",
  pvRows: { roof: "Roof area that can carry panels", usable: "Of it, at least 80 % of the best yield", panels: "Panel area on it", kWp: "Peak power of the panels", annual: "Electricity per year", specific: "Per kWp per year", share: "Share of the building's electricity" },
  pvMonthly: "Electricity by month",
  pvUnits: { m2: "m²", kWp: "kWp", kWh: "kWh", perKWp: "kWh/kWp" },
  pvMonthlyUnit: "kWh",
  pvIndicative: "Indicative: Noor's estimate for planning, with fixed assumptions (methods page); a supplier's design, with real panel sizes, gaps and access paths, will place fewer panels. No prices: tariffs are not part of this booklet.",
  pvP: {
    area: "The roofs of this building have {roof} m² that can carry panels; {usable} m² of it gets at least 80 % of what the best unshaded panel would give.",
    rest: "The rest is shaded by parapets, higher parts of the building, trees or neighbours, and on racks also by the row in front in the morning and evening: it still gives electricity, only less per panel.",
    rack: "On the flat roofs the panels stand in rows tilted {tilt}° and facing {dir}, as they are usually mounted in Iraq, spaced so that no row shades the next at noon on 21 December: the panels cover {gcr} of that roof area. The shade the rows still cast on each other in the morning and evening is calculated, and the roof between them reflects light onto the panels. Sloped roofs keep their panels flush.",
    all: "Panels on the whole roof area would give about {all} kWh a year, at a lower yield per panel where the roof is shaded.",
    yield: "The panels on that area would have about {kWp} kWp and give about {kwh} kWh of electricity a year, {spec} kWh for each kWp.",
    months: "Output is highest in {top} ({topV} kWh) and lowest in {low} ({lowV} kWh): the sunny months are also the hot months, when air conditioning uses the most electricity.",
    share: "That is about {p} of the {e} kWh of electricity the energy page estimates for this building over a year (the panels give it by day: what the building uses at night comes from the grid, and midday surplus goes back to it or to a battery).",
    shareOver: "That is more than the {e} kWh of electricity the energy page estimates for this building over a year ({p}); the panels give it by day, so part is used at night from the grid or a battery.",
    tilt: "Panels tilted to {tilt}° facing {dir} would give up to {best} kWh per kWp, but on a flat roof tilted rows need gaps so they do not shade each other, and fewer fit.",
    dust: "Dust lowers the output: these figures assume the panels are cleaned once a month ({soil} loss). Clean them soon after a dust storm.",
  },
  pvNone: "The model has no roof surface facing the sky that can carry panels, so no solar estimate is made.",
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
    temp: "During these hot months {walls} ({v} kWh/m² from May to September) and the roof ({r} kWh/m²) take the most sun of this building: shading and insulation there reduce the heat that enters.",
    wind: "In summer the wind comes most often from the {dir} ({pct} of hours). This building has {area} m² of walls facing within 45° of it: openings there take in the prevailing wind, and openings in the walls facing away ({opp} m²) let it out.",
    windNone: "In summer the wind comes most often from the {dir} ({pct} of hours). This building has no walls facing within 45° of it.",
    rad: "The table compares the open walls of this page with this building's walls, which its own form and the surroundings in the model partly shade.",
  },
  radCompareTitle: "Your building's walls, May–September",
  colOpen: "Open wall",
  colYours: "Your building",
  colShare: "Share",
  inYourBuilding: "In your building:",
  guideNotes: {
    orientation: "{ns} of the wall area faces north or south and {ew} faces east or west. The east and west walls receive {ewv} kWh/m² from May to September, the south walls {sv}.",
    southOverhang: "the south-facing walls receive {summer} kWh/m² from May to September and {winter} kWh/m² from December to February, on {area} m² of wall.",
    ewScreens: "the east- and west-facing walls ({area} m²) receive {v} kWh/m² from May to September, with {h} h of direct sun on 21 June.",
    winterSun: "the south-facing walls get {h} h of direct sun on 21 December on average.",
    windCatcher: "the roof's sky view factor is {svf} (1 = fully open): parapets and neighbouring buildings close part of it, so the wind catcher's mouth should rise above them to catch the {dir} wind.",
    windCatcherOpen: "the roof is open to the sky (sky view factor {svf}), so a wind catcher there catches the {dir} wind without rising high.",
  },
  methodsTitle: "Building study",
  methods: [
    "Building study: Noor's own engines on the model, one grid for every map: analysis surfaces and the ground outside the buildings (on top of the model's own ground slab when it has one), cells of {cell} m (the tools' automatic size). Every mesh blocks the sun and sky except glass marked as letting sunlight through; trees in the scene count through their crowns.",
    "Sun hours (Sun Hours tool): direct sun on 21 June, 21 March (equinox) and 21 December, 4 samples per hour, NOAA sun positions.",
    "Radiation (Radiation tool): total radiation for the hot season, 1 May – 30 September (Baghdad's months with mean daily highs above about 35 °C), and for winter, 1 December – 28 February, Perez all-weather sky on 145 Tregenza patches from the climate file, ground reflectance 0.2; a cell's value is the larger of its two faces.",
    "Sky view (Sky view tool): sky view factor, 2048 rays per cell, cosine-weighted for surfaces; ground points 1.1 m above the ground; tree crowns in leaf.",
    "Façade directions: a cell faces the side of its face that sees more sky and ground (so a reversed face counts on its outer side). Faces within 60° of vertical up are roof, within 60° of vertical down are undersides, the rest are walls in eight 45° sectors of true north. Values per direction are area-weighted means.",
    "Pictures: Noor's 3D export renderer, parallel views from the south-west and the north-east at 30° above the horizon; one colour scale for the three days and one for both seasons.",
  ],
  methodsWind: "Wind and your building: the climate file's wind at 10 m (open country) brought to the roof and to half its height with the ASHRAE Fundamentals power law as EnergyPlus applies it, U(z) = U₁₀ (270/10)^0.14 (z/370)^0.22 (suburbs, EnergyPlus's default terrain); building height from the ground to the highest analysed surface. A wall direction (the centre of its 45° sector) faces the wind when it is within 45° of the summer prevailing direction (16-point rose, where the wind comes from), faces away within 45° of the opposite, else lies along it. Shamal hours: wind from WNW, NW or NNW (281.25°–348.75°) at 0.5 m/s or more, any strength; the share counts all summer hours, calms included.",
  methodsSolar: "Solar energy (Solar energy tool, its defaults with its rack option on): roof cells facing up within 60° of vertical; on flat roofs (slope up to 10°) open-rack rows tilted {tilt}° (the tool's default for the site latitude) facing {dir}, spaced so that no row shades the next at solar noon on 21 December (rows cover {gcr} of the roof), with the hourly row-to-row shading and the roof's reflection (0.2) computed; panels flush on sloped roofs; standard modules ({eff} at STC), hourly Perez sky of the climate file, shading traced from the model and trees, PVWatts losses {loss} in all (dust {soil}, panels cleaned monthly), DC/AC ratio {dcac}, ground reflectance 0.2. The system is every roof cell that reaches 80 % of the best unshaded yield. Indicative, typical-year uncertainty of the order of ±10 % (NREL PVWatts).",
  methodsThresholds: "Noor's own thresholds in the building pages: a wall direction is described when it holds at least {share} of the wall area; the ground counts as shaded on 21 June below {shade} h of direct sun and as having winter sun on 21 December from {winter} h; \"less than half the sky\" is a sky view factor below {svf}; the roof counts as open to the wind from a sky view factor of {roof}; walls facing the wind are those within 45° of its direction; the dust note is written when the wind comes from the shamal's quarter in at least {dust} of the summer hours.",
};

export const AR: BuildingStrings = {
  includeModel: "حلّل النموذج في الكرّاسة",
  includeModelNote: "يحسب ساعات الشمس والإشعاع الشمسي ونسبة رؤية السماء والطاقة الشمسية على النموذج المعروض، ويضع الصور ومعناها في الكرّاسة. يستغرق وقتًا أطول مع النماذج الكبيرة.",
  noModel: "لا يوجد نموذج مفتوح: ستضم الكرّاسة صفحات مناخ الموقع فقط.",
  stages: { grid: "دراسة المبنى: شبكة التحليل", sun: "دراسة المبنى: ساعات الشمس", radiation: "دراسة المبنى: الإشعاع الشمسي", sky: "دراسة المبنى: رؤية السماء", solar: "دراسة المبنى: الطاقة الشمسية", images: "دراسة المبنى: الصورة {n} من {total}", energy: "دراسة المبنى: الطاقة" },
  skipped: { noGeometry: "ليس في النموذج سطوح للتحليل: تضم الكرّاسة صفحات مناخ الموقع فقط.", noRender: "تعذّر رسم الصور هنا: تعرض صفحات المبنى الأرقام بلا صور." },
  contentsBuilding: ["مبناك وأهم النتائج", "الشمس على مبناك", "الإشعاع الشمسي على مبناك", "رؤية السماء في مبناك", "الرياح ومبناك", "الطاقة الشمسية على سطحك"],
  contentsClimate: "مناخ الموقع (مع ما يعنيه لمبناك)",
  coverTitle: "كيف يلاقي المناخ مبناك",
  coverSub: "{city} · ملف المناخ {label}",
  coverCaption: "نموذجك مع مسار الشمس، منظورًا من الجنوب الغربي",
  findingsTitle: "أهم النتائج لهذا المبنى",
  findings: {
    hotWall: "في الموسم الحار (أيار–أيلول) تتلقى {walls} أكبر قدر من الشمس بين الجدران: {v} كيلوواط ساعة/م²، أي {k} × {lowWalls} ({w} كيلوواط ساعة/م²). ظلّلها أولًا.",
    roof: "يتلقى السقف {v} كيلوواط ساعة/م² من أيار إلى أيلول، أي {k} × أكثر الجدران تعرضًا: فهو أكثر السطوح تعرضًا لشمس الموسم الحار.",
    winterWall: "في الشتاء (كانون الأول–شباط) تتلقى {walls} أكبر قدر من الشمس: {v} كيلوواط ساعة/م²، مع {h} ساعة من الشمس المباشرة في 21 كانون الأول.",
    groundShade: "في 21 حزيران يحصل {p} من الأرض المحيطة بالمبنى على أقل من {x} ساعة من الشمس المباشرة.",
    groundSky: "على ارتفاع 1.1 م فوق الأرض المحيطة بالمبنى يبلغ متوسط نسبة رؤية السماء {svf} (1 = سماء مكشوفة).",
  },
  studyLine: "كل صورة ورقم في هذه الصفحات من محركات نور لساعات الشمس والإشعاع ورؤية السماء والطاقة الشمسية على هذا النموذج: {cells} نقطة تحليل، بخلايا {cell} م.",
  groupsAdj: { NE: "الشمالي الشرقي", SE: "الجنوبي الشرقي", SW: "الجنوبي الغربي", NW: "الشمالي الغربي" },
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
  colMar: "21 آذار (ساعة)",
  colDec: "21 كانون الأول (ساعة)",
  colSummer: "أيار–أيلول (كيلوواط ساعة/م²)",
  colWinter: "كانون الأول–شباط (كيلوواط ساعة/م²)",
  colSummerTotal: "مجموع أيار–أيلول (ميغاواط ساعة)",
  colMean: "المتوسط",
  colMin: "الأدنى",
  sunTitle: "الشمس على مبناك",
  sunP: {
    jun: "في 21 حزيران يحصل السقف على {roof} ساعة من الشمس المباشرة في المتوسط. ومن الجدران تحصل {topWalls} على أكثرها ({top} ساعة) و{lowWalls} على أقلها ({low} ساعة).",
    mar: "في 21 آذار، يوم الاعتدال (ويكاد 21 أيلول يماثله)، يحصل السقف على {roof} ساعة. ومن الجدران تحصل {topWalls} على أكثرها ({top} ساعة) و{lowWalls} على أقلها ({low} ساعة): فشمس الربيع والخريف تقع بين شمس الصيف وشمس الشتاء.",
    dec: "في 21 كانون الأول يحصل السقف على {roof} ساعة. ومن الجدران تحصل {topWalls} على أكثرها ({top} ساعة) و{lowWalls} على أقلها ({low} ساعة).",
    decNoSun: "لا تصل الشمس المباشرة إطلاقًا إلى {walls} في 21 كانون الأول.",
    groundJun: "في 21 حزيران يحصل {p} من الأرض المحيطة بالمبنى على أقل من {x} ساعة من الشمس المباشرة: هذه هي الأماكن المظللة طوال النهار الحار.",
    groundDec: "في 21 كانون الأول يحصل {p} من الأرض المحيطة بالمبنى على {x} ساعة على الأقل من الشمس المباشرة: هذه هي الأماكن المشمسة شتاءً.",
  },
  equinox: "21 آذار (الاعتدال)",
  radTitle: "الإشعاع الشمسي على مبناك",
  summer: "الموسم الحار (أيار–أيلول)",
  winter: "الشتاء (كانون الأول–شباط)",
  radP: {
    summer: "من أيار إلى أيلول، في الموسم الحار، تتلقى {topWalls} أكبر قدر من الشمس لكل متر مربع ({top} كيلوواط ساعة/م²) و{lowWalls} أقل قدر ({low} كيلوواط ساعة/م²).",
    winter: "من كانون الأول إلى شباط تتلقى {topWalls} أكبر قدر ({top} كيلوواط ساعة/م²) و{lowWalls} أقل قدر ({low} كيلوواط ساعة/م²).",
    winterMore: "تتلقى {walls} في اليوم الشتوي شمسًا أكثر مما تتلقاه في يوم من الموسم الحار، لأن شمس الصيف تكون عالية فوقها: النوافذ هناك تُدخل شمس الشتاء ويسهل تظليلها صيفًا.",
    total: "باحتساب مساحة جدران كل اتجاه، تجمع {walls} أكبر قدر من الطاقة الشمسية من أيار إلى أيلول: {mwh} ميغاواط ساعة على {area} م² من الجدران.",
    roof: "يتلقى السقف {v} كيلوواط ساعة/م² من أيار إلى أيلول، أكثر من أي جدار.",
  },
  windTitle: "الرياح ومبناك",
  windPlanCaption: "مبناك من الأعلى، والشمال إلى الأعلى، مع الرياح الصيفية السائدة",
  windNoPlan: "مسقط الجدران المحلَّلة، والشمال إلى الأعلى",
  windLegend: { windward: "يواجه الرياح (ضمن 45 درجة)", leeward: "يدير ظهره للرياح", side: "موازٍ للرياح", arrow: "الرياح الصيفية السائدة" },
  colFacing: "بالنسبة إلى رياح الصيف",
  facing: { windward: "يواجهها", leeward: "يدير ظهره لها", side: "موازٍ لها" },
  speedTitle: "سرعة الرياح عند مبناك",
  colWhere: "الموضع",
  colSummerWind: "الصيف (م/ث)",
  colShamalWind: "رياح الشمال (م/ث)",
  rowStation: "محطة الأرصاد، 10 م",
  rowRoof: "السطح، {h} م",
  rowHalf: "منتصف الارتفاع، {h} م",
  speedNote: "رياح الملف على ارتفاع 10 م في أرض مكشوفة، محوَّلة إلى كل ارتفاع فوق أرض ضاحية بقانون القوة من ASHRAE (كما في EnergyPlus). الصيف: المتوسط لكل ساعات الصيف (حزيران–آب) بما فيها ساعات السكون؛ ساعات رياح الشمال: المتوسط للساعات التي تهب فيها الرياح من الغرب الشمالي الغربي إلى الشمال الشمالي الغربي.",
  windP: {
    prevailing: "في الصيف (حزيران–آب) تهب الرياح أكثر ما تهب من {dir} ({pct} من مجموع الساعات، بما فيها ساعات السكون).",
    shamal: "وتهب الرياح من جهة رياح الشمال، أي من الغرب الشمالي الغربي إلى الشمال الشمالي الغربي (ورياح الشمال هي الرياح الشمالية الغربية في صيف العراق)، في {shamal} من ساعات الصيف بسرعة متوسطها {v} م/ث.",
    windward: "في هذا المبنى {area} م² من الجدران تواجه هذه الرياح بفارق لا يزيد على 45 درجة ({walls}): الفتحات فيها تُدخل الرياح. و{opp} م² تدير ظهرها لها ({lwalls}): الفتحات فيها تُخرجها.",
    noWindward: "ليس في هذا المبنى جدار يواجه هذه الرياح بفارق لا يزيد على 45 درجة: فهي تمر موازية للجدران، ولذا تلزم جدران جانبية بجوار النوافذ أو ملقف على السطح لتوجيهها إلى الداخل.",
    cross: "للتهوية المستعرضة اجعل لكل غرفة فتحة في جدار يواجه الرياح وأخرى في جدار يدير ظهره لها أو يوازيها، مع ممر مفتوح بينهما؛ والمخارج المساوية للمداخل أو الأكبر منها تعطي أكبر تدفق للهواء.",
    speed: "عند السطح ({h} م) يبلغ متوسط رياح الصيف نحو {vr} م/ث، مقابل {v10} م/ث في محطة الأرصاد على ارتفاع 10 م في أرض مكشوفة: فالمباني المحيطة تبطئها، وعند منتصف الارتفاع ({hh} م) تبلغ {vh} م/ث. ويلتقط الملقف رياحًا أكثر كلما ارتفعت فتحته.",
    speedTall: "عند السطح ({h} م) يبلغ متوسط رياح الصيف نحو {vr} م/ث، مقابل {v10} م/ث في محطة الأرصاد على ارتفاع 10 م في أرض مكشوفة: فهي في هذا الارتفاع أسرع منها في المحطة رغم أن الضاحية تبطئها، وعند منتصف الارتفاع ({hh} م) تبلغ {vh} م/ث. ويلتقط الملقف رياحًا أكثر كلما ارتفعت فتحته.",
    dust: "تحمل رياح الشمال الغبار أيضًا، ولا سيما في أوائل الصيف: تحتاج الفتحات في الجدران المواجهة لها إلى مصافٍ أو مشبكات تُغلق في أثناء العواصف الترابية، والأشجار أو الجدار في تلك الجهة من القطعة ترشّح الرياح قبل أن تبلغ المبنى.",
    winter: "في الشتاء (كانون الأول–شباط) تهب الرياح أكثر ما تهب من {dir} ({pct} من الساعات) بسرعة متوسطها {v} م/ث: ينبغي أن تُغلق الفتحات في تلك الجهة بإحكام في وجه الرياح الباردة.",
    roses: "وردات الرياح الفصلية، وفي وسطها هذا المبنى، في صفحة «{page}».",
  },
  pvTitle: "الطاقة الشمسية على سطحك",
  pvMapTitle: "الكهرباء من الألواح على السطح، لكل م² في السنة",
  pvLegend: "كيلوواط ساعة/م²",
  pvLegendZero: "بلا ألواح",
  pvFigures: "الألواح على السطح (تقديرية)",
  pvRows: { roof: "مساحة السطح الصالحة للألواح", usable: "منها ما يبلغ 80 % على الأقل من أفضل إنتاج", panels: "مساحة الألواح عليها", kWp: "القدرة القصوى للألواح", annual: "الكهرباء في السنة", specific: "لكل كيلوواط ذروة في السنة", share: "نسبتها من كهرباء المبنى" },
  pvMonthly: "الكهرباء حسب الشهر",
  pvUnits: { m2: "م²", kWp: "كيلوواط ذروة", kWh: "كيلوواط ساعة", perKWp: "كيلوواط ساعة/كيلوواط ذروة" },
  pvMonthlyUnit: "كيلوواط ساعة",
  pvIndicative: "تقديرية: تقدير نور للتخطيط بافتراضات ثابتة (صفحة الطرائق)؛ وتصميم المورِّد، بمقاسات الألواح الحقيقية والفواصل وممرات الوصول، سيضع ألواحًا أقل. لا أسعار: التعرفة ليست من هذه الكرّاسة.",
  pvP: {
    area: "في سطوح هذا المبنى {roof} م² صالحة لحمل الألواح؛ منها {usable} م² تعطي 80 % على الأقل مما يعطيه أفضل لوح غير مظلَّل.",
    rest: "والباقي تظلّله الستائر أو الأجزاء الأعلى من المبنى أو الأشجار أو المباني المجاورة، وعلى الحوامل يظلّله أيضًا الصفّ الذي أمامه صباحًا ومساءً: وهو يعطي كهرباء أيضًا، لكن أقل لكل لوح.",
    rack: "على السطوح المستوية تُركَّب الألواح في صفوف مائلة بزاوية {tilt}° متجهة نحو {dir}، كما تُركَّب عادةً في العراق، وتُباعَد الصفوف بحيث لا يظلّل صفٌّ الصفَّ الذي يليه ظهر 21 كانون الأول: فتغطي الألواح {gcr} من مساحة ذلك السطح. ويُحسب الظل الذي تلقيه الصفوف بعضها على بعض صباحًا ومساءً، وكذلك الضوء الذي يعكسه السطح بينها على الألواح. أما السطوح المائلة فتبقى ألواحها مثبتة عليها مباشرة.",
    all: "ولو غطّت الألواح مساحة السطح كلها لأعطت نحو {all} كيلوواط ساعة في السنة، بإنتاج أقل لكل لوح حيث يكون السطح مظلَّلًا.",
    yield: "الألواح الموضوعة على هذه المساحة تبلغ قدرتها نحو {kWp} كيلوواط ذروة، وتعطي نحو {kwh} كيلوواط ساعة من الكهرباء في السنة، أي {spec} كيلوواط ساعة لكل كيلوواط ذروة.",
    months: "يبلغ الإنتاج أعلاه في {top} ({topV} كيلوواط ساعة) وأدناه في {low} ({lowV} كيلوواط ساعة): فالأشهر المشمسة هي الأشهر الحارة نفسها، حين يستهلك التكييف أكبر قدر من الكهرباء.",
    share: "وهذا نحو {p} من {e} كيلوواط ساعة من الكهرباء التي تقدّرها صفحة الطاقة لهذا المبنى في السنة (تعطيها الألواح نهارًا: فما يستهلكه المبنى ليلًا يأتي من الشبكة، وفائض الظهيرة يعود إليها أو إلى بطارية).",
    shareOver: "وهذا أكثر من {e} كيلوواط ساعة من الكهرباء التي تقدّرها صفحة الطاقة لهذا المبنى في السنة ({p})؛ والألواح تعطيها نهارًا، فيُؤخذ جزء من الاستهلاك ليلًا من الشبكة أو من بطارية.",
    tilt: "الألواح المائلة بزاوية {tilt}° نحو {dir} تعطي حتى {best} كيلوواط ساعة لكل كيلوواط ذروة، لكن الصفوف المائلة على السطح المستوي تحتاج إلى فواصل كي لا يظلّل بعضها بعضًا، فيتسع السطح لعدد أقل منها.",
    dust: "الغبار يخفّض الإنتاج: تفترض هذه الأرقام تنظيف الألواح مرة في الشهر (فقدان {soil}). نظّفها بعد كل عاصفة ترابية بوقت قصير.",
  },
  pvNone: "ليس في النموذج سطح مكشوف للسماء يصلح لحمل الألواح، فلا يُعطى تقدير للطاقة الشمسية.",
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
    temp: "في هذه الأشهر الحارة تتلقى {walls} ({v} كيلوواط ساعة/م² من أيار إلى أيلول) والسقف ({r} كيلوواط ساعة/م²) أكبر قدر من الشمس في هذا المبنى: التظليل والعزل هناك يقللان الحرارة الداخلة.",
    wind: "في الصيف تهب الرياح أكثر ما تهب من {dir} ({pct} من الساعات). في هذا المبنى {area} م² من الجدران تواجه هذا الاتجاه بفارق لا يزيد على 45 درجة: الفتحات فيها تستقبل الرياح السائدة، والفتحات في الجدران المقابلة لها ({opp} م²) تُخرجها.",
    windNone: "في الصيف تهب الرياح أكثر ما تهب من {dir} ({pct} من الساعات). ليس في هذا المبنى جدران تواجه هذا الاتجاه بفارق لا يزيد على 45 درجة.",
    rad: "يقارن الجدول الجدران المكشوفة في هذه الصفحة بجدران هذا المبنى، التي يظلل شكلُه وما حوله في النموذج جزءًا منها.",
  },
  radCompareTitle: "جدران مبناك، أيار–أيلول",
  colOpen: "جدار مكشوف",
  colYours: "مبناك",
  colShare: "النسبة",
  inYourBuilding: "في مبناك:",
  guideNotes: {
    orientation: "{ns} من مساحة الجدران تواجه الشمال أو الجنوب و{ew} تواجه الشرق أو الغرب. تتلقى الجدران الشرقية والغربية {ewv} كيلوواط ساعة/م² من أيار إلى أيلول، والجنوبية {sv}.",
    southOverhang: "تتلقى الجدران المواجهة للجنوب {summer} كيلوواط ساعة/م² من أيار إلى أيلول و{winter} كيلوواط ساعة/م² من كانون الأول إلى شباط، على {area} م² من الجدران.",
    ewScreens: "تتلقى الجدران المواجهة للشرق والغرب ({area} م²) {v} كيلوواط ساعة/م² من أيار إلى أيلول، مع {h} ساعة من الشمس المباشرة في 21 حزيران.",
    winterSun: "تحصل الجدران المواجهة للجنوب على {h} ساعة من الشمس المباشرة في 21 كانون الأول في المتوسط.",
    windCatcher: "معامل رؤية السماء للسطح {svf} (1 = مكشوف تمامًا): تحجب الستائر والمباني المجاورة جزءًا منه، لذا ينبغي أن ترتفع فتحة الملقف فوقها لتلتقط الرياح القادمة من {dir}.",
    windCatcherOpen: "السطح مكشوف للسماء (معامل رؤية السماء {svf})، فيلتقط الملقف عليه الرياح القادمة من {dir} دون أن يرتفع كثيرًا.",
  },
  methodsTitle: "دراسة المبنى",
  methods: [
    "دراسة المبنى: محركات نور نفسها على النموذج، بشبكة واحدة لكل الخرائط: سطوح التحليل والأرض خارج المباني (فوق بلاطة الأرض في النموذج إن وُجدت)، بخلايا {cell} م (الحجم التلقائي في الأدوات). كل شبكة تحجب الشمس والسماء إلا الزجاج المعلَّم بأنه يُنفذ ضوء الشمس؛ والأشجار في المشهد تُحتسب عبر تيجانها.",
    "ساعات الشمس (أداة ساعات الشمس): الشمس المباشرة في 21 حزيران و21 آذار (الاعتدال) و21 كانون الأول، 4 عينات في الساعة، ومواقع الشمس من NOAA.",
    "الإشعاع (أداة الإشعاع): الإشعاع الكلي للموسم الحار من 1 أيار إلى 30 أيلول (أشهر بغداد التي يزيد فيها متوسط العظمى اليومية على 35 °م تقريبًا)، وللشتاء من 1 كانون الأول إلى 28 شباط، سماء Perez لكل الأحوال الجوية على 145 رقعة من رقع Tregenza من ملف المناخ، وانعكاسية الأرض 0.2؛ قيمة الخلية هي الأكبر بين وجهيها.",
    "رؤية السماء (أداة رؤية السماء): نسبة رؤية السماء بـ 2048 شعاعًا لكل خلية، موزونة بجيب التمام للسطوح؛ ونقاط الأرض على ارتفاع 1.1 م فوقها.",
    "اتجاهات الواجهات: تواجه الخلية جهة وجهها الذي يرى سماءً وأرضًا أكثر (فيُحتسب الوجه المقلوب على جهته الخارجية). الوجوه التي لا تبعد أكثر من 60° عن الرأسي إلى الأعلى سقف، وإلى الأسفل سطوح سفلية، والباقي جدران في ثمانية قطاعات من 45° حول الشمال الحقيقي. قيم كل اتجاه متوسطات موزونة بالمساحة.",
    "الصور: أداة التصدير ثلاثي الأبعاد في نور، مناظر متوازية من الجنوب الغربي والشمال الشرقي بزاوية 30° فوق الأفق؛ مقياس ألوان واحد للأيام الثلاثة وآخر للفصلين.",
  ],
  methodsWind: "الرياح ومبناك: رياح ملف المناخ على ارتفاع 10 م (أرض مكشوفة) محوَّلة إلى ارتفاع السطح ونصفه بقانون القوة في ASHRAE Fundamentals كما يطبّقه EnergyPlus، U(z) = U₁₀ (270/10)^0.14 (z/370)^0.22 (ضاحية، وهي الأرض الافتراضية في EnergyPlus)؛ وارتفاع المبنى من الأرض إلى أعلى سطح محلَّل. ويواجه اتجاهُ الجدار (مركز قطاعه ذي الـ 45°) الرياحَ إذا لم يبعد عن الاتجاه السائد صيفًا (وردة من 16 اتجاهًا، وهو الاتجاه الذي تأتي منه الرياح) أكثر من 45°، ويدير ظهره لها إذا لم يبعد عن الاتجاه المقابل أكثر من 45°، وإلا فهو موازٍ لها. ساعات رياح الشمال: الرياح القادمة من الغرب الشمالي الغربي أو الشمال الغربي أو الشمال الشمالي الغربي (281.25°–348.75°) بسرعة 0.5 م/ث فأكثر أيًّا كانت شدتها، وتُحسب نسبتها من كل ساعات الصيف بما فيها ساعات السكون.",
  methodsSolar: "الطاقة الشمسية (أداة الطاقة الشمسية بإعداداتها الافتراضية مع خيار الحوامل): خلايا السطوح المتجهة إلى الأعلى ضمن 60° من الرأسي؛ وعلى السطوح المستوية (ميل حتى 10°) صفوف على حوامل مفتوحة مائلة بزاوية {tilt}° (الزاوية الافتراضية في الأداة لخط عرض الموقع) متجهة نحو {dir}، متباعدة بحيث لا يظلّل صفٌّ الصفَّ الذي يليه عند الظهر الشمسي في 21 كانون الأول (تغطي الصفوف {gcr} من السطح)، مع حساب ظل الصفوف بعضها على بعض كل ساعة وانعكاس السطح (0.2)؛ والألواح مثبتة مباشرة على السطوح المائلة؛ ووحدات قياسية (كفاءة {eff} في الظروف القياسية)، وسماء Perez لكل ساعة من ملف المناخ، والظلال من النموذج والأشجار، وفواقد PVWatts {loss} في المجموع (الغبار {soil} مع التنظيف الشهري)، ونسبة DC/AC {dcac}، وانعكاسية الأرض 0.2. والمنظومة هي كل خلايا السطح التي تبلغ 80 % من أفضل إنتاج غير مظلَّل. تقديرية، وعدم يقين السنة النموذجية في حدود ±10 % (NREL PVWatts).",
  methodsThresholds: "حدود اختارها نور في صفحات المبنى: يُوصف اتجاه الجدران إذا ضمّ {share} على الأقل من مساحة الجدران؛ وتُعدّ الأرض مظللة في 21 حزيران إذا حصلت على أقل من {shade} ساعة من الشمس المباشرة، ومشمسة شتاءً في 21 كانون الأول من {winter} ساعات؛ و«أقل من نصف السماء» نسبة رؤية سماء دون {svf}؛ ويُعدّ السطح مكشوفًا للرياح من نسبة رؤية سماء {roof}؛ والجدران المواجهة للرياح هي التي يبعد اتجاهها عن اتجاه الرياح 45 درجة على الأكثر؛ وتُكتب ملاحظة الغبار إذا هبّت الرياح من جهة رياح الشمال في {dust} على الأقل من ساعات الصيف.",
};
