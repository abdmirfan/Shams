/**
 * Strings of the booklet's energy page (energy-page.ts), English and Arabic (Modern Standard
 * Arabic, Western digits). Pure data: tests check both tables have the same keys and placeholders.
 * Use names, carriers, engine messages and the study's method lines come from the full-year
 * study's own tables (src/architect/annual/strings.ts), so the page and the Energy tab say the
 * same thing.
 *
 * Each sentence says only what the study's numbers show: shares, totals, rankings. Nothing here
 * says why a room needs cooling (orientation, glass, mass): the study's result does not carry that.
 */

export interface EStrings {
  title: string;
  indicativeTitle: string;
  /** Always drawn: the energy path has not been checked against a real EnergyPlus run on Windows. */
  indicative: string;
  estimate: string;
  meaningTitle: string;
  sTotal: string;
  sTotalNoEui: string;
  sElec: string;
  sCoolElec: string;
  sHeatElec: string;
  sIdeal: string;
  sLargest: string;
  sDelivered: string;
  sTopCool: string;
  sTopHot: string;
  sUnmet: string;
  figuresTitle: string;
  fTotal: string;
  fElec: string;
  fEui: string;
  fElecM2: string;
  fFloor: string;
  floorValue: string;
  fPeak: string;
  fPeakElec: string;
  fUnmet: string;
  fWater: string;
  vKWh: string;
  vKWhM2: string;
  vKW: string;
  vPair: string;
  vPairKW: string;
  vWater: string;
  chartTitle: string;
  idealCarrier: string;
  roomsCoolTitle: string;
  roomsHotTitle: string;
  colRoom: string;
  colCool: string;
  colShare: string;
  colHeat: string;
  colMaxT: string;
  roomsShown: string;
  roomsNote: string;
  settingsTitle: string;
  setSystem: string;
  setProgram: string;
  setConstruction: string;
  setTerrain: string;
  setClimate: string;
  setEngine: string;
  settingsDefault: string;
  settingsProject: string;
  skippedLead: string;
  skippedAfter: string;
}

export const EN: EStrings = {
  title: "Energy use of this building",
  indicativeTitle: "Indicative figures",
  indicative: "Indicative: Noor's energy model has not yet been checked against a full EnergyPlus run on Windows.",
  estimate: "EnergyPlus simulated one typical climate year of this model's rooms with the settings listed on this page. Use the numbers to compare design options, not as a bill.",
  meaningTitle: "What the results say about this building",
  sTotal: "Over the year this building uses {total} kWh of energy: {eui} kWh per m² of conditioned floor ({area} m² conditioned of {floor} m²).",
  sTotalNoEui: "Over the year this building uses {total} kWh of energy ({floor} m² of floor, none of it air-conditioned).",
  sElec: "{kwh} kWh of it is electricity: {perM2} kWh per m² of floor.",
  sCoolElec: "Cooling uses {pct} of the building's electricity ({kwh} kWh).",
  sHeatElec: "Heating uses {pct} of the building's electricity ({kwh} kWh).",
  sIdeal: "With the ideal system, cooling ({c} kWh) and heating ({h} kWh) are the heat the rooms need over the year, not the electricity a real unit would use.",
  sLargest: "The largest use is {use}: {pct} of the year's energy.",
  sDelivered: "Over the year the air conditioning removes {c} kWh of heat from the rooms and adds {h} kWh.",
  sTopCool: "{room} needs the most cooling: {pct} of the cooling delivered to all rooms ({kwh} kWh).",
  sTopHot: "The hottest room is {room}: its operative temperature reaches {t} °C in its hottest hour.",
  sUnmet: "For {h} hours of the year the air conditioning could not hold the cooling set point (by more than 1.1 degrees).",
  figuresTitle: "Key figures",
  fTotal: "Energy at the building",
  fElec: "Electricity",
  fEui: "Per m² of conditioned floor",
  fElecM2: "Electricity per m² of floor",
  fFloor: "Floor area",
  floorValue: "{floor} m² ({area} m² conditioned)",
  fPeak: "Highest hour: cooling / heating",
  fPeakElec: "Highest hour: air conditioning electricity",
  fUnmet: "Unmet hours: cooling / heating",
  fWater: "Water used by the coolers",
  vKWh: "{v} kWh/year",
  vKWhM2: "{v} kWh/m² per year",
  vKW: "{v} kW",
  vPair: "{c} / {h}",
  vPairKW: "{c} / {h} kW",
  vWater: "{v} m³/year",
  chartTitle: "Energy by use over the year (kWh, share of the total)",
  idealCarrier: "heat the rooms need",
  roomsCoolTitle: "Rooms that need the most cooling",
  roomsHotTitle: "Hottest rooms",
  colRoom: "Room",
  colCool: "Cooling (kWh)",
  colShare: "Share of cooling",
  colHeat: "Heating (kWh)",
  colMaxT: "Highest (°C)",
  roomsShown: "{n} of {total} rooms shown.",
  roomsNote: "A room's cooling and heating are the heat removed from or added to it over the year, not electricity. The highest temperature is the room's operative temperature (air and surfaces) in its hottest hour.",
  settingsTitle: "Study settings",
  setSystem: "Air conditioning",
  setProgram: "Use of the rooms",
  setConstruction: "Construction",
  setTerrain: "Site terrain",
  setClimate: "Climate file",
  setEngine: "Engine",
  settingsDefault: "These are Noor's default settings for the full-year energy study (Energy tab), not settings chosen for this project.",
  settingsProject: "These are the settings saved with this project's full-year energy study (Energy tab).",
  skippedLead: "This booklet has no energy figures for this model.",
  skippedAfter: "Once the reason above is fixed, make the booklet again to add the energy figures. The climate pages do not depend on this study.",
};

export const AR: EStrings = {
  title: "استهلاك الطاقة في هذا المبنى",
  indicativeTitle: "أرقام استرشادية",
  indicative: "استرشادي: لم يُتحقَّق بعد من نموذج الطاقة في نور بمقارنته بتشغيل كامل لبرنامج EnergyPlus على Windows.",
  estimate: "حاكى EnergyPlus سنة مناخية نموذجية واحدة لغرف هذا النموذج بالإعدادات المذكورة في هذه الصفحة. استعمل الأرقام للمقارنة بين خيارات التصميم، لا كفاتورة.",
  meaningTitle: "ماذا تقول النتائج عن هذا المبنى",
  sTotal: "يستهلك هذا المبنى على مدار السنة {total} كيلوواط ساعة من الطاقة، أي {eui} كيلوواط ساعة لكل م² من المساحة المكيّفة ({area} م² مكيّفة من أصل {floor} م²).",
  sTotalNoEui: "يستهلك هذا المبنى على مدار السنة {total} كيلوواط ساعة من الطاقة ({floor} م² من المساحة، ولا شيء منها مكيّف).",
  sElec: "منها {kwh} كيلوواط ساعة كهرباء، أي {perM2} كيلوواط ساعة لكل م² من المساحة.",
  sCoolElec: "يستهلك التبريد {pct} من كهرباء المبنى ({kwh} كيلوواط ساعة).",
  sHeatElec: "تستهلك التدفئة {pct} من كهرباء المبنى ({kwh} كيلوواط ساعة).",
  sIdeal: "مع المنظومة المثالية، يمثّل التبريد ({c} كيلوواط ساعة) والتدفئة ({h} كيلوواط ساعة) الحرارةَ التي تحتاجها الغرف على مدار السنة، لا الكهرباء التي يستهلكها جهاز حقيقي.",
  sLargest: "أكبر استعمال هو {use}: {pct} من طاقة السنة.",
  sDelivered: "على مدار السنة يسحب التكييف {c} كيلوواط ساعة من الحرارة من الغرف ويضيف إليها {h} كيلوواط ساعة.",
  sTopCool: "الغرفة {room} هي الأكثر حاجةً إلى التبريد: {pct} من التبريد المعطى لكل الغرف ({kwh} كيلوواط ساعة).",
  sTopHot: "أحرّ غرفة هي {room}: تبلغ درجة حرارتها التشغيلية {t} °م في أحرّ ساعاتها.",
  sUnmet: "عجز التكييف عن بلوغ درجة ضبط التبريد (بأكثر من 1.1 درجة) خلال {h} ساعة من السنة.",
  figuresTitle: "الأرقام الرئيسية",
  fTotal: "الطاقة الواصلة إلى المبنى",
  fElec: "الكهرباء",
  fEui: "لكل م² من المساحة المكيّفة",
  fElecM2: "الكهرباء لكل م² من المساحة",
  fFloor: "المساحة",
  floorValue: "{floor} م² ({area} م² مكيّفة)",
  fPeak: "أعلى ساعة: تبريد / تدفئة",
  fPeakElec: "أعلى ساعة: كهرباء التكييف",
  fUnmet: "الساعات غير المُلبّاة: تبريد / تدفئة",
  fWater: "الماء الذي تستهلكه المبردات",
  vKWh: "{v} كيلوواط ساعة/سنة",
  vKWhM2: "{v} كيلوواط ساعة/م² في السنة",
  vKW: "{v} كيلوواط",
  vPair: "{c} / {h}",
  vPairKW: "{c} / {h} كيلوواط",
  vWater: "{v} م³/سنة",
  chartTitle: "الطاقة حسب الاستعمال على مدار السنة (كيلوواط ساعة، ونسبتها من المجموع)",
  idealCarrier: "حرارة تحتاجها الغرف",
  roomsCoolTitle: "الغرف الأكثر حاجةً إلى التبريد",
  roomsHotTitle: "أحرّ الغرف",
  colRoom: "الغرفة",
  colCool: "التبريد (كيلوواط ساعة)",
  colShare: "نسبتها من التبريد",
  colHeat: "التدفئة (كيلوواط ساعة)",
  colMaxT: "الأعلى (°م)",
  roomsShown: "تظهر {n} من أصل {total} غرفة.",
  roomsNote: "التبريد والتدفئة لكل غرفة هما الحرارة المسحوبة منها أو المضافة إليها على مدار السنة، لا الكهرباء. أعلى درجة حرارة هي درجة الحرارة التشغيلية للغرفة (الهواء والأسطح) في أحرّ ساعاتها.",
  settingsTitle: "إعدادات الدراسة",
  setSystem: "التكييف",
  setProgram: "استعمال الغرف",
  setConstruction: "الإنشاء",
  setTerrain: "تضاريس الموقع",
  setClimate: "ملف المناخ",
  setEngine: "المحرّك",
  settingsDefault: "هذه هي الإعدادات الافتراضية لدراسة الطاقة السنوية في نور (تبويب الطاقة)، لا إعدادات مختارة لهذا المشروع.",
  settingsProject: "هذه هي الإعدادات المحفوظة مع دراسة الطاقة السنوية لهذا المشروع (تبويب الطاقة).",
  skippedLead: "لا تحتوي هذه الكرّاسة على أرقام طاقة لهذا النموذج.",
  skippedAfter: "بعد معالجة السبب أعلاه، أنشئ الكرّاسة مجدداً لإضافة أرقام الطاقة. لا تعتمد صفحات المناخ على هذه الدراسة.",
};
