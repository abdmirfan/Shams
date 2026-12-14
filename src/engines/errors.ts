/**
 * Arabic for the failure messages that engine runs and energy models give
 * (the runner, src-tauri/noor-engines, src/energy). Those messages are made in
 * English where they happen, often deep in a worker or in Rust; the panels
 * pass them through engineErrorText before showing them, so the Arabic UI
 * does not show an English sentence. A program's own output (an EnergyPlus or
 * Radiance error line) cannot be translated: it is kept as is, after an Arabic
 * lead that says what it is.
 *
 * Patterns are matched against the whole message. A message with no pattern
 * is shown as it is (English): add its pattern here when a new one appears.
 */

const AR: [RegExp, string][] = [
  [/^(?:Simulation engines|Engine runs) need the desktop app\.?$/, "تحتاج المحاكاة إلى تطبيق نور المكتبي: لا تعمل في المتصفح."],
  [/^(\S+) failed \(exit (.*?)\): ?([\s\S]*)$/, "توقف البرنامج $1 بخطأ (رمز الخروج $2). آخر ما كتبه البرنامج (بالإنكليزية كما هو):\n$3"],
  [/^(.+?) pack (\S+) is damaged or changed: (.+?) does not match its checksum\. Reinstall the engine pack\.$/, "حزمة $1 (الإصدار $2) تالفة أو معدّلة: الملف $3 لا يطابق بصمته. أعد تثبيت حزمة المحرّك."],
  [/^(.+?) pack (\S+) changed while in use\. Reinstall the engine pack\.$/, "تغيّرت حزمة $1 (الإصدار $2) أثناء استعمالها. أعد تثبيت حزمة المحرّك."],
  [/^(.+?) pack (\S+): (.+?) is not part of the pack\. Remove it or reinstall the engine pack\.$/, "حزمة $1 (الإصدار $2): الملف $3 ليس منها. احذفه أو أعد تثبيت حزمة المحرّك."],
  [/^No (.+?) programs in (.+)$/, "لا توجد برامج $1 في $2."],
  [/^No folder for engine runs could be used:\n([\s\S]*)$/, "لم يمكن استعمال أي مجلد لتشغيل المحرّكات. اختر مجلداً من الإعدادات. التفاصيل (بالإنكليزية):\n$1"],
  [/^Choose a folder on this computer[\s\S]*$/, "اختر مجلداً على هذا الحاسوب (مثلاً D:\\NoorWork): مساراً كاملاً لا جذر قرص ولا مجلد شبكة، بحروف إنكليزية وأرقام و'-' و'_' و'.' فقط، دون مسافات."],
  [/^Choose the engine folder with the folder dialog \(Settings\)\.$/, "اختر مجلد المحرّكات من نافذة اختيار المجلد (الإعدادات)."],
  [/^The engine folder is already being changed\.$/, "مجلد المحرّكات قيد التغيير الآن."],
  [/^The folder works but the setting could not be saved: ([\s\S]*)$/, "المجلد صالح لكن تعذّر حفظ الإعداد: $1"],
  [/^(.+?) is locked by another Noor$/, "$1 مقفل من نسخة أخرى من نور مفتوحة الآن."],
  [/^The run wrote files Noor does not allow in a job folder \((.*)\); they were removed\.$/, "كتب التشغيل ملفات لا يسمح بها نور في مجلد العمل ($1)، فحُذفت."],
  [/^The energy model has problems:\n([\s\S]*)$/, "في نموذج الطاقة مشكلات (التفاصيل بالإنكليزية):\n$1"],
  [/^Writing the EnergyPlus input failed\.?$/, "تعذّرت كتابة ملف إدخال EnergyPlus."],
  [/^EnergyPlus output missing: (.+) for (.+)$/, "نتيجة ناقصة من EnergyPlus: $1 لـ $2."],
  [/^expected (\d+) hourly values, got (\d+)$/, "النتائج ناقصة: كان المتوقع $1 قيمة ساعية، ووصل $2."],
  [/^Run mode hvac: these conditioned rooms have no system: (.*)\.$/, "هذه الغرف المكيّفة بلا منظومة تكييف: $1."],
  [/^The model has no recorded hash: import it again\.$/, "لا توجد بصمة مسجّلة للنموذج: استورده مرة أخرى."],
  [/^The climate file has too few temperature values to find its hottest period\.$/, "ملف المناخ فيه قيم حرارة قليلة جداً لإيجاد أشدّ فتراته حرّاً."],
  [/^Waiting for (.+) failed: ([\s\S]*)$/, "تعذّر انتظار البرنامج $1: $2"],
  // Notes of the power-cut study (src/architect/powercut/run.ts).
  [/^The period asked for \(from (\S+)\) would run past 31 December; it starts on (\S+) instead\.$/, "الفترة المطلوبة (من $1) تتجاوز 31 كانون الأول، فبدأت في $2 بدلاً منها."],
  [/^EnergyPlus simulated day (\d+) to day (\d+) of the climate year \(the study period and up to (\d+) days before it, all without AC\)\.$/, "حسب EnergyPlus من اليوم $1 إلى اليوم $2 من سنة المناخ (فترة الدراسة وحتى $3 يوماً قبلها، كلها بلا تكييف)."],
  [/^EnergyPlus simulated day (\d+) to day (\d+) of the climate year \(the study period and up to (\d+) days before it, those days with the AC as usual\)\.$/, "حسب EnergyPlus من اليوم $1 إلى اليوم $2 من سنة المناخ (فترة الدراسة وحتى $3 يوماً قبلها، والتكييف في تلك الأيام كالمعتاد)."],
  [/^Default surface property used: ([\s\S]*)$/, "استُعملت خاصية سطح افتراضية: $1"],
  // Notes on an energy run (src/energy/assemble.ts, idf.ts): shown with the results.
  [/^Settings for rooms that no longer exist were ignored: (.*)\.$/, "أُهملت إعدادات غرف لم تعد موجودة: $1."],
  [/^(\d+) window\(s\) or glass door\(s\) with unidentified glass use the construction set's glazing\.$/, "$1 من النوافذ أو الأبواب الزجاجية بزجاج غير معروف تستعمل زجاج مجموعة الإنشاءات."],
  [/^The lead-in before the simulated days was cut at 1 January \((\d+) days\)\.$/, "قُصّت أيام التهيئة قبل الأيام المحسوبة عند 1 كانون الثاني ($1 يوماً)."],
  [/^No design days given: the ideal loads system has no capacity limit and no economizer\.$/, "لم تُعطَ أيام تصميمية: منظومة الأحمال المثالية بلا حدّ للقدرة وبلا موفّر هواء."],
  [/^(\d+) ground floor\(s\) have no outside wall on their edges: Kiva treats them as fully interior slabs\.$/, "$1 من الأرضيات الملامسة للتربة بلا جدار خارجي على حوافها: يعاملها Kiva كبلاطات داخلية بالكامل."],
  [/^Air boundaries are written as walls with their construction[\s\S]*$/, "حدود الهواء تُكتب جدراناً بإنشائها (خلط الهواء عبرها مرحلة لاحقة)."],
  [/^Free-running: the programs' mechanical outdoor air is not simulated[\s\S]*$/, "تشغيل حرّ بلا تكييف: لا يُحسب الهواء الخارجي الميكانيكي للبرامج (يأتي مع منظومة الأحمال المثالية)؛ يُحسب التسرّب وفتح النوافذ."],
  [/^Room (.+) is conditioned but its program has no setpoints: left free-running\.$/, "الغرفة $1 مكيّفة لكن برنامجها بلا درجات ضبط: تُركت بلا تكييف."],
  [/^Evaporative coolers keep running however humid the room gets[\s\S]*$/, "تبقى مبردات الهواء تعمل مهما ارتفعت رطوبة الغرفة (لم يُضبط إيقاف بالرطوبة): راجع رطوبة الغرف، خاصة في الأماكن الرطبة مثل البصرة."],
  [/^Rooms with an? (window AC|evaporative cooler) and no heater have no heating[\s\S]*$/, "الغرف التي فيها $1 بلا مدفأة لا تدفئة فيها: كل ساعة تحت درجة التدفئة تُحسب غير مُلبّاة."],
];

/** The message in Arabic when a pattern knows it, else as it is. */
export function engineErrorText(msg: string, arabic: boolean): string {
  if (!arabic) return msg;
  for (const [re, text] of AR) {
    const m = msg.match(re);
    if (m) return text.replace(/\$(\d)/g, (_, i: string) => m[Number(i)] ?? "");
  }
  return msg;
}
