/**
 * Strings of the thermal-bridge tool, English and Arabic (Modern Standard Arabic, Western
 * digits). Pure data (no i18n import), so tests can check that both tables have the same keys;
 * the Arabic table is typed from the English one. {x} marks a value filled in by fill(); numbers
 * are filled in already wrapped in ⁦…⁩ (format.ts), unit words stay in the sentence.
 */
import type { JunctionType, Lintel } from "./junctions";
export { fill } from "../condensation/strings";

export interface BStrings {
  title: string;
  intro: string;
  junction: string;
  junctions: Record<JunctionType, string>;
  junctionHints: Record<JunctionType, string>;
  wall: string;
  roof: string;
  floor: string;
  groundFloor: string;
  insulation: string;
  insulations: { eps: string; xps: string };
  wallInsulation: string;
  edgeInsulation: string;
  parapet: string;
  lintel: string;
  lintels: Record<Lintel, string>;
  lintelHeight: string;
  windowSetback: string;
  balconyDepth: string;
  thermalBreak: string;
  floorWidth: string;
  groundLambda: string;
  buildingTitle: string;
  length: string;
  wallArea: string;
  dims: string;
  dimsExternal: string;
  dimsInternal: string;
  humidity: string;
  humidityClasses: [string, string, string, string, string];
  cooled: string;
  unitMm: string;
  unitM: string;
  unitM2: string;
  unitW: string;
  unitPsi: string;
  unitU: string;
  results: string;
  computing: string;
  failed: string;
  psiExt: string;
  psiInt: string;
  l2d: string;
  flankTitle: string;
  colElement: string;
  colU: string;
  colLExt: string;
  colLInt: string;
  flankNames: { wall: string; roof: string; window: string; floor: string };
  ug: string;
  fRsi: string;
  fRsiOk: string;
  fRsiFail: string;
  fRsiNoHeating: string;
  fRsiNoClimate: string;
  fRsiCond: string;
  htbTitle: string;
  htb: string;
  htbWall: string;
  htbShare: string;
  htbExplain: string;
  meshLine: string;
  meshWarn: string;
  pictureTitle: string;
  pictureAlt: string;
  legendTemp: string;
  legendIsotherm: string;
  legendMin: string;
  inside: string;
  outside: string;
  weatherFile: string;
  methodTitle: string;
  method: string;
  limitsTitle: string;
  limits: string[];
  groundNote: string;
  windowNote: string;
  balconyNote: string;
  months: string[];
}

export const EN: BStrings = {
  title: "Thermal bridges",
  intro: "Extra heat loss and cold inside surfaces at junctions: the linear thermal transmittance ψ and the lowest inside-surface temperature factor f_Rsi of a 2-D section, computed here.",
  junction: "Junction",
  junctions: {
    slab: "Floor slab edge through the wall",
    balcony: "Balcony slab (cantilever)",
    roof: "Wall – roof (slab bearing on the wall)",
    window: "Window head with lintel / reveal",
    corner: "External corner (wall – wall)",
    ground: "Ground floor slab edge (simplified)",
  },
  junctionHints: {
    slab: "Concrete floor slab between two heated storeys running through the wall to behind the render.",
    balcony: "The floor slab runs through the wall and out as a balcony.",
    roof: "Concrete roof slab resting on the wall; with a parapet above when its height is above 0.",
    window: "Section through the head of an opening. Without a lintel: the side reveal (plan section).",
    corner: "Plan section of two walls of the same construction meeting at an outside corner.",
    ground: "Slab on ground at the outside wall, with a 2-D ground block. A simplified model: see the notes.",
  },
  wall: "Wall",
  roof: "Roof",
  floor: "Floor between storeys",
  groundFloor: "Ground floor",
  insulation: "Insulation material",
  insulations: { eps: "Expanded polystyrene (EPS)", xps: "Extruded polystyrene (XPS)" },
  wallInsulation: "External wall insulation (ETICS), mm",
  edgeInsulation: "Insulation on the slab edge, mm",
  parapet: "Parapet height, m (0 = none)",
  lintel: "Lintel",
  lintels: { concrete: "Reinforced concrete lintel", steel: "Two steel I-beams (IPE 100)", none: "No lintel: side reveal (plan)" },
  lintelHeight: "Lintel height, m",
  windowSetback: "Window frame set back from the outer face, mm",
  balconyDepth: "Balcony depth, m",
  thermalBreak: "Structural thermal break at the wall line",
  floorWidth: "Floor width of the building B, m",
  groundLambda: "Ground conductivity λ, W/(m·K)",
  buildingTitle: "In the building",
  length: "Length of this junction, m",
  wallArea: "Area of the wall it belongs to, m²",
  dims: "Dimensions used for the heat loss",
  dimsExternal: "External",
  dimsInternal: "Internal",
  humidity: "Indoor humidity class (ISO 13788 Annex A)",
  humidityClasses: [
    "1 - Storage",
    "2 - Offices, dwellings with normal occupancy and ventilation",
    "3 - Buildings with unknown occupancy",
    "4 - Sports halls, kitchens, canteens",
    "5 - Special buildings such as laundries, breweries, swimming pools",
  ],
  cooled: "Interior air-conditioned in summer",
  unitMm: "mm",
  unitM: "m",
  unitM2: "m²",
  unitW: "W/K",
  unitPsi: "W/(m·K)",
  unitU: "W/(m²·K)",
  results: "Results",
  computing: "Calculating the section...",
  failed: "The calculation could not be run: {why}",
  psiExt: "ψ, external dimensions: {x} W/(m·K)",
  psiInt: "ψ, internal dimensions: {x} W/(m·K)",
  l2d: "2-D coupling coefficient L2D: {x} W/(m·K) (heat flow per metre of junction and per kelvin)",
  flankTitle: "Flanking elements (ψ = L2D − Σ U·l)",
  colElement: "Element",
  colU: "U, W/(m²·K)",
  colLExt: "l external, m",
  colLInt: "l internal, m",
  flankNames: { wall: "Wall", roof: "Roof", window: "Window (dummy panel)", floor: "Ground floor (U by ISO 13370)" },
  ug: "Ground floor U (ISO 13370, B' = B): {x} W/(m²·K)",
  fRsi: "Lowest inside-surface temperature factor f_Rsi = {f} (Rsi = 0.25 m²·K/W); inside surface {t} °C at 20 °C inside, 0 °C outside.",
  fRsiOk: "Mould criterion met at this junction: f_Rsi = {f} is above the site's required f_Rsi,min = {fmin} (ISO 13788, critical month {month}).",
  fRsiFail: "Mould risk at this junction: f_Rsi = {f} is below the site's required f_Rsi,min = {fmin} (ISO 13788, critical month {month}). Insulate the junction or raise the inside surface temperature.",
  fRsiNoHeating: "Mould criterion: no month needs heating at this site, so ISO 13788 sets no winter requirement.",
  fRsiNoClimate: "The site's weather file could not be read, so f_Rsi is not compared with a requirement: {why}",
  fRsiCond: "For reference, surface condensation (100 % RH) would need f below {x} in that month.",
  htbTitle: "Effect on the wall's heat loss",
  htb: "H_tb = ψ · l = {psi} W/(m·K) × {l} m = {h} W/K",
  htbWall: "Plain wall U · A = {u} W/(m²·K) × {a} m² = {h} W/K",
  htbShare: "The junction adds {p} % to the plain wall's heat loss coefficient.",
  htbExplain: "The heat loss of the wall is U · A + Σ ψ · l. Measure the area and the junction length in the same dimension system as ψ: with external dimensions ψ is smaller (it can be negative at corners) because the areas are larger; the totals agree.",
  meshLine: "{n} nodes; mesh check (ISO 10211, grid halved): L2D changes by {c} %; heat balance {b}; {ms} ms.",
  meshWarn: "The mesh check is above 1 %: treat ψ as approximate.",
  pictureTitle: "Temperatures in the section",
  pictureAlt: "Temperature colours and isotherms in the section of the junction",
  legendTemp: "Temperature, °C (20 °C inside, 0 °C outside)",
  legendIsotherm: "Isotherms every 2 °C",
  legendMin: "Lowest inside-surface temperature",
  inside: "inside",
  outside: "outside",
  weatherFile: "Weather file: {label}",
  methodTitle: "Method and assumptions",
  method:
    "EN ISO 10211:2017 detailed calculation, solved in Noor: 2-D steady heat conduction by finite volumes on a graded rectilinear grid (material edges on grid lines), solved by conjugate gradients to a residual of 10⁻¹¹. Surface resistances ISO 6946: inside 0.13 (walls), 0.10 (ceilings), 0.17 (floors), outside 0.04 m²·K/W; for f_Rsi 0.25 m²·K/W on every inside surface (ISO 13788). Cut-off planes 1.5 m from the junction, adiabatic. ψ = L2D − Σ U·l, with U of each flanking construction from the same layers (ISO 6946; brick with mortar joints by the combined method, as an equivalent conductivity). External dimensions: lengths on the outside faces, storey heights floor to floor; internal: between the finished inside faces. The required f_Rsi,min is the condensation check's (ISO 13788 clause 5, 80 % surface RH, heated months of the site's weather file). Checked against the ISO 10211 test reference cases 1 and 2 (temperatures within 0.1 K, heat flow within 0.1 W/m) and against analytic solutions.",
  limitsTitle: "Limits",
  limits: [
    "2-D and steady state: no heat storage, no solar gain, no moisture transport.",
    "Linear junctions only: 3-D point bridges (column–beam corners, fixings, balcony brackets) are not computed.",
    "Brick with mortar joints is one equivalent material; plaster at reveals and frames is simplified.",
  ],
  groundNote: "Ground floor: simplified 2-D model (homogeneous ground block of 2.5 B sideways and down, half the floor, foundation wall without footing, no annual cycle or water table). ψ follows ISO 14683's convention with U of the floor from ISO 13370. Treat it as an estimate.",
  windowNote: "Window: the frame and glass are replaced by an insulating panel (λ 0.035 W/(m·K), 70 mm), as ISO 10077-2 does for installation ψ; the panel's own surfaces are left out of f_Rsi. ψ is the same in both dimension systems.",
  balconyNote: "Thermal break: an 80 mm block with an assumed equivalent conductivity of 0.15 W/(m·K) (Noor's assumption, not a product value).",
  months: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
};

export const AR: typeof EN = {
  title: "الجسور الحرارية",
  intro: "فقدان حراري إضافي وأسطح داخلية باردة عند الوصلات: معامل الانتقال الحراري الخطي ψ وأدنى معامل حرارة للسطح الداخلي f_Rsi لمقطع ثنائي الأبعاد، يُحسبان هنا.",
  junction: "الوصلة",
  junctions: {
    slab: "حافة السقف الخرساني عبر الجدار",
    balcony: "بلاطة شرفة (ناتئة)",
    roof: "الجدار مع السطح (بلاطة محمولة على الجدار)",
    window: "أعلى الشباك مع الشيلمان / جانب الفتحة",
    corner: "زاوية خارجية (جدار مع جدار)",
    ground: "حافة أرضية الطابق الأرضي (مبسطة)",
  },
  junctionHints: {
    slab: "بلاطة خرسانية بين طابقين مدفأين تمتد عبر الجدار حتى ما خلف اللبخ.",
    balcony: "تمتد بلاطة السقف عبر الجدار إلى الخارج شرفةً.",
    roof: "بلاطة سطح خرسانية محمولة على الجدار، مع ستارة فوقها عندما يكون ارتفاعها أكبر من 0.",
    window: "مقطع في أعلى الفتحة. بلا شيلمان: جانب الفتحة (مقطع أفقي).",
    corner: "مقطع أفقي لجدارين من الإنشاء نفسه يلتقيان في زاوية خارجية.",
    ground: "أرضية على التربة عند الجدار الخارجي، مع كتلة تربة ثنائية الأبعاد. نموذج مبسط: راجع الملاحظات.",
  },
  wall: "الجدار",
  roof: "السطح",
  floor: "السقف بين الطابقين",
  groundFloor: "أرضية الطابق الأرضي",
  insulation: "مادة العزل",
  insulations: { eps: "بوليسترين ممدد (EPS)", xps: "بوليسترين مبثوق (XPS)" },
  wallInsulation: "عزل خارجي للجدار (ETICS)، ملم",
  edgeInsulation: "عزل على حافة البلاطة، ملم",
  parapet: "ارتفاع الستارة، م (0 = بلا ستارة)",
  lintel: "الشيلمان",
  lintels: { concrete: "شيلمان خرسانة مسلحة", steel: "عتبتان من حديد I (IPE 100)", none: "بلا شيلمان: جانب الفتحة (مقطع أفقي)" },
  lintelHeight: "ارتفاع الشيلمان، م",
  windowSetback: "بُعد إطار الشباك عن الوجه الخارجي، ملم",
  balconyDepth: "عمق الشرفة، م",
  thermalBreak: "فاصل حراري إنشائي عند خط الجدار",
  floorWidth: "عرض أرضية المبنى B، م",
  groundLambda: "توصيلية التربة λ، واط/(م·ك)",
  buildingTitle: "في المبنى",
  length: "طول هذه الوصلة، م",
  wallArea: "مساحة الجدار الذي تنتمي إليه، م²",
  dims: "الأبعاد المعتمدة لفقدان الحرارة",
  dimsExternal: "خارجية",
  dimsInternal: "داخلية",
  humidity: "فئة الرطوبة الداخلية (ISO 13788، الملحق A)",
  humidityClasses: [
    "1 - المخازن",
    "2 - المكاتب والمساكن ذات الإشغال والتهوية الاعتياديين",
    "3 - المباني ذات الإشغال غير المعروف",
    "4 - القاعات الرياضية والمطابخ والمطاعم",
    "5 - مباني خاصة مثل المغاسل ومعامل التخمير والمسابح",
  ],
  cooled: "تكييف هواء الداخل صيفاً",
  unitMm: "ملم",
  unitM: "م",
  unitM2: "م²",
  unitW: "واط/ك",
  unitPsi: "واط/(م·ك)",
  unitU: "واط/(م²·ك)",
  results: "النتائج",
  computing: "جارٍ حساب المقطع...",
  failed: "تعذّر إجراء الحساب: {why}",
  psiExt: "ψ بالأبعاد الخارجية: {x} واط/(م·ك)",
  psiInt: "ψ بالأبعاد الداخلية: {x} واط/(م·ك)",
  l2d: "معامل الاقتران ثنائي الأبعاد L2D: {x} واط/(م·ك) (التدفق الحراري لكل متر من الوصلة ولكل كلفن)",
  flankTitle: "العناصر المجاورة (ψ = L2D − Σ U·l)",
  colElement: "العنصر",
  colU: "U، واط/(م²·ك)",
  colLExt: "l خارجي، م",
  colLInt: "l داخلي، م",
  flankNames: { wall: "الجدار", roof: "السطح", window: "الشباك (لوح بديل)", floor: "أرضية الطابق الأرضي (U وفق ISO 13370)" },
  ug: "U لأرضية الطابق الأرضي (ISO 13370، B' = B): {x} واط/(م²·ك)",
  fRsi: "أدنى معامل حرارة للسطح الداخلي f_Rsi = {f} (Rsi = 0.25 م²·ك/واط)؛ حرارة السطح الداخلي {t} °م عند 20 °م في الداخل و0 °م في الخارج.",
  fRsiOk: "معيار العفن مستوفى عند هذه الوصلة: f_Rsi = {f} أعلى من الحد المطلوب للموقع f_Rsi,min = {fmin} (ISO 13788، الشهر الحرج {month}).",
  fRsiFail: "خطر العفن عند هذه الوصلة: f_Rsi = {f} أقل من الحد المطلوب للموقع f_Rsi,min = {fmin} (ISO 13788، الشهر الحرج {month}). اعزل الوصلة أو ارفع حرارة السطح الداخلي.",
  fRsiNoHeating: "معيار العفن: لا يحتاج أي شهر إلى تدفئة في هذا الموقع، فلا يفرض ISO 13788 حداً شتوياً.",
  fRsiNoClimate: "تعذّرت قراءة ملف طقس الموقع، فلم يُقارن f_Rsi بحد مطلوب: {why}",
  fRsiCond: "للمقارنة: يحدث التكثف على السطح (رطوبة 100 %) إذا كان f أقل من {x} في ذلك الشهر.",
  htbTitle: "الأثر في فقدان الحرارة من الجدار",
  htb: "H_tb = ψ · l = {psi} واط/(م·ك) × {l} م = {h} واط/ك",
  htbWall: "الجدار بلا جسور U · A = {u} واط/(م²·ك) × {a} م² = {h} واط/ك",
  htbShare: "تضيف الوصلة {p} % إلى معامل فقدان الحرارة للجدار بلا جسور.",
  htbExplain: "فقدان الحرارة من الجدار هو U · A + Σ ψ · l. قِس المساحة وطول الوصلة بنظام الأبعاد نفسه المعتمد لـ ψ: بالأبعاد الخارجية تكون ψ أصغر (وقد تكون سالبة عند الزوايا) لأن المساحات أكبر، والمجموع واحد في النظامين.",
  meshLine: "{n} عقدة؛ فحص الشبكة (ISO 10211، بنصف التقسيم): يتغير L2D بنسبة {c} %؛ توازن الحرارة {b}؛ {ms} ملّي ثانية.",
  meshWarn: "فحص الشبكة أعلى من 1 %: تعامل مع ψ بوصفها تقريبية.",
  pictureTitle: "درجات الحرارة في المقطع",
  pictureAlt: "ألوان الحرارة وخطوط تساوي الحرارة في مقطع الوصلة",
  legendTemp: "الحرارة، °م (20 °م في الداخل، 0 °م في الخارج)",
  legendIsotherm: "خطوط تساوي الحرارة كل 2 °م",
  legendMin: "أدنى حرارة للسطح الداخلي",
  inside: "الداخل",
  outside: "الخارج",
  weatherFile: "ملف الطقس: {label}",
  methodTitle: "الطريقة والافتراضات",
  method:
    "حساب تفصيلي وفق EN ISO 10211:2017 يُحل في نور: توصيل حراري مستقر ثنائي الأبعاد بالحجوم المحددة على شبكة مستطيلة متدرجة (حدود المواد على خطوط الشبكة)، يُحل بطريقة التدرجات المترافقة حتى بقية 10⁻¹¹. مقاومات الأسطح وفق ISO 6946: في الداخل 0.13 (الجدران) و0.10 (السقوف) و0.17 (الأرضيات)، وفي الخارج 0.04 م²·ك/واط؛ ولحساب f_Rsi تُعتمد 0.25 م²·ك/واط على كل الأسطح الداخلية (ISO 13788). مستويات القطع على بعد 1.5 م من الوصلة، معزولة حرارياً. ψ = L2D − Σ U·l، و U لكل عنصر مجاور من الطبقات نفسها (ISO 6946؛ الطابوق مع فواصل المونة بالطريقة المركبة، كتوصيلية مكافئة). الأبعاد الخارجية: الأطوال على الأوجه الخارجية، وارتفاع الطابق من أرضية إلى أرضية؛ الداخلية: بين الأوجه الداخلية المنهاة. الحد المطلوب f_Rsi,min هو حد فحص التكثف (ISO 13788 البند 5، رطوبة سطح 80 %، أشهر التدفئة في ملف طقس الموقع). جرى التحقق مقابل حالتي الاختبار المرجعيتين 1 و2 في ISO 10211 (درجات الحرارة ضمن 0.1 ك، والتدفق الحراري ضمن 0.1 واط/م) ومقابل حلول تحليلية.",
  limitsTitle: "الحدود",
  limits: [
    "ثنائي الأبعاد ومستقر: بلا خزن حراري ولا اكتساب شمسي ولا انتقال رطوبة.",
    "الوصلات الخطية فقط: لا تُحسب الجسور النقطية ثلاثية الأبعاد (زوايا الأعمدة مع الجسور، المثبتات، حوامل الشرفات).",
    "الطابوق مع فواصل المونة مادة مكافئة واحدة؛ واللبخ عند جوانب الفتحات والإطارات مبسط.",
  ],
  groundNote: "الطابق الأرضي: نموذج ثنائي الأبعاد مبسط (كتلة تربة متجانسة بامتداد 2.5 B جانباً وعمقاً، نصف الأرضية، جدار أساس بلا قاعدة، بلا دورة سنوية ولا منسوب مياه جوفية). تتبع ψ اصطلاح ISO 14683 مع U للأرضية من ISO 13370. تعامل معها بوصفها تقديراً.",
  windowNote: "الشباك: يُستبدل الإطار والزجاج بلوح عازل (λ 0.035 واط/(م·ك)، 70 ملم) كما يفعل ISO 10077-2 لحساب ψ للتركيب؛ وتُستثنى أسطح اللوح نفسه من f_Rsi. ψ واحدة في نظامي الأبعاد.",
  balconyNote: "الفاصل الحراري: كتلة 80 ملم بتوصيلية مكافئة مفترضة 0.15 واط/(م·ك) (افتراض نور، لا قيمة منتج).",
  months: ["كانون الثاني", "شباط", "آذار", "نيسان", "أيار", "حزيران", "تموز", "آب", "أيلول", "تشرين الأول", "تشرين الثاني", "كانون الأول"],
};
