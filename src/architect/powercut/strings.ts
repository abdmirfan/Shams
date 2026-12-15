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
  terrain: string;
  terrainNames: { country: string; suburbs: string; city: string };
  thresholds: string;
  thresholdsHint: string;
  thresholdsBad: string;
  baseline: string;
  gainsNote: string;
  run: string;
  cancel: string;
  taskTitle: string;
  stages: { rooms: string; climate: string; model: string; scenario: string; baseline: string; results: string };
  idle: string;
  needsApp: string;
  noEngine: string;
  needsRooms: string;
  needsHash: string;
  noSha: string;
  noModel: string;
  noRooms: string;
  cancelled: string;
  failed: string;
  stale: string;
  resultsTitle: string;
  windowLine: string;
  hottestNote: string;
  shiftNote: string;
  clippedNote: string;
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
  noAc: string;
  noAcRoom: string;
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
  saveFailed: string;
  sourceLine: string;
  notesTitle: string;
  methodTitle: string;
  method: string[];
  months: string[];
  listSep: string;
}

export const EN: PStrings = {
  title: "Power-cut survival",
  intro: "How hot each room gets when the air conditioning stops during a power cut. EnergyPlus simulates your rooms with the AC switched off in the hours you choose (a second simulation, with the AC always available, when you ask for the comparison).",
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
    freeRunning: "No AC at all (the period and the 2 weeks before)",
  },
  patternHints: {
    daily: "The AC stops every day of the period at the start hour, for the cut length (a cut may run past midnight).",
    once: "One cut on the first day of the period, from the start hour.",
    rotation: "From the start hour of the first day: hours without power, then hours with power, repeated.",
    allOff: "The AC runs as usual before the period and is off for all of it.",
    freeRunning: "The building is not air-conditioned in the period or in the 14 days before it: temperatures float (and the program's mechanical outdoor air is off).",
  },
  startHour: "Cut starts at (hour, 0-23)",
  duration: "Cut length (hours)",
  onH: "Hours with power",
  offH: "Hours without power",
  program: "Use of the rooms (loads and schedules; rooms with their own keep it)",
  construction: "Construction (rooms with their own keep it)",
  terrain: "Site terrain (for the wind on surfaces)",
  terrainNames: { country: "Open country", suburbs: "Suburbs", city: "City centre" },
  thresholds: "Reference temperatures (°C)",
  thresholdsHint: "Noor's default reference levels (32 and 35 °C), editable, up to 3 values within 25-50 °C. They are not health limits from a standard.",
  thresholdsBad: "Not changed: type 1 to 3 numbers between 25 and 50, separated by commas (for example 32, 35).",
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
  idle: "Choose the scenario and press Run simulation. EnergyPlus simulates the study period and the 14 days before it, once, or twice with the comparison (from seconds to a few minutes, depending on the number of rooms).",
  needsApp: "Simulations need the Noor desktop app: EnergyPlus cannot run in the browser.",
  noEngine: "EnergyPlus is not installed in this build of Noor, so this study cannot run. {why}",
  needsRooms: "This version of Noor does not pass the model's rooms to this study.",
  needsHash: "This version of Noor does not pass the model's file fingerprint (SHA-256) to this study, so results could not say which model they belong to.",
  noSha: "The open model has no recorded file fingerprint (SHA-256): import it again.",
  noModel: "Open a model first.",
  noRooms: "There are no rooms to simulate. Mark closed volumes as rooms in the Model panel.",
  cancelled: "The run was cancelled. No results.",
  failed: "The simulation failed: {why}",
  stale: "The model changed after this run: these results are out of date. Run again.",
  resultsTitle: "Results",
  windowLine: "Period: {from} to {to} ({days} days).",
  hottestNote: "The hottest {days} days of the climate file: mean outdoor dry-bulb {t}.",
  shiftNote: "A period from {asked} would run past 31 December, the end of the climate file, so it starts on {from} instead.",
  clippedNote: "The last cut is cut short by the end of the period.",
  cutsLine: "AC off: {n} cut(s), {h} in total.",
  freeRunningLine: "No AC at all: the period and the 14 days before it are free-running.",
  roomsSkipped: "No results for: {names}.",
  colRoom: "Room",
  colPeak: "Peak",
  colPeakBase: "Peak, AC always available",
  colHours: "Hours > {t}",
  colTime: "Time to > {t}",
  colDh: "Degree-hours > {t}",
  worst: "most at risk",
  worstLine: "Most at risk: {name} (peak {peak}).",
  notReached: "not reached",
  noAc: "no AC",
  noAcRoom: "not air-conditioned",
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
  saveFailed: "The file was not saved: {why}",
  sourceLine: "Climate: {climate} · Use: {program} · Construction: {construction} · EnergyPlus {version}",
  notesTitle: "Run notes",
  methodTitle: "Method and limits",
  method: [
    "What is simulated: EnergyPlus (whole-building heat balance) runs the rooms of your model for the study period and the 14 days before it (so that walls and floors enter the period in a realistic state; EnergyPlus also repeats the first day until its temperatures settle) and reports each room's hourly operative temperature (the mean of air and mean radiant temperature).",
    "Air conditioning: an ideal system (EnergyPlus ideal loads air system, no capacity limit) holds the program's heating and cooling set points whenever power is available, including in the 14 days before the period. During each cut it is switched off, and with it the program's mechanical outdoor air (the same system supplies it); the rooms' temperature floats. \"No AC at all\" runs the period and the days before it without heating, cooling or mechanical outdoor air; only infiltration brings in outside air.",
    "Assumptions: people, lights and equipment follow the program's schedules during the cut, as if a generator or the occupants kept them going; in a real cut most of them stop, so these results lean warm for that reason. On the other hand the ideal AC recovers instantly when power returns (no capacity limit) and removes the heat stored in walls and floors at once, which makes repeated cuts look milder than with a real unit that needs time to catch up. Which effect is larger is not known. Windows stay closed (no natural ventilation and no fans are modelled); infiltration continues as in the program. Rooms that have their own use or construction keep it; the others get the ones chosen here. Rooms without AC even with power (or whose use has no set points) are marked: no cut changes them. Furniture and contents are not modelled as thermal mass. The site terrain sets how much the climate file's 10 m wind is reduced at each wall and roof (EnergyPlus's wind profile), which changes the outside surface heat transfer; infiltration is a fixed rate and does not depend on the wind.",
    "Study period: the hottest consecutive whole days of the climate file (the days with the highest mean hourly outdoor dry-bulb temperature, midnight to midnight, within the file's year), or the date you choose; a date too late for the length is moved earlier so that the period ends on 31 December. In a typical-year file, consecutive days may come from different years (each month is picked separately). Hours are the climate file's local standard time.",
    "Reference temperatures: 32 °C and 35 °C are Noor's default reference levels, round numbers for comparing designs that you can change. They are not limits from a health standard. Heat risk also depends on humidity, air movement, clothing, activity, age and health.",
    "Metrics: hours above = hours of the study period whose mean operative temperature is above the reference; degree-hours = the sum of the excess over the reference (K·h). Time to a reference: EnergyPlus gives the mean of each hour, which Noor places at the middle of that hour; the temperature when a cut starts is the mean of the hour before it (the AC held it steady), and the moment the reference is passed is interpolated linearly between those points. It is shown rounded down to the half hour (less than half an hour as \"< 0.5 h\"), the shortest over all cuts, and \"already above\" when the room was above the reference in the hour before the cut. A steady rise is timed exactly; a rise that slows down is timed slightly early. The comparison column repeats the run with the AC always available (still following the program's set points, including any set-back).",
    "Limits: one typical climate year, not a record heatwave (unless the project uses a future weather file); hourly results; the AC is ideal; the cut does not change how the building is used; results depend on the room geometry, the construction set and the program defaults. Use the results to compare options, not to predict a particular day.",
  ],
  months: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  listSep: ", ",
};

export const AR: PStrings = {
  title: "الصمود عند انقطاع الكهرباء",
  intro: "إلى أي حد ترتفع حرارة كل غرفة عندما يتوقف التكييف أثناء انقطاع الكهرباء. يحاكي EnergyPlus غرف نموذجك مع إطفاء التكييف في الساعات التي تختارها (ومحاكاة ثانية والتكييف متاح دائمًا إذا طلبت المقارنة).",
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
    freeRunning: "بلا تكييف إطلاقًا (الفترة والأسبوعان قبلها)",
  },
  patternHints: {
    daily: "يتوقف التكييف كل يوم من أيام الفترة عند ساعة البدء ولمدة الانقطاع (قد يمتد الانقطاع بعد منتصف الليل).",
    once: "انقطاع واحد في اليوم الأول من الفترة، من ساعة البدء.",
    rotation: "من ساعة البدء في اليوم الأول: ساعات بلا كهرباء ثم ساعات بكهرباء، بالتكرار.",
    allOff: "يعمل التكييف كالمعتاد قبل الفترة ويتوقف طوالها.",
    freeRunning: "لا يُكيَّف المبنى في الفترة ولا في الأيام الأربعة عشر قبلها: تتغير الحرارة بحرية (وتتوقف التهوية الميكانيكية للبرنامج).",
  },
  startHour: "يبدأ الانقطاع في الساعة (0-23)",
  duration: "مدة الانقطاع (ساعات)",
  onH: "ساعات الكهرباء",
  offH: "ساعات القطع",
  program: "استعمال الغرف (الأحمال والجداول؛ تحتفظ الغرف باستعمالها الخاص إن وُجد)",
  construction: "الإنشاء (تحتفظ الغرف بإنشائها الخاص إن وُجد)",
  terrain: "تضاريس الموقع (للرياح على الأسطح)",
  terrainNames: { country: "أرض مفتوحة", suburbs: "ضواحٍ", city: "مركز مدينة" },
  thresholds: "درجات الحرارة المرجعية (°C)",
  thresholdsHint: "مستويات مرجعية افتراضية من نور (32 و35 °C) يمكن تغييرها، حتى 3 قيم بين 25 و50 °C. وهي ليست حدودًا صحية من معيار.",
  thresholdsBad: "لم تتغير: اكتب من 1 إلى 3 أرقام بين 25 و50 تفصل بينها فواصل (مثلًا 32، 35).",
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
  idle: "اختر السيناريو واضغط تشغيل المحاكاة. يحاكي EnergyPlus فترة الدراسة والأيام الأربعة عشر قبلها، مرة واحدة أو مرتين مع المقارنة (من ثوانٍ إلى بضع دقائق بحسب عدد الغرف).",
  needsApp: "تحتاج المحاكاة إلى تطبيق نور المكتبي: لا يعمل EnergyPlus في المتصفح.",
  noEngine: "EnergyPlus غير مثبّت في هذه النسخة من نور، لذا لا يمكن تشغيل هذه الدراسة. {why}",
  needsRooms: "هذه النسخة من نور لا تمرّر غرف النموذج إلى هذه الدراسة.",
  needsHash: "هذه النسخة من نور لا تمرّر بصمة ملف النموذج (SHA-256) إلى هذه الدراسة، فلا تستطيع النتائج أن تذكر النموذج الذي تعود إليه.",
  noSha: "لا توجد بصمة ملف (SHA-256) مسجلة للنموذج المفتوح: استورده مجددًا.",
  noModel: "افتح نموذجًا أولًا.",
  noRooms: "لا توجد غرف للمحاكاة. علّم الأحجام المغلقة كغرف في لوحة النموذج.",
  cancelled: "أُلغيت العملية. لا توجد نتائج.",
  failed: "فشلت المحاكاة: {why}",
  stale: "تغيّر النموذج بعد هذه العملية: النتائج قديمة. شغّل المحاكاة مجددًا.",
  resultsTitle: "النتائج",
  windowLine: "الفترة: من {from} إلى {to} (المدة بالأيام: {days}).",
  hottestNote: "أحرّ الأيام المتتالية في ملف المناخ (عدد الأيام: {days}): متوسط درجة الحرارة الجافة الخارجية {t}.",
  shiftNote: "الفترة التي تبدأ في {asked} تتجاوز 31 كانون الأول، نهاية ملف المناخ، لذا تبدأ في {from} بدلًا من ذلك.",
  clippedNote: "ينتهي الانقطاع الأخير قبل مدته بانتهاء الفترة.",
  cutsLine: "التكييف متوقف: عدد الانقطاعات {n}، والمجموع {h}.",
  freeRunningLine: "بلا تكييف إطلاقًا: الفترة والأيام الأربعة عشر قبلها بلا تبريد أو تدفئة.",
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
  noAc: "بلا تكييف",
  noAcRoom: "غير مكيّفة",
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
  saveFailed: "لم يُحفظ الملف: {why}",
  sourceLine: "المناخ: {climate} · الاستعمال: {program} · الإنشاء: {construction} · EnergyPlus {version}",
  notesTitle: "ملاحظات التشغيل",
  methodTitle: "الطريقة والحدود",
  method: [
    "ما الذي يُحاكى: يشغّل EnergyPlus (موازنة حرارية للمبنى كله) غرف نموذجك لفترة الدراسة والأيام الأربعة عشر قبلها (لتدخل الجدران والأرضيات الفترة بحالة واقعية؛ ويكرر EnergyPlus اليوم الأول أيضًا حتى تستقر درجات الحرارة)، ويعطي درجة الحرارة الفعّالة لكل غرفة كل ساعة (متوسط حرارة الهواء والحرارة الإشعاعية المتوسطة).",
    "التكييف: نظام مثالي (نظام الأحمال المثالية في EnergyPlus، بلا حد للقدرة) يحافظ على درجات التدفئة والتبريد في البرنامج كلما توفرت الكهرباء، ومنها الأيام الأربعة عشر قبل الفترة. وأثناء كل انقطاع يُطفأ، ومعه هواء التهوية الميكانيكية الخارجي للبرنامج (يزوّده النظام نفسه)، وتتغير حرارة الغرف بحرية. أما خيار \"بلا تكييف إطلاقًا\" فيحاكي الفترة والأيام التي قبلها بلا تدفئة ولا تبريد ولا تهوية ميكانيكية؛ ويدخل الهواء الخارجي بالتسرب فقط.",
    "الافتراضات: يبقى الأشخاص والإنارة والأجهزة على جداول البرنامج أثناء الانقطاع، كأن مولدًا أو الساكنين يُبقونها تعمل؛ وفي الانقطاع الحقيقي يتوقف أغلبها، لذا تميل هذه النتائج إلى الحرارة الأعلى لهذا السبب. ومن جهة أخرى يستعيد التكييف المثالي السيطرة فورًا عند عودة الكهرباء (بلا حد للقدرة) ويزيل الحرارة المخزونة في الجدران والأرضيات دفعة واحدة، فتبدو الانقطاعات المتكررة أخف مما هي مع جهاز حقيقي يحتاج وقتًا ليلحق. ولا يُعرف أي الأثرين أكبر. تبقى النوافذ مغلقة (لا تُحاكى التهوية الطبيعية ولا المراوح)؛ ويستمر تسرب الهواء كما في البرنامج. تحتفظ الغرف التي لها استعمال أو إنشاء خاص بها بذلك، وتأخذ البقية ما تختاره هنا. وتُعلَّم الغرف غير المكيّفة حتى مع الكهرباء (أو التي ليس لاستعمالها درجات ضبط): لا يغيّرها أي انقطاع. ولا يُحاكى الأثاث والمحتويات ككتلة حرارية. تحدد تضاريس الموقع مقدار تخفيض رياح ملف المناخ (على ارتفاع 10 م) عند كل جدار وسقف (مقطع الرياح في EnergyPlus)، فتغيّر انتقال الحرارة على السطوح الخارجية؛ أما التسرّب فمعدّل ثابت لا يتأثر بالرياح.",
    "فترة الدراسة: أحرّ الأيام الكاملة المتتالية في ملف المناخ (الأيام ذات أعلى متوسط لدرجة الحرارة الجافة الخارجية كل ساعة، من منتصف الليل إلى منتصف الليل، ضمن سنة الملف)، أو التاريخ الذي تختاره؛ ويُقدَّم التاريخ المتأخر جدًا على المدة لتنتهي الفترة في 31 كانون الأول. وفي ملف سنة نموذجية قد تأتي الأيام المتتالية من سنوات مختلفة (يُختار كل شهر على حدة). الساعات بالتوقيت المحلي القياسي لملف المناخ.",
    "درجات الحرارة المرجعية: 32 °C و35 °C مستويات مرجعية افتراضية من نور، أرقام مدوّرة لمقارنة التصاميم يمكنك تغييرها. وهي ليست حدودًا من معيار صحي. ويعتمد خطر الحرارة أيضًا على الرطوبة وحركة الهواء والملابس والنشاط والعمر والصحة.",
    "المقاييس: الساعات فوق المرجع = ساعات فترة الدراسة التي يزيد فيها متوسط الحرارة الفعّالة عن المرجع؛ درجات-ساعات = مجموع الزيادة فوق المرجع (K·h). الوقت حتى المرجع: يعطي EnergyPlus متوسط كل ساعة، ويضعه نور في منتصف تلك الساعة؛ وحرارة الغرفة عند بدء الانقطاع هي متوسط الساعة التي قبله (كان التكييف يثبّتها)، وتُحسب لحظة تجاوز المرجع باستيفاء خطي بين هذه النقاط. ويُعرض مقرّبًا إلى الأدنى لأقرب نصف ساعة (وأقل من نصف ساعة يُعرض \"< 0.5\")، الأقصر بين كل الانقطاعات، و\"أعلى منذ البداية\" إذا كانت الغرفة فوق المرجع في الساعة التي قبل الانقطاع. ويُحسب الارتفاع المنتظم بدقة، والارتفاع الذي يتباطأ أبكر بقليل. ويعيد عمود المقارنة المحاكاة والتكييف متاح دائمًا (مع اتباع درجات الضبط في البرنامج، ومنها أي تخفيف).",
    "الحدود: سنة مناخية نموذجية واحدة، لا موجة حر قياسية (إلا إذا استعمل المشروع ملف طقس مستقبلي)؛ نتائج كل ساعة؛ التكييف مثالي؛ لا يغيّر الانقطاع طريقة استعمال المبنى؛ وتعتمد النتائج على هندسة الغرف ومجموعة الإنشاء والقيم الافتراضية للبرنامج. استعمل النتائج لمقارنة البدائل، لا للتنبؤ بيوم معيّن.",
  ],
  months: ["كانون الثاني", "شباط", "آذار", "نيسان", "أيار", "حزيران", "تموز", "آب", "أيلول", "تشرين الأول", "تشرين الثاني", "كانون الأول"],
  listSep: "، ",
};

/** Fills {name} placeholders. */
export function fill(s: string, v: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m));
}
