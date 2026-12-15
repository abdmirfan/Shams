/**
 * Strings of the full-year energy panel, English and Arabic (Modern Standard Arabic, Western
 * digits). Pure data, so tests can check both tables have the same keys. {x} is filled by fill().
 */
import type { SystemChoice } from "./run";

type EndUseKey = "heating" | "cooling" | "interiorLighting" | "exteriorLighting" | "interiorEquipment" | "fans" | "pumps" | "heatRejection" | "humidification" | "heatRecovery" | "waterSystems" | "generators";
type CarrierKey = "electricity" | "naturalGas" | "diesel" | "lpg" | "districtCooling" | "districtHeating";

export interface AStrings {
  title: string;
  intro: string;
  estimate: string;
  settingsTitle: string;
  system: string;
  ideal: string;
  none: string;
  systemHints: Record<SystemChoice, string>;
  program: string;
  construction: string;
  coolerRh: string;
  coolerRhHint: string;
  coolerRhLine: string;
  terrain: string;
  terrainNames: { country: string; suburbs: string; city: string };
  run: string;
  cancel: string;
  taskTitle: string;
  stages: { rooms: string; climate: string; model: string; simulation: string; results: string };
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
  endUseTitle: string;
  colEndUse: string;
  colCarrier: string;
  colKWh: string;
  colKWhM2: string;
  total: string;
  endUses: Record<EndUseKey, string>;
  carriers: Record<CarrierKey, string>;
  euiLine: string;
  peaksLine: string;
  peakElecLine: string;
  unmetLine: string;
  unmetEvapNote: string;
  waterLine: string;
  designLine: string;
  roomsTitle: string;
  colRoom: string;
  colHeat: string;
  colCool: string;
  colMaxT: string;
  colMaxRh: string;
  notConditioned: string;
  roomsSkipped: string;
  overheatingLine: string;
  sourceLine: string;
  saveCsv: string;
  saved: string;
  saveFailed: string;
  notesTitle: string;
  methodTitle: string;
  method: string[];
  listSep: string;
}

export const EN: AStrings = {
  title: "Energy use over a year",
  intro: "Simulates the whole year in EnergyPlus with the air conditioning you choose, and gives the energy used for each purpose, the peak loads, the hours the system could not hold the set point, and each room's temperatures. The room temperatures also feed the overheating check.",
  estimate: "A simulation estimate for one typical climate year: use it to compare options, not as a bill.",
  settingsTitle: "Building and air conditioning",
  system: "Air conditioning (every conditioned room)",
  ideal: "Ideal system (heating and cooling demand only)",
  none: "No air conditioning (free-running)",
  systemHints: {
    "split-901-2019": "A ductless wall split heat pump in every conditioned room, at the ASHRAE 90.1-2019 minimum efficiency (SEER 14, HSPF 8.2), sized from the climate's design days. A new minimum-efficiency unit: older units can use more electricity.",
    "evaporative-wood-wool": "A direct evaporative cooler with wood-wool pads (70 % effective) blowing 30 air changes an hour of outdoor air, and an electric heater in winter. It cannot cool below the outdoor wet-bulb, so hot afternoons count as unmet hours.",
    "evaporative-honeycomb": "As the wood-wool cooler, with honeycomb pads (80 % effective).",
    "window-ac-eer-8.5": "An older window unit (EER 8.5, a measured unit's curves) in every conditioned room, and an electric heater in winter.",
    ideal: "An ideal system with no capacity limit holds the set points at every hour: the result is the heating and cooling the rooms need, not the energy of a real unit.",
    none: "No heating or cooling: temperatures float. This is the case the overheating criteria (CIBSE TM52/TM59) are written for.",
  },
  program: "Use of the rooms (rooms with their own keep it)",
  construction: "Construction (rooms with their own keep it)",
  coolerRh: "Stop the cooler above this room humidity (%)",
  coolerRhHint: "Leave empty to let the cooler run however humid the room gets (the default: there is no published figure for when people in Iraq switch coolers off). In humid places such as Basra, check the highest humidity in the room table.",
  coolerRhLine: "Coolers stop when the room is above {rh} % relative humidity.",
  terrain: "Site terrain (for the wind on surfaces)",
  terrainNames: { country: "Open country", suburbs: "Suburbs", city: "City centre" },
  run: "Run simulation",
  cancel: "Cancel",
  taskTitle: "Energy use over a year",
  stages: { rooms: "Reading the rooms…", climate: "Reading the climate file…", model: "Building the energy model…", simulation: "EnergyPlus is simulating the year…", results: "Reading the results…" },
  idle: "Choose the air conditioning and press Run simulation. EnergyPlus simulates all 8760 hours of the year once (from under a minute to several minutes, depending on the number of rooms).",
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
  endUseTitle: "Energy over the year",
  colEndUse: "Use",
  colCarrier: "Energy",
  colKWh: "kWh/year",
  colKWhM2: "kWh/m²·year",
  total: "Total",
  endUses: {
    heating: "Heating", cooling: "Cooling", interiorLighting: "Lighting", exteriorLighting: "Outdoor lighting", interiorEquipment: "Appliances and equipment",
    fans: "Fans", pumps: "Pumps", heatRejection: "Heat rejection", humidification: "Humidification", heatRecovery: "Heat recovery", waterSystems: "Water systems", generators: "Generators",
  },
  carriers: { electricity: "Electricity", naturalGas: "Natural gas", diesel: "Diesel", lpg: "LPG", districtCooling: "District cooling", districtHeating: "District heating" },
  euiLine: "Energy use intensity: {eui} kWh per m² of conditioned floor per year ({area} m² conditioned of {total} m²).",
  peaksLine: "Peak hourly heat delivered to the rooms: heating {h} kW, cooling {c} kW.",
  peakElecLine: "Peak hourly electricity of the air conditioning: {e} kW.",
  unmetLine: "Hours the system could not hold the set point (by more than 1.1 K): heating {h}, cooling {c}.",
  unmetEvapNote: "Evaporative coolers cannot reach the cooling set point on hot afternoons, so many unmet cooling hours are expected: read them as the hours the rooms stay warm.",
  waterLine: "Water used by the coolers: {m3} m³ over the year (evaporation and blowdown).",
  designLine: "Equipment sized from design days of the climate file: heating {h} °C, cooling {c} °C (wet-bulb {wb} °C).",
  roomsTitle: "Rooms",
  colRoom: "Room",
  colHeat: "Heating delivered (kWh)",
  colCool: "Cooling delivered (kWh)",
  colMaxT: "Highest operative temperature (°C)",
  colMaxRh: "Highest humidity (%)",
  notConditioned: "not conditioned",
  roomsSkipped: "No results for these rooms: {names}",
  overheatingLine: "The overheating check (Reports) now uses these room temperatures.",
  sourceLine: "Climate: {climate} · Use: {program} · Construction: {construction} · EnergyPlus {version}",
  saveCsv: "Save results (CSV)",
  saved: "Saved: {label}",
  saveFailed: "The file was not saved: {why}",
  notesTitle: "Run notes",
  methodTitle: "How this is calculated",
  method: [
    "The rooms, uses, constructions and EnergyPlus settings are those of every energy run in Noor (Methods: Building energy). The whole year is simulated hour by hour, with EnergyPlus's usual warm-up days first.",
    "Real systems: the chosen unit serves every conditioned room on its own (one unit per room), autosized by EnergyPlus from the climate file's design days (ASHRAE percentiles of the typical year, sizing factors 1.25 heating and 1.15 cooling). Their performance curves, efficiencies and sources are in Methods.",
    "Energy is delivered energy at the building (site energy), per use and per energy carrier. Electricity of a power cut or a generator is not separated here; the power-cut study covers cuts.",
    "Unmet hours count the hours a room was more than 1.1 K (2 °F) above its cooling or below its heating set point while the system was meant to run (the tolerance of ASHRAE 90.1 Appendix G).",
    "Windows stay closed, infiltration is a fixed rate and furniture is not modelled as thermal mass (Methods: Building energy).",
  ],
  listSep: ", ",
};

export const AR: AStrings = {
  title: "استهلاك الطاقة على مدار السنة",
  intro: "تحاكي السنة كاملة في EnergyPlus مع التكييف الذي تختاره، وتعطي الطاقة المستهلكة لكل غرض، وأقصى الأحمال، والساعات التي عجز فيها الجهاز عن بلوغ درجة الضبط، ودرجات حرارة كل غرفة. وتُستعمل درجات حرارة الغرف أيضاً في فحص الحرارة المفرطة.",
  estimate: "تقدير بالمحاكاة لسنة مناخية نموذجية واحدة: استعمله للمقارنة بين الخيارات، لا كفاتورة.",
  settingsTitle: "المبنى والتكييف",
  system: "التكييف (لكل غرفة مكيّفة)",
  ideal: "منظومة مثالية (احتياج التدفئة والتبريد فقط)",
  none: "بلا تكييف (تشغيل حرّ)",
  systemHints: {
    "split-901-2019": "سبلت جداري (مضخة حرارية بلا مجارٍ) في كل غرفة مكيّفة، بأدنى كفاءة وفق ASHRAE 90.1-2019 (SEER 14، HSPF 8.2)، تُحدَّد قدرته من الأيام التصميمية لملف المناخ. جهاز جديد بأدنى كفاءة مسموحة: قد تستهلك الأجهزة القديمة كهرباء أكثر.",
    "evaporative-wood-wool": "مبردة هواء مباشرة بحشوة خشبية (كفاءة 70٪) تدفع هواءً خارجياً بمعدل 30 تغييراً في الساعة، مع مدفأة كهربائية شتاءً. لا تستطيع التبريد تحت درجة البصيلة الرطبة الخارجية، لذا تُحسب ساعات العصر الحارة ساعات غير مُلبّاة.",
    "evaporative-honeycomb": "كمبردة الحشوة الخشبية، لكن بحشوة خلايا (كفاءة 80٪).",
    "window-ac-eer-8.5": "مكيف شباك قديم (EER 8.5، منحنيات جهاز مقاس) في كل غرفة مكيّفة، مع مدفأة كهربائية شتاءً.",
    ideal: "منظومة مثالية بلا حدّ للقدرة تحافظ على درجات الضبط في كل ساعة: النتيجة هي ما تحتاجه الغرف من تدفئة وتبريد، لا طاقة جهاز حقيقي.",
    none: "بلا تدفئة ولا تبريد: تتغير درجات الحرارة بحرية. هذه هي الحالة التي كُتبت لها معايير الحرارة المفرطة (CIBSE TM52/TM59).",
  },
  program: "استعمال الغرف (تحتفظ الغرف باستعمالها الخاص إن وُجد)",
  construction: "الإنشاء (تحتفظ الغرف بإنشائها الخاص إن وُجد)",
  coolerRh: "أوقف المبردة فوق هذه الرطوبة في الغرفة (%)",
  coolerRhHint: "اتركه فارغاً لتعمل المبردة مهما ارتفعت رطوبة الغرفة (الافتراضي: لا يوجد رقم منشور لمتى يطفئ الناس في العراق المبردات). في الأماكن الرطبة كالبصرة، راجع أعلى رطوبة في جدول الغرف.",
  coolerRhLine: "تتوقف المبردات حين تزيد رطوبة الغرفة النسبية على {rh} %.",
  terrain: "تضاريس الموقع (للرياح على الأسطح)",
  terrainNames: { country: "أرض مفتوحة", suburbs: "ضواحٍ", city: "مركز مدينة" },
  run: "تشغيل المحاكاة",
  cancel: "إلغاء",
  taskTitle: "استهلاك الطاقة على مدار السنة",
  stages: { rooms: "قراءة الغرف…", climate: "قراءة ملف المناخ…", model: "بناء نموذج الطاقة…", simulation: "يحاكي EnergyPlus السنة…", results: "قراءة النتائج…" },
  idle: "اختر التكييف واضغط تشغيل المحاكاة. يحاكي EnergyPlus ساعات السنة الـ 8760 مرة واحدة (من أقل من دقيقة إلى عدة دقائق حسب عدد الغرف).",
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
  endUseTitle: "الطاقة على مدار السنة",
  colEndUse: "الاستعمال",
  colCarrier: "مصدر الطاقة",
  colKWh: "كيلوواط ساعة/سنة",
  colKWhM2: "كيلوواط ساعة/م²·سنة",
  total: "المجموع",
  endUses: {
    heating: "التدفئة", cooling: "التبريد", interiorLighting: "الإنارة", exteriorLighting: "الإنارة الخارجية", interiorEquipment: "الأجهزة والمعدات",
    fans: "المراوح", pumps: "المضخات", heatRejection: "طرد الحرارة", humidification: "الترطيب", heatRecovery: "استرجاع الحرارة", waterSystems: "منظومات الماء", generators: "المولدات",
  },
  carriers: { electricity: "كهرباء", naturalGas: "غاز طبيعي", diesel: "ديزل", lpg: "غاز مسال", districtCooling: "تبريد مركزي", districtHeating: "تدفئة مركزية" },
  euiLine: "شدة استهلاك الطاقة: {eui} كيلوواط ساعة لكل م² من المساحة المكيّفة في السنة ({area} م² مكيّفة من {total} م²).",
  peaksLine: "أقصى حرارة ساعية تُعطى للغرف: تدفئة {h} كيلوواط، تبريد {c} كيلوواط.",
  peakElecLine: "أقصى كهرباء ساعية للتكييف: {e} كيلوواط.",
  unmetLine: "الساعات التي عجز فيها الجهاز عن بلوغ درجة الضبط (بأكثر من 1.1 K): تدفئة {h}، تبريد {c}.",
  unmetEvapNote: "لا تبلغ مبردات الهواء درجة ضبط التبريد في العصر الحار، لذا يُتوقع كثير من ساعات التبريد غير المُلبّاة: اقرأها على أنها الساعات التي تبقى فيها الغرف دافئة.",
  waterLine: "الماء الذي تستهلكه المبردات: {m3} م³ في السنة (التبخر والتصريف).",
  designLine: "قدرة الأجهزة محددة من الأيام التصميمية لملف المناخ: تدفئة {h} °C، تبريد {c} °C (بصيلة رطبة {wb} °C).",
  roomsTitle: "الغرف",
  colRoom: "الغرفة",
  colHeat: "التدفئة المعطاة (كيلوواط ساعة)",
  colCool: "التبريد المعطى (كيلوواط ساعة)",
  colMaxT: "أعلى درجة حرارة تشغيلية (°C)",
  colMaxRh: "أعلى رطوبة (%)",
  notConditioned: "غير مكيّفة",
  roomsSkipped: "لا نتائج لهذه الغرف: {names}",
  overheatingLine: "يستعمل فحص الحرارة المفرطة (التقارير) درجات حرارة هذه الغرف الآن.",
  sourceLine: "المناخ: {climate} · الاستعمال: {program} · الإنشاء: {construction} · EnergyPlus {version}",
  saveCsv: "حفظ النتائج (CSV)",
  saved: "حُفظ: {label}",
  saveFailed: "لم يُحفظ الملف: {why}",
  notesTitle: "ملاحظات التشغيل",
  methodTitle: "طريقة الحساب",
  method: [
    "الغرف والاستعمالات والإنشاءات وإعدادات EnergyPlus هي نفسها في كل حسابات الطاقة في نور (طرق الحساب: طاقة المبنى). تُحاكى السنة كاملة ساعة بساعة، بعد أيام التهيئة المعتادة في EnergyPlus.",
    "الأجهزة الحقيقية: يخدم الجهاز المختار كل غرفة مكيّفة وحدها (جهاز لكل غرفة)، ويحدد EnergyPlus قدرته تلقائياً من الأيام التصميمية لملف المناخ (نسب ASHRAE المئوية للسنة النموذجية، بمعاملات 1.25 للتدفئة و1.15 للتبريد). منحنيات أدائها وكفاءاتها ومصادرها في صفحة طرق الحساب.",
    "الطاقة هنا هي الطاقة الواصلة إلى المبنى، لكل استعمال ولكل مصدر. لا تُفصل هنا كهرباء الانقطاع أو المولدة؛ تتناول دراسة انقطاع الكهرباء الانقطاعات.",
    "الساعات غير المُلبّاة هي الساعات التي كانت فيها الغرفة أعلى من درجة ضبط التبريد أو أدنى من درجة ضبط التدفئة بأكثر من 1.1 K (2 °F) بينما كان يُفترض أن يعمل الجهاز (تفاوت الملحق G في ASHRAE 90.1).",
    "تبقى النوافذ مغلقة، والتسرّب معدّل ثابت، ولا يُحسب الأثاث كتلة حرارية (طرق الحساب: طاقة المبنى).",
  ],
  listSep: "، ",
};

export const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
