/**
 * Strings of the overheating check, English and Arabic (Modern Standard Arabic,
 * Western digits). Pure data; the Arabic table is typed from the English one.
 * {x} marks a value filled in by fill().
 */
export interface OStrings {
  title: string;
  intro: string;
  needsTitle: string;
  needs: string[];
  waiting: string;
  loading: string;
  failed: string;
  badInput: string;
  thresholds: string;
  thresholdsHint: string;
  hours: string;
  hoursOccupied: string;
  hoursAll: string;
  period: string;
  periodYear: string;
  periodSummer: string;
  category: string;
  categories: { I: string; II: string; III: string };
  siteTitle: string;
  siteFrom: { result: string; resultDryBulb: string; climate: string };
  siteMonthly: string;
  siteAbove: string;
  siteNoneAbove: string;
  siteBelow: string;
  siteMeaning: string;
  notFreeRunning: string;
  source: string;
  roomsTitle: string;
  colRoom: string;
  colRole: string;
  colHours: string;
  colDegreeHours: string;
  colLongest: string;
  roles: { nonDomestic: string; living: string; kitchen: string; bedroom: string };
  lights: { red: string; amber: string; green: string; grey: string };
  counted: string;
  occupancyAssumed: string;
  exposureLine: string;
  longestAt: string;
  tm52Title: string;
  tm59aTitle: string;
  tm59bTitle: string;
  notApplicable: string;
  partial: string;
  partialHot: string;
  notFreeRunningTm52: string;
  notFreeRunningTm59: string;
  listSep: string;
  degC: string;
  applicable: string;
  noValidHours: string;
  infoOnly: string;
  c1: string;
  c2: string;
  c3: string;
  pass: string;
  fail: string;
  tm52Pass: string;
  tm52Fail: string;
  tm59aPass: string;
  tm59aFail: string;
  tm59b: string;
  saveSummary: string;
  saveHourly: string;
  saved: string;
  methodTitle: string;
  method: string[];
  months: string[];
}

export const EN: OStrings = {
  title: "Overheating check",
  intro: "Hours each room spends above fixed indoor temperatures, and CIBSE TM52/TM59 where those methods apply.",
  needsTitle: "What this check needs",
  needs: [
    "Hourly operative temperature of each room for a full year (8760 hours) from a free-running energy run (no cooling).",
    "Which hours each room is occupied (from the room's schedule). Without it every hour counts.",
    "Room type for TM59 homes (living room, kitchen, bedroom); other rooms use TM52.",
  ],
  waiting: "No energy result yet. The site's running-mean numbers below are computed from the project climate now; the room results appear when an energy run supplies hourly temperatures.",
  loading: "Reading the site's weather file...",
  failed: "The check could not be run: {why}",
  badInput: "The energy result cannot be used: {why}",
  thresholds: "Fixed thresholds, °C operative",
  thresholdsHint: "Up to 8 values, separated by commas.",
  hours: "Hours counted",
  hoursOccupied: "Occupied hours",
  hoursAll: "All hours",
  period: "Period",
  periodYear: "Whole year",
  periodSummer: "1 May to 30 September",
  category: "TM52 category (EN 16798-1)",
  categories: { I: "I (Tmax = comfort + 2 K)", II: "II (Tmax = comfort + 3 K, TM52 default)", III: "III (Tmax = comfort + 4 K)" },
  siteTitle: "Does TM52/TM59 apply at this site?",
  siteFrom: { result: "Running mean from the energy result.", resultDryBulb: "Running mean computed from the energy result's outdoor temperature.", climate: "Running mean computed from the project climate ({label})." },
  siteMonthly: "Mean running mean outdoor temperature (EN 16798-1 B.2.2, α = 0.8): {list}.",
  siteAbove: "On {n} of {days} days between 1 May and 30 September ({from} to {to}) the running mean is above 30 °C (highest {max} °C). The adaptive limit of EN 16798-1, on which TM52 and TM59 rest, is defined only for a running mean of 10 to 30 °C, so TM52/TM59 do not apply on those days. Noor does not extrapolate them; the fixed-temperature hours are the result there.",
  siteNoneAbove: "The running mean stays within 10–30 °C on every day from 1 May to 30 September (highest {max} °C): TM52/TM59 apply over the whole assessment period.",
  siteBelow: "On {n} days it is below 10 °C; those days are not assessed either.",
  siteMeaning: "TM52 and TM59 are for free-running rooms. In a room that is air-conditioned when power is available, read them as \"what happens when the cooling is off\".",
  notFreeRunning: "This energy result is not free-running ({mode}). TM52 and TM59 (a) are tests for free-running rooms: below they are shown for information only, with no pass or fail.",
  source: "Temperatures from: {source}",
  roomsTitle: "Rooms",
  colRoom: "Room",
  colRole: "Type",
  colHours: "h > {t} °C",
  colDegreeHours: "°C·h > {t} °C",
  colLongest: "Longest run > {t} °C",
  roles: { nonDomestic: "Non-domestic (TM52)", living: "Living room (TM59)", kitchen: "Kitchen (TM59)", bedroom: "Bedroom (TM59)" },
  lights: { red: "Overheating", amber: "Hours above a threshold", green: "No hour above the thresholds", grey: "No hours counted" },
  counted: "{n} hours counted.",
  occupancyAssumed: "Occupancy not given: every hour counted as occupied (assumed).",
  exposureLine: "Above {t} °C: {h} h ({pct} of counted hours), {dh} °C·h, longest run {run} h",
  longestAt: " starting {date} {hour}:00",
  tm52Title: "CIBSE TM52 (2013), section 6.1.2",
  tm59aTitle: "CIBSE TM59 (2017), criterion (a)",
  tm59bTitle: "CIBSE TM59 (2017), criterion (b)",
  notApplicable: "Not applicable: on {pct} of the occupied hours from 1 May to 30 September ({out} of {all} h) the running mean is outside 10–30 °C. No pass or fail is given.",
  partial: "Assessed over {valid} of {all} occupied hours; {out} h on days with a running mean outside 10–30 °C are left out.",
  partialHot: "No pass is given: {hot} of the {out} hours left out are on the hottest days (running mean above 30 °C), so the criteria cover only the cooler {pct} of the season. Shown for information only (Noor's rule, not in TM52). A fail would still be shown.",
  notFreeRunningTm52: "This run is not free-running, so TM52 (for free-running rooms) is not the right test here: no pass or fail is given.",
  notFreeRunningTm59: "This run is not free-running. For homes that are mechanically ventilated or cooled, TM59 uses a different, fixed test (CIBSE Guide A: operative temperature not above 26 °C for more than 3 % of the annual occupied hours), which Noor does not compute here; TM59 (a) is not the right test, so no pass or fail is given.",
  listSep: ", ",
  degC: "°C",
  applicable: "Assessed over all {all} occupied hours from 1 May to 30 September.",
  noValidHours: "No occupied hour from 1 May to 30 September has a running mean within 10–30 °C: nothing to assess.",
  infoOnly: "For information, over the {valid} valid hours only:",
  c1: "Criterion 1, hours with ΔT ≥ 1 K: {h} h, limit 3 % = {limit} h: {v}",
  c2: "Criterion 2, daily weighted exceedance: highest {we} (limit 6), {days} days above: {v}",
  c3: "Criterion 3, ΔT above 4 K: {h} h (largest ΔT {d} K): {v}",
  pass: "pass",
  fail: "fail",
  tm52Pass: "TM52: not overheating over the assessed hours ({n} of 3 criteria failed; overheating means 2 or more).",
  tm52Fail: "TM52: overheating ({n} of 3 criteria failed).",
  tm59aPass: "TM59 (a): pass over the assessed hours.",
  tm59aFail: "TM59 (a): fail.",
  tm59b: "TM59 (b): {h} of {n} night hours (22:00–07:00, all year) above 26 °C; limit 32 h (1 %): {v}",
  saveSummary: "Save summary (CSV)",
  saveHourly: "Save hourly data (CSV)",
  saved: "Saved: {label}",
  methodTitle: "Method",
  method: [
    "Fixed thresholds: hours with operative temperature above each threshold, degree-hours Σ(T − threshold) and the longest run of consecutive hours, over the hours and period chosen. No standard sets these thresholds; they are for comparing designs.",
    "Adaptive limit: comfort temperature 0.33·Trm + 18.8 °C, Tmax = comfort + 2/3/4 K for Category I/II/III (EN 16798-1:2019 Annex B.2.2), defined for a running mean Trm of 10–30 °C only. Trm is the exponentially weighted running mean of daily mean outdoor temperature with α = 0.8.",
    "TM52 (CIBSE TM52:2013 section 6.1.2), occupied hours 1 May–30 September, ΔT = Top − Tmax rounded to whole degrees: 1) hours with ΔT ≥ 1 K at most 3 % of occupied hours; 2) daily weighted exceedance Σ(hours × ΔT) at most 6 in every day; 3) ΔT never above 4 K. Failing two or more criteria means overheating.",
    "TM59 (CIBSE TM59:2017): (a) living rooms, kitchens and bedrooms: TM52 criterion 1 at Category II; (b) bedrooms: above 26 °C for at most 1 % of the annual hours 22:00–07:00 (33 hours or more fail).",
    "Hours on days with a running mean outside 10–30 °C are left out of TM52 and TM59 (a). Noor's own rules, not part of TM52 or TM59: when more than 20 % of the assessed hours are left out, no pass or fail is shown; when any left-out hour is on a day with a running mean above 30 °C (the hottest days), no pass is shown. Criterion 1's 3 % is taken over the hours assessed (IES VE's reading of TM52: \"3 % of available hours\").",
    "Pre-design check computed by Noor from the published criteria; not a compliance submission.",
  ],
  months: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
};

export const AR: OStrings = {
  title: "فحص ارتفاع الحرارة الداخلية",
  intro: "عدد الساعات التي تقضيها كل غرفة فوق درجات حرارة داخلية ثابتة، ومعايير CIBSE TM52/TM59 حيث تنطبق.",
  needsTitle: "ما يحتاجه هذا الفحص",
  needs: [
    "درجة الحرارة التشغيلية لكل غرفة لكل ساعة من سنة كاملة (8760 ساعة) من تشغيل طاقة حر بلا تبريد.",
    "ساعات إشغال كل غرفة (من جدول الغرفة). بدونها تُحسب كل الساعات.",
    "نوع الغرفة لمساكن TM59 (معيشة، مطبخ، نوم)؛ الغرف الأخرى تستخدم TM52.",
  ],
  waiting: "لا توجد نتيجة طاقة بعد. أرقام المتوسط المتحرك للموقع أدناه محسوبة الآن من مناخ المشروع؛ وتظهر نتائج الغرف عندما يوفر تشغيل الطاقة درجات الحرارة الساعية.",
  loading: "جارٍ قراءة ملف الطقس للموقع...",
  failed: "تعذّر إجراء الفحص: {why}",
  badInput: "لا يمكن استخدام نتيجة الطاقة: {why}",
  thresholds: "حدود ثابتة، °م تشغيلية",
  thresholdsHint: "حتى 8 قيم تفصل بينها فواصل.",
  hours: "الساعات المحسوبة",
  hoursOccupied: "ساعات الإشغال",
  hoursAll: "كل الساعات",
  period: "الفترة",
  periodYear: "السنة كاملة",
  periodSummer: "من 1 أيار إلى 30 أيلول",
  category: "فئة TM52 (EN 16798-1)",
  categories: { I: "I (الحد الأعلى = الراحة + 2 ك)", II: "II (الحد الأعلى = الراحة + 3 ك، افتراضي TM52)", III: "III (الحد الأعلى = الراحة + 4 ك)" },
  siteTitle: "هل ينطبق TM52/TM59 في هذا الموقع؟",
  siteFrom: { result: "المتوسط المتحرك من نتيجة الطاقة.", resultDryBulb: "المتوسط المتحرك محسوب من حرارة الهواء الخارجي في نتيجة الطاقة.", climate: "المتوسط المتحرك محسوب من مناخ المشروع ({label})." },
  siteMonthly: "متوسط المتوسط المتحرك لحرارة الهواء الخارجي (EN 16798-1 البند B.2.2، α = 0.8): {list}.",
  siteAbove: "في {n} من {days} يومًا بين 1 أيار و30 أيلول (من {from} إلى {to}) يتجاوز المتوسط المتحرك 30 °م (أعلاه {max} °م). الحد التكيفي في EN 16798-1، الذي يقوم عليه TM52 وTM59، معرَّف فقط لمتوسط متحرك بين 10 و30 °م، لذا لا ينطبق TM52/TM59 في تلك الأيام. لا يمدّ نور المعادلة خارج مداها؛ النتيجة هناك هي ساعات تجاوز الحدود الثابتة.",
  siteNoneAbove: "يبقى المتوسط المتحرك بين 10 و30 °م في كل يوم من 1 أيار إلى 30 أيلول (أعلاه {max} °م): ينطبق TM52/TM59 على فترة التقييم كلها.",
  siteBelow: "في {n} يومًا يقل عن 10 °م؛ ولا تُقيَّم تلك الأيام أيضًا.",
  siteMeaning: "TM52 وTM59 للغرف غير المكيّفة. في غرفة تُكيَّف عند توفر الكهرباء، اقرأهما على أنهما \"ما يحدث عند انقطاع التبريد\".",
  notFreeRunning: "نتيجة الطاقة هذه ليست تشغيلًا حرًا ({mode}). TM52 وTM59 (a) اختباران للغرف غير المكيّفة: يُعرضان أدناه للعلم فقط، بلا نجاح ولا رسوب.",
  source: "درجات الحرارة من: {source}",
  roomsTitle: "الغرف",
  colRoom: "الغرفة",
  colRole: "النوع",
  colHours: "ساعات > {t} °م",
  colDegreeHours: "°م·ساعة > {t} °م",
  colLongest: "أطول فترة > {t} °م",
  roles: { nonDomestic: "غير سكنية (TM52)", living: "غرفة معيشة (TM59)", kitchen: "مطبخ (TM59)", bedroom: "غرفة نوم (TM59)" },
  lights: { red: "ارتفاع مفرط في الحرارة", amber: "ساعات فوق أحد الحدود", green: "لا ساعات فوق الحدود", grey: "لا ساعات محسوبة" },
  counted: "{n} ساعة محسوبة.",
  occupancyAssumed: "الإشغال غير محدد: حُسبت كل الساعات مشغولة (افتراض).",
  exposureLine: "فوق {t} °م: {h} ساعة ({pct} من الساعات المحسوبة)، {dh} °م·ساعة، أطول فترة متصلة {run} ساعة",
  longestAt: " تبدأ {date} الساعة {hour}:00",
  tm52Title: "CIBSE TM52 (2013)، القسم 6.1.2",
  tm59aTitle: "CIBSE TM59 (2017)، المعيار (a)",
  tm59bTitle: "CIBSE TM59 (2017)، المعيار (b)",
  notApplicable: "لا ينطبق: في {pct} من ساعات الإشغال من 1 أيار إلى 30 أيلول ({out} من {all} ساعة) يقع المتوسط المتحرك خارج 10–30 °م. لا يُعطى نجاح ولا رسوب.",
  partial: "قُيِّم على {valid} من {all} ساعة إشغال؛ استُبعدت {out} ساعة في أيام متوسطها المتحرك خارج 10–30 °م.",
  partialHot: "لا يُعطى نجاح: {hot} من الساعات المستبعدة البالغة {out} في أشد الأيام حرًا (متوسط متحرك فوق 30 °م)، فلا تغطي المعايير إلا {pct} الأبرد من الموسم. تُعرض للعلم فقط (قاعدة نور، وليست في TM52). أما الرسوب فيُعرض.",
  notFreeRunningTm52: "هذا التشغيل ليس حرًا، لذا TM52 (للغرف غير المكيّفة) ليس الاختبار المناسب هنا: لا يُعطى نجاح ولا رسوب.",
  notFreeRunningTm59: "هذا التشغيل ليس حرًا. للمساكن ذات التهوية الميكانيكية أو التبريد يستخدم TM59 اختبارًا ثابتًا مختلفًا (CIBSE Guide A: ألا تتجاوز الحرارة التشغيلية 26 °م لأكثر من 3 % من ساعات الإشغال السنوية)، ولا يحسبه نور هنا؛ المعيار (a) ليس الاختبار المناسب، فلا يُعطى نجاح ولا رسوب.",
  listSep: "، ",
  degC: "°م",
  applicable: "قُيِّم على كل ساعات الإشغال البالغة {all} من 1 أيار إلى 30 أيلول.",
  noValidHours: "لا توجد ساعة إشغال من 1 أيار إلى 30 أيلول متوسطها المتحرك بين 10 و30 °م: لا شيء للتقييم.",
  infoOnly: "للعلم فقط، على الساعات الصالحة البالغة {valid}:",
  c1: "المعيار 1، ساعات ΔT ≥ 1 ك: {h} ساعة، الحد 3 % = {limit} ساعة: {v}",
  c2: "المعيار 2، التجاوز اليومي الموزون: أعلاه {we} (الحد 6)، {days} يومًا فوقه: {v}",
  c3: "المعيار 3، ΔT فوق 4 ك: {h} ساعة (أكبر ΔT {d} ك): {v}",
  pass: "ناجح",
  fail: "راسب",
  tm52Pass: "TM52: لا ارتفاع مفرط على الساعات المقيَّمة ({n} من 3 معايير راسبة؛ الارتفاع المفرط يعني 2 أو أكثر).",
  tm52Fail: "TM52: ارتفاع مفرط ({n} من 3 معايير راسبة).",
  tm59aPass: "TM59 (a): ناجح على الساعات المقيَّمة.",
  tm59aFail: "TM59 (a): راسب.",
  tm59b: "TM59 (b): {h} من {n} ساعة ليلية (22:00–07:00، طوال السنة) فوق 26 °م؛ الحد 32 ساعة (1 %): {v}",
  saveSummary: "حفظ الملخص (CSV)",
  saveHourly: "حفظ البيانات الساعية (CSV)",
  saved: "حُفظ: {label}",
  methodTitle: "الطريقة",
  method: [
    "الحدود الثابتة: الساعات التي تتجاوز فيها الحرارة التشغيلية كل حد، ودرجات-الساعات Σ(الحرارة − الحد)، وأطول فترة ساعات متصلة، على الساعات والفترة المختارة. لا يحدد أي معيار هذه الحدود؛ هي للمقارنة بين التصاميم.",
    "الحد التكيفي: حرارة الراحة 0.33·Trm + 18.8 °م، والحد الأعلى = الراحة + 2/3/4 ك للفئات I/II/III (EN 16798-1:2019 الملحق B.2.2)، معرَّف فقط لمتوسط متحرك Trm بين 10 و30 °م. Trm هو المتوسط المتحرك الموزون أُسيًا للحرارة الخارجية اليومية بمعامل α = 0.8.",
    "TM52 (CIBSE TM52:2013 القسم 6.1.2)، ساعات الإشغال من 1 أيار إلى 30 أيلول، ΔT = الحرارة التشغيلية − الحد الأعلى مقرّبًا لأقرب درجة: 1) ساعات ΔT ≥ 1 ك لا تتجاوز 3 % من ساعات الإشغال؛ 2) التجاوز اليومي الموزون Σ(الساعات × ΔT) لا يتجاوز 6 في أي يوم؛ 3) لا يتجاوز ΔT أبدًا 4 ك. الرسوب في معيارين أو أكثر يعني ارتفاعًا مفرطًا.",
    "TM59 (CIBSE TM59:2017): (a) غرف المعيشة والمطابخ وغرف النوم: المعيار 1 من TM52 بالفئة II؛ (b) غرف النوم: فوق 26 °م لما لا يزيد على 1 % من الساعات السنوية بين 22:00 و07:00 (33 ساعة أو أكثر رسوب).",
    "تُستبعد من TM52 وTM59 (a) ساعات الأيام التي يقع متوسطها المتحرك خارج 10–30 °م. وهذه قواعد نور، وليست جزءًا من TM52 ولا TM59: إذا استُبعد أكثر من 20 % من الساعات المقيَّمة لا يُعرض نجاح ولا رسوب؛ وإذا وقعت أي ساعة مستبعدة في يوم متوسطه المتحرك فوق 30 °م (أشد الأيام حرًا) لا يُعرض نجاح. وتُحسب نسبة 3 % في المعيار 1 من الساعات المقيَّمة (قراءة IES VE لـ TM52: \"3 % من الساعات المتاحة\").",
    "فحص أولي للتصميم حسبه نور من المعايير المنشورة؛ ليس تقديمًا رسميًا للمطابقة.",
  ],
  months: ["كانون الثاني", "شباط", "آذار", "نيسان", "أيار", "حزيران", "تموز", "آب", "أيلول", "تشرين الأول", "تشرين الثاني", "كانون الأول"],
};

export const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ""));
