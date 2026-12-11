/**
 * Strings of the power-cut survival panel, English and Arabic (Modern Standard
 * Arabic, Western digits). Pure data (no i18n import), so tests can check that
 * both tables have the same keys. The Arabic table is typed from the English
 * one. {x} marks a value filled in by fill().
 */
export interface PStrings {
  title: string;
  intro: string;
  estimate: string;
  scenarioTitle: string;
  windowLabel: string;
  windowHottest: string;
  windowDate: string;
  month: string;
  day: string;
  days: string;
  pattern: string;
  patterns: { daily: string; once: string; rotation: string; allOff: string; freeRunning: string };
  patternHints: { daily: string; once: string; rotation: string; allOff: string; freeRunning: string };
  startHour: string;
  duration: string;
  onH: string;
  offH: string;
  program: string;
  construction: string;
  thresholds: string;
  thresholdsHint: string;
  baseline: string;
  gainsNote: string;
  run: string;
  cancel: string;
  taskTitle: string;
  stages: { rooms: string; climate: string; model: string; scenario: string; baseline: string; results: string };
  idle: string;
  needsApp: string;
  noEngine: string;
  needsHost: string;
  noModel: string;
  noRooms: string;
  cancelled: string;
  failed: string;
  stale: string;
  resultsTitle: string;
  windowLine: string;
  hottestNote: string;
  wrapNote: string;
  cutsLine: string;
  freeRunningLine: string;
  roomsSkipped: string;
  colRoom: string;
  colPeak: string;
  colPeakBase: string;
  colHours: string;
  colTime: string;
  colDh: string;
  worst: string;
  worstLine: string;
  notReached: string;
  alreadyAbove: string;
  unitH: string;
  unitKh: string;
  chartTitle: string;
  chartRoom: string;
  chartAlt: string;
  legIndoor: string;
  legBase: string;
  legOutdoor: string;
  legCut: string;
  legThreshold: string;
  dayTick: string;
  saveCsv: string;
  saved: string;
  sourceLine: string;
  notesTitle: string;
  methodTitle: string;
  method: string[];
  months: string[];
  listSep: string;
}

export const EN: PStrings = {
  title: "Power-cut survival",
  intro: "How hot each room gets when the air conditioning stops during a power cut. One EnergyPlus simulation of your rooms, with the AC switched off in the hours you choose.",
  estimate: "Simulation estimate for comparing designs, not a measurement or a safety guarantee.",
  scenarioTitle: "Scenario",
  windowLabel: "Study period",
  windowHottest: "Hottest days of the climate file",
  windowDate: "From a chosen date",
  month: "Month",
  day: "Day",
  days: "Length (days)",
  pattern: "Power cut",
  patterns: {
    daily: "Every day, at the same hours",
    once: "Once, on the first day",
    rotation: "Rotation: hours on / hours off",
    allOff: "No AC for the whole period",
    freeRunning: "No AC at all (whole year)",
  },
  patternHints: {
    daily: "The AC stops every day of the period at the start hour, for the cut length (a cut may run past midnight).",
    once: "One cut on the first day of the period, from the start hour.",
    rotation: "From the start hour of the first day: hours without power, then hours with power, repeated.",
    allOff: "The AC runs as usual before the period and is off for all of it.",
    freeRunning: "The building is never air-conditioned: the whole year floats (and the program's mechanical outdoor air is off).",
  },
  startHour: "Cut starts at (hour, 0-23)",
  duration: "Cut length (hours)",
  onH: "Hours with power",
  offH: "Hours without power",
  program: "Use of the rooms (loads and schedules; rooms with their own keep it)",
  construction: "Construction (rooms with their own keep it)",
  thresholds: "Reference temperatures (°C)",
  thresholdsHint: "Noor's default reference levels (32 and 35 °C), editable, up to 3 values within 25-50 °C. They are not health limits from a standard.",
  baseline: "Also simulate the AC always available (for comparison)",
  gainsNote: "People, lights and equipment keep their usual schedules during the cut; windows stay closed.",
  run: "Run simulation",
  cancel: "Cancel",
  taskTitle: "Power-cut survival",
  stages: {
    rooms: "Reading the rooms",
    climate: "Reading the climate file",
    model: "Building the energy model",
    scenario: "Simulating the power cut (EnergyPlus)",
    baseline: "Simulating the AC always available (EnergyPlus)",
    results: "Summarising the results",
  },
  idle: "Choose the scenario and press Run simulation. A run simulates the whole climate year (about a minute or more, depending on the number of rooms).",
  needsApp: "Simulations need the Noor desktop app: EnergyPlus cannot run in the browser.",
  noEngine: "EnergyPlus is not installed in this build of Noor, so this study cannot run. {why}",
  needsHost: "This version of Noor does not pass the model's rooms to this study yet.",
  noModel: "Open a model first.",
  noRooms: "There are no rooms to simulate. Mark closed volumes as rooms in the Model panel.",
  cancelled: "The run was cancelled. No results.",
  failed: "The simulation failed: {why}",
  stale: "The model changed after this run: these results are out of date. Run again.",
  resultsTitle: "Results",
  windowLine: "Period: {from} to {to} ({days} days).",
  hottestNote: "The hottest {days} days of the climate file: mean outdoor dry-bulb {t}.",
  wrapNote: "The period runs past 31 December and continues on 1 January of the same climate file, which is not a continuous calendar.",
  cutsLine: "AC off: {n} cut(s), {h} in total.",
  freeRunningLine: "No AC at all: the whole year is free-running.",
  roomsSkipped: "No results for: {names}.",
  colRoom: "Room",
  colPeak: "Peak",
  colPeakBase: "Peak, AC always on",
  colHours: "Hours > {t}",
  colTime: "Time to > {t}",
  colDh: "Degree-hours > {t}",
  worst: "most at risk",
  worstLine: "Most at risk: {name} (peak {peak}).",
  notReached: "not reached",
  alreadyAbove: "already above",
  unitH: "h",
  unitKh: "K·h",
  chartTitle: "Hourly indoor temperature",
  chartRoom: "Room in the chart",
  chartAlt: "Hourly operative temperature of the room during the study period, with outdoor dry-bulb temperature, the hours without AC shaded and the reference temperatures as lines.",
  legIndoor: "Indoor (operative), power cut",
  legBase: "Indoor, AC always available",
  legOutdoor: "Outdoor (dry-bulb)",
  legCut: "AC off",
  legThreshold: "Reference temperature",
  dayTick: "Day {n}",
  saveCsv: "Save hourly CSV",
  saved: "Saved: {label}",
  sourceLine: "Climate: {climate} · Use: {program} · Construction: {construction} · EnergyPlus {version}",
  notesTitle: "Run notes",
  methodTitle: "Method and limits",
  method: [
    "What is simulated: EnergyPlus (whole-building heat balance) runs the rooms of your model for the whole climate-file year and reports each room's hourly operative temperature (the mean of air and mean radiant temperature).",
    "Air conditioning: an ideal system (EnergyPlus ideal loads air system, no capacity limit) holds the program's heating and cooling set points whenever power is available. During each cut it is switched off and the rooms' temperature floats. The rest of the year keeps the AC, so the building enters the study period in its usual air-conditioned state. \"No AC at all\" instead runs the whole year without any heating or cooling; in that run the program's mechanical outdoor air is not simulated either (only infiltration brings in outside air).",
    "Assumptions: people, lights and equipment follow the program's schedules during the cut, as if a generator or the occupants kept them going; in a real cut most of them stop, so these results lean warm. Windows stay closed (no natural ventilation and no fans are modelled); infiltration continues as in the program. Rooms that have their own use or construction keep it; the others get the ones chosen here. Furniture and contents are not modelled as thermal mass.",
    "Study period: the hottest consecutive whole days of the climate file (the days with the highest mean hourly outdoor dry-bulb temperature, midnight to midnight, within the file's year), or the date you choose. Hours are the climate file's local standard time.",
    "Reference temperatures: 32 °C and 35 °C are Noor's default reference levels, round numbers for comparing designs that you can change. They are not limits from a health standard. Heat risk also depends on humidity, air movement, clothing, activity, age and health.",
    "Metrics: hours above = hours of the study period whose mean operative temperature is above the reference; degree-hours = the sum of the excess over the reference (K·h); time to a reference = from the start of a cut to the end of the first hour above it during that cut, the shortest over all cuts (0 when the room was already above it when the cut began). The baseline column repeats the run with the AC always available.",
    "Limits: one typical climate year, not a record heatwave (unless the project uses a future weather file); hourly resolution; the AC is ideal; the cut does not change how the building is used; results depend on the room geometry, the construction set and the program defaults. Use the results to compare options, not to predict a particular day.",
  ],
  months: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  listSep: ", ",
};

export const AR: PStrings = {
  title: "الصمود عند انقطاع الكهرباء",
  intro: "إلى أي حد ترتفع حرارة كل غرفة عندما يتوقف التكييف أثناء انقطاع الكهرباء. محاكاة واحدة بـ EnergyPlus لغرف نموذجك، مع إطفاء التكييف في الساعات التي تختارها.",
  estimate: "تقدير بالمحاكاة لمقارنة التصاميم، وليس قياسًا ولا ضمانًا للسلامة.",
  scenarioTitle: "السيناريو",
  windowLabel: "فترة الدراسة",
  windowHottest: "أحرّ أيام ملف المناخ",
  windowDate: "ابتداءً من تاريخ تختاره",
  month: "الشهر",
  day: "اليوم",
  days: "المدة (أيام)",
  pattern: "انقطاع الكهرباء",
  patterns: {
    daily: "كل يوم، في الساعات نفسها",
    once: "مرة واحدة، في اليوم الأول",
    rotation: "تناوب: ساعات تشغيل / ساعات قطع",
    allOff: "بلا تكييف طوال الفترة",
    freeRunning: "بلا تكييف إطلاقًا (السنة كلها)",
  },
  patternHints: {
    daily: "يتوقف التكييف كل يوم من أيام الفترة عند ساعة البدء ولمدة الانقطاع (قد يمتد الانقطاع بعد منتصف الليل).",
    once: "انقطاع واحد في اليوم الأول من الفترة، من ساعة البدء.",
    rotation: "من ساعة البدء في اليوم الأول: ساعات بلا كهرباء ثم ساعات بكهرباء، بالتكرار.",
    allOff: "يعمل التكييف كالمعتاد قبل الفترة ويتوقف طوالها.",
    freeRunning: "لا يُكيَّف المبنى أبدًا: تتغير الحرارة بحرية طوال السنة (وتتوقف التهوية الميكانيكية للبرنامج).",
  },
  startHour: "يبدأ الانقطاع في الساعة (0-23)",
  duration: "مدة الانقطاع (ساعات)",
  onH: "ساعات الكهرباء",
  offH: "ساعات القطع",
  program: "استعمال الغرف (الأحمال والجداول؛ تحتفظ الغرف باستعمالها الخاص إن وُجد)",
  construction: "الإنشاء (تحتفظ الغرف بإنشائها الخاص إن وُجد)",
  thresholds: "درجات الحرارة المرجعية (°C)",
  thresholdsHint: "مستويات مرجعية افتراضية من نور (32 و35 °C) يمكن تغييرها، حتى 3 قيم بين 25 و50 °C. وهي ليست حدودًا صحية من معيار.",
  baseline: "محاكاة التكييف متاحًا دائمًا أيضًا (للمقارنة)",
  gainsNote: "يبقى الأشخاص والإنارة والأجهزة على جداولهم المعتادة أثناء الانقطاع؛ وتبقى النوافذ مغلقة.",
  run: "تشغيل المحاكاة",
  cancel: "إلغاء",
  taskTitle: "الصمود عند انقطاع الكهرباء",
  stages: {
    rooms: "قراءة الغرف",
    climate: "قراءة ملف المناخ",
    model: "بناء نموذج الطاقة",
    scenario: "محاكاة انقطاع الكهرباء (EnergyPlus)",
    baseline: "محاكاة التكييف متاحًا دائمًا (EnergyPlus)",
    results: "تلخيص النتائج",
  },
  idle: "اختر السيناريو واضغط تشغيل المحاكاة. تحاكي كل عملية سنة المناخ كاملة (دقيقة أو أكثر بحسب عدد الغرف).",
  needsApp: "تحتاج المحاكاة إلى تطبيق نور المكتبي: لا يعمل EnergyPlus في المتصفح.",
  noEngine: "EnergyPlus غير مثبّت في هذه النسخة من نور، لذا لا يمكن تشغيل هذه الدراسة. {why}",
  needsHost: "هذه النسخة من نور لا تمرّر غرف النموذج إلى هذه الدراسة بعد.",
  noModel: "افتح نموذجًا أولًا.",
  noRooms: "لا توجد غرف للمحاكاة. علّم الأحجام المغلقة كغرف في لوحة النموذج.",
  cancelled: "أُلغيت العملية. لا توجد نتائج.",
  failed: "فشلت المحاكاة: {why}",
  stale: "تغيّر النموذج بعد هذه العملية: النتائج قديمة. شغّل المحاكاة مجددًا.",
  resultsTitle: "النتائج",
  windowLine: "الفترة: من {from} إلى {to} ({days} أيام).",
  hottestNote: "أحرّ {days} أيام في ملف المناخ: متوسط درجة الحرارة الجافة الخارجية {t}.",
  wrapNote: "تمتد الفترة بعد 31 كانون الأول وتستمر في 1 كانون الثاني من ملف المناخ نفسه، وهذا ليس تقويمًا متصلًا.",
  cutsLine: "التكييف متوقف: {n} انقطاع، {h} في المجموع.",
  freeRunningLine: "بلا تكييف إطلاقًا: السنة كلها بلا تبريد أو تدفئة.",
  roomsSkipped: "لا نتائج لـ: {names}.",
  colRoom: "الغرفة",
  colPeak: "الذروة",
  colPeakBase: "الذروة، التكييف متاح دائمًا",
  colHours: "ساعات > {t}",
  colTime: "الوقت حتى > {t}",
  colDh: "درجات-ساعات > {t}",
  worst: "الأكثر عرضة للخطر",
  worstLine: "الأكثر عرضة للخطر: {name} (الذروة {peak}).",
  notReached: "لم تُبلغ",
  alreadyAbove: "أعلى منذ البداية",
  unitH: "ساعة",
  unitKh: "K·h",
  chartTitle: "درجة الحرارة الداخلية كل ساعة",
  chartRoom: "الغرفة في المخطط",
  chartAlt: "درجة الحرارة الفعّالة للغرفة كل ساعة خلال فترة الدراسة، مع درجة الحرارة الجافة الخارجية، وتظليل ساعات توقف التكييف، وخطوط درجات الحرارة المرجعية.",
  legIndoor: "داخلية (فعّالة)، مع الانقطاع",
  legBase: "داخلية، التكييف متاح دائمًا",
  legOutdoor: "خارجية (جافة)",
  legCut: "التكييف متوقف",
  legThreshold: "درجة حرارة مرجعية",
  dayTick: "اليوم {n}",
  saveCsv: "حفظ ملف CSV بالساعات",
  saved: "حُفظ: {label}",
  sourceLine: "المناخ: {climate} · الاستعمال: {program} · الإنشاء: {construction} · EnergyPlus {version}",
  notesTitle: "ملاحظات التشغيل",
  methodTitle: "الطريقة والحدود",
  method: [
    "ما الذي يُحاكى: يشغّل EnergyPlus (موازنة حرارية للمبنى كله) غرف نموذجك لسنة ملف المناخ كاملة، ويعطي درجة الحرارة الفعّالة لكل غرفة كل ساعة (متوسط حرارة الهواء والحرارة الإشعاعية المتوسطة).",
    "التكييف: نظام مثالي (نظام الأحمال المثالية في EnergyPlus، بلا حد للقدرة) يحافظ على درجات التدفئة والتبريد في البرنامج كلما توفرت الكهرباء. وأثناء كل انقطاع يُطفأ وتتغير حرارة الغرف بحرية. ويبقى التكييف في بقية السنة، فيدخل المبنى فترة الدراسة بحالته المكيّفة المعتادة. أما خيار \"بلا تكييف إطلاقًا\" فيحاكي السنة كلها بلا تدفئة ولا تبريد؛ ولا يُحاكى فيه هواء التهوية الميكانيكية الخارجي في البرنامج أيضًا (يدخل الهواء الخارجي بالتسرب فقط).",
    "الافتراضات: يبقى الأشخاص والإنارة والأجهزة على جداول البرنامج أثناء الانقطاع، كأن مولدًا أو الساكنين يُبقونها تعمل؛ وفي الانقطاع الحقيقي يتوقف أغلبها، لذا تميل هذه النتائج إلى الحرارة الأعلى. تبقى النوافذ مغلقة (لا تُحاكى التهوية الطبيعية ولا المراوح)؛ ويستمر تسرب الهواء كما في البرنامج. تحتفظ الغرف التي لها استعمال أو إنشاء خاص بها بذلك، وتأخذ البقية ما تختاره هنا. ولا يُحاكى الأثاث والمحتويات ككتلة حرارية.",
    "فترة الدراسة: أحرّ الأيام الكاملة المتتالية في ملف المناخ (الأيام ذات أعلى متوسط لدرجة الحرارة الجافة الخارجية كل ساعة، من منتصف الليل إلى منتصف الليل، ضمن سنة الملف)، أو التاريخ الذي تختاره. الساعات بالتوقيت المحلي القياسي لملف المناخ.",
    "درجات الحرارة المرجعية: 32 °C و35 °C مستويات مرجعية افتراضية من نور، أرقام مدوّرة لمقارنة التصاميم يمكنك تغييرها. وهي ليست حدودًا من معيار صحي. ويعتمد خطر الحرارة أيضًا على الرطوبة وحركة الهواء والملابس والنشاط والعمر والصحة.",
    "المقاييس: الساعات فوق المرجع = ساعات فترة الدراسة التي يزيد فيها متوسط الحرارة الفعّالة عن المرجع؛ درجات-ساعات = مجموع الزيادة فوق المرجع (K·h)؛ الوقت حتى المرجع = من بداية الانقطاع إلى نهاية أول ساعة فوقه أثناء ذلك الانقطاع، الأقصر بين كل الانقطاعات (0 إذا كانت الغرفة فوقه عند بدء الانقطاع). يعيد عمود المقارنة المحاكاة والتكييف متاح دائمًا.",
    "الحدود: سنة مناخية نموذجية واحدة، لا موجة حر قياسية (إلا إذا استعمل المشروع ملف طقس مستقبلي)؛ دقة الساعة؛ التكييف مثالي؛ لا يغيّر الانقطاع طريقة استعمال المبنى؛ وتعتمد النتائج على هندسة الغرف ومجموعة الإنشاء والقيم الافتراضية للبرنامج. استعمل النتائج لمقارنة البدائل، لا للتنبؤ بيوم معيّن.",
  ],
  months: ["كانون الثاني", "شباط", "آذار", "نيسان", "أيار", "حزيران", "تموز", "آب", "أيلول", "تشرين الأول", "تشرين الثاني", "كانون الأول"],
  listSep: "، ",
};

/** Fills {name} placeholders. */
export function fill(s: string, v: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m));
}
