/**
 * The release-specific part of the Methods "Weather data" section (re-review R5), English and
 * Arabic. The data window and the typical months come from each release's own build report
 * (through the virtual module of tools/climate/shipping.mjs), the release named is the manifest
 * default (data/epw/releases.json), and the processing sentences come from RELEASE_TEXT below.
 * So making another release the default is one line in the manifest, as long as the release has
 * an entry here (test/climate-shipping.test.ts refuses a listed release without one).
 *
 * Markup: [[text]] is shown left-to-right in its own bidi isolate (see methods-content.ts).
 */
import { DEFAULT_RELEASE, RELEASE_INFO } from "virtual:noor-climate-releases";

type Lang = "en" | "ar";

export interface ReleaseText {
  /** How the twelve typical months are joined. */
  joins: string;
  /** One sentence: what kind of release it is. */
  summary: string;
  /** The limit that follows from its elevation handling. */
  elevationLimit: string;
  /**
   * Where its direct normal irradiance comes from (a Methods limit). Placeholders filled from the
   * build reports (RELEASE_INFO.annual, Baghdad): {ghi} {dni} {dhi} of this release, {baseDni}
   * {baseDhi} of the release it was made from (RELEASE_BASE), {dniPct} {dhiPct} the changes.
   */
  direct: string;
}

/** Processing text of every release that may ship. Add an entry before listing a new release. */
export const RELEASE_TEXT: Record<string, Record<Lang, ReleaseText>> = {
  "2026.2": {
    en: {
      joins:
        "The twelve months are joined with a straight-line blend over the 6 hours either side of each join (in 2026.2 temperature, dew point, humidity, pressure and longwave radiation are each blended on their own, so at a few join hours the humidity does not quite match the temperature and dew point; later releases blend temperature, dew point, pressure and longwave between each month's own continuation and recompute the humidity, so the three always agree).",
      summary: "Release 2026.2 is plain ERA5: no elevation adjustment and no station correction (see below).",
      elevationLimit:
        "Release 2026.2 uses the ERA5 grid point's own terrain height, not the city's elevation. Where they differ (mainly in the north: Duhok, Sulaymaniyah, Erbil, Mosul), temperature can be off by about 0.65 °C per 100 m of difference.",
      direct:
        "Direct normal irradiance comes from ERA5's own direct beam. It is 10 to 18 % higher than the Erbs and Engerer2 models would give from the same global radiation, and 3 to 10 % higher than DIRINT; on clear hours it matches the Ineichen clear-sky model within 4 %. The difference is in partly cloudy and hazy hours, where no ground data exist to say which is right, so Noor keeps ERA5's value. This also explains why station-based TMYx files show 4 to 7.5 % less direct radiation.",
    },
    ar: {
      joins:
        "وتُوصل الأشهر الاثنا عشر بمزج خطي على مدى [[6]] ساعات قبل كل وصلة وبعدها (في الإصدار [[2026.2]] تُمزج درجة الحرارة ونقطة الندى والرطوبة والضغط والإشعاع طويل الموجة كلٌّ على حدة، فلا تطابق الرطوبة تماماً درجة الحرارة ونقطة الندى في بضع ساعات عند الوصلات؛ أما الإصدارات اللاحقة فتمزج درجة الحرارة ونقطة الندى والضغط والإشعاع طويل الموجة بين امتداد كل شهر نفسه ثم تعيد حساب الرطوبة، فتتطابق الثلاثة دائماً).",
      summary: "والإصدار [[2026.2]] هو ERA5 كما هو: بلا تصحيح للارتفاع وبلا تصحيح بالمحطات (انظر أدناه).",
      elevationLimit:
        "يستخدم الإصدار [[2026.2]] ارتفاع التضاريس في نقطة شبكة ERA5 نفسها، لا ارتفاع المدينة. وحيث يختلفان (في الشمال أساساً: دهوك والسليمانية وأربيل والموصل) قد تنحرف درجة الحرارة بنحو [[0.65 °C]] لكل [[100 m]] من الفرق.",
      direct:
        "يأتي الإشعاع المباشر العمودي من الحزمة المباشرة في ERA5 نفسها. وهو أعلى بنسبة [[10]] إلى [[18 %]] مما يعطيه نموذجا Erbs وEngerer2 من الإشعاع الكلي نفسه، وأعلى بنسبة [[3]] إلى [[10 %]] من DIRINT؛ أما في الساعات الصافية فيطابق نموذج السماء الصافية لـ Ineichen ضمن [[4 %]]. والفرق في الساعات الغائمة جزئياً والمغبرة، حيث لا توجد بيانات أرضية تحسم أيهما الصحيح، لذلك يُبقي نور قيمة ERA5. وهذا يفسّر أيضاً لماذا تُظهر ملفات TMYx المبنية على المحطات إشعاعاً مباشراً أقل بنسبة [[4]] إلى [[7.5 %]].",
    },
  },
  // Built by tools/climate/build_epw.py --release 2026.2b (data/epw/2026.2b; see tools/climate/README.md).
  "2026.2b": {
    en: {
      joins:
        "The twelve months are joined over the 6 hours either side of each join: temperature, dew point, pressure and longwave radiation are blended with a cosine weight between each month's own continuation (the real weather of that month's year carried on past the join), the dew point is capped at the dry-bulb temperature and the humidity is recomputed, so the three always agree.",
      summary:
        "Release 2026.2b is ERA5 adjusted to each city's elevation (see Elevation adjustment below), with no station correction. Projects made with 2026.2 keep 2026.2.",
      elevationLimit:
        "Release 2026.2b moves temperature and pressure from the ERA5 grid point's terrain height to the city's elevation with one fixed lapse rate (6.5 K per km). The real lapse rate changes with the season and the hour, so where the two heights differ most (mainly in the north: Duhok, Sulaymaniyah, Erbil, Mosul) part of the difference remains.",
      direct:
        "Direct normal irradiance comes from ERA5's own direct beam. It is 10 to 18 % higher than the Erbs and Engerer2 models would give from the same global radiation, and 3 to 10 % higher than DIRINT; on clear hours it matches the Ineichen clear-sky model within 4 %. The difference is in partly cloudy and hazy hours, where no ground data exist to say which is right, so Noor keeps ERA5's value. This also explains why station-based TMYx files show 4 to 7.5 % less direct radiation.",
    },
    ar: {
      joins:
        "وتُوصل الأشهر الاثنا عشر على مدى [[6]] ساعات قبل كل وصلة وبعدها: تُمزج درجة الحرارة ونقطة الندى والضغط والإشعاع طويل الموجة بوزن جيبي بين امتداد كل شهر نفسه (الطقس الحقيقي لسنة ذلك الشهر بعد الوصلة)، ثم تُحدّ نقطة الندى بدرجة الحرارة الجافة وتُعاد حساب الرطوبة، فتتطابق الثلاثة دائماً.",
      summary:
        "والإصدار [[2026.2b]] هو ERA5 مصحَّحاً إلى ارتفاع كل مدينة (انظر تصحيح الارتفاع أدناه)، بلا تصحيح بالمحطات. وتحتفظ المشاريع المنشأة بالإصدار [[2026.2]] به.",
      elevationLimit:
        "ينقل الإصدار [[2026.2b]] درجة الحرارة والضغط من ارتفاع التضاريس في نقطة شبكة ERA5 إلى ارتفاع المدينة بمعدل تناقص ثابت واحد ([[6.5 K]] لكل كيلومتر). ويتغير معدل التناقص الحقيقي مع الفصل والساعة، فحيث يختلف الارتفاعان أكثر (في الشمال أساساً: دهوك والسليمانية وأربيل والموصل) يبقى جزء من الفرق.",
      direct:
        "يأتي الإشعاع المباشر العمودي من الحزمة المباشرة في ERA5 نفسها. وهو أعلى بنسبة [[10]] إلى [[18 %]] مما يعطيه نموذجا Erbs وEngerer2 من الإشعاع الكلي نفسه، وأعلى بنسبة [[3]] إلى [[10 %]] من DIRINT؛ أما في الساعات الصافية فيطابق نموذج السماء الصافية لـ Ineichen ضمن [[4 %]]. والفرق في الساعات الغائمة جزئياً والمغبرة، حيث لا توجد بيانات أرضية تحسم أيهما الصحيح، لذلك يُبقي نور قيمة ERA5. وهذا يفسّر أيضاً لماذا تُظهر ملفات TMYx المبنية على المحطات إشعاعاً مباشراً أقل بنسبة [[4]] إلى [[7.5 %]].",
    },
  },
  // Built by tools/climate/split_correct.py from 2026.2b with tools/climate/pvgis_sarah3_kd.json.
  "2026.2d": {
    en: {
      joins:
        "The twelve months are joined over the 6 hours either side of each join: temperature, dew point, pressure and longwave radiation are blended with a cosine weight between each month's own continuation (the real weather of that month's year carried on past the join), the dew point is capped at the dry-bulb temperature and the humidity is recomputed, so the three always agree.",
      summary:
        "Release 2026.2d is 2026.2b (ERA5 adjusted to each city's elevation) with the split of solar radiation into direct and diffuse corrected to satellite data. ERA5 gets the total (global horizontal) radiation right within about 3 % but, with too little dust and haze in its aerosols, puts 27-30 % too much into the direct beam and about 28 % too little into diffuse radiation (compared with PVGIS-SARAH3, 2005-2023, at all 18 cities). For each city and calendar month Noor keeps every hour's global radiation and dims the beam by exp(-Δτ × air mass), with Δτ (0.04 to 0.18) chosen so that the month's diffuse share equals the satellite value; the diffuse radiation is what remains. Low sun loses more beam than high sun, as with real dust. Everything else is as in 2026.2b. Projects made with 2026.2 or 2026.2b keep their release.",
      elevationLimit:
        "Release 2026.2d moves temperature and pressure from the ERA5 grid point's terrain height to the city's elevation with one fixed lapse rate (6.5 K per km), as 2026.2b. Its radiation correction is monthly: each month's diffuse share matches the satellite record, but the day-to-day sequence of clear and hazy hours is ERA5's.",
      direct:
        "Direct normal irradiance is ERA5's own direct beam dimmed, city by city and month by month, until the month's diffuse share matches the satellite record (see the release note above). In Baghdad the year's direct normal radiation is {dni} kWh/m² against ERA5's {baseDni} ({dniPct}), and the diffuse horizontal radiation {dhi} kWh/m² against {baseDhi} ({dhiPct}); the global radiation ({ghi} kWh/m²) is unchanged. The correction is fitted to satellite data (PVGIS-SARAH3), not to ground measurements, which are not available for Iraq. Station-based TMYx files have 4 to 7.5 % less direct radiation than ERA5's beam, so this release's direct radiation is now below theirs (see the comparison below).",
    },
    ar: {
      joins:
        "وتُوصل الأشهر الاثنا عشر على مدى [[6]] ساعات قبل كل وصلة وبعدها: تُمزج درجة الحرارة ونقطة الندى والضغط والإشعاع طويل الموجة بوزن جيبي بين امتداد كل شهر نفسه (الطقس الحقيقي لسنة ذلك الشهر بعد الوصلة)، ثم تُحدّ نقطة الندى بدرجة الحرارة الجافة وتُعاد حساب الرطوبة، فتتطابق الثلاثة دائماً.",
      summary:
        "والإصدار [[2026.2d]] هو [[2026.2b]] (ERA5 مصحَّحاً إلى ارتفاع كل مدينة) مع تصحيح تقسيم الإشعاع الشمسي إلى مباشر ومنتشر وفق بيانات الأقمار الصناعية. يقدّر ERA5 الإشعاع الكلي (الأفقي العام) بدقة نحو [[3 %]]، لكنه بسبب قلة الغبار والعوالق في هبائياته يضع في الحزمة المباشرة أكثر من اللازم بنسبة [[27-30 %]] وفي الإشعاع المنتشر أقل بنحو [[28 %]] (مقارنةً بـ PVGIS-SARAH3 للفترة [[2005-2023]] في المدن الثماني عشرة كلها). ولكل مدينة وكل شهر يُبقي نور الإشعاع العام لكل ساعة كما هو، ويُضعف الحزمة المباشرة بالعامل [[exp(-Δτ × air mass)]]، وتُختار [[Δτ]] (من [[0.04]] إلى [[0.18]]) بحيث تساوي حصة الإشعاع المنتشر في الشهر قيمة الأقمار الصناعية؛ والإشعاع المنتشر هو الباقي. فتفقد الشمس المنخفضة من الحزمة أكثر مما تفقده الشمس العالية، كما يفعل الغبار الحقيقي. وكل ما عدا ذلك كما في [[2026.2b]]. وتحتفظ المشاريع المنشأة بالإصدار [[2026.2]] أو [[2026.2b]] بإصدارها.",
      elevationLimit:
        "ينقل الإصدار [[2026.2d]] درجة الحرارة والضغط من ارتفاع التضاريس في نقطة شبكة ERA5 إلى ارتفاع المدينة بمعدل تناقص ثابت واحد ([[6.5 K]] لكل كيلومتر)، كما في [[2026.2b]]. وتصحيحه للإشعاع شهري: تطابق حصة الإشعاع المنتشر في كل شهر سجل الأقمار الصناعية، لكن تتابع الساعات الصافية والمغبرة من يوم إلى آخر هو تتابع ERA5.",
      direct:
        "الإشعاع المباشر العمودي هو الحزمة المباشرة في ERA5 بعد إضعافها، لكل مدينة ولكل شهر، حتى تطابق حصة الإشعاع المنتشر في الشهر سجل الأقمار الصناعية (انظر ملاحظة الإصدار أعلاه). ففي بغداد يبلغ الإشعاع المباشر العمودي في السنة [[{dni}]] كيلوواط ساعة/م² مقابل [[{baseDni}]] في ERA5 ([[{dniPct}]])، والإشعاع الأفقي المنتشر [[{dhi}]] كيلوواط ساعة/م² مقابل [[{baseDhi}]] ([[{dhiPct}]])؛ ويبقى الإشعاع الكلي ([[{ghi}]] كيلوواط ساعة/م²) كما هو. والتصحيح مطابَق لبيانات الأقمار الصناعية (PVGIS-SARAH3) لا لقياسات أرضية، إذ لا تتوفر قياسات أرضية للعراق. وتُظهر ملفات TMYx المبنية على المحطات إشعاعاً مباشراً أقل بنسبة [[4]] إلى [[7.5 %]] من حزمة ERA5، فصار الإشعاع المباشر في هذا الإصدار أدنى منها (انظر المقارنة أدناه).",
    },
  },
};

const MONTHS: Record<Lang, string[]> = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  ar: ["كانون الثاني", "شباط", "آذار", "نيسان", "أيار", "حزيران", "تموز", "آب", "أيلول", "تشرين الأول", "تشرين الثاني", "كانون الأول"],
};

function textOf(release: string, l: Lang): ReleaseText {
  const t = RELEASE_TEXT[release]?.[l];
  if (!t) throw new Error(`Methods has no text for climate release ${release} (src/ui/methods-weather.ts)`);
  return t;
}

/** The Methods "Weather data" method paragraph for a release (default: the manifest default). */
export function weatherMethod(l: Lang, release: string = DEFAULT_RELEASE): string {
  const t = textOf(release, l);
  const info = RELEASE_INFO[release];
  const [from, to] = (info?.period ?? "").split(" to ");
  const months = info?.typicalMonths ? MONTHS[l].map((m, i) => [m, info.typicalMonths![String(i + 1)]] as const) : null;
  if (l === "en") {
    const window = from && to ? ` for ${from} to ${to},` : "";
    const list = months ? ` The typical months are ${months.slice(0, -1).map(([m, y]) => `${m} ${y}`).join(", ")} and ${months[11][0]} ${months[11][1]}.` : "";
    return `The built-in climate files are ERA5 ${release}. All 18 governorate capitals of Iraq are built the same way, with the same ERA5 pipeline. Baghdad, for example, is hourly data from ERA5, the European reanalysis (Copernicus Climate Change Service),${window} taken at the ERA5 grid point nearest the city (the grid is 0.25°, about 25 to 30 km). A typical year is selected month by month with the method of ISO 15927-4, and direct normal irradiance is derived from the ERA5 direct radiation. ${t.joins} The CC-BY change notice in each file's header lists exactly these steps. The result is a standard EPW file.${list} ${t.summary}`;
  }
  const window = from && to ? ` للفترة [[${from}]] إلى [[${to}]]،` : "";
  const list = months ? ` الأشهر النموذجية هي: ${months.map(([m, y]) => `${m} [[${y}]]`).join("، ")}.` : "";
  return `ملفات المناخ المدمجة هي ERA5 ${release}. وتُبنى مراكز المحافظات العراقية الثماني عشرة كلها بالمسار نفسه من ERA5. فمثلاً بغداد: بيانات ساعية من ERA5، إعادة التحليل الأوروبية (خدمة كوبرنيكوس لتغيّر المناخ)،${window} مأخوذة عند أقرب نقطة من شبكة ERA5 إلى المدينة (الشبكة [[0.25°]]، أي نحو [[25]] إلى [[30 km]]). تُختار سنة نموذجية شهراً بشهر بطريقة ISO 15927-4، ويُشتق الإشعاع المباشر العمودي من الإشعاع المباشر في ERA5. ${t.joins} ويذكر إشعار التعديلات (CC-BY) في ترويسة كل ملف هذه الخطوات بالضبط. والناتج ملف EPW قياسي.${list} ${t.summary}`;
}

/** The release a lettered release was made from (its radiation before correction). */
export const RELEASE_BASE: Record<string, string> = { "2026.2d": "2026.2b" };

/**
 * Open horizontal plane against the file's global radiation, Baghdad, whole year, % (Noor's sky
 * with 145 and 577 patches; measured by test/sky.test.ts, which checks these numbers).
 */
export const HORIZONTAL_CHECK: Record<string, [number, number]> = {
  "2026.2": [-0.61, -0.38],
  "2026.2b": [-0.61, -0.38],
  "2026.2d": [-0.63, -0.32],
};

const kwh = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const pct = (v: number) => `${v > 0 ? "+" : "−"}${Math.abs(v).toFixed(0)} %`;

/** Baghdad's annual radiation of a release from its build report, kWh/m². */
export function annualRadiation(release: string = DEFAULT_RELEASE): { ghi: number; dni: number; dhi: number } {
  const a = RELEASE_INFO[release]?.annual;
  if (!a) throw new Error(`Climate release ${release} has no annual radiation in its build report`);
  return a;
}

/** Where the direct radiation of a release comes from (Methods limit), numbers from the build reports. */
export function weatherDirectLimit(l: Lang, release: string = DEFAULT_RELEASE): string {
  const t = textOf(release, l).direct;
  if (!t.includes("{")) return t;
  const a = annualRadiation(release), b = annualRadiation(RELEASE_BASE[release] ?? release);
  const v: Record<string, string> = {
    ghi: kwh(a.ghi), dni: kwh(a.dni), dhi: kwh(a.dhi), baseDni: kwh(b.dni), baseDhi: kwh(b.dhi),
    dniPct: pct(100 * (a.dni / b.dni - 1)), dhiPct: pct(100 * (a.dhi / b.dhi - 1)),
  };
  return t.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? `{${k}}`);
}

/** The two rows of the radiation validation table that quote the climate file (default release). */
export function radiationFileRows(l: Lang, release: string = DEFAULT_RELEASE): [string, string, string, string][] {
  const a = annualRadiation(release), [m1, m2] = HORIZONTAL_CHECK[release] ?? [NaN, NaN];
  const p = (v: number) => `[[${v > 0 ? "+" : "−"}${Math.abs(v).toFixed(2)} %]]`;
  return l === "en"
    ? [
      [`Flat open roof, Baghdad year (release ${release})`, `Global horizontal radiation in the climate file ([[${kwh(a.ghi)}]] kWh/m²)`, "[[2]] sky densities", `${p(m1)} (145 patches), ${p(m2)} (577)`],
      ["Diffuse part on a flat roof", `Diffuse horizontal radiation in the file ([[${kwh(a.dhi)}]] kWh/m²)`, "[[2]]", "[[< 0.001 %]]"],
    ]
    : [
      [`سطح أفقي مكشوف، سنة بغداد (الإصدار [[${release}]])`, `الإشعاع الأفقي الكلي في الملف المناخي ([[${kwh(a.ghi)}]] كيلوواط ساعة/م²)`, "[[2]] دقة سماء", `${p(m1)} (145 رقعة)، ${p(m2)} (577)`],
      ["الجزء المنتشر على سطح أفقي", `الإشعاع الأفقي المنتشر في الملف ([[${kwh(a.dhi)}]] كيلوواط ساعة/م²)`, "[[2]]", "[[< 0.001 %]]"],
    ];
}

/** Release 2026.2 against the Baghdad TMYx 2011-2025 file (global, direct, diffuse, %; Methods weather table). */
const TMYX_VS_2026_2 = { ghi: -0.6, dni: 4.5, dhi: 1.7 };

/**
 * Note of the weather validation table: which release the comparisons were made with, and, for
 * another default, its radiation against TMYx worked out from that comparison and the two files'
 * annual sums (build reports).
 */
export function weatherComparisonNote(l: Lang, release: string = DEFAULT_RELEASE): string {
  const common = l === "en"
    ? "The TMYx files are not bundled; they were used only for this comparison. They are model-based too, not ground measurements. The station comparison sets one typical year against the 15-year station record, so about ±0.5 °C of each difference is year-to-year variation; the stations are 1 to 14 km from the city points."
    : "ملفات TMYx غير مدمجة في البرنامج، واستُخدمت لهذه المقارنة فقط. وهي قائمة على نماذج أيضاً وليست قياسات أرضية. ومقارنة المحطات تضع سنة نموذجية واحدة مقابل سجل المحطة لـ [[15]] سنة، فنحو [[±0.5 °C]] من كل فرق هو تباين بين السنوات؛ وتبعد المحطات [[1]] إلى [[14 km]] عن نقاط المدن.";
  if (release === "2026.2") return l === "en" ? `These comparisons were made with release 2026.2. ${common}` : `أُجريت هذه المقارنات على الإصدار [[2026.2]]. ${common}`;
  const a = annualRadiation(release), o = annualRadiation("2026.2");
  const vs = (k: "ghi" | "dni" | "dhi") => (100 * a[k] * (1 + TMYX_VS_2026_2[k] / 100)) / o[k] - 100;
  const f = (v: number) => `${v > 0 ? "+" : "−"}${Math.abs(v).toFixed(0)} %`;
  return l === "en"
    ? `The comparisons with TMYx and the stations were made with release 2026.2 and have not been run again on ${release} (the TMYx files are not kept with Noor). ${release} has the same global radiation; its temperatures differ only by the elevation adjustment (about 0.65 °C per 100 m between the ERA5 terrain and the city, so mainly in the north). Its direct and diffuse radiation differ: worked out from the 2026.2 comparison and the two files' annual sums, Baghdad's direct radiation is about ${f(vs("dni"))} and its diffuse about ${f(vs("dhi"))} against TMYx. The last row is checked on every file of ${release}. ${common}`
    : `أُجريت المقارنات مع TMYx والمحطات على الإصدار [[2026.2]] ولم تُعَد على [[${release}]] (ملفات TMYx لا تُحفظ مع نور). للإصدار [[${release}]] الإشعاع الكلي نفسه، ولا تختلف درجات حرارته إلا بتصحيح الارتفاع (نحو [[0.65 °C]] لكل [[100 m]] بين تضاريس ERA5 والمدينة، أي في الشمال أساساً). أما إشعاعه المباشر والمنتشر فيختلفان: بحساب مستخرج من مقارنة [[2026.2]] ومن المجموع السنوي في الملفين، يبلغ الإشعاع المباشر في بغداد نحو [[${f(vs("dni"))}]] والمنتشر نحو [[${f(vs("dhi"))}]] مقابل TMYx. والسطر الأخير مفحوص على كل ملفات [[${release}]]. ${common}`;
}

/** The elevation limit of the default release. */
export function weatherElevationLimit(l: Lang, release: string = DEFAULT_RELEASE): string {
  return textOf(release, l).elevationLimit;
}

/**
 * One paragraph for each other shipped release (a project may use one of them): its name, how it
 * was made, and its elevation limit.
 */
export function otherReleaseNotes(l: Lang): string[] {
  return Object.keys(RELEASE_INFO)
    .filter((r) => r !== DEFAULT_RELEASE)
    .map((r) => {
      const t = textOf(r, l);
      return l === "en"
        ? `Projects that use release ${r}: ${t.summary} ${t.joins} ${t.elevationLimit}`
        : `المشاريع التي تستخدم الإصدار [[${r}]]: ${t.summary} ${t.joins} ${t.elevationLimit}`;
    });
}

/** The release the Methods text describes. */
export const METHODS_RELEASE = DEFAULT_RELEASE;
