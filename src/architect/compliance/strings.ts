/**
 * Strings of the green-building pre-checks, English and Arabic (Modern Standard
 * Arabic, Western digits). Pure data; the Arabic table is typed from the English one.
 * Criteria are paraphrased with clause numbers, never reprinted. Trademark use is
 * descriptive only: "LEED compliant" is always scoped to one credit and option.
 */
export interface PStrings {
  title: string;
  intro: string;
  projectType: string;
  projectTypes: { newConstruction: string; healthcare: string };
  loading: string;
  failed: string;
  requirement: string;
  computed: string;
  verdict: string;
  assumed: string;
  notChecked: string;
  statuses: { compliant: string; compliantPending: string; notCompliant: string; level: string; belowMinimum: string; notAvailable: string; needsInput: string; export: string };
  needs: string;
  // LEED
  leedTitle: string;
  leedReq: string[];
  leedReqHealthcare: string;
  leedNeeds: string;
  leedAvg: string;
  leedPerSpace: string;
  leedAseOver: string;
  leedAseNone: string;
  leedCompliant: string;
  leedCompliantExemplary: string;
  leedPending: string;
  leedPendingExemplary: string;
  leedGlareTick: string;
  leedGlareConfirmed: string;
  point1: string;
  point2: string;
  pointsN: string;
  leedNotCompliant: string;
  leedProvisional: string;
  leedProvisionalWhy: { blinds: string; grid: string; workPlane: string; hours: string };
  leedAssumed: string[];
  leedNotChecked: string[];
  colSpace: string;
  colArea: string;
  colSda: string;
  colAse: string;
  // EN 17037
  enTitle: string;
  enReq: string[];
  enNeeds: string;
  enEvMed: string;
  enEvFromIllum: string;
  enEvFromIrr: string;
  enNoEv: string;
  enNearest: string;
  enTargets: string;
  enEra5Low: string;
  enSensitivity: string;
  enSensitivityLevels: string;
  enVerdictSensitivity: string;
  enFutureNotUsed: string;
  enLevel: string;
  enBelow: string;
  enNoData: string;
  enLevels: { high: string; medium: string; minimum: string };
  enAssumed: string[];
  enNotChecked: string[];
  colLevel: string;
  colShares: string;
  // BREEAM
  breeamTitle: string;
  breeamVerdict: string;
  breeamWhy: string[];
  // EDGE
  edgeTitle: string;
  edgeVerdict: string;
  edgeReq: string[];
  edgeFilled: string;
  edgeNotChecked: string[];
  edgeSaveCsv: string;
  edgeSaveJson: string;
  colField: string;
  colValue: string;
  colSource: string;
  sources: { model: string; project: string; blank: string };
  // Iraq 501
  iraqTitle: string;
  iraqVerdict: string;
  iraqWhy: string[];
  saved: string;
  footer: string;
}

export const EN: PStrings = {
  title: "Green-building pre-checks",
  intro: "Per-credit checks of Noor's daylight and envelope numbers against published criteria. Pre-checks, not certification.",
  projectType: "LEED® v4.1 BD+C rating system",
  projectTypes: { newConstruction: "New Construction and other BD+C types", healthcare: "Healthcare" },
  loading: "Reading the site's weather file...",
  failed: "The pre-checks could not be run: {why}",
  requirement: "Requirement",
  computed: "Noor's computed value",
  verdict: "Verdict",
  assumed: "What was assumed",
  notChecked: "What Noor did not check",
  statuses: { compliant: "Compliant (this credit only)", compliantPending: "Compliant pending glare control (this credit only)", notCompliant: "Not compliant", level: "Level reached", belowMinimum: "Below minimum", notAvailable: "Not available", needsInput: "Needs input", export: "Input sheet" },
  needs: "Needs: {what}",
  leedTitle: "LEED® v4.1 BD+C, EQ credit Daylight, Option 1 (sDA and ASE)",
  leedReq: [
    "Average sDA300/50% over the regularly occupied floor area: at least 40 % = 1 point, 55 % = 2 points, 75 % = 3 points.",
    "Every regularly occupied space at sDA300/50% of at least 55 %: 1 more point when the average earns 2 points (exemplary performance at 3).",
    "Any regularly occupied space with ASE1000,250 above 10 %: show how the design addresses glare.",
    "Method: IES LM-83-12 annual simulation, grid no larger than 600 mm at a 762 mm work plane, hourly typical-year weather, 08:00–18:00.",
  ],
  leedReqHealthcare: "Healthcare: average sDA at least 40 % = 1 point, 55 % = 2 points; 75 %, or every space at 55 %, is exemplary performance.",
  leedNeeds: "an annual daylight run (sDA, ASE) with rooms marked regularly occupied (Daylight panel, annual mode).",
  leedAvg: "Average sDA300/50%: {sda} over {area} of regularly occupied floor ({n} spaces).",
  leedPerSpace: "Spaces at sDA ≥ 55 %: {k} of {n}.",
  leedAseOver: "ASE1000,250 above 10 % in: {list}.",
  leedAseNone: "No space has ASE1000,250 above 10 %.",
  leedCompliant: "LEED v4.1 Daylight, Option 1: compliant, {points}",
  leedCompliantExemplary: "LEED v4.1 Daylight, Option 1: compliant, {points}, exemplary-performance level",
  leedPending: "LEED v4.1 Daylight, Option 1: sDA criterion met, {points}; compliant pending the glare-control requirement, which Noor does not check",
  leedPendingExemplary: "LEED v4.1 Daylight, Option 1: sDA criterion met, {points}, exemplary-performance level; compliant pending the glare-control requirement, which Noor does not check",
  leedGlareTick: "I have checked the glare-control requirement myself: glare-control devices in every regularly occupied space, and the design response for spaces with ASE above 10 %",
  leedGlareConfirmed: "Glare-control requirement confirmed by the user, not checked by Noor.",
  point1: "1 point",
  point2: "2 points",
  pointsN: "{n} points",
  leedNotCompliant: "LEED v4.1 Daylight, Option 1: not compliant (average sDA {sda}, below 40 %)",
  leedProvisional: " (provisional: {why})",
  leedProvisionalWhy: {
    blinds: "the LM-83 operable-blind rule was not applied, so sDA may be higher than LM-83 gives",
    grid: "grid cells larger than 600 mm",
    workPlane: "work plane {h} m, LEED asks 0.762 m",
    hours: "occupied hours {s}:00–{e}:00, LM-83 uses 08:00–18:00",
  },
  leedAssumed: [
    "Regularly occupied spaces as marked in the model.",
    "Materials (reflectance, glass transmittance) from Noor's material library.",
  ],
  leedNotChecked: [
    "Glare-control devices in regularly occupied spaces (credit requirement).",
    "The glare design response for spaces with ASE above 10 %.",
    "Furniture and partitions, unless modelled.",
    "Documentation and GBCI review: the points shown are what the criteria give for these numbers, not points awarded.",
    "Options 2 (illuminance calculation) and 3 (measurement).",
  ],
  colSpace: "Space",
  colArea: "Area, m²",
  colSda: "sDA",
  colAse: "ASE",
  enTitle: "EN 17037:2018 (A1:2021 not checked), daylight provision (clause 5.1, Annex A)",
  enReq: [
    "Table A.1, vertical and inclined openings, for half of the daylight hours: Minimum 300 lx on 50 % and 100 lx on 95 % of the reference plane; Medium 500 lx and 300 lx; High 750 lx and 500 lx.",
    "Table A.2, horizontal openings: 300 / 500 / 750 lx on 95 % of the plane.",
    "Daylight-factor method (Annex B.3): target D = illuminance ÷ E_v,d,med × 100 %, E_v,d,med being the site's median diffuse horizontal illuminance over the daylight hours.",
  ],
  enNeeds: "a daylight-factor run (or climate-based illuminance fractions) on a sensor grid with rooms (Daylight panel).",
  enEvMed: "E_v,d,med for this site: {lux} lx ({label}).",
  enEvFromIllum: "Median of the 4380 highest hourly diffuse horizontal illuminances of the climate file (Annex B.4).",
  enEvFromIrr: "The climate file has no diffuse illuminance: median of the 4380 highest hourly diffuse irradiances × 110 lm/W (Annex B.4, Note 1).",
  enNoEv: "E_v,d,med could not be computed from the climate file.",
  enNearest: "Table A.3 lists only CEN national capitals; this site (latitude {lat}°) is not in it. Nearest latitude in the table: {city} ({clat}°), E_v,d,med {lux} lx, for comparison only.",
  enTargets: "Daylight factor targets here: Minimum {mt} % / {mm} %, Medium {dt} % / {dm} %, High {ht} % / {hm} % (target / minimum target).",
  enEra5Low: "Uncertain: this value comes from ERA5 diffuse irradiance, which is likely too low in dusty, aerosol-laden climates (ERA5 uses an aerosol climatology, so direct sun tends to be too high and diffuse too low). E_v,d,med may be roughly 30–45 % low (an estimate), which makes the targets above stricter than they should be. The climate-based method (Annex B.2) does not use E_v,d,med.",
  enSensitivity: "Sensitivity check with {city}'s E_v,d,med from Table A.3 ({lux} lx): Minimum {mt} % / {mm} %, Medium {dt} % / {dm} %, High {ht} % / {hm} %.",
  enSensitivityLevels: "With {city}'s value, the lowest daylight-factor space would be {low} ({k} of {n} spaces at that level).",
  enVerdictSensitivity: " (with {city}'s Table A.3 value: lowest {level})",
  enFutureNotUsed: "The project uses a future weather file; E_v,d,med is still taken from the present-day file on purpose (it is a property of the site's present climate).",
  enLevel: "EN 17037 daylight provision: {level} in {k} of {n} spaces; lowest: {low}",
  enBelow: "below minimum",
  enNoData: "no usable sensor data",
  enLevels: { high: "High", medium: "Medium", minimum: "Minimum" },
  enAssumed: [
    "Daylight hours and E_v,d,med from the site's present-day climate file (as shipped, not a future weather file) by the standard's own rule (Baghdad is not in Table A.3).",
    "Sensor grid and work-plane height as set in the Daylight panel (the standard's reference plane is 0.85 m).",
  ],
  enNotChecked: [
    "Views out, exposure to sunlight and protection from glare (clauses 5.2–5.4).",
    "The reference-plane margin near walls, as the national annex or project defines it.",
    "Whether A1:2021 changed Table A.1 or A.3 (values here are those printed in EN 17037:2018).",
  ],
  colLevel: "Level",
  colShares: "Area meeting target / minimum (Medium)",
  breeamTitle: "BREEAM® UK New Construction 2018, Hea 01 Visual comfort (daylighting)",
  breeamVerdict: "Not available",
  breeamWhy: [
    "The daylighting criteria differ by building type and by share of the floor area, in tables of the BREEAM UK NC 2018 technical manual. Noor has not yet transcribed and verified those tables from BRE's manual, so it gives no result.",
    "The daylight factors and illuminances this check would need are already computed by the Daylight panel.",
  ],
  edgeTitle: "EDGE input sheet (IFC EDGE app, Design page and envelope measures)",
  edgeVerdict: "Input sheet: the values to type into the EDGE app. No EDGE result is computed here; EDGE results come only from the EDGE app.",
  edgeReq: [
    "Design page: location, building data (area, floors, floor-to-floor height, roof area, building length per orientation).",
    "Envelope measures EEM01 window-to-wall ratio, EEM02 roof reflectance, EEM03 wall reflectivity, EEM04 shading factor, EEM05 roof U-value, EEM08 wall U-value, EEM09 glass U-value and SHGC (codes as in the EDGE User Guide v3; they may differ by building type).",
  ],
  edgeFilled: "{k} of {n} fields filled from the model or project; the rest are blank for you to enter.",
  edgeNotChecked: ["Water and materials measures.", "EDGE's base case and savings: computed only by the EDGE app."],
  edgeSaveCsv: "Save input sheet (CSV)",
  edgeSaveJson: "Save input sheet (JSON)",
  colField: "Field",
  colValue: "Value",
  colSource: "From",
  sources: { model: "model", project: "project", blank: "blank" },
  iraqTitle: "Iraqi Thermal Insulation Code 501 (2013), envelope U-values",
  iraqVerdict: "Not available yet",
  iraqWhy: [
    "The allowable U-value tables of code 501 have not yet been read from the printed code and double-checked; the online copy could not be read reliably.",
    "Its legal status (mandatory or reference) is to be confirmed with the Ministry of Construction and Housing.",
  ],
  saved: "Saved: {label}",
  footer: "Pre-design check computed by Noor from the published criteria. Not a certification review; LEED® is a registered trademark of the U.S. Green Building Council; BREEAM® is a registered trademark of BRE; EDGE is a trademark of IFC. No endorsement is implied.",
};

export const AR: PStrings = {
  title: "فحوص أولية للأبنية الخضراء",
  intro: "فحص لكل بند على حدة لأرقام نور في الإضاءة الطبيعية والغلاف مقابل المعايير المنشورة. فحوص أولية، وليست شهادة.",
  projectType: "نظام تقييم LEED® v4.1 BD+C",
  projectTypes: { newConstruction: "إنشاء جديد وأنواع BD+C الأخرى", healthcare: "الرعاية الصحية" },
  loading: "جارٍ قراءة ملف الطقس للموقع...",
  failed: "تعذّر إجراء الفحوص الأولية: {why}",
  requirement: "المتطلب",
  computed: "القيمة التي حسبها نور",
  verdict: "النتيجة",
  assumed: "ما افتُرض",
  notChecked: "ما لم يفحصه نور",
  statuses: { compliant: "مطابق (لهذا البند فقط)", compliantPending: "مطابق بشرط التحكم بالوهج (لهذا البند فقط)", notCompliant: "غير مطابق", level: "المستوى المحقَّق", belowMinimum: "دون الحد الأدنى", notAvailable: "غير متاح", needsInput: "يحتاج مدخلات", export: "ورقة مدخلات" },
  needs: "يحتاج: {what}",
  leedTitle: "LEED® v4.1 BD+C، بند EQ الإضاءة الطبيعية، الخيار 1 (sDA وASE)",
  leedReq: [
    "متوسط sDA300/50% على مساحة الأرضية المشغولة بانتظام: 40 % على الأقل = نقطة، 55 % = نقطتان، 75 % = 3 نقاط.",
    "كل فضاء مشغول بانتظام بقيمة sDA300/50% لا تقل عن 55 %: نقطة إضافية عندما يعطي المتوسط نقطتين (أداء استثنائي عند 3).",
    "أي فضاء مشغول بانتظام تتجاوز فيه ASE1000,250 نسبة 10 %: يجب بيان كيف يعالج التصميم الوهج.",
    "الطريقة: محاكاة سنوية وفق IES LM-83-12، شبكة لا تزيد على 600 مم على مستوى عمل 762 مم، طقس سنة نموذجية ساعي، 08:00–18:00.",
  ],
  leedReqHealthcare: "الرعاية الصحية: متوسط sDA لا يقل عن 40 % = نقطة، 55 % = نقطتان؛ 75 %، أو كل فضاء عند 55 %، أداء استثنائي.",
  leedNeeds: "تشغيل إضاءة طبيعية سنوي (sDA وASE) مع تعليم الغرف المشغولة بانتظام (لوحة الإضاءة الطبيعية، الوضع السنوي).",
  leedAvg: "متوسط sDA300/50%: {sda} على {area} من الأرضية المشغولة بانتظام ({n} فضاءات).",
  leedPerSpace: "فضاءات sDA فيها ≥ 55 %: {k} من {n}.",
  leedAseOver: "ASE1000,250 فوق 10 % في: {list}.",
  leedAseNone: "لا يوجد فضاء تتجاوز فيه ASE1000,250 نسبة 10 %.",
  leedCompliant: "LEED v4.1 الإضاءة الطبيعية، الخيار 1: مطابق، {points}",
  leedCompliantExemplary: "LEED v4.1 الإضاءة الطبيعية، الخيار 1: مطابق، {points}، بمستوى الأداء الاستثنائي",
  leedPending: "LEED v4.1 الإضاءة الطبيعية، الخيار 1: تحقق معيار sDA، {points}؛ المطابقة مشروطة بمتطلب التحكم بالوهج الذي لا يفحصه نور",
  leedPendingExemplary: "LEED v4.1 الإضاءة الطبيعية، الخيار 1: تحقق معيار sDA، {points}، بمستوى الأداء الاستثنائي؛ المطابقة مشروطة بمتطلب التحكم بالوهج الذي لا يفحصه نور",
  leedGlareTick: "تحققتُ بنفسي من متطلب التحكم بالوهج: أجهزة التحكم بالوهج في كل فضاء مشغول بانتظام، ومعالجة التصميم للفضاءات التي تتجاوز فيها ASE نسبة 10 %",
  leedGlareConfirmed: "أكّد المستخدم متطلب التحكم بالوهج، ولم يفحصه نور.",
  point1: "نقطة واحدة",
  point2: "نقطتان",
  pointsN: "{n} نقاط",
  leedNotCompliant: "LEED v4.1 الإضاءة الطبيعية، الخيار 1: غير مطابق (متوسط sDA {sda}، أقل من 40 %)",
  leedProvisional: " (مؤقت: {why})",
  leedProvisionalWhy: {
    blinds: "لم تُطبَّق قاعدة الستائر المتحركة في LM-83، لذا قد تكون sDA أعلى مما يعطيه LM-83",
    grid: "خلايا الشبكة أكبر من 600 مم",
    workPlane: "مستوى العمل {h} م، وLEED يطلب 0.762 م",
    hours: "ساعات الإشغال {s}:00–{e}:00، وLM-83 يستخدم 08:00–18:00",
  },
  leedAssumed: [
    "الفضاءات المشغولة بانتظام كما عُلِّمت في النموذج.",
    "المواد (الانعكاسية ونفاذية الزجاج) من مكتبة مواد نور.",
  ],
  leedNotChecked: [
    "أجهزة التحكم بالوهج في الفضاءات المشغولة بانتظام (متطلب البند).",
    "معالجة الوهج في الفضاءات التي تتجاوز فيها ASE نسبة 10 %.",
    "الأثاث والقواطع، ما لم تُنمذَج.",
    "التوثيق ومراجعة GBCI: النقاط المعروضة هي ما تعطيه المعايير لهذه الأرقام، وليست نقاطًا ممنوحة.",
    "الخياران 2 (حساب الاستضاءة) و3 (القياس).",
  ],
  colSpace: "الفضاء",
  colArea: "المساحة، م²",
  colSda: "sDA",
  colAse: "ASE",
  enTitle: "EN 17037:2018 (لم يُفحص A1:2021)، توفير الإضاءة الطبيعية (البند 5.1، الملحق A)",
  enReq: [
    "الجدول A.1، الفتحات الرأسية والمائلة، لنصف ساعات النهار: الأدنى 300 لكس على 50 % و100 لكس على 95 % من مستوى المرجع؛ المتوسط 500 و300 لكس؛ العالي 750 و500 لكس.",
    "الجدول A.2، الفتحات الأفقية: 300 / 500 / 750 لكس على 95 % من المستوى.",
    "طريقة معامل الإضاءة النهارية (الملحق B.3): المعامل المستهدف = الاستضاءة ÷ E_v,d,med × 100 %، حيث E_v,d,med وسيط الاستضاءة الأفقية المنتشرة للموقع خلال ساعات النهار.",
  ],
  enNeeds: "تشغيل معامل إضاءة نهارية (أو نسب استضاءة مناخية) على شبكة حساسات مع الغرف (لوحة الإضاءة الطبيعية).",
  enEvMed: "E_v,d,med لهذا الموقع: {lux} لكس ({label}).",
  enEvFromIllum: "وسيط أعلى 4380 قيمة ساعية للاستضاءة الأفقية المنتشرة في ملف المناخ (الملحق B.4).",
  enEvFromIrr: "لا يحوي ملف المناخ استضاءة منتشرة: وسيط أعلى 4380 قيمة ساعية للإشعاع المنتشر × 110 لومن/واط (الملحق B.4، الملاحظة 1).",
  enNoEv: "تعذّر حساب E_v,d,med من ملف المناخ.",
  enNearest: "يذكر الجدول A.3 العواصم الوطنية لأعضاء CEN فقط؛ هذا الموقع (خط العرض {lat}°) ليس فيه. أقرب خط عرض في الجدول: {city} ({clat}°)، E_v,d,med {lux} لكس، للمقارنة فقط.",
  enTargets: "معاملات الإضاءة المستهدفة هنا: الأدنى {mt} % / {mm} %، المتوسط {dt} % / {dm} %، العالي {ht} % / {hm} % (الهدف / الحد الأدنى للهدف).",
  enEra5Low: "قيمة غير مؤكدة: مصدرها الإشعاع المنتشر في ERA5، وهو على الأرجح منخفض جدًا في المناخات المغبرة المحمّلة بالهباء (يستخدم ERA5 هباءً مناخيًا، فيميل الإشعاع المباشر إلى الارتفاع والمنتشر إلى الانخفاض). قد تكون E_v,d,med أقل بنحو 30–45 % (تقدير)، فتصبح الأهداف أعلاه أشد مما ينبغي. الطريقة المناخية (الملحق B.2) لا تستعمل E_v,d,med.",
  enSensitivity: "فحص الحساسية بقيمة E_v,d,med لـ{city} من الجدول A.3 ({lux} لكس): الأدنى {mt} % / {mm} %، المتوسط {dt} % / {dm} %، العالي {ht} % / {hm} %.",
  enSensitivityLevels: "بقيمة {city}، يكون أدنى فضاء بطريقة معامل الإضاءة {low} ({k} من {n} فضاءات بذلك المستوى).",
  enVerdictSensitivity: " (بقيمة {city} من الجدول A.3: الأدنى {level})",
  enFutureNotUsed: "يستعمل المشروع ملف طقس مستقبليًا؛ ومع ذلك تؤخذ E_v,d,med عمدًا من ملف المناخ الحالي (فهي خاصية لمناخ الموقع الحالي).",
  enLevel: "توفير الإضاءة الطبيعية وفق EN 17037: {level} في {k} من {n} فضاءات؛ الأدنى: {low}",
  enBelow: "دون الحد الأدنى",
  enNoData: "لا بيانات حساسات صالحة",
  enLevels: { high: "عالٍ", medium: "متوسط", minimum: "أدنى" },
  enAssumed: [
    "ساعات النهار وE_v,d,med من ملف المناخ الحالي للموقع (كما يُشحن، لا ملف طقس مستقبلي) وفق قاعدة المعيار نفسه (بغداد ليست في الجدول A.3).",
    "شبكة الحساسات وارتفاع مستوى العمل كما ضُبطت في لوحة الإضاءة الطبيعية (مستوى المرجع في المعيار 0.85 م).",
  ],
  enNotChecked: [
    "الإطلالة، والتعرض لأشعة الشمس، والحماية من الوهج (البنود 5.2–5.4).",
    "الهامش القريب من الجدران في مستوى المرجع، كما يحدده الملحق الوطني أو المشروع.",
    "ما إذا غيّر التعديل A1:2021 الجدول A.1 أو A.3 (القيم هنا كما طُبعت في EN 17037:2018).",
  ],
  colLevel: "المستوى",
  colShares: "المساحة المحققة للهدف / للحد الأدنى (المتوسط)",
  breeamTitle: "BREEAM® UK للإنشاء الجديد 2018، Hea 01 الراحة البصرية (الإضاءة الطبيعية)",
  breeamVerdict: "غير متاح",
  breeamWhy: [
    "تختلف معايير الإضاءة الطبيعية حسب نوع المبنى ونسبة مساحة الأرضية، في جداول الدليل الفني BREEAM UK NC 2018. لم ينقل نور تلك الجداول من دليل BRE ولم يتحقق منها بعد، لذا لا يعطي نتيجة.",
    "معاملات الإضاءة والاستضاءات التي يحتاجها هذا الفحص تحسبها لوحة الإضاءة الطبيعية أصلًا.",
  ],
  edgeTitle: "ورقة مدخلات EDGE (تطبيق EDGE من IFC، صفحة التصميم وتدابير الغلاف)",
  edgeVerdict: "ورقة مدخلات: القيم التي تُدخَل في تطبيق EDGE. لا تُحسب هنا أي نتيجة EDGE؛ نتائج EDGE تأتي من تطبيق EDGE وحده.",
  edgeReq: [
    "صفحة التصميم: الموقع، وبيانات المبنى (المساحة، الطوابق، الارتفاع بين الطوابق، مساحة السقف، طول المبنى لكل اتجاه).",
    "تدابير الغلاف EEM01 نسبة النوافذ إلى الجدران، EEM02 انعكاسية السقف، EEM03 انعكاسية الجدران، EEM04 معامل التظليل، EEM05 قيمة U للسقف، EEM08 قيمة U للجدران، EEM09 قيمة U للزجاج وSHGC (الرموز كما في دليل مستخدم EDGE الإصدار 3؛ قد تختلف حسب نوع المبنى).",
  ],
  edgeFilled: "{k} من {n} حقلًا مُلئت من النموذج أو المشروع؛ والباقي فارغ لتدخله أنت.",
  edgeNotChecked: ["تدابير المياه والمواد.", "الحالة الأساس والوفورات في EDGE: يحسبها تطبيق EDGE وحده."],
  edgeSaveCsv: "حفظ ورقة المدخلات (CSV)",
  edgeSaveJson: "حفظ ورقة المدخلات (JSON)",
  colField: "الحقل",
  colValue: "القيمة",
  colSource: "المصدر",
  sources: { model: "النموذج", project: "المشروع", blank: "فارغ" },
  iraqTitle: "مدونة العزل الحراري العراقية م.ب.ع 501 (2013)، قيم U للغلاف",
  iraqVerdict: "غير متاح بعد",
  iraqWhy: [
    "لم تُقرأ بعد جداول قيم U المسموح بها في المدونة 501 من النسخة المطبوعة ولم يُتحقق منها مرتين؛ تعذّرت قراءة النسخة الإلكترونية بموثوقية.",
    "وضعها القانوني (إلزامية أم مرجعية) يحتاج تأكيدًا من وزارة الإعمار والإسكان.",
  ],
  saved: "حُفظ: {label}",
  footer: "فحص أولي للتصميم حسبه نور من المعايير المنشورة. ليس مراجعة للشهادة؛ LEED® علامة مسجلة لمجلس الأبنية الخضراء الأمريكي؛ BREEAM® علامة مسجلة لـBRE؛ EDGE علامة تجارية لمؤسسة التمويل الدولية. لا يُقصد أي تأييد.",
};

export const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ""));
