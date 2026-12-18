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
  /** "from the {dir}" for a picture's viewpoint; `viewDirs` from N clockwise in eight steps. */
  viewFrom: string;
  viewDirs: string[];
  /** Cover caption when the views follow the building's front. */
  coverCaptionFrom: string;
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
  sunP: { jun: string; mar: string; dec: string; decNoSun: string; hidden: string };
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
  windP: { prevailing: string; shamal: string; windward: string; noWindward: string; party: string; cross: string; speed: string; speedTall: string; dust: string; winter: string; roses: string };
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
  /** Key-figure tiles (tiles.ts): a few words under each big number. {dir}: a wall direction ("South"). */
  tiles: {
    hotWall: string; roof: string; winterWall: string; totalWall: string;
    wallJun: string; wallSunDec: string; roofJun: string; wallDec: string;
    svfWalls: string; svfRoof: string; svfGround: string; svfLow: string;
    windFrom: string; roofSpeed: string; windward: string; shamal: string;
    pvAnnual: string; pvKWp: string; pvSpecific: string; pvUsable: string;
  };
  /** Units of the tiles and the rose. */
  units: { kwhm2: string; h: string; ms: string; mwh: string };
  /** Cover's façade rose (facade-rose.ts). */
  rose: { title: string; hot: string; winter: string; roof: string };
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
    hotWall: "Shade {walls} first: they take the most hot-season sun, {k} × that of {lowWalls}.",
    roof: "From May to September the roof takes {k} × the sun of the most exposed walls: shade and insulate it.",
    winterWall: "In winter {walls} get the most sun ({h} h on 21 December).",
    groundSky: "At 1.1 m above the ground around, the sky view factor averages {svf} (1 = open sky).",
  },
  studyLine: "Every picture and number of these pages comes from Noor's Sun Hours, Radiation, Sky view and Solar energy engines run on this model: {cells} analysis points, cells of {cell} m.",
  groupsAdj: { NE: "north-east", SE: "south-east", SW: "south-west", NW: "north-west" },
  groups: { N: "North", NE: "North-east", E: "East", SE: "South-east", S: "South", SW: "South-west", W: "West", NW: "North-west", roof: "Roof", down: "Undersides", ground: "Ground around", hidden: "No sky (party / inner)" },
  walls: {
    N: "the north-facing walls", NE: "the north-east-facing walls", E: "the east-facing walls", SE: "the south-east-facing walls",
    S: "the south-facing walls", SW: "the south-west-facing walls", W: "the west-facing walls", NW: "the north-west-facing walls",
    roof: "the roof", down: "the undersides", ground: "the ground around the building", hidden: "the surfaces that see no sky",
  },
  viewSW: "from the south-west",
  viewNE: "from the north-east",
  viewFrom: "from the {dir}",
  viewDirs: ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"],
  coverCaptionFrom: "Your model with the sun path, seen from the {dir} (towards its front)",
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
    jun: "21 June: the roof gets {roof} h of sun; walls from {low} h ({lowWalls}) to {top} h ({topWalls}).",
    mar: "21 March (and September): roof {roof} h; walls from {low} h ({lowWalls}) to {top} h ({topWalls}).",
    dec: "21 December: roof {roof} h; walls from {low} h ({lowWalls}) to {top} h ({topWalls}).",
    decNoSun: "{walls} get no direct sun at all on 21 December.",
    hidden: "{area} m² of the model's walls and floors see no sky: party walls against the neighbours, inner walls and floors. They are left out of every figure on these pages (row \"{row}\").",
  },
  equinox: "21 Mar (equinox)",
  radTitle: "Solar radiation on your building",
  summer: "Hot season (May–September)",
  winter: "Winter (December–February)",
  radP: {
    summer: "May–September: {topWalls} get the most ({top} kWh/m²), {lowWalls} the least ({low}).",
    winter: "December–February: {topWalls} get the most ({top} kWh/m²), {lowWalls} the least ({low}).",
    winterMore: "{walls} get more sun per day in winter than in summer, when the sun stands high: windows there gain winter sun and are easy to shade in summer.",
    total: "Counting wall area, {walls} collect the most: {mwh} MWh from May to September on {area} m².",
    roof: "The roof gets {v} kWh/m² from May to September, more than any wall.",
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
    prevailing: "Summer wind (June–August) comes most often from the {dir}: {pct} of all hours, calms included.",
    shamal: "Wind from the shamal's quarter (west-north-west to north-north-west; the shamal is the north-westerly wind of the Iraqi summer) blows in {shamal} of summer hours, at {v} m/s on average.",
    windward: "{area} m² of wall faces into that wind ({walls}): openings there let it in. {opp} m² faces away ({lwalls}): openings there let it out.",
    noWindward: "No wall faces within 45° of that wind: it runs along the walls, so wing walls beside windows or a wind catcher are needed to turn it inside.",
    party: "{area} m² of wall sees no sky (party walls against the neighbours, inner walls): no opening can take the wind there, and it is not counted above.",
    cross: "Cross-ventilate: give each room an opening on a wall facing the wind and one on a wall facing away or along it, with a clear path between; outlets at least as large as inlets.",
    speed: "At the roof ({h} m) the summer wind averages {vr} m/s, against {v10} m/s at the 10 m station in open country; at mid-height ({hh} m) {vh} m/s. A wind catcher catches more the higher its mouth.",
    speedTall: "At the roof ({h} m) the summer wind averages {vr} m/s, faster than {v10} m/s at the 10 m station; at mid-height ({hh} m) {vh} m/s. A wind catcher catches more the higher its mouth.",
    dust: "The shamal brings dust, most in early summer: give the openings facing it screens or louvres that close in dust storms; trees or a wall on that side filter the wind.",
    winter: "Winter wind comes most often from the {dir} ({pct} of hours, {v} m/s on average): openings on that side must close tightly.",
    roses: "Seasonal wind roses with this building in their middle: page \"{page}\".",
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
  pvIndicative: "Indicative: Noor's estimate with fixed assumptions (methods page); a supplier's layout with real panels, gaps and paths fits fewer. No prices in this booklet.",
  pvP: {
    area: "{usable} m² of the roof's {roof} m² gets at least 80 % of the best unshaded yield.",
    rest: "The rest is shaded (parapets, higher parts, trees, neighbours, the next row at low sun): it still produces, only less per panel.",
    rack: "On flat roofs the panels stand in rows tilted {tilt}° facing {dir}, spaced so that no row shades the next at noon on 21 December, covering {gcr} of that roof. The rows' remaining shade on each other and the light the roof reflects are counted; sloped roofs keep their panels flush.",
    all: "Panels on the whole roof would give about {all} kWh a year, at a lower yield per panel.",
    yield: "On that area: about {kWp} kWp, {kwh} kWh a year, {spec} kWh per kWp.",
    months: "Most in {top} ({topV} kWh), least in {low} ({lowV} kWh): the sunny months are also the air-conditioning months.",
    share: "That is about {p} of the building's yearly electricity ({e} kWh, energy page). Panels produce by day: night use comes from the grid or a battery.",
    shareOver: "That is more than the building's yearly electricity ({e} kWh, energy page; {p}). Panels produce by day: night use comes from the grid or a battery.",
    tilt: "Rows tilted {tilt}° facing {dir} would give up to {best} kWh per kWp, but need wider gaps, so fewer fit.",
    dust: "These figures assume monthly cleaning ({soil} loss to dust); clean the panels after every dust storm.",
  },
  pvNone: "The model has no roof surface facing the sky that can carry panels, so no solar estimate is made.",
  skyTitle: "Sky view of your building",
  skyCaption: "Sky view factor: the share of the sky dome a surface sees (1 = open sky). Ground values at 1.1 m above the ground.",
  skyP: {
    walls: "The walls see {walls} of the sky on average (a lone wall in the open: 0.5); the roof {roof}.",
    ground: "At 1.1 m above the ground around: {mean} on average, {min} at the lowest.",
    low: "{p} of the ground around sees under half the sky: courtyards, gaps and the foot of walls.",
    meaning: "Less sky means longer shade by day, but slower cooling to the night sky.",
  },
  forBuilding: "What this means for your building",
  climateTitle: "The site's climate",
  climateIntro: "The pages that follow describe the climate of the site; each ends with what it means for this building.",
  notes: {
    temp: "In these hot months {walls} ({v} kWh/m², May–September) and the roof ({r} kWh/m²) take the most sun: shade and insulate them first.",
    wind: "Summer wind comes most often from the {dir} ({pct} of hours): {area} m² of this building's walls face it (openings there let it in), {opp} m² face away (openings there let it out).",
    windNone: "Summer wind comes most often from the {dir} ({pct} of hours); none of this building's walls faces within 45° of it.",
    rad: "The table compares the open walls of this page with this building's walls, which its own form and the surroundings in the model partly shade.",
  },
  radCompareTitle: "Your building's walls, May–September",
  colOpen: "Open wall",
  colYours: "Your building",
  colShare: "Share",
  tiles: {
    hotWall: "{dir} walls, May–Sep: the most hot-season sun",
    roof: "Roof, May–Sep",
    winterWall: "{dir} walls, Dec–Feb: the most winter sun",
    totalWall: "on the {dir} walls, May–Sep (all their area)",
    wallJun: "of sun on the {dir} walls on 21 June: the most",
    wallSunDec: "of the wall area gets {x} h of sun or more on 21 December",
    roofJun: "of direct sun on the roof on 21 June",
    wallDec: "of sun on the {dir} walls on 21 December",
    svfWalls: "Walls, mean (a lone wall in the open: 0.5)",
    svfRoof: "Roof, mean",
    svfGround: "Ground around, mean (1 = open sky)",
    svfLow: "of the ground around sees less than half the sky",
    windFrom: "Summer wind most often from here: {pct} of hours",
    roofSpeed: "mean summer wind at the roof ({h} m)",
    windward: "of wall facing the summer wind (within 45°)",
    shamal: "of summer hours with wind from the shamal's quarter",
    pvAnnual: "of electricity a year (indicative)",
    pvKWp: "of panels on the best part of the roof",
    pvSpecific: "for each kWp a year",
    pvUsable: "of the {roof} m² roof get 80 % of the best yield or more",
  },
  units: { kwhm2: "kWh/m²", h: "h", ms: "m/s", mwh: "MWh" },
  rose: { title: "Sun on each side of your building", hot: "May–Sep", winter: "Dec–Feb", roof: "roof" },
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
    "Sun hours (Sun Hours tool): direct sun on the building's surfaces (the ground around is not mapped) on 21 June, 21 March (equinox) and 21 December, 4 samples per hour, NOAA sun positions.",
    "Radiation (Radiation tool): total radiation for the hot season, 1 May – 30 September (Baghdad's months with mean daily highs above about 35 °C), and for winter, 1 December – 28 February, Perez all-weather sky on 145 Tregenza patches from the climate file, ground reflectance 0.2; on the building's surfaces only (the ground around is not mapped, but its reflection still reaches the walls); a cell's value is the larger of its two faces.",
    "Sky view (Sky view tool): sky view factor, 2048 rays per cell, cosine-weighted for surfaces; ground points 1.1 m above the ground; tree crowns in leaf.",
    "Façade directions: a cell faces the side of its face that sees more sky and ground (so a reversed face counts on its outer side). Faces within 60° of vertical up are roof, within 60° of vertical down are undersides, the rest are walls in eight 45° sectors of true north. Values per direction are area-weighted means.",
    "Surfaces that see no sky: a wall or roof cell counts only when, from its outer side, it sees at least one of the 145 sky patches (the rays of the radiation run, without trees), however little: the lower walls of a deep courtyard see only a few patches near the zenith and still count. Party walls against a neighbour and the inner floors and walls of a multi-storey or IFC model see none; they are listed as \"{row}\" and left out of every mean, area, ranking, note and of the solar roof.",
    "Pictures: Noor's 3D export renderer, parallel views at 30° above the horizon, both looking at the building's front (45° to its left and right; the front is the setting in the panel, or by default the wall direction with the most sky-exposed area, which is usually the street side); one colour scale for the three days and one for both seasons.",
  ],
  methodsWind: "Wind and your building: the climate file's wind at 10 m (open country) brought to the roof and to half its height with the ASHRAE Fundamentals power law as EnergyPlus applies it, U(z) = U₁₀ (270/10)^0.14 (z/370)^0.22 (suburbs, EnergyPlus's default terrain); building height from the ground to the highest analysed surface. A wall direction (the centre of its 45° sector) faces the wind when it is within 45° of the summer prevailing direction (16-point rose, where the wind comes from), faces away within 45° of the opposite, else lies along it. Shamal hours: wind from WNW, NW or NNW (281.25°–348.75°) at 0.5 m/s or more, any strength; the share counts all summer hours, calms included.",
  methodsSolar: "Solar energy (Solar energy tool, its defaults with its rack option on): roof cells facing up within 60° of vertical that see the sky (above); on flat roofs (slope up to 10°) open-rack rows tilted {tilt}° (the tool's default for the site latitude) facing {dir}, spaced so that no row shades the next at solar noon on 21 December (rows cover {gcr} of the roof), with the hourly row-to-row shading and the roof's reflection (0.2) computed; panels flush on sloped roofs; standard modules ({eff} at STC), hourly Perez sky of the climate file, shading traced from the model and trees, PVWatts losses {loss} in all (dust {soil}, panels cleaned monthly), DC/AC ratio {dcac}, ground reflectance 0.2. The system is every roof cell that reaches 80 % of the best unshaded yield. Indicative, typical-year uncertainty of the order of ±10 % (NREL PVWatts).",
  methodsThresholds: "Noor's own thresholds in the building pages: a wall direction is described when it holds at least {share} of the wall area; a wall counts as having winter sun on 21 December from {winter} h of direct sun; \"less than half the sky\" is a sky view factor below {svf}; the roof counts as open to the wind from a sky view factor of {roof}; walls facing the wind are those within 45° of its direction; the dust note is written when the wind comes from the shamal's quarter in at least {dust} of the summer hours.",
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
    hotWall: "ظلّل {walls} أولًا: فهي تتلقى أكبر قدر من شمس الموسم الحار، {k} × ما تتلقاه {lowWalls}.",
    roof: "من أيار إلى أيلول يتلقى السقف {k} × ما تتلقاه أكثر الجدران تعرضًا للشمس: ظلّله واعزله.",
    winterWall: "في الشتاء تتلقى {walls} أكبر قدر من الشمس ({h} ساعة في 21 كانون الأول).",
    groundSky: "على ارتفاع 1.1 م فوق الأرض المحيطة يبلغ معامل رؤية السماء {svf} في المتوسط (1 = سماء مكشوفة).",
  },
  studyLine: "كل صورة ورقم في هذه الصفحات من محركات نور لساعات الشمس والإشعاع ورؤية السماء والطاقة الشمسية على هذا النموذج: {cells} نقطة تحليل، بخلايا {cell} م.",
  groupsAdj: { NE: "الشمالي الشرقي", SE: "الجنوبي الشرقي", SW: "الجنوبي الغربي", NW: "الشمالي الغربي" },
  groups: { N: "الشمال", NE: "الشمال الشرقي", E: "الشرق", SE: "الجنوب الشرقي", S: "الجنوب", SW: "الجنوب الغربي", W: "الغرب", NW: "الشمال الغربي", roof: "السقف", down: "السطوح السفلية", ground: "الأرض المحيطة", hidden: "لا ترى السماء (مشتركة / داخلية)" },
  walls: {
    N: "الجدران المواجهة للشمال", NE: "الجدران المواجهة للشمال الشرقي", E: "الجدران المواجهة للشرق", SE: "الجدران المواجهة للجنوب الشرقي",
    S: "الجدران المواجهة للجنوب", SW: "الجدران المواجهة للجنوب الغربي", W: "الجدران المواجهة للغرب", NW: "الجدران المواجهة للشمال الغربي",
    roof: "السقف", down: "السطوح السفلية", ground: "الأرض المحيطة بالمبنى", hidden: "السطوح التي لا ترى السماء",
  },
  viewSW: "من الجنوب الغربي",
  viewNE: "من الشمال الشرقي",
  viewFrom: "من {dir}",
  viewDirs: ["الشمال", "الشمال الشرقي", "الشرق", "الجنوب الشرقي", "الجنوب", "الجنوب الغربي", "الغرب", "الشمال الغربي"],
  coverCaptionFrom: "نموذجك مع مسار الشمس، منظورًا من {dir} (نحو واجهته الأمامية)",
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
    jun: "21 حزيران: يحصل السقف على {roof} ساعة من الشمس؛ والجدران من {low} ساعة ({lowWalls}) إلى {top} ساعة ({topWalls}).",
    mar: "21 آذار (وأيلول): السقف {roof} ساعة؛ والجدران من {low} ساعة ({lowWalls}) إلى {top} ساعة ({topWalls}).",
    dec: "21 كانون الأول: السقف {roof} ساعة؛ والجدران من {low} ساعة ({lowWalls}) إلى {top} ساعة ({topWalls}).",
    decNoSun: "لا تصل الشمس المباشرة إطلاقًا إلى {walls} في 21 كانون الأول.",
    hidden: "{area} م² من جدران النموذج وأرضياته لا ترى السماء: جدران مشتركة مع الجيران، وجدران وأرضيات داخلية. وهي مستبعدة من كل رقم في هذه الصفحات (صف «{row}»).",
  },
  equinox: "21 آذار (الاعتدال)",
  radTitle: "الإشعاع الشمسي على مبناك",
  summer: "الموسم الحار (أيار–أيلول)",
  winter: "الشتاء (كانون الأول–شباط)",
  radP: {
    summer: "أيار–أيلول: تتلقى {topWalls} أكبر قدر ({top} كيلوواط ساعة/م²)، و{lowWalls} أقل قدر ({low}).",
    winter: "كانون الأول–شباط: تتلقى {topWalls} أكبر قدر ({top} كيلوواط ساعة/م²)، و{lowWalls} أقل قدر ({low}).",
    winterMore: "تتلقى {walls} في اليوم شمسًا شتاءً أكثر منها صيفًا، حين تكون الشمس عالية: فالنوافذ هناك تكسب شمس الشتاء ويسهل تظليلها صيفًا.",
    total: "باحتساب مساحة الجدران، تجمع {walls} أكبر قدر: {mwh} ميغاواط ساعة من أيار إلى أيلول على {area} م².",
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
    prevailing: "تهب رياح الصيف (حزيران–آب) أكثر ما تهب من {dir}: {pct} من مجموع الساعات، بما فيها ساعات السكون.",
    shamal: "تهب الرياح من جهة رياح الشمال (من الغرب الشمالي الغربي إلى الشمال الشمالي الغربي؛ ورياح الشمال هي الرياح الشمالية الغربية في صيف العراق) في {shamal} من ساعات الصيف، بسرعة متوسطها {v} م/ث.",
    windward: "تواجه هذه الرياح {area} م² من الجدران ({walls}): الفتحات فيها تُدخلها. وتدير {opp} م² ظهرها لها ({lwalls}): الفتحات فيها تُخرجها.",
    noWindward: "لا يواجه أي جدار هذه الرياح ضمن 45 درجة: فهي تمر موازية للجدران، ولذا تلزم جدران جانبية بجوار النوافذ أو ملقف لتوجيهها إلى الداخل.",
    party: "{area} م² من الجدران لا ترى السماء (جدران مشتركة مع الجيران، وجدران داخلية): لا تستطيع فتحة فيها أن تلتقط الرياح، ولم تُحسب أعلاه.",
    cross: "للتهوية المستعرضة اجعل لكل غرفة فتحة في جدار يواجه الرياح وأخرى في جدار يدير ظهره لها أو يوازيها، مع ممر مفتوح بينهما؛ والمخارج لا تصغر عن المداخل.",
    speed: "عند السطح ({h} م) يبلغ متوسط رياح الصيف {vr} م/ث، مقابل {v10} م/ث في محطة الأرصاد (10 م) في أرض مكشوفة؛ وعند منتصف الارتفاع ({hh} م) {vh} م/ث. ويلتقط الملقف أكثر كلما ارتفعت فتحته.",
    speedTall: "عند السطح ({h} م) يبلغ متوسط رياح الصيف {vr} م/ث، أسرع من {v10} م/ث في محطة الأرصاد (10 م)؛ وعند منتصف الارتفاع ({hh} م) {vh} م/ث. ويلتقط الملقف أكثر كلما ارتفعت فتحته.",
    dust: "تحمل رياح الشمال الغبار، ولا سيما في أوائل الصيف: زوّد الفتحات المواجهة لها بمصافٍ أو مشبكات تُغلق في العواصف الترابية؛ والأشجار أو الجدار في تلك الجهة ترشّح الرياح.",
    winter: "تهب رياح الشتاء أكثر ما تهب من {dir} ({pct} من الساعات، بمتوسط {v} م/ث): يجب أن تُغلق الفتحات في تلك الجهة بإحكام.",
    roses: "وردات الرياح الفصلية وفي وسطها هذا المبنى: صفحة «{page}».",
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
  pvIndicative: "تقديرية: تقدير نور بافتراضات ثابتة (صفحة الطرائق)؛ وتوزيع المورِّد بألواح حقيقية وفواصل وممرات يتسع لعدد أقل. لا أسعار في هذه الكرّاسة.",
  pvP: {
    area: "تعطي {usable} م² من مساحة السطح البالغة {roof} م² ما لا يقل عن 80 % من أفضل إنتاج غير مظلَّل.",
    rest: "والباقي مظلَّل (الستائر، الأجزاء الأعلى، الأشجار، المباني المجاورة، الصف المجاور حين تنخفض الشمس): يعطي كهرباء أيضًا، لكن أقل لكل لوح.",
    rack: "على السطوح المستوية تُركَّب الألواح في صفوف مائلة بزاوية {tilt}° نحو {dir}، متباعدة بحيث لا يظلّل صفٌّ ما يليه ظهر 21 كانون الأول، فتغطي {gcr} من ذلك السطح. ويُحسب ما بقي من ظل الصفوف بعضها على بعض والضوء الذي يعكسه السطح؛ أما السطوح المائلة فتبقى ألواحها مثبتة عليها مباشرة.",
    all: "ولو غطّت الألواح السطح كله لأعطت نحو {all} كيلوواط ساعة في السنة، بإنتاج أقل لكل لوح.",
    yield: "على هذه المساحة: نحو {kWp} كيلوواط ذروة، و{kwh} كيلوواط ساعة في السنة، أي {spec} كيلوواط ساعة لكل كيلوواط ذروة.",
    months: "أعلى إنتاج في {top} ({topV} كيلوواط ساعة) وأدناه في {low} ({lowV} كيلوواط ساعة): فالأشهر المشمسة هي أشهر التكييف نفسها.",
    share: "وهذا نحو {p} من كهرباء المبنى السنوية ({e} كيلوواط ساعة، صفحة الطاقة). تنتج الألواح نهارًا: ويأتي استهلاك الليل من الشبكة أو من بطارية.",
    shareOver: "وهذا أكثر من كهرباء المبنى السنوية ({e} كيلوواط ساعة، صفحة الطاقة؛ {p}). تنتج الألواح نهارًا: ويأتي استهلاك الليل من الشبكة أو من بطارية.",
    tilt: "الصفوف المائلة بزاوية {tilt}° نحو {dir} تعطي حتى {best} كيلوواط ساعة لكل كيلوواط ذروة، لكنها تحتاج إلى فواصل أوسع، فيتسع السطح لعدد أقل منها.",
    dust: "تفترض هذه الأرقام تنظيفًا شهريًا (فقدان {soil} بسبب الغبار)؛ نظّف الألواح بعد كل عاصفة ترابية.",
  },
  pvNone: "ليس في النموذج سطح مكشوف للسماء يصلح لحمل الألواح، فلا يُعطى تقدير للطاقة الشمسية.",
  skyTitle: "رؤية السماء في مبناك",
  skyCaption: "نسبة رؤية السماء: الجزء الذي يراه السطح من قبة السماء (1 = سماء مكشوفة). قيم الأرض على ارتفاع 1.1 م فوقها.",
  skyP: {
    walls: "ترى الجدران {walls} من السماء في المتوسط (الجدار المنفرد في العراء: 0.5)، والسقف {roof}.",
    ground: "على ارتفاع 1.1 م فوق الأرض المحيطة: {mean} في المتوسط، وأدناها {min}.",
    low: "يرى {p} من الأرض المحيطة أقل من نصف السماء: الأفنية والفجوات وأسفل الجدران.",
    meaning: "رؤية سماء أقل تعني ظلًا أطول نهارًا، لكن تبريدًا أبطأ نحو سماء الليل.",
  },
  forBuilding: "ما يعنيه هذا لمبناك",
  climateTitle: "مناخ الموقع",
  climateIntro: "تصف الصفحات التالية مناخ الموقع؛ وتنتهي كل منها بما يعنيه لهذا المبنى.",
  notes: {
    temp: "في هذه الأشهر الحارة تتلقى {walls} ({v} كيلوواط ساعة/م²، أيار–أيلول) والسقف ({r} كيلوواط ساعة/م²) أكبر قدر من الشمس: ظلّلها واعزلها أولًا.",
    wind: "تهب رياح الصيف أكثر ما تهب من {dir} ({pct} من الساعات): {area} م² من جدران هذا المبنى تواجهها (الفتحات فيها تُدخلها)، و{opp} م² تدير ظهرها لها (الفتحات فيها تُخرجها).",
    windNone: "تهب رياح الصيف أكثر ما تهب من {dir} ({pct} من الساعات)؛ ولا يواجهها أي جدار من جدران هذا المبنى ضمن 45 درجة.",
    rad: "يقارن الجدول الجدران المكشوفة في هذه الصفحة بجدران هذا المبنى، التي يظلل شكلُه وما حوله في النموذج جزءًا منها.",
  },
  radCompareTitle: "جدران مبناك، أيار–أيلول",
  colOpen: "جدار مكشوف",
  colYours: "مبناك",
  colShare: "النسبة",
  tiles: {
    hotWall: "جدران {dir}، أيار–أيلول: الأكثر شمسًا",
    roof: "السقف، أيار–أيلول",
    winterWall: "جدران {dir}، كانون الأول–شباط: الأكثر شمسًا",
    totalWall: "على جدران {dir}، أيار–أيلول (كامل مساحتها)",
    wallJun: "من الشمس على جدران {dir} في 21 حزيران: الأكثر",
    wallSunDec: "من مساحة الجدران تحصل على {x} ساعة شمس أو أكثر في 21 كانون الأول",
    roofJun: "من الشمس المباشرة على السقف في 21 حزيران",
    wallDec: "من الشمس على جدران {dir} في 21 كانون الأول",
    svfWalls: "الجدران، المتوسط (الجدار المنفرد في العراء: 0.5)",
    svfRoof: "السقف، المتوسط",
    svfGround: "الأرض المحيطة، المتوسط (1 = سماء مكشوفة)",
    svfLow: "من الأرض المحيطة ترى أقل من نصف السماء",
    windFrom: "أكثر ما تهب رياح الصيف من هنا: {pct} من الساعات",
    roofSpeed: "متوسط رياح الصيف عند السطح ({h} م)",
    windward: "من الجدران تواجه رياح الصيف (ضمن 45 درجة)",
    shamal: "من ساعات الصيف تهب فيها الرياح من جهة رياح الشمال",
    pvAnnual: "من الكهرباء في السنة (تقديرية)",
    pvKWp: "من الألواح على أفضل أجزاء السطح",
    pvSpecific: "لكل كيلوواط ذروة في السنة",
    pvUsable: "من سطح مساحته {roof} م² تعطي 80 % من أفضل إنتاج أو أكثر",
  },
  units: { kwhm2: "كيلوواط ساعة/م²", h: "ساعة", ms: "م/ث", mwh: "ميغاواط ساعة" },
  rose: { title: "الشمس على كل جهة من مبناك", hot: "أيار–أيلول", winter: "كانون الأول–شباط", roof: "السقف" },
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
    "ساعات الشمس (أداة ساعات الشمس): الشمس المباشرة على سطوح المبنى (لا تُرسم الأرض المحيطة) في 21 حزيران و21 آذار (الاعتدال) و21 كانون الأول، 4 عينات في الساعة، ومواقع الشمس من NOAA.",
    "الإشعاع (أداة الإشعاع): الإشعاع الكلي للموسم الحار من 1 أيار إلى 30 أيلول (أشهر بغداد التي يزيد فيها متوسط العظمى اليومية على 35 °م تقريبًا)، وللشتاء من 1 كانون الأول إلى 28 شباط، سماء Perez لكل الأحوال الجوية على 145 رقعة من رقع Tregenza من ملف المناخ، وانعكاسية الأرض 0.2؛ على سطوح المبنى وحدها (لا تُرسم الأرض المحيطة، لكن انعكاسها يبقى واصلًا إلى الجدران)؛ قيمة الخلية هي الأكبر بين وجهيها.",
    "رؤية السماء (أداة رؤية السماء): نسبة رؤية السماء بـ 2048 شعاعًا لكل خلية، موزونة بجيب التمام للسطوح؛ ونقاط الأرض على ارتفاع 1.1 م فوقها.",
    "اتجاهات الواجهات: تواجه الخلية جهة وجهها الذي يرى سماءً وأرضًا أكثر (فيُحتسب الوجه المقلوب على جهته الخارجية). الوجوه التي لا تبعد أكثر من 60° عن الرأسي إلى الأعلى سقف، وإلى الأسفل سطوح سفلية، والباقي جدران في ثمانية قطاعات من 45° حول الشمال الحقيقي. قيم كل اتجاه متوسطات موزونة بالمساحة.",
    "السطوح التي لا ترى السماء: لا تُحسب خلية جدار أو سقف إلا إذا رأت من جهتها الخارجية رقعة واحدة على الأقل من رقع السماء الـ145 (أشعة حساب الإشعاع، بلا أشجار)، مهما قلّ ما تراه: فالجدران السفلى لفناء عميق لا ترى إلا رقعًا قليلة قرب سمت الرأس وتبقى محسوبة. الجدران المشتركة مع الجيران والأرضيات والجدران الداخلية في نموذج متعدد الطوابق أو IFC لا ترى شيئًا منها؛ فتُدرج بوصفها «{row}» وتُستبعد من كل متوسط ومساحة وترتيب وملاحظة ومن سطح الألواح الشمسية.",
    "الصور: أداة التصدير ثلاثي الأبعاد في نور، مناظر متوازية من الجنوب الغربي والشمال الشرقي بزاوية 30° فوق الأفق؛ مقياس ألوان واحد للأيام الثلاثة وآخر للفصلين.",
  ],
  methodsWind: "الرياح ومبناك: رياح ملف المناخ على ارتفاع 10 م (أرض مكشوفة) محوَّلة إلى ارتفاع السطح ونصفه بقانون القوة في ASHRAE Fundamentals كما يطبّقه EnergyPlus، U(z) = U₁₀ (270/10)^0.14 (z/370)^0.22 (ضاحية، وهي الأرض الافتراضية في EnergyPlus)؛ وارتفاع المبنى من الأرض إلى أعلى سطح محلَّل. ويواجه اتجاهُ الجدار (مركز قطاعه ذي الـ 45°) الرياحَ إذا لم يبعد عن الاتجاه السائد صيفًا (وردة من 16 اتجاهًا، وهو الاتجاه الذي تأتي منه الرياح) أكثر من 45°، ويدير ظهره لها إذا لم يبعد عن الاتجاه المقابل أكثر من 45°، وإلا فهو موازٍ لها. ساعات رياح الشمال: الرياح القادمة من الغرب الشمالي الغربي أو الشمال الغربي أو الشمال الشمالي الغربي (281.25°–348.75°) بسرعة 0.5 م/ث فأكثر أيًّا كانت شدتها، وتُحسب نسبتها من كل ساعات الصيف بما فيها ساعات السكون.",
  methodsSolar: "الطاقة الشمسية (أداة الطاقة الشمسية بإعداداتها الافتراضية مع خيار الحوامل): خلايا السطوح المتجهة إلى الأعلى ضمن 60° من الرأسي التي ترى السماء (أعلاه)؛ وعلى السطوح المستوية (ميل حتى 10°) صفوف على حوامل مفتوحة مائلة بزاوية {tilt}° (الزاوية الافتراضية في الأداة لخط عرض الموقع) متجهة نحو {dir}، متباعدة بحيث لا يظلّل صفٌّ الصفَّ الذي يليه عند الظهر الشمسي في 21 كانون الأول (تغطي الصفوف {gcr} من السطح)، مع حساب ظل الصفوف بعضها على بعض كل ساعة وانعكاس السطح (0.2)؛ والألواح مثبتة مباشرة على السطوح المائلة؛ ووحدات قياسية (كفاءة {eff} في الظروف القياسية)، وسماء Perez لكل ساعة من ملف المناخ، والظلال من النموذج والأشجار، وفواقد PVWatts {loss} في المجموع (الغبار {soil} مع التنظيف الشهري)، ونسبة DC/AC {dcac}، وانعكاسية الأرض 0.2. والمنظومة هي كل خلايا السطح التي تبلغ 80 % من أفضل إنتاج غير مظلَّل. تقديرية، وعدم يقين السنة النموذجية في حدود ±10 % (NREL PVWatts).",
  methodsThresholds: "حدود اختارها نور في صفحات المبنى: يُوصف اتجاه الجدران إذا ضمّ {share} على الأقل من مساحة الجدران؛ ويُعدّ الجدار مشمسًا شتاءً في 21 كانون الأول من {winter} ساعات من الشمس المباشرة؛ و«أقل من نصف السماء» نسبة رؤية سماء دون {svf}؛ ويُعدّ السطح مكشوفًا للرياح من نسبة رؤية سماء {roof}؛ والجدران المواجهة للرياح هي التي يبعد اتجاهها عن اتجاه الرياح 45 درجة على الأكثر؛ وتُكتب ملاحظة الغبار إذا هبّت الرياح من جهة رياح الشمال في {dust} على الأقل من ساعات الصيف.",
};
