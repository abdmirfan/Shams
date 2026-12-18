/**
 * Words of the analysis board (board.ts): the sheet's title, the panels' short headings, the title
 * block's labels and the footer. Kept short on purpose: the board explains through its graphics.
 */
export interface BoardStrings {
  /** Main title of a board with a building study / without one (climate only). */
  title: string;
  titleClimate: string;
  /** Line under the title: "{city} · {label}". */
  subtitle: string;
  block: { student: string; project: string; university: string; supervisors: string; stage: string; date: string };
  panels: {
    hero: string; sun: string; rad: string; sky: string; wind: string; windFacade: string; sunPath: string;
    pv: string; temp: string; psychro: string; radChart: string; keyFigures: string; guides: string; energy: string;
  };
  /** Mahoney strip: row labels and the stress key. */
  day: string;
  night: string;
  stressKey: { H: string; O: string; C: string };
  /** Footer: "Noor {v} · analysis board". */
  footer: string;
  /** Climate key figures. */
  fig: { hottest: string; h45: string; comfort: string; cool04: string; wind: string };
  /** Context drawn see-through in the maps (footer note). */
  ghosted: string;
}

export const EN: BoardStrings = {
  title: "Building climate analysis",
  titleClimate: "Site climate analysis",
  subtitle: "{city} · {label}",
  block: { student: "Student", project: "Project", university: "University", supervisors: "Supervisors", stage: "Stage", date: "Date" },
  panels: {
    hero: "The building", sun: "Sun hours", rad: "Solar radiation", sky: "Sky view", wind: "Wind roses",
    windFacade: "Summer wind and the façades", sunPath: "Sun path", pv: "Solar energy on the roof", temp: "Temperature and thermal stress",
    psychro: "Psychrometric chart", radChart: "Radiation on open façades", keyFigures: "Climate in figures", guides: "Design guidelines",
    energy: "Energy use (indicative)",
  },
  day: "Day",
  night: "Night",
  stressKey: { H: "Hot", O: "Comfortable", C: "Cold" },
  footer: "Noor {v} · analysis board",
  fig: { hottest: "Hottest hour", h45: "Hours above 45 °C", comfort: "Hours in comfort", cool04: "Cooling design (0.4 %)", wind: "Prevailing summer wind" },
  ghosted: "Neighbouring buildings are drawn see-through in the maps.",
};

export const AR: BoardStrings = {
  title: "التحليل المناخي للمبنى",
  titleClimate: "التحليل المناخي للموقع",
  subtitle: "{city} · {label}",
  block: { student: "الطالب", project: "المشروع", university: "الجامعة", supervisors: "المشرفون", stage: "المرحلة", date: "التاريخ" },
  panels: {
    hero: "المبنى", sun: "ساعات الشمس", rad: "الإشعاع الشمسي", sky: "رؤية السماء", wind: "وردات الرياح",
    windFacade: "رياح الصيف والواجهات", sunPath: "مسار الشمس", pv: "الطاقة الشمسية على السطح", temp: "درجة الحرارة والإجهاد الحراري",
    psychro: "المخطط السيكرومتري", radChart: "الإشعاع على الواجهات المفتوحة", keyFigures: "المناخ بالأرقام", guides: "إرشادات التصميم",
    energy: "استهلاك الطاقة (تقديري)",
  },
  day: "نهار",
  night: "ليل",
  stressKey: { H: "حار", O: "مريح", C: "بارد" },
  footer: "نور {v} · لوحة التحليل",
  fig: { hottest: "أحر ساعة", h45: "ساعات فوق 45 °م", comfort: "ساعات الراحة", cool04: "تصميم التبريد (0.4 %)", wind: "رياح الصيف السائدة" },
  ghosted: "المباني المجاورة مرسومة شفافة في الخرائط.",
};
