/**
 * Strings of the massing editor, English and Arabic (Modern Standard Arabic, Western digits).
 * test/architect-massing-panel.test.ts checks both tables have the same keys and placeholders.
 * {x} marks a value filled in by fill().
 */
export interface MStrings {
  title: string;
  intro: string;
  add: string;
  duplicate: string;
  remove: string;
  removeAll: string;
  undo: string;
  redo: string;
  blocks: string;
  noBlocks: string;
  block: string;
  name: string;
  width: string;
  depth: string;
  floors: string;
  floorHeight: string;
  height: string;
  rotation: string;
  base: string;
  x: string;
  y: string;
  role: string;
  roles: { analysis: string; context: string };
  help: string;
  // model
  modelTitle: string;
  isModel: string;
  notModel: string;
  otherModel: string;
  update: string;
  replace: string;
  replaceAsk: string;
  updating: string;
  held: string;
  failed: string;
  noHook: string;
  saveFile: string;
  savedTo: string;
  liveLink: string;
  cleared: string;
  // results
  results: string;
  totals: string;
  footprint: string;
  gfa: string;
  volume: string;
  envelope: string;
  exposed: string;
  partyWall: string;
  overlap: string;
  compactness: string;
  radiation: string;
  period: string;
  periods: { year: string; summer: string; winter: string };
  colour: string;
  computing: string;
  computed: string;
  noClimate: string;
  orientation: string;
  area: string;
  mean: string;
  shaded: string;
  compass: { N: string; E: string; S: string; W: string; roof: string };
  method: string;
  units: { m: string; m2: string; m3: string; perM: string; kwh: string; deg: string };
}

export const EN: MStrings = {
  title: "Massing",
  intro: "Sketch buildings as blocks: height is floors × floor height. Sun, shadows and radiation update as you edit.",
  add: "Add block",
  duplicate: "Duplicate",
  remove: "Delete",
  removeAll: "Delete all",
  undo: "Undo",
  redo: "Redo",
  blocks: "Blocks",
  noBlocks: "No blocks yet. Add one, then drag it in the 3D view.",
  block: "Selected block",
  name: "Name",
  width: "Width",
  depth: "Depth",
  floors: "Floors",
  floorHeight: "Floor height",
  height: "Height",
  rotation: "Rotation",
  base: "Base above ground",
  x: "Centre x (east)",
  y: "Centre y (north)",
  role: "Role",
  roles: { analysis: "Analysis (gets results)", context: "Context (casts shadows only)" },
  help: "In the 3D view: drag a block to move it. On the selected block's gumball: red / green arrows move it along its sides, the blue arrow raises its base, a box scales width or depth about the centre (Shift: one face only; blue box: floors), the blue ring rotates it. Alt: no snapping. Delete, Ctrl+Z, Ctrl+Y.",
  modelTitle: "Model",
  isModel: "The massing is the project's model: Sun hours, Radiation and every panel use it, and it is saved in the project.",
  notModel: "The massing is not the project's model yet.",
  otherModel: "The project's model is {file}. The massing is drawn here only.",
  update: "Use as model",
  replace: "Replace the model with the massing",
  replaceAsk: "Replace the model {file} with the massing? The imported model leaves the project (Undo in the massing does not bring it back; open the file again for that).",
  updating: "Updating the model…",
  held: "An analysis is running: the model is updated when it ends.",
  failed: "The model could not be updated: {error}",
  noHook: "This version of Noor cannot put the massing into the scene directly. Save it as a model file and open that file: Sun hours and Radiation then work on it.",
  saveFile: "Save as model file",
  savedTo: "Saved: {file}",
  liveLink: "A connected live link (Rhino, Revit, SketchUp…) replaces the massing with its own model on its next update; the blocks stay here and can be used as the model again.",
  cleared: "Every block was deleted, so the massing model was taken out of the scene.",
  results: "Results",
  totals: "Totals (analysis blocks, summed block by block)",
  footprint: "Footprint",
  gfa: "Gross floor area",
  volume: "Volume",
  envelope: "Walls + roofs",
  exposed: "Exposed walls + roofs (not inside another block)",
  partyWall: "Party walls and covered roofs (inside another block)",
  overlap: "Some analysis blocks overlap: footprint, floor area and volume count the overlap twice.",
  compactness: "Envelope / volume",
  radiation: "Incident radiation",
  period: "Period",
  periods: { year: "Year", summer: "Summer (Jun–Aug)", winter: "Winter (Dec–Feb)" },
  colour: "Colour blocks by radiation",
  computing: "Computing…",
  computed: "{cells} cells of {cell} m, {ms} ms",
  noClimate: "No climate file for this site: radiation is not shown.",
  orientation: "Faces",
  area: "Area",
  mean: "Mean",
  shaded: "Lost to neighbours",
  compass: { N: "North walls", E: "East walls", S: "South walls", W: "West walls", roof: "Roofs" },
  method:
    "Quick estimate for comparing options: the period's Perez sky (145 patches, as the Radiation tool) at each cell centre, patches hidden by other blocks removed, ground reflection (albedo 0.2) added unobstructed. Context blocks only cast shadows. For report numbers run Radiation on the model.",
  units: { m: "m", m2: "m²", m3: "m³", perM: "1/m", kwh: "kWh/m²", deg: "°" },
};

export const AR: MStrings = {
  title: "الكتل",
  intro: "ارسم المباني على شكل كتل: الارتفاع = عدد الطوابق × ارتفاع الطابق. تتحدّث الشمس والظلال والإشعاع أثناء التعديل.",
  add: "إضافة كتلة",
  duplicate: "نسخ",
  remove: "حذف",
  removeAll: "حذف الكل",
  undo: "تراجع",
  redo: "إعادة",
  blocks: "الكتل",
  noBlocks: "لا توجد كتل بعد. أضف كتلة ثم اسحبها في العرض ثلاثي الأبعاد.",
  block: "الكتلة المحددة",
  name: "الاسم",
  width: "العرض",
  depth: "العمق",
  floors: "الطوابق",
  floorHeight: "ارتفاع الطابق",
  height: "الارتفاع",
  rotation: "الدوران",
  base: "ارتفاع القاعدة عن الأرض",
  x: "المركز ⁦x⁩ (شرق)",
  y: "المركز ⁦y⁩ (شمال)",
  role: "الدور",
  roles: { analysis: "تحليل (تظهر عليها النتائج)", context: "سياق (تلقي ظلالاً فقط)" },
  help: "في العرض ثلاثي الأبعاد: اسحب الكتلة لتحريكها. وعلى أداة التحويل في الكتلة المحددة: السهمان الأحمر والأخضر يحرّكانها على امتداد جانبيها، والسهم الأزرق يرفع قاعدتها، والمكعب الصغير يغيّر العرض أو العمق حول المركز (⁦Shift⁩: واجهة واحدة فقط؛ المكعب الأزرق: الطوابق)، والحلقة الزرقاء تدوّرها. ⁦Alt⁩: بلا التقاط. ⁦Delete⁩ و ⁦Ctrl+Z⁩ و ⁦Ctrl+Y⁩.",
  modelTitle: "النموذج",
  isModel: "الكتل هي نموذج المشروع: تستعملها ساعات الشمس والإشعاع وكل اللوحات، وتُحفظ في المشروع.",
  notModel: "الكتل ليست نموذج المشروع بعد.",
  otherModel: "نموذج المشروع هو {file}. الكتل معروضة هنا فقط.",
  update: "استعمالها نموذجاً",
  replace: "استبدال النموذج بالكتل",
  replaceAsk: "هل تستبدل النموذج {file} بالكتل؟ يخرج النموذج المستورد من المشروع (التراجع في الكتل لا يعيده؛ افتح الملف مرة أخرى لذلك).",
  updating: "جارٍ تحديث النموذج…",
  held: "يجري تحليل الآن: يُحدَّث النموذج عند انتهائه.",
  failed: "تعذّر تحديث النموذج: {error}",
  noHook: "لا يستطيع هذا الإصدار من نور وضع الكتل في المشهد مباشرة. احفظها ملفَّ نموذج ثم افتح ذلك الملف: تعمل عليه حينها ساعات الشمس والإشعاع.",
  saveFile: "حفظ كملف نموذج",
  savedTo: "حُفظ: {file}",
  liveLink: "إذا كان رابط حي متصلاً (Rhino أو Revit أو SketchUp…) فإنه يستبدل الكتل بنموذجه عند تحديثه التالي؛ تبقى الكتل هنا ويمكن استعمالها نموذجاً مرة أخرى.",
  cleared: "حُذفت كل الكتل، فأُخرج نموذج الكتل من المشهد.",
  results: "النتائج",
  totals: "المجاميع (كتل التحليل، مجموع الكتل واحدة واحدة)",
  footprint: "مساحة الأثر",
  gfa: "إجمالي مساحة الطوابق",
  volume: "الحجم",
  envelope: "الجدران والسقوف",
  exposed: "الجدران والسقوف المكشوفة (خارج الكتل الأخرى)",
  partyWall: "الجدران المشتركة والسقوف المغطاة (داخل كتلة أخرى)",
  overlap: "بعض كتل التحليل متداخلة: تُحسب مساحة الأثر ومساحة الطوابق والحجم في التداخل مرتين.",
  compactness: "الغلاف / الحجم",
  radiation: "الإشعاع الساقط",
  period: "الفترة",
  periods: { year: "السنة", summer: "الصيف (حزيران–آب)", winter: "الشتاء (كانون الأول–شباط)" },
  colour: "تلوين الكتل حسب الإشعاع",
  computing: "جارٍ الحساب…",
  computed: "{cells} خلية بقياس {cell} م، {ms} م.ث",
  noClimate: "لا يوجد ملف مناخ لهذا الموقع: لا يُعرض الإشعاع.",
  orientation: "الواجهات",
  area: "المساحة",
  mean: "المتوسط",
  shaded: "ما تحجبه الكتل المجاورة",
  compass: { N: "الجدران الشمالية", E: "الجدران الشرقية", S: "الجدران الجنوبية", W: "الجدران الغربية", roof: "السقوف" },
  method:
    "تقدير سريع للمقارنة بين البدائل: سماء بيريز للفترة (⁦145⁩ رقعة، كأداة الإشعاع) عند مركز كل خلية، مع حذف الرقع التي تحجبها الكتل الأخرى، وإضافة انعكاس الأرض (الانعكاسية ⁦0.2⁩) دون حجب. كتل السياق تلقي ظلالاً فقط. لأرقام التقارير شغّل أداة الإشعاع على النموذج.",
  units: { m: "م", m2: "م²", m3: "م³", perM: "⁦1⁩/م", kwh: "كيلوواط·ساعة/م²", deg: "°" },
};

/** Left-to-right isolate (U+2066 ... U+2069) for numbers, names and key chords in Arabic text; as is in English. */
export function iso(ar: boolean, s: string | number): string {
  return ar ? `\u2066${s}\u2069` : String(s);
}

export function fill(s: string, v: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m));
}
