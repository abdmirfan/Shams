/**
 * Equations of the Methods page: for every analysis, the formulas the code
 * actually evaluates, each symbol with its meaning and unit, in English and
 * Arabic. Written by reading the code (the file named above each group), not
 * from the literature alone; nothing planned is described here.
 *
 * The equations are TeX. They are turned into MathML ahead of time by
 * tools/methods/render-math.mjs (Temml, MIT) into methods-formulas.mathml.ts,
 * so the app needs no maths library and no network at run time; WebView2 /
 * Chromium draw MathML natively. After editing any TeX string here, run
 *   node tools/methods/render-math.mjs
 * (test/methods-formulas.test.ts fails while a string has no MathML).
 *
 * Numbers in the equations are the code's constants, copied, not rounded.
 */
import type { SectionId } from "./methods-content";

/** A symbol of an equation: TeX, meaning in both languages, unit (plain text, shown left-to-right). */
export interface Sym { tex: string; en: string; ar: string; unit?: string }
export interface Eq {
  /** Short title. */
  en: string; ar: string;
  /** Display equation(s), TeX. */
  tex: string;
  where?: Sym[];
  /** A sentence after the symbols (assumptions, ranges, how it is solved). ... = left-to-right run. */
  noteEn?: string; noteAr?: string;
}
export interface EqGroup { en: string; ar: string; eqs: Eq[] }
export interface SectionFormulas {
  /** Optional diagram drawn above the equations (methods-diagrams.ts). */
  diagram?: "sunAngles" | "rayCell" | "skyDome";
  groups: EqGroup[];
}

/** Fixed words of the equations block. */
export const FORMULA_LABELS = {
  en: {
    equations: "Equations",
    intro: "The formulas below are the ones Noor evaluates, with the constants of the code. Symbols are listed under each equation the first time they appear. A condition in square brackets, such as [x > 0], is 1 when it holds and 0 when it does not.",
    symbol: "Symbol", meaning: "Meaning", unit: "Unit",
    figures: {
      sunAngles: "Sun altitude α above the horizon and azimuth A clockwise from north; s is the unit vector towards the sun.",
      rayCell: "A grid cell: its centroid p and normal n; rays start δ off the surface. Ray s₁ reaches the sun (V = 1); ray s₂ is blocked (V = 0).",
      skyDome: "Plan of the 145 Tregenza sky patches (north up). The hour's direct sun (s) is shared among the 4 patches whose centres are nearest it (shaded).",
    },
  },
  ar: {
    equations: "المعادلات",
    intro: "المعادلات أدناه هي التي يحسبها نور فعلاً، بثوابت الشيفرة نفسها. وتُشرح الرموز تحت كل معادلة عند أول ظهور لها. والشرط بين قوسين مربعين، مثل [[ [x > 0] ]]، يساوي 1 إذا تحقق و0 إذا لم يتحقق.",
    symbol: "الرمز", meaning: "المعنى", unit: "الوحدة",
    figures: {
      sunAngles: "ارتفاع الشمس α فوق الأفق، والسمت A باتجاه عقارب الساعة من الشمال؛ وs متجه الوحدة نحو الشمس.",
      rayCell: "خلية من الشبكة: مركزها p ومتجهها العمودي n؛ وتبدأ الأشعة على بعد δ من السطح. الشعاع s₁ يصل إلى الشمس ([[V = 1]])؛ والشعاع s₂ محجوب ([[V = 0]]).",
      skyDome: "مسقط رقع السماء الـ[[145]] (تريغنزا، الشمال إلى الأعلى). تتوزع شمس الساعة المباشرة (s) على أقرب 4 رقع إلى موقعها (المظللة).",
    },
  },
} as const;

const r = String.raw;
const s = (tex: string, en: string, ar: string, unit?: string): Sym => ({ tex, en, ar, unit });

// Symbols used in several sections.
const PHI = s(r`\varphi`, "site latitude (north positive)", "خط عرض الموقع (الشمال موجب)", "°");
const LON = s(r`\lambda`, "site longitude (east positive)", "خط طول الموقع (الشرق موجب)", "°");
const TZ = s(r`z`, "time zone, hours east of UTC (Iraq: 3)", "المنطقة الزمنية، ساعات شرق UTC (العراق: 3)", "h");
const DEC = s(r`\delta`, "solar declination", "الميل الشمسي", "°");

export const FORMULAS: Partial<Record<SectionId, SectionFormulas>> = {
  // ===================================================================== model (src/import/roles.ts, objectroles.ts, glass.ts)
  model: {
    groups: [
      {
        en: "Geometry checks on import", ar: "فحوص الهندسة عند الاستيراد",
        eqs: [
          {
            en: "Joining vertices", ar: "دمج الرؤوس",
            tex: r`\epsilon_{\text{weld}} = 10^{-6}\,L`,
            where: [s(r`L`, "range of all coordinates (largest minus smallest, x, y and z pooled)", "مدى جميع الإحداثيات (الأكبر ناقص الأصغر، x وy وz معاً)", "m"), s(r`\epsilon_{\text{weld}}`, "coordinates are rounded to multiples of this; vertices that round to the same point are one vertex", "تُقرَّب الإحداثيات إلى مضاعفات هذه القيمة؛ والرؤوس التي تقع على النقطة نفسها بعد التقريب تُعدّ رأساً واحداً", "m")],
          },
          {
            en: "Signed volume of a closed shell", ar: "الحجم ذو الإشارة لغلاف مغلق",
            tex: r`V = \frac{1}{6}\sum_{f} (\mathbf{a}_f - \mathbf{o})\cdot\big[(\mathbf{b}_f - \mathbf{o})\times(\mathbf{c}_f - \mathbf{o})\big]`,
            where: [
              s(r`\mathbf{a}_f,\mathbf{b}_f,\mathbf{c}_f`, "corners of triangle f in its winding order", "رؤوس المثلث f بترتيب لفّه", "m"),
              s(r`\mathbf{o}`, "a corner of the shell (keeps far-away coordinates accurate)", "أحد رؤوس الغلاف (يحفظ دقة الإحداثيات البعيدة)", "m"),
            ],
            noteEn: "Every closed shell is first given one consistent winding. If V < 0 the whole shell is turned round so its faces point outwards. Open pieces keep the file's winding.",
            noteAr: "يُعطى كل غلاف مغلق أولاً اتجاه لفّ واحداً متسقاً. فإذا كان [[V < 0]] قُلب الغلاف كله لتتجه أوجهه إلى الخارج. أما القطع المفتوحة فتبقى كما في الملف.",
          },
          {
            en: "Stacked objects (suggestion only)", ar: "الأجسام المتراصة (اقتراح فقط)",
            tex: r`A_{i\cap j} \ge 0.6\,\min(A_i, A_j) \ \ \wedge\ \ \big|z^{\text{bottom}}_j - z^{\text{top}}_i\big| \le \max(0.05\ \text{m},\ 0.002\,L)`,
            where: [s(r`A_{i\cap j}`, "overlap of the two plan rectangles", "تداخل المستطيلين في المسقط", "m²"), s(r`A_i, A_j`, "plan areas of the two objects", "مساحتا الجسمين في المسقط", "m²")],
          },
          {
            en: "Glass from transparency", ar: "الزجاج من الشفافية",
            tex: r`G = \big[\,o < 0.9\,\big], \qquad o_{\text{Rhino}} = 1 - \tau_{\text{Rhino}}`,
            where: [
              s(r`G`, "1: the surface is classed as glass", "‏1: يُصنَّف السطح زجاجاً", "–"),
              s(r`o`, "opacity of the source material, 0 to 1", "عتامة مادة المصدر، من 0 إلى 1", "–"),
              s(r`\tau_{\text{Rhino}}`, "transparency of a Rhino material", "شفافية مادة Rhino", "–"),
            ],
            noteEn: "Name rules (glass, window, زجاج ...) and the IFC classes are checked first; see the Method text above.",
            noteAr: "تُفحص قواعد الأسماء (glass وwindow وزجاج ...) وأصناف IFC أولاً؛ انظر نص الطريقة أعلاه.",
          },
        ],
      },
    ],
  },

  // ===================================================================== materials (src/materials/uvalue.ts, glazing.ts)
  materials: {
    groups: [
      {
        en: "Construction U value (ISO 6946:2017)", ar: "معامل انتقال الحرارة U للتركيب (ISO 6946:2017)",
        eqs: [
          {
            en: "Lower limit: equivalent layers", ar: "الحد الأدنى: طبقات مكافئة",
            tex: r`R''_T = R_{si} + \sum_j \frac{d_j}{\lambda''_j} + R_{se}, \qquad \lambda''_j = (1 - f_j)\,\lambda_j + f_j\,\lambda_{b,j}`,
            where: [
              s(r`d_j`, "thickness of layer j", "سُمك الطبقة j", "m"),
              s(r`\lambda_j`, "thermal conductivity of the layer's material", "الموصلية الحرارية لمادة الطبقة", "W/(m·K)"),
              s(r`\lambda_{b,j}, f_j`, "conductivity and area fraction of the bridging material (mortar joints); f = 0 for a plain layer", "موصلية مادة الجسر الحراري (مونة الفواصل) ونسبة مساحتها؛ [[f = 0]] للطبقة المتجانسة", "W/(m·K), –"),
              s(r`R_{si}, R_{se}`, "surface resistances: inside 0.13 wall, 0.10 roof, 0.17 floor; outside 0.04", "مقاومتا السطح: الداخلية 0.13 جدار و0.10 سقف و0.17 أرضية؛ الخارجية 0.04", "m²K/W"),
            ],
          },
          {
            en: "Upper limit: parallel heat-flow paths", ar: "الحد الأعلى: مسارات جريان حراري متوازية",
            tex: r`\frac{1}{R'_T} = \sum_{q} \frac{F_q}{R_{T,q}}, \qquad F_q = \prod_{j} \tilde f_{q,j}, \qquad \tilde f_{q,j} \in \{f_j,\ 1 - f_j\}`,
            where: [
              s(r`R_{T,q}`, "total resistance (with R_si and R_se) along path q, every layer in series", "المقاومة الكلية (مع [[R_si]] و[[R_se]]) على المسار q، الطبقات على التوالي", "m²K/W"),
              s(r`\tilde f_{q,j}`, "f_j where path q crosses the bridge of layer j, 1 − f_j where it does not (1 for a plain layer)", "f_j حيث يعبر المسار q الجسر الحراري في الطبقة j، و[[1 − f_j]] حيث لا يعبره ([[1]] للطبقة المتجانسة)", "–"),
            ],
            noteEn: "With several bridged layers every combination is a path; the bridging patterns are taken as independent.",
            noteAr: "عند وجود أكثر من طبقة فيها جسور حرارية تُعدّ كل تركيبة ممكنة مساراً؛ وتُعامل أنماط الجسور على أنها مستقلة.",
          },
          {
            en: "Combined method", ar: "الطريقة المجمّعة",
            tex: r`R_T = \frac{R'_T + R''_T}{2}, \qquad U = \frac{1}{R_T}, \qquad \kappa = \sum_j d_j\,\big[(1-f_j)\,\rho_j c_j + f_j\,\rho_{b,j} c_{b,j}\big]`,
            where: [
              s(r`U`, "thermal transmittance", "معامل الانتقال الحراري", "W/(m²K)"),
              s(r`\kappa`, "areal heat capacity", "السعة الحرارية لكل متر مربع", "J/(m²K)"),
              s(r`\rho, c`, "density and specific heat", "الكثافة والحرارة النوعية", "kg/m³, J/(kg·K)"),
            ],
            noteEn: "Roofs use the standard's upward heat flow (R_si = 0.10) even though in an Iraqi summer the flow through a roof is downward. Noor does not check the standard's condition R'_T/R''_T ≤ 1.5 or report its maximum relative error (R'_T − R''_T)/(2R_T), and applies no corrections for air gaps or fasteners.",
            noteAr: "تُحسب السقوف بجريان حراري صاعد كما في المعيار ([[R_si = 0.10]]) مع أن الجريان عبر السقف في صيف العراق هابط. ولا يتحقق نور من شرط المعيار [[R'_T/R''_T ≤ 1.5]] ولا يعرض أقصى خطأ نسبي [[(R'_T − R''_T)/(2R_T)]]، ولا يطبق تصحيحات للفجوات الهوائية أو المثبتات.",
          },
        ],
      },
      {
        en: "Glazing, centre of glass (EN 673:2011, EN 410:2011)", ar: "الزجاج، مركز اللوح (EN 673:2011 وEN 410:2011)",
        eqs: [
          {
            en: "U value of the glazing", ar: "قيمة U للزجاج",
            tex: r`U = \left(\frac{1}{h_e} + \sum \frac{d_g}{\lambda_g} + \frac{1}{h_s} + \frac{1}{h_i}\right)^{-1}, \qquad h_e = 25, \quad h_i = 3.6 + \frac{4.4\,\varepsilon_i}{0.837}`,
            where: [
              s(r`d_g, \lambda_g`, "pane thickness; glass conductivity 1.0", "سُمك اللوح؛ موصلية الزجاج 1.0", "m, W/(m·K)"),
              s(r`\varepsilon_i`, "emissivity of the indoor glass face", "انبعاثية وجه الزجاج الداخلي", "–"),
              s(r`h_s`, "conductance of the gap (double glazing only)", "موصلية الفراغ بين اللوحين (الزجاج المزدوج فقط)", "W/(m²K)"),
            ],
          },
          {
            en: "Gap conductance", ar: "موصلية الفراغ",
            tex: r`h_s = h_r + h_g, \quad h_r = 4\sigma \left(\frac{1}{\varepsilon_1} + \frac{1}{\varepsilon_2} - 1\right)^{-1} T_m^3, \quad h_g = \mathrm{Nu}\,\frac{\lambda}{s_g}`,
            where: [
              s(r`\sigma`, "Stefan–Boltzmann constant, 5.67 × 10⁻⁸", "ثابت ستيفان–بولتزمان، [[5.67 × 10⁻⁸]]", "W/(m²K⁴)"),
              s(r`\varepsilon_1, \varepsilon_2`, "emissivities of the two faces across the gap", "انبعاثيتا الوجهين المتقابلين عبر الفراغ", "–"),
              s(r`T_m`, "mean temperature, 283", "درجة الحرارة المتوسطة، 283", "K"),
              s(r`s_g`, "gap width", "عرض الفراغ", "m"),
            ],
          },
          {
            en: "Convection in the gap (vertical glazing)", ar: "الحمل الحراري في الفراغ (زجاج رأسي)",
            tex: r`\mathrm{Nu} = \max\!\big(1,\ 0.035\,(\mathrm{Gr}\,\mathrm{Pr})^{0.38}\big), \quad \mathrm{Gr} = \frac{9.81\, s_g^3\,\Delta T\,\rho^2}{T_m\,\mu^2}, \quad \mathrm{Pr} = \frac{\mu\,c}{\lambda}`,
            where: [
              s(r`\Delta T`, "temperature difference across the unit, 15", "فرق درجة الحرارة عبر الوحدة، 15", "K"),
              s(r`\rho, \mu, \lambda, c`, "air at 10 °C: 1.232, 1.761 × 10⁻⁵, 0.02496, 1008", "الهواء عند [[10 °C]]: [[1.232]] و[[1.761 × 10⁻⁵]] و[[0.02496]] و[[1008]]", "kg/m³, kg/(m·s), W/(m·K), J/(kg·K)"),
            ],
          },
          {
            en: "Solar factor g (SHGC), single pane", ar: "معامل الكسب الشمسي g (SHGC)، لوح واحد",
            tex: r`g = \tau_e + q_i, \qquad q_i = \alpha_e\,\frac{h_i}{h_i + h_e}, \qquad \alpha_e = 1 - \tau_e - \rho_e, \qquad \alpha_1 = 1 - \tau_1 - \rho_1, \qquad h_e = 23,\ h_i = 8\ \text{(EN 410)}`,
            where: [s(r`\tau_e, \rho_e, \alpha_e`, "solar transmittance, reflectance, absorptance (spectral averages of the pane)", "النفاذية والانعكاسية والامتصاصية الشمسية (متوسطات طيفية للوح)", "–"), s(r`q_i`, "secondary heat transfer to the inside", "انتقال الحرارة الثانوي إلى الداخل", "–")],
          },
          {
            en: "Double glazing: inter-reflections", ar: "الزجاج المزدوج: الانعكاسات المتبادلة",
            tex: r`\tau_e = \frac{\tau_1\tau_2}{1 - \rho'_1\rho_2}, \quad \alpha_{e1} = \alpha_1 + \frac{\tau_1\,\alpha'_1\,\rho_2}{1 - \rho'_1\rho_2}, \quad \alpha_{e2} = \frac{\tau_1\,\alpha_2}{1 - \rho'_1\rho_2}`,
            where: [s(r`\tau_1, \rho'_1, \alpha'_1`, "outer pane: transmittance, reflectance and absorptance seen from the gap side", "اللوح الخارجي: النفاذية، والانعكاسية والامتصاصية من جهة الفراغ", "–"), s(r`\tau_2, \rho_2, \alpha_2`, "inner pane, seen from outside", "اللوح الداخلي من جهة الخارج", "–")],
            noteEn: "The visible transmittance (VT) uses the same expression with the visible values.",
            noteAr: "تُحسب النفاذية المرئية (VT) بالعلاقة نفسها بالقيم المرئية.",
          },
          {
            en: "Double glazing: heat to the inside", ar: "الزجاج المزدوج: الحرارة إلى الداخل",
            tex: r`q_i = \frac{\dfrac{\alpha_{e1} + \alpha_{e2}}{h_e} + \dfrac{\alpha_{e2}}{\Lambda}}{\dfrac{1}{h_i} + \dfrac{1}{h_e} + \dfrac{1}{\Lambda}}, \qquad \Lambda = \left(\frac{1}{h_s} + \sum\frac{d_g}{\lambda_g}\right)^{-1}, \qquad g = \tau_e + q_i, \qquad h_e = 23,\ h_i = 8\ \text{(EN 410)}`,
            where: [s(r`\Lambda`, "conductance between the outer and the inner pane", "الموصلية بين اللوح الخارجي والداخلي", "W/(m²K)")],
          },
        ],
      },
    ],
  },

  // ===================================================================== sun (src/solar/noaa.ts, time.ts)
  sun: {
    diagram: "sunAngles",
    groups: [
      {
        en: "Time", ar: "الزمن",
        eqs: [
          {
            en: "Julian day and Julian century", ar: "اليوم اليولياني والقرن اليولياني",
            tex: r`\mathrm{JD} = \frac{t_{\mathrm{UTC}}}{86\,400\,000} + 2\,440\,587.5, \qquad T = \frac{\mathrm{JD} - 2\,451\,545}{36\,525}`,
            where: [
              s(r`t_{\mathrm{UTC}}`, "the instant, milliseconds since 1 January 1970 00:00 UTC (clock time minus the time zone)", "اللحظة، بالمللي ثانية منذ 1 كانون الثاني 1970 الساعة 00:00 UTC (الوقت المحلي ناقص المنطقة الزمنية)", "ms"),
              s(r`T`, "Julian centuries since 1 January 2000, 12:00", "قرون يوليانية منذ 1 كانون الثاني 2000 الساعة 12:00", "–"),
            ],
            noteEn: "Dates are placed in the non-leap year 2026. For the same date and clock time, the sun's position in other years differs by up to about 0.1° (0.2° around leap years).",
            noteAr: "توضع التواريخ في السنة غير الكبيسة 2026. ولنفس التاريخ والوقت، يختلف موقع الشمس في السنوات الأخرى بما يصل إلى نحو 0.1° (و0.2° حول السنوات الكبيسة).",
          },
        ],
      },
      {
        en: "The sun's apparent position (NOAA, after Meeus)", ar: "الموقع الظاهري للشمس (NOAA، عن Meeus)",
        eqs: [
          {
            en: "Mean longitude, mean anomaly, orbit eccentricity", ar: "الطول المتوسط، والشذوذ المتوسط، ولامركزية المدار",
            tex: r`\begin{aligned} L_0 &= \big(280.46646 + 36\,000.76983\,T + 0.0003032\,T^2\big) \bmod 360 \\ M &= 357.52911 + 35\,999.05029\,T - 0.0001537\,T^2 \\ e &= 0.016708634 - 0.000042037\,T - 0.0000001267\,T^2 \end{aligned}`,
            where: [s(r`L_0, M`, "geometric mean longitude and mean anomaly of the sun", "الطول الهندسي المتوسط والشذوذ المتوسط للشمس", "°"), s(r`e`, "eccentricity of the Earth's orbit", "لامركزية مدار الأرض", "–")],
          },
          {
            en: "Equation of centre and apparent longitude", ar: "معادلة المركز والطول الظاهري",
            tex: r`\begin{aligned} C &= (1.914602 - 0.004817\,T - 0.000014\,T^2)\sin M + (0.019993 - 0.000101\,T)\sin 2M + 0.000289\sin 3M \\ \lambda_\odot &= L_0 + C - 0.00569 - 0.00478\sin\Omega, \qquad \Omega = 125.04 - 1934.136\,T \end{aligned}`,
            where: [s(r`\lambda_\odot`, "apparent longitude of the sun (nutation and aberration included)", "الطول الظاهري للشمس (مع الترنح والزيغ)", "°")],
          },
          {
            en: "Obliquity of the ecliptic and declination", ar: "ميل دائرة البروج والميل الشمسي",
            tex: r`\begin{aligned} \varepsilon_0 &= 23 + \frac{1}{60}\left(26 + \frac{21.448 - 46.815\,T - 0.00059\,T^2 + 0.001813\,T^3}{60}\right) \\ \varepsilon &= \varepsilon_0 + 0.00256\cos\Omega, \qquad \delta = \arcsin(\sin\varepsilon\,\sin\lambda_\odot) \end{aligned}`,
            where: [s(r`\varepsilon`, "obliquity of the ecliptic, corrected", "ميل دائرة البروج المصحَّح", "°"), DEC],
          },
          {
            en: "Equation of time", ar: "معادلة الزمن",
            tex: r`E = 4\,\frac{180}{\pi}\Big[y\sin 2L_0 - 2e\sin M + 4ey\sin M\cos 2L_0 - \tfrac{1}{2}y^2\sin 4L_0 - \tfrac{5}{4}e^2\sin 2M\Big], \qquad y = \tan^2\frac{\varepsilon}{2}`,
            where: [s(r`E`, "equation of time: apparent solar time minus mean solar time", "معادلة الزمن: الوقت الشمسي الظاهري ناقص الوقت الشمسي المتوسط", "min")],
          },
        ],
      },
      {
        en: "Altitude and azimuth at the site", ar: "الارتفاع والسمت في الموقع",
        eqs: [
          {
            en: "True solar time and hour angle", ar: "الوقت الشمسي الحقيقي وزاوية الساعة",
            tex: r`t_s = \big(m_{\mathrm{UTC}} + E + 4\lambda\big) \bmod 1440, \qquad h = \frac{t_s}{4} - 180^\circ`,
            where: [s(r`m_{\mathrm{UTC}}`, "minutes since midnight UTC", "الدقائق منذ منتصف الليل بتوقيت UTC", "min"), LON, s(r`h`, "hour angle, 0 at solar noon, negative in the morning", "زاوية الساعة، صفر عند الظهر الشمسي وسالبة صباحاً", "°")],
          },
          {
            en: "Zenith angle and altitude", ar: "زاوية سمت الرأس والارتفاع",
            tex: r`\cos\theta_z = \sin\varphi\sin\delta + \cos\varphi\cos\delta\cos h, \qquad \alpha_0 = 90^\circ - \theta_z`,
            where: [PHI, s(r`\theta_z, \alpha_0`, "zenith angle and true (geometric) altitude of the sun's centre", "زاوية سمت الرأس والارتفاع الحقيقي (الهندسي) لمركز الشمس", "°")],
          },
          {
            en: "Azimuth", ar: "السمت",
            tex: r`A = \Big[\operatorname{atan2}\!\big(\sin h,\ \cos h\sin\varphi - \tan\delta\cos\varphi\big) + 180^\circ\Big] \bmod 360^\circ`,
            where: [s(r`A`, "azimuth, clockwise from true north (90° = east)", "السمت، باتجاه عقارب الساعة من الشمال الحقيقي (الشرق عند [[90°]])", "°")],
          },
          {
            en: "Atmospheric refraction", ar: "الانكسار الجوي",
            tex: r`\alpha = \alpha_0 + \frac{R}{3600}, \qquad R = \begin{cases} 0 & \alpha_0 > 85^\circ \\[2pt] \dfrac{58.1}{\tan\alpha_0} - \dfrac{0.07}{\tan^3\alpha_0} + \dfrac{0.000086}{\tan^5\alpha_0} & 5^\circ < \alpha_0 \le 85^\circ \\[6pt] 1735 - 518.2\,\alpha_0 + 103.4\,\alpha_0^2 - 12.79\,\alpha_0^3 + 0.711\,\alpha_0^4 & -0.575^\circ < \alpha_0 \le 5^\circ \\[2pt] -\dfrac{20.772}{\tan\alpha_0} & \alpha_0 \le -0.575^\circ \end{cases}`,
            where: [s(r`R`, "refraction correction (α₀ in degrees in the polynomial)", "تصحيح الانكسار (α₀ بالدرجات في كثيرة الحدود)", "arcsec"), s(r`\alpha`, "apparent altitude: used for drawing, shadows and sun hours", "الارتفاع الظاهري: يُستعمل للرسم والظلال وساعات الشمس", "°")],
          },
        ],
      },
      {
        en: "Sunrise, solar noon and sunset", ar: "الشروق والظهر الشمسي والغروب",
        eqs: [
          {
            en: "Solar noon", ar: "الظهر الشمسي",
            tex: r`t_{\text{noon}} = \frac{720 - 4\lambda - E}{60} + z`,
            where: [TZ, s(r`t_{\text{noon}}`, "local standard clock time", "الوقت المحلي القياسي", "h")],
            noteEn: "Evaluated twice: E is recomputed at the first estimate.",
            noteAr: "تُحسب مرتين: يُعاد حساب E عند التقدير الأول.",
          },
          {
            en: "Sunrise and sunset", ar: "الشروق والغروب",
            tex: r`\cos H_0 = \frac{\cos 90.833^\circ - \sin\varphi\sin\delta}{\cos\varphi\cos\delta}, \qquad t_{\text{rise}} = \frac{720 - 4(\lambda + H_0) - E}{60} + z, \qquad t_{\text{set}} = \frac{720 - 4(\lambda - H_0) - E}{60} + z`,
            where: [s(r`H_0`, "hour angle at which the sun's centre is 0.833° below the horizon (refraction plus the sun's radius)", "زاوية الساعة التي يكون فيها مركز الشمس تحت الأفق بمقدار 0.833° (الانكسار مع نصف قطر الشمس)", "°")],
            noteEn: "Started 6 h before and after solar noon and repeated 4 times with δ and E at the latest estimate. No sunrise or sunset when |cos H₀| > 1 (polar day or night).",
            noteAr: "يبدأ الحساب قبل الظهر الشمسي وبعده بست ساعات ويُكرَّر 4 مرات بقيمتي δ وE عند آخر تقدير. لا شروق ولا غروب إذا كان [[|cos H₀| > 1]] (نهار أو ليل قطبي).",
          },
        ],
      },
      {
        en: "From angles to the model", ar: "من الزوايا إلى النموذج",
        eqs: [
          {
            en: "Sun vector", ar: "متجه الشمس",
            tex: r`\mathbf{s} = \big(\cos\alpha\,\sin A,\ \ \cos\alpha\,\cos A,\ \ \sin\alpha\big)`,
            where: [s(r`\mathbf{s}`, "unit vector from the ground to the sun; x east, y north, z up", "متجه وحدة من الأرض نحو الشمس؛ x الشرق وy الشمال وz إلى الأعلى", "–")],
          },
          {
            en: "Model north angle", ar: "زاوية الشمال في النموذج",
            tex: r`\begin{pmatrix} x' \\ y' \end{pmatrix} = \begin{pmatrix} \cos\beta & -\sin\beta \\ \sin\beta & \cos\beta \end{pmatrix} \begin{pmatrix} x \\ y \end{pmatrix}, \qquad z' = z`,
            where: [s(r`\beta`, "north angle: counter-clockwise from the model's +Y axis to true north (as Rhino and Ladybug)", "زاوية الشمال: عكس عقارب الساعة من محور [[+Y]] في النموذج إلى الشمال الحقيقي (كما في Rhino وLadybug)", "°")],
          },
          {
            en: "Solar time on the time bar", ar: "الوقت الشمسي في شريط الوقت",
            tex: r`t_{\text{solar}} = t_{\text{clock}} + \frac{4\lambda - 60\,z + E_{\text{noon}}}{60}`,
            where: [s(r`E_{\text{noon}}`, "equation of time at 12:00 of the day", "معادلة الزمن عند الساعة 12:00 من ذلك اليوم", "min")],
          },
        ],
      },
    ],
  },

  // ===================================================================== sun hours (src/analysis/sunvectors.ts, sunhours.ts, grid.ts, colors.ts, smooth.ts)
  sunHours: {
    diagram: "rayCell",
    groups: [
      {
        en: "Counting hours", ar: "عدّ الساعات",
        eqs: [
          {
            en: "Time samples", ar: "عينات الزمن",
            tex: r`t_{h,j} = h + \frac{j}{n} + \frac{\mu}{2n}, \qquad j = 0, \dots, n-1, \qquad n \in \{1, 2, 4, 6\}`,
            where: [s(r`h`, "each whole hour of the chosen range, inclusive (local standard time)", "كل ساعة كاملة ضمن المدى المختار، شاملةً الحدّين (الوقت المحلي القياسي)", "h"), s(r`n`, "samples per hour (4 by default)", "عدد العينات في الساعة (4 افتراضياً)", "1/h"), s(r`\mu`, "0: on the step (default, Ladybug); 1: mid-step", "‏0: على الخطوة (الافتراضي، كما في Ladybug)؛ 1: منتصف الخطوة", "–")],
            noteEn: "By default a sample sits on the step (hh:00, hh:15, ...) and stands for the interval centred on it, as in Ladybug.",
            noteAr: "افتراضياً تقع العينة على الخطوة (hh:00 وhh:15 ...) وتمثّل الفترة المتمركزة حولها، كما في Ladybug.",
          },
          {
            en: "Sun hours of a cell", ar: "ساعات الشمس لخلية",
            tex: r`H_c = \sum_{k\,:\,\alpha_k > 0} \frac{1}{n}\; V_c(\mathbf{s}_k)`,
            where: [s(r`H_c`, "sun hours of cell c over the period", "ساعات الشمس للخلية c خلال الفترة", "h"), s(r`\alpha_k, \mathbf{s}_k`, "apparent altitude and sun vector of sample k", "الارتفاع الظاهري ومتجه الشمس للعينة k", "°, –")],
          },
          {
            en: "Visibility of the sun from a cell", ar: "رؤية الشمس من الخلية",
            tex: r`V_c(\mathbf{s}) = \big[\mathbf{n}_c\cdot\mathbf{s} > 0\big]\; F\big(\mathbf{p}_c + \delta\,\mathbf{n}_c,\ \mathbf{s}\big) \;+\; \sigma_c\,\big[\mathbf{n}_c\cdot\mathbf{s} < 0\big]\; F\big(\mathbf{p}_c - \delta\,\mathbf{n}_c,\ \mathbf{s}\big)`,
            where: [
              s(r`\mathbf{p}_c, \mathbf{n}_c`, "centroid and unit normal of the cell", "مركز الخلية ومتجه الوحدة العمودي عليها", "m, –"),
              s(r`\delta`, "ray start offset off the surface", "إزاحة بداية الشعاع عن السطح", "m"),
              s(r`F(\mathbf{o}, \mathbf{s})`, "1 if the ray o + t s, t > 0, hits no triangle; else 0", "يساوي 1 إذا لم يصطدم الشعاع [[o + t s]] (حيث [[t > 0]]) بأي مثلث، وإلا 0", "–"),
              s(r`\sigma_c`, "1 for a two-sided cell (building surfaces), 0 for the ground", "‏1 للخلية ثنائية الوجه (أسطح المباني)، و0 للأرض", "–"),
            ],
            noteEn: "Building surfaces are two-sided (a flipped face does no harm); the ground is tested on its upper side only. Every mesh can block, context included.",
            noteAr: "أسطح المباني ثنائية الوجه (فلا يضر الوجه المقلوب)؛ وتُختبر الأرض من وجهها العلوي فقط. وكل الأجسام تحجب، ومنها أجسام السياق.",
          },
          {
            en: "Ray start offset", ar: "إزاحة بداية الشعاع",
            tex: r`\delta = \max\!\big(\delta_0,\ 4\times10^{-6}\,\max_i |x_i|\big)`,
            where: [s(r`\delta_0`, "0.01 m for sun hours, 0.1 m for radiation", "‏0.01 m لساعات الشمس، و0.1 m للإشعاع", "m"), s(r`\max_i |x_i|`, "largest coordinate of the geometry and the cells", "أكبر إحداثي في الهندسة والخلايا", "m")],
            noteEn: "The second term keeps the start clear of 32-bit rounding when a model sits far from the origin (about 32 float steps).",
            noteAr: "يُبعد الحدّ الثاني بداية الشعاع عن خطأ التقريب بدقة 32 بت عندما يكون النموذج بعيداً عن نقطة الأصل (نحو 32 خطوة من خطوات الفاصلة العائمة).",
          },
        ],
      },
      {
        en: "Ray tests", ar: "اختبارات الأشعة",
        eqs: [
          {
            en: "Ray against a bounding box (slab test)", ar: "الشعاع مقابل صندوق محيط (اختبار الشرائح)",
            tex: r`t_{\min} = \max_{a\in\{x,y,z\}} \min\!\left(\frac{b^{\min}_a - o_a}{d_a}, \frac{b^{\max}_a - o_a}{d_a}\right), \quad t_{\max} = \min_{a} \max\!\left(\frac{b^{\min}_a - o_a}{d_a}, \frac{b^{\max}_a - o_a}{d_a}\right)`,
            where: [s(r`\mathbf{o}, \mathbf{d}`, "ray origin and direction", "منشأ الشعاع واتجاهه", "m, –"), s(r`\mathbf{b}^{\min}, \mathbf{b}^{\max}`, "corners of a box of the bounding volume hierarchy (BVH)", "ركنا صندوق من شجرة الأحجام المحيطة (BVH)", "m")],
            noteEn: "The box, and everything inside it, is skipped when t_max < 0 or t_min > t_max.",
            noteAr: "يُتخطّى الصندوق وكل ما فيه إذا كان [[t_max < 0]] أو [[t_min > t_max]].",
          },
          {
            en: "Ray against a triangle (Möller–Trumbore)", ar: "الشعاع مقابل مثلث (Möller–Trumbore)",
            tex: r`\begin{aligned} &\mathbf{e}_1 = \mathbf{v}_1 - \mathbf{v}_0, \quad \mathbf{e}_2 = \mathbf{v}_2 - \mathbf{v}_0, \quad \mathbf{P} = \mathbf{d}\times\mathbf{e}_2, \quad D = \mathbf{e}_1\cdot\mathbf{P}, \quad \mathbf{S} = \mathbf{o} - \mathbf{v}_0, \quad \mathbf{Q} = \mathbf{S}\times\mathbf{e}_1 \\ &u = \frac{\mathbf{S}\cdot\mathbf{P}}{D}, \qquad v = \frac{\mathbf{d}\cdot\mathbf{Q}}{D}, \qquad t = \frac{\mathbf{e}_2\cdot\mathbf{Q}}{D}, \\ &F = 0 \iff \exists\,\triangle:\ D \ne 0,\ \ u \ge 0,\ \ v \ge 0,\ \ u + v \le 1,\ \ t > 10^{-9}\ \  \end{aligned}`,
            where: [s(r`\mathbf{v}_0, \mathbf{v}_1, \mathbf{v}_2`, "triangle corners (both faces block)", "رؤوس المثلث (يحجب كلا الوجهين)", "m"), s(r`u, v, t`, "position inside the triangle and distance along the ray", "الموقع داخل المثلث والمسافة على طول الشعاع", "–, –, m")],
            noteEn: "Any hit means shade, so the search stops at the first triangle found.",
            noteAr: "أي تقاطع يعني ظلاً، فيتوقف البحث عند أول مثلث يُعثر عليه.",
          },
        ],
      },
      {
        en: "Analysis grid", ar: "شبكة التحليل",
        eqs: [
          {
            en: "Cells of a flat face", ar: "خلايا الوجه المستوي",
            tex: r`n_u = \left\lceil \frac{W}{s} - 10^{-3} \right\rceil, \quad n_v = \left\lceil \frac{H}{s} - 10^{-3} \right\rceil, \qquad \Delta u = \frac{W}{n_u} \lesssim s, \quad \Delta v = \frac{H}{n_v} \lesssim s`,
            where: [s(r`W, H`, "width and height of the face's bounding rectangle, lined up with its main edge", "عرض المستطيل المحيط بالوجه وارتفاعه، موازياً لحافته الرئيسية", "m"), s(r`s`, "cell size asked for", "حجم الخلية المطلوب", "m")],
            noteEn: "Cells at the outline are cut to the face and keep their true area a_c. Δu and Δv stay within 0.1 % of s. Above 200,000 cells the size is raised (by bisection) until the count fits. The ground grid instead uses square cells of exactly s over the model's footprint plus a margin of max(5 m, model height); above 200,000 cells it starts from √(area/200,000) and grows in 1 % steps.",
            noteAr: "تُقصّ الخلايا عند الحافة على شكل الوجه وتحتفظ بمساحتها الحقيقية [[a_c]]. ويبقى [[Δu]] و[[Δv]] ضمن 0.1 % من s. وإذا زاد العدد على 200,000 خلية يُكبَّر الحجم (بالتنصيف) حتى يتسع العدد. أما شبكة الأرض فخلاياها مربعة حجمها s تماماً، تغطي مسقط النموذج مع هامش [[max(5 m, ارتفاع النموذج)]]؛ وإذا زاد العدد على 200,000 خلية تبدأ من [[√(المساحة/200,000)]] وتكبر بخطوات 1 %.",
          },
          {
            en: "Averages shown in the results", ar: "المتوسطات المعروضة في النتائج",
            tex: r`\bar H = \frac{\sum_c a_c\,H_c}{\sum_c a_c}`,
            where: [s(r`a_c`, "area of cell c", "مساحة الخلية c", "m²")],
            noteEn: "Area-weighted, for all cells, building surfaces only and ground only. The same is used for radiation.",
            noteAr: "متوسط موزون بالمساحة، لكل الخلايا ولأسطح المباني وحدها وللأرض وحدها. ويُستعمل الشيء نفسه للإشعاع.",
          },
        ],
      },
      {
        en: "Colour legend (sun hours and radiation)", ar: "مفتاح الألوان (ساعات الشمس والإشعاع)",
        eqs: [
          {
            en: "Value to legend position", ar: "من القيمة إلى موضع المفتاح",
            tex: r`\tau = \operatorname{clamp}\!\left(\frac{v - v_{\min}}{v_{\max} - v_{\min}},\ 0,\ 1\right), \qquad \tau_N = \frac{\min\!\big(N-1,\ \lfloor N\tau \rfloor\big)}{N - 1}`,
            where: [s(r`v_{\min}, v_{\max}`, "legend range (sun hours: 0 to a round number above the largest value)", "مدى المفتاح (ساعات الشمس: من 0 إلى عدد مدوّر فوق أكبر قيمة)", ""), s(r`N`, "number of colour steps when the legend is stepped", "عدد درجات الألوان عند تقسيم المفتاح", "–")],
            noteEn: "Sun hours of exactly 0 are drawn grey.",
            noteAr: "تُرسم قيمة الصفر تماماً من ساعات الشمس باللون الرمادي.",
          },
          {
            en: "Colour between the Ladybug stops", ar: "اللون بين نقاط ألوان Ladybug",
            tex: r`x = \tau\,(K - 1), \quad i = \min(K-2, \lfloor x \rfloor), \qquad \mathbf{c}(\tau) = \mathbf{c}_i + (\mathbf{c}_{i+1} - \mathbf{c}_i)\,(x - i)`,
            where: [s(r`\mathbf{c}_i`, "colour stops of the set, equally spaced, sRGB (re-entered from ladybug-core 0.45.5)", "نقاط ألوان المجموعة، متساوية التباعد، sRGB (منقولة من ladybug-core 0.45.5)", "–"), s(r`K`, "number of stops", "عدد النقاط", "–")],
            noteEn: "The stops are first spread over a 256-entry table the same way, and the table is read the same way again.",
            noteAr: "تُوزَّع النقاط أولاً بالطريقة نفسها على جدول من 256 لوناً، ثم يُقرأ الجدول بالطريقة نفسها.",
          },
          {
            en: "Smooth colours (display only)", ar: "الألوان المتدرجة (للعرض فقط)",
            tex: r`\hat v_m = \frac{\sum_{c \ni m} a_c\,v_c}{\sum_{c \ni m} a_c}, \qquad v(\xi,\eta) = (1-\xi)(1-\eta)\,\hat v_{00} + \xi(1-\eta)\,\hat v_{10} + (1-\xi)\,\eta\,\hat v_{01} + \xi\,\eta\,\hat v_{11}`,
            where: [s(r`\hat v_m`, "value at a cell corner m: area-weighted mean of the cells around it", "القيمة عند ركن الخلية m: متوسط الخلايا المحيطة به موزوناً بالمساحة", ""), s(r`\xi, \eta`, "position inside the cell, 0 to 1", "الموضع داخل الخلية، من 0 إلى 1", "–")],
            noteEn: "Facets of a curved surface whose normals are within 50° are blended across their shared edge. The numbers in the results and exports stay per cell.",
            noteAr: "تُمزج أوجه السطح المنحني التي تقل زاوية ما بين متجهاتها العمودية عن 50° عبر حافتها المشتركة. وتبقى الأرقام في النتائج والتصدير لكل خلية.",
          },
        ],
      },
    ],
  },

  // ===================================================================== radiation (src/analysis/sky.ts, radiation.ts, src/ui/radiation.ts)
  radiation: {
    diagram: "skyDome",
    groups: [
      {
        en: "Sky patches", ar: "رقع السماء",
        eqs: [
          {
            en: "Rows and patches", ar: "الصفوف والرقع",
            tex: r`\Delta\theta = \frac{90^\circ}{7m + 0.5}, \qquad \theta_r = \big(r + \tfrac{1}{2}\big)\Delta\theta, \qquad N_r = m\cdot\{30, 30, 24, 24, 18, 12, 6\}_{\lfloor r/m \rfloor}, \qquad A_{r,j} = \frac{360^\circ\, j}{N_r}`,
            where: [
              s(r`m`, "sky density: 1 = Tregenza, 145 patches; 2 = Reinhart, 577 patches", "كثافة السماء: [[1]] لسماء تريغنزا ([[145]] رقعة) و[[2]] لسماء راينهارت ([[577]] رقعة)", "–"),
              s(r`r = 0, \dots, 7m-1`, "row, from the horizon up; a zenith cap of half a row's height sits on top", "الصف، من الأفق إلى الأعلى؛ وفوقها قبة سمتية بارتفاع نصف صف", "–"),
              s(r`\theta_r, A_{r,j}`, "altitude and azimuth of the patch centre (azimuth clockwise from north)", "ارتفاع مركز الرقعة وسمته (السمت باتجاه عقارب الساعة من الشمال)", "°"),
            ],
          },
          {
            en: "Solid angles", ar: "الزوايا المجسمة",
            tex: r`\omega_r = \frac{2\pi\,\big[\sin\big((r+1)\Delta\theta\big) - \sin(r\,\Delta\theta)\big]}{N_r}, \qquad \omega_{\text{zenith}} = 2\pi\left(1 - \cos\frac{\Delta\theta}{2}\right), \qquad \sum_i \omega_i = 2\pi`,
            where: [s(r`\omega_i`, "solid angle of patch i (true solid angles, as in gendaymtx)", "الزاوية المجسمة للرقعة i (زوايا مجسمة حقيقية كما في gendaymtx)", "sr")],
          },
        ],
      },
      {
        en: "Sun position for the sky (gendaymtx's short formula)", ar: "موقع الشمس للسماء (الصيغة المختصرة في gendaymtx)",
        eqs: [
          {
            en: "Declination, solar time, altitude", ar: "الميل والوقت الشمسي والارتفاع",
            tex: r`\begin{aligned} \delta &= 0.4093\,\sin\frac{2\pi(J - 81)}{365}, \qquad t_s = t + 0.170\sin\frac{4\pi(J - 80)}{373} - 0.129\sin\frac{2\pi(J - 8)}{355} + \frac{\lambda - 15z}{15} \\ \sin\alpha &= \sin\varphi\sin\delta - \cos\varphi\cos\delta\cos\frac{\pi t_s}{12} \end{aligned}`,
            where: [s(r`J`, "day of the year, 1 to 365", "رقم اليوم في السنة، من 1 إلى 365", "–"), s(r`t`, "middle of the hour record, local standard time (record h ⇒ t = h + 0.5)", "منتصف سجل الساعة، بالوقت المحلي القياسي (السجل [[h ⇒ t = h + 0.5]])", "h"), s(r`\delta`, "declination (radians here)", "الميل (بالراديان هنا)", "rad")],
            noteEn: "Used so the sky matches Ladybug's (which comes from gendaymtx) patch by patch. It differs from Noor's NOAA sun (Sun section) by up to 1.1°.",
            noteAr: "تُستعمل كي تطابق السماء سماء Ladybug (المأخوذة من gendaymtx) رقعةً رقعة. ويختلف عن شمس NOAA في نور (قسم الشمس) بما يصل إلى 1.1°.",
          },
        ],
      },
      {
        en: "Diffuse sky: Perez all-weather model", ar: "السماء المنتشرة: نموذج بيريز لكل الأحوال الجوية",
        eqs: [
          {
            en: "Sky clearness", ar: "صفاء السماء",
            tex: r`\varepsilon = \frac{\dfrac{I_{dh} + I_{bn}}{I_{dh}} + \kappa Z^3}{1 + \kappa Z^3}, \qquad \kappa = 1.041, \qquad 1 \le \varepsilon \le 11.9`,
            where: [
              s(r`I_{dh}, I_{bn}`, "diffuse horizontal and direct normal irradiance of the hour (climate file)", "الإشعاع المنتشر الأفقي والمباشر العمودي للساعة (ملف المناخ)", "W/m²"),
              s(r`Z`, "solar zenith angle, held between 3° and 90°", "زاوية سمت الرأس للشمس، محصورة بين 3° و90°", "rad"),
            ],
          },
          {
            en: "Air mass and Earth–sun distance", ar: "الكتلة الهوائية والمسافة بين الأرض والشمس",
            tex: r`\begin{aligned} m_a &= \frac{1}{\cos Z + 0.15\,(93.885 - Z^\circ)^{-1.253}} \\ E_0 &= 1.00011 + 0.034221\cos\Gamma + 0.00128\sin\Gamma \\ &\quad + 0.000719\cos 2\Gamma + 0.000077\sin 2\Gamma \\ \Gamma &= \frac{2\pi(J - 1)}{365} \end{aligned}`,
            where: [s(r`m_a`, "relative optical air mass (Kasten 1966)", "الكتلة الهوائية البصرية النسبية (Kasten 1966)", "–"), s(r`E_0`, "eccentricity correction (Spencer)", "تصحيح اللامركزية (Spencer)", "–")],
          },
          {
            en: "Sky brightness", ar: "سطوع السماء",
            tex: r`\Delta = \frac{I_{dh}\, m_a}{I_{sc}\,E_0}, \qquad I_{sc} = 1367\ \text{W/m}^2, \qquad 0.01 \le \Delta \le 0.6, \qquad 1.065 < \varepsilon < 2.8 \ \Rightarrow\ \Delta \ge 0.2`,
          },
          {
            en: "Shape coefficients", ar: "معاملات الشكل",
            tex: r`x = x_1 + x_2 Z + \Delta\,(x_3 + x_4 Z), \quad x \in \{a, b, c, d, e\}; \qquad \varepsilon < 1.065:\ \ c = \exp\!\big([\Delta(c_1 + c_2 Z)]^{c_3}\big) - c_4, \quad d = -\exp\!\big(\Delta(d_1 + d_2 Z)\big) + d_3 + \Delta\,d_4`,
            where: [s(r`x_1 \dots x_4`, "coefficients of the clearness bin (8 bins, edges 1.065, 1.23, 1.5, 1.95, 2.8, 4.5, 6.2), Perez et al. 1993 Table 1", "معاملات فئة الصفاء (8 فئات، حدودها 1.065 و1.23 و1.5 و1.95 و2.8 و4.5 و6.2)، جدول 1 في Perez et al. 1993", "–")],
          },
          {
            en: "Relative radiance of a patch", ar: "الإشعاعية النسبية لرقعة",
            tex: r`\ell_i = \max\!\Big(0,\ \big[1 + a\exp(b/\cos\zeta_i)\big]\big[1 + c\exp(d\,\gamma_i) + e\cos^2\gamma_i\big]\Big), \qquad \cos\gamma_i = \cos Z\cos\zeta_i + \sin Z\sin\zeta_i\cos(A_i - A)`,
            where: [s(r`\zeta_i`, "zenith angle of the patch centre", "زاوية سمت الرأس لمركز الرقعة", "rad"), s(r`\gamma_i`, "angle between the patch centre and the sun", "الزاوية بين مركز الرقعة والشمس", "rad"), s(r`A_i, A`, "azimuth of the patch centre and of the sun", "سمت مركز الرقعة وسمت الشمس", "rad")],
          },
          {
            en: "Scaled to the file's diffuse radiation", ar: "معايرة على الإشعاع المنتشر في الملف",
            tex: r`D_i = \frac{1}{1000}\sum_{k \in \mathcal{P}} \frac{\ell_i\,\omega_i}{\sum_j \ell_j\,\omega_j\cos\zeta_j}\; I_{dh} \times 1\ \text{h}`,
            where: [s(r`\mathcal{P}`, "hour records k of the period; ℓ, I_dh, I_bn and the sun change every hour", "سجلات الساعات k في الفترة؛ وتتغير ℓ و[[I_dh]] و[[I_bn]] والشمس كل ساعة", "–"), s(r`D_i`, "diffuse energy from patch i on a surface facing it, over the period", "طاقة الإشعاع المنتشر من الرقعة i على سطح مواجه لها خلال الفترة", "kWh/m²")],
            noteEn: "So a horizontal surface open to the whole sky receives exactly the file's diffuse horizontal total.",
            noteAr: "فيتلقى السطح الأفقي المكشوف للسماء كلها مجموع الإشعاع المنتشر الأفقي في الملف بالضبط.",
          },
        ],
      },
      {
        en: "Direct sun and ground", ar: "الشمس المباشرة والأرض",
        eqs: [
          {
            en: "Sun shared among the 4 nearest patches", ar: "توزيع الشمس على أقرب 4 رقع",
            tex: r`S_i = \frac{1}{1000}\sum_{k \in \mathcal{P}} I_{bn}\;\frac{1/(1.002 - \cos\psi_i)}{\sum_{j \in \mathcal{N}_4} 1/(1.002 - \cos\psi_j)} \times 1\ \text{h}, \qquad i \in \mathcal{N}_4`,
            where: [s(r`\mathcal{N}_4`, "the 4 patches whose centres are nearest the sun that hour", "الرقع الأربع التي تكون مراكزها الأقرب إلى الشمس في تلك الساعة", "–"), s(r`\psi_i`, "angle between patch centre i and the sun", "الزاوية بين مركز الرقعة i والشمس", "rad")],
            noteEn: "The energy is exact, but the sun is moved to patch centres: shadow edges blur over about a patch.",
            noteAr: "الطاقة دقيقة، لكن الشمس تُنقل إلى مراكز الرقع، فتتشوش حواف الظل على مسافة رقعة تقريباً.",
          },
          {
            en: "Ground below the horizon", ar: "الأرض تحت الأفق",
            tex: r`L_g = \frac{1}{1000}\sum_{k \in \mathcal{P}} \frac{\rho\,\big(I_{dh} + I_{bn}\sin\alpha\big)}{\pi} \times 1\ \text{h}, \qquad G_i = L_g\,\omega_i`,
            where: [s(r`\rho`, "ground reflectance, 0.2 by default", "انعكاسية الأرض، 0.2 افتراضياً", "–"), s(r`L_g`, "uniform ground radiance, cumulative", "إشعاعية الأرض المنتظمة، تراكمية", "kWh/(m²·sr)"), s(r`G_i`, "energy from the ground patch mirrored from sky patch i", "الطاقة من رقعة الأرض المقابلة للرقعة السماوية i", "kWh/m²")],
            noteEn: "The direct term counts only when the sun is above the horizon.",
            noteAr: "لا يُحسب الحد المباشر إلا والشمس فوق الأفق.",
          },
        ],
      },
      {
        en: "Radiation on a grid cell", ar: "الإشعاع على خلية الشبكة",
        eqs: [
          {
            en: "Incident radiation", ar: "الإشعاع الساقط",
            tex: r`R_c = \sum_{i} V_{c,i}\,\big(\mathbf{n}_c\cdot\mathbf{d}_i\big)^{+}\,(S_i + D_i) \;+\; \sum_{i} V_{c,\bar\imath}\,\big(\mathbf{n}_c\cdot\mathbf{d}_{\bar\imath}\big)^{+}\,G_i, \qquad \mathbf{d}_{\bar\imath} = (d_{i,x},\ d_{i,y},\ -d_{i,z})`,
            where: [
              s(r`\mathbf{d}_i`, "unit vector to the centre of sky patch i (turned by the model's north angle)", "متجه وحدة نحو مركز الرقعة السماوية i (مُدار بزاوية الشمال في النموذج)", "–"),
              s(r`V_{c,i}`, "1 if a ray from the cell (0.1 m off it) to patch i hits nothing, else 0", "يساوي 1 إذا لم يصطدم الشعاع من الخلية (على بعد 0.1 m منها) نحو الرقعة i بشيء، وإلا 0", "–"),
              s(r`(x)^{+}`, "max(x, 0): only patches in front of the face count", "[[max(x, 0)]]: لا تُحسب إلا الرقع أمام الوجه", "–"),
              s(r`R_c`, "radiation on cell c over the period", "الإشعاع على الخلية c خلال الفترة", "kWh/m²"),
            ],
            noteEn: "For a two-sided cell the same sum is made for the back face (from p − δ_r n, δ_r = 0.1 m, raised for large coordinates as in Sun hours) and the larger of the two is kept. Choosing direct only or diffuse only drops the other terms; ground light counts as diffuse.",
            noteAr: "في الخلية ثنائية الوجه يُحسب المجموع نفسه للوجه الخلفي (من [[p − δ_r n]]، حيث [[δ_r = 0.1 m]] ويُكبَّر للإحداثيات الكبيرة كما في ساعات الشمس) وتؤخذ القيمة الأكبر. واختيار المباشر وحده أو المنتشر وحده يحذف الحدود الأخرى؛ ويُعدّ الضوء المنعكس من الأرض منتشراً.",
          },
          {
            en: "Average irradiance", ar: "متوسط شدة الإشعاع",
            tex: r`\bar q_c = \frac{1000\,R_c}{N_h}`,
            where: [s(r`N_h`, "hour records in the period, night hours included", "عدد سجلات الساعات في الفترة، ومنها ساعات الليل", "h"), s(r`\bar q_c`, "average over every hour of the period", "المتوسط على كل ساعات الفترة", "W/m²")],
          },
          {
            en: "Check: an open horizontal surface", ar: "تحقق: سطح أفقي مكشوف",
            tex: r`R_{\text{roof}} = \sum_i \sin\theta_i\,(S_i + D_i) \;\approx\; \frac{1}{1000}\sum_{k \in \mathcal{P}} I_{gh}`,
            where: [s(r`I_{gh}`, "global horizontal irradiance of hour k (climate file)", "الإشعاع الكلي الأفقي للساعة k (ملف المناخ)", "W/m²")],
            noteEn: "Equal for the diffuse part by construction; the direct part differs by under 1 %: about half because the sun sits at patch centres, half because the file's DNI was derived with the hour-mean sun height while the sky uses the mid-hour sun (see Validation).",
            noteAr: "يتساوى الجزء المنتشر بحكم البناء؛ ويختلف الجزء المباشر بأقل من 1 %: نحو نصفه لأن الشمس توضع في مراكز الرقع، ونصفه لأن الإشعاع المباشر في الملف اشتُق بمتوسط ارتفاع الشمس خلال الساعة بينما تستعمل السماء الشمس في منتصف الساعة (انظر التحقق).",
          },
        ],
      },
    ],
  },

  // ===================================================================== wind rose (src/climate/stats.ts)
  windrose: {
    groups: [
      {
        en: "Binning", ar: "التصنيف في فئات",
        eqs: [
          {
            en: "Direction sector", ar: "قطاع الاتجاه",
            tex: r`k = \min\!\left(N - 1,\ \left\lfloor \frac{(\theta + w/2) \bmod 360^\circ}{w} \right\rfloor\right), \qquad w = \frac{360^\circ}{N}, \qquad N \in \{8, 16, 36\}`,
            where: [s(r`\theta`, "direction the wind comes from, clockwise from north", "الاتجاه الذي تهب منه الريح، باتجاه عقارب الساعة من الشمال", "°"), s(r`k`, "sector; sector 0 is centred on north", "القطاع؛ القطاع 0 متمركز على الشمال", "–")],
          },
          {
            en: "Calm and speed bands", ar: "السكون وفئات السرعة",
            tex: r`U < U_c = 0.5\ \text{m/s}; \qquad [U_c, 2),\ [2, 4),\ [4, 6),\ [6, 8),\ [8, \infty)\ \text{m/s}`,
            where: [s(r`U`, "hourly wind speed at 10 m", "سرعة الريح الساعية على ارتفاع [[10 m]]", "m/s"), s(r`U_c`, "calm threshold: slower hours are calm; the five speed bands follow", "عتبة السكون: الساعات الأبطأ منها ساعات سكون؛ وتليها فئات السرعة الخمس", "m/s")],
            noteEn: "Ladybug counts only 0 m/s as calm, so Noor's calm share is larger and its lowest band starts at 0.5 m/s. A calm hour needs no direction.",
            noteAr: "يعدّ Ladybug السرعة 0 m/s وحدها سكوناً، فتكون نسبة السكون في نور أكبر وتبدأ أدنى فئة عند 0.5 m/s. ولا تحتاج ساعة السكون إلى اتجاه.",
          },
          {
            en: "Frequencies, mean and prevailing direction", ar: "التكرارات والمتوسط والاتجاه السائد",
            tex: r`f_{k,b} = 100\,\frac{n_{k,b}}{N_{\text{tot}}}\ \%, \qquad f_{\text{calm}} = 100\,\frac{n_{\text{calm}}}{N_{\text{tot}}}\ \%, \qquad \bar U = \frac{1}{N_{\text{tot}}}\sum U, \qquad k^{*} = \arg\max_k \sum_b n_{k,b}`,
            where: [s(r`n_{k,b}`, "hours in sector k and band b", "عدد الساعات في القطاع k والفئة b", "h"), s(r`N_{\text{tot}}`, "hours that pass the month/season and hour filter, calm included (hours with a missing speed, or a missing direction when not calm, are left out)", "الساعات التي تجتاز مرشح الشهر/الفصل والساعة، ومنها ساعات السكون (تُستبعد الساعات التي تنقصها السرعة، أو ينقصها الاتجاه وهي غير ساكنة)", "h")],
            noteEn: "The wedge radius is linear in percent, measured outward from the calm circle (not proportional to area).",
            noteAr: "نصف قطر الإسفين خطي مع النسبة المئوية، ويُقاس إلى الخارج من دائرة السكون (وليس متناسباً مع المساحة).",
          },
        ],
      },
    ],
  },

  // ===================================================================== psychrometrics + Givoni (src/climate/psychro.ts, givoni.ts, stats.ts)
  psychro: {
    groups: [
      {
        en: "Moist air (ASHRAE Handbook 2017, ch. 1)", ar: "الهواء الرطب (دليل ASHRAE 2017، الفصل 1)",
        eqs: [
          {
            en: "Saturation pressure over ice (T ≤ 273.16 K)", ar: "ضغط التشبع فوق الجليد ([[T ≤ 273.16 K]])",
            tex: r`\ln p_{ws} = -\frac{5674.5359}{T} + 6.3925247 - 9.677843\times10^{-3}\,T + 6.2215701\times10^{-7}\,T^2 + 2.0747825\times10^{-9}\,T^3 - 9.484024\times10^{-13}\,T^4 + 4.1635019\ln T`,
            where: [s(r`T`, "absolute temperature, t + 273.15", "درجة الحرارة المطلقة، t + 273.15", "K"), s(r`p_{ws}`, "saturation vapour pressure", "ضغط بخار التشبع", "Pa")],
          },
          {
            en: "Saturation pressure over liquid water", ar: "ضغط التشبع فوق الماء السائل",
            tex: r`\ln p_{ws} = -\frac{5800.2206}{T} + 1.3914993 - 4.8640239\times10^{-2}\,T + 4.1764768\times10^{-5}\,T^2 - 1.4452093\times10^{-8}\,T^3 + 6.5459673\ln T`,
            noteEn: "Hyland and Wexler (1983), ASHRAE 2017 eqs. 5 and 6.",
            noteAr: "Hyland وWexler (1983)، المعادلتان 5 و6 في ASHRAE 2017.",
          },
          {
            en: "Humidity ratio and relative humidity", ar: "نسبة الرطوبة والرطوبة النسبية",
            tex: r`W = 0.621945\,\frac{p_w}{p - p_w}, \qquad p_w = \phi\; p_{ws}(t), \qquad \phi = \frac{p\,W}{(0.621945 + W)\,p_{ws}(t)}`,
            where: [s(r`W`, "humidity ratio", "نسبة الرطوبة", "kg/kg"), s(r`\phi`, "relative humidity, 0 to 1 (values above 100 % in a file are read as 100 %)", "الرطوبة النسبية، من 0 إلى 1 (القيم فوق 100 % في الملف تُقرأ 100 %)", "–"), s(r`p`, "station pressure of the hour (101,325 Pa if missing)", "ضغط المحطة في تلك الساعة (101,325 Pa إن لم يتوفر)", "Pa")],
          },
          {
            en: "Enthalpy and specific volume", ar: "الإنثالبي والحجم النوعي",
            tex: r`h = 1.006\,t + W\,(2501 + 1.86\,t), \qquad v = \frac{287.042\,(t + 273.15)\,(1 + 1.607858\,W)}{p}`,
            where: [s(r`h`, "specific enthalpy", "الإنثالبي النوعي", "kJ/kg dry air"), s(r`v`, "specific volume", "الحجم النوعي", "m³/kg dry air")],
          },
          {
            en: "Dew point", ar: "نقطة الندى",
            tex: r`p_{ws}(t_d) = p_w`,
            noteEn: "Solved by bisection between −100 and 200 °C (60 halvings, far below 0.001 K).",
            noteAr: "تُحل بالتنصيف بين [[−100]] و[[200 °C]] (60 تنصيفاً، بدقة أفضل بكثير من 0.001 K).",
          },
          {
            en: "Thermodynamic wet bulb", ar: "درجة البصيلة الرطبة الثرموديناميكية",
            tex: r`W = \frac{(2501 - 2.326\,t^*)\,W_s^* - 1.006\,(t - t^*)}{2501 + 1.86\,t - 4.186\,t^*}\ \ (t^* \ge 0), \qquad W = \frac{(2830 - 0.24\,t^*)\,W_s^* - 1.006\,(t - t^*)}{2830 + 1.86\,t - 2.1\,t^*}\ \ (t^* < 0)`,
            where: [s(r`t^*`, "wet-bulb temperature", "درجة حرارة البصيلة الرطبة", "°C"), s(r`W_s^*`, "saturation humidity ratio at t*", "نسبة رطوبة التشبع عند t*", "kg/kg")],
            noteEn: "Solved for t* by bisection between the dew point and the dry bulb.",
            noteAr: "تُحل لإيجاد t* بالتنصيف بين نقطة الندى ودرجة الحرارة الجافة.",
          },
        ],
      },
      {
        en: "Givoni zones (1992, hot developing countries)", ar: "مناطق جيفوني (1992، البلدان النامية الحارة)",
        eqs: [
          {
            en: "Comfort zone", ar: "منطقة الراحة",
            tex: r`18 \le t \le t_{\max}(W), \qquad 4 \le W \le 17\ \text{g/kg}, \qquad t_{\max}(W) = 29 - 0.4\,\max(0,\ W - 12)`,
            where: [s(r`W`, "humidity ratio in g/kg", "نسبة الرطوبة بوحدة g/kg", "g/kg")],
            noteEn: "Givoni gives 29 °C below 12 g/kg and says only that the limit falls above it; the straight fall to 27 °C at 17 g/kg is Noor's assumption. The same slope bounds the hot side of the ventilation zone (32 °C; 4 to 20.5 g/kg, reaching left to 20 °C above 17 g/kg) and of the thermal-mass zones (from 0 g/kg).",
            noteAr: "يعطي جيفوني 29 °C تحت 12 g/kg ويكتفي بالقول إن الحد ينخفض فوقها؛ والانخفاض المستقيم إلى 27 °C عند 17 g/kg افتراض من نور. ويحدّ الميل نفسه الجانب الحار من منطقة التهوية ([[32 °C]]؛ من 4 إلى [[20.5 g/kg]]، وتمتد يساراً حتى [[20 °C]] فوق [[17 g/kg]]) ومنطقتي الكتلة الحرارية (ابتداءً من [[0 g/kg]]).",
          },
          {
            en: "High thermal mass: upper limit", ar: "الكتلة الحرارية العالية: الحد الأعلى",
            tex: r`t_{\text{in,max}} \approx \bar t_{\text{out}} + 1.5 + 0.075\,\Delta t_{\text{out}} = 29 \ \Rightarrow\ \bar t_{\text{out}} = 26.4\ \Rightarrow\ t_{\text{out,max}} = \bar t_{\text{out}} + \tfrac{1}{2}\,\Delta t_{\text{out}} \approx 34\ {}^\circ\text{C}`,
            where: [s(r`\bar t_{\text{out}}, \Delta t_{\text{out}}`, "outdoor daily mean and daily swing (taken as 15 K, desert climate)", "المتوسط اليومي الخارجي والمدى اليومي (يؤخذ 15 K، مناخ صحراوي)", "°C, K")],
            noteEn: "Derived by Noor from Givoni's equation (§5.2); with night ventilation the limit is Givoni's 36 °C.",
            noteAr: "مشتق في نور من معادلة جيفوني (§5.2)؛ ومع التهوية الليلية يكون الحد 36 °C كما عند جيفوني.",
          },
          {
            en: "Evaporative cooling: upper boundary", ar: "التبريد التبخيري: الحد الأعلى",
            tex: r`W \le W\big(t,\ t^* = 24\ {}^\circ\text{C}\big), \qquad 0 \le W \le 17\ \text{g/kg}, \qquad t \le 44\ {}^\circ\text{C}, \qquad t \ge t_L`,
            where: [s(r`t_L`, "left edge: 18 °C for direct evaporative cooling, t_max(W) of the comfort zone for indirect", "الحد الأيسر: [[18 °C]] للتبريد التبخيري المباشر، و[[t_max(W)]] لمنطقة الراحة في غير المباشر", "°C")],
            noteEn: "The 24 °C wet-bulb line is drawn with the wet-bulb equation above.",
            noteAr: "يُرسم خط البصيلة الرطبة 24 °C بمعادلة البصيلة الرطبة أعلاه.",
          },
          {
            en: "Hours in a zone", ar: "الساعات داخل منطقة",
            tex: r`i \in Z \iff (t_i, W_i) \in P_Z\ \ \wedge\ \ W_i \le 1.0001\,W_s(t_i, \bar p)`,
            where: [s(r`P_Z`, "the polygon of zone Z in (°C, g/kg); inside is tested by the even–odd rule", "مضلع المنطقة Z في المستوى (°C، g/kg)؛ ويُختبر الوقوع داخله بقاعدة الزوجي–الفردي", "–"), s(r`\bar p`, "mean station pressure of the climate file, used for the zones and the saturation curve", "متوسط ضغط المحطة في ملف المناخ، ويُستعمل للمناطق ومنحنى التشبع", "Pa")],
          },
        ],
      },
    ],
  },

  // ===================================================================== monthly (src/climate/stats.ts)
  monthly: {
    groups: [
      {
        en: "Monthly values", ar: "القيم الشهرية",
        eqs: [
          {
            en: "Temperature", ar: "درجة الحرارة",
            tex: r`\bar t_m = \frac{1}{N_m}\sum_{i \in m} t_i, \qquad t_{\max,m} = \max_{i\in m} t_i, \qquad \overline{t_{\max}}_{,m} = \frac{1}{D_m}\sum_{d \in m} \max_{i \in d} t_i`,
            where: [s(r`N_m, D_m`, "valid hours and days of month m", "الساعات والأيام الصالحة من الشهر m", "–")],
          },
          {
            en: "Radiation totals", ar: "مجاميع الإشعاع",
            tex: r`H_m = \frac{1}{1000}\sum_{i \in m} I_i \times 1\ \text{h}, \qquad I \in \{I_{gh},\ I_{bn},\ I_{dh}\}`,
            where: [s(r`H_m`, "monthly total", "المجموع الشهري", "kWh/m²")],
          },
        ],
      },
    ],
  },

  // ===================================================================== comfort (src/climate/comfort.ts)
  comfort: {
    groups: [
      {
        en: "PMV and PPD (ISO 7730:2005)", ar: "PMV وPPD (ISO 7730:2005)",
        eqs: [
          {
            en: "Inputs in SI units", ar: "المدخلات بوحدات SI",
            tex: r`M = 58.15\,\text{met}, \qquad I_{cl} = 0.155\,\text{clo}, \qquad p_a = 10\,\phi\,\exp\!\left(16.6536 - \frac{4030.183}{t_a + 235}\right)`,
            where: [s(r`M`, "metabolic rate (external work W = 0)", "معدل الأيض (الشغل الخارجي [[W = 0]])", "W/m²"), s(r`I_{cl}`, "clothing insulation", "عزل الملابس", "m²K/W"), s(r`p_a, \phi`, "water vapour pressure; relative humidity in %", "ضغط بخار الماء؛ الرطوبة النسبية بالنسبة المئوية", "Pa, %")],
          },
          {
            en: "Clothing area factor and convection", ar: "معامل مساحة الملابس والحمل الحراري",
            tex: r`f_{cl} = \begin{cases} 1.00 + 1.290\,I_{cl} & I_{cl} \le 0.078 \\ 1.05 + 0.645\,I_{cl} & I_{cl} > 0.078 \end{cases}, \qquad h_c = \max\!\big(2.38\,|t_{cl} - t_a|^{0.25},\ 12.1\sqrt{v_{ar}}\big)`,
            where: [s(r`v_{ar}`, "relative air speed", "سرعة الهواء النسبية", "m/s"), s(r`h_c`, "convective heat transfer coefficient", "معامل انتقال الحرارة بالحمل", "W/(m²K)")],
          },
          {
            en: "Clothing surface temperature", ar: "درجة حرارة سطح الملابس",
            tex: r`t_{cl} = 35.7 - 0.028\,(M - W) - I_{cl}\Big\{3.96\times10^{-8} f_{cl}\big[(t_{cl} + 273)^4 - (\bar t_r + 273)^4\big] + f_{cl}\,h_c\,(t_{cl} - t_a)\Big\}`,
            where: [s(r`t_a, \bar t_r`, "air temperature and mean radiant temperature", "درجة حرارة الهواء ومتوسط درجة الحرارة الإشعاعية", "°C")],
            noteEn: "Solved by the fixed-point iteration of the standard (averaging successive estimates), stopping when the change is below 1.5 × 10⁻⁴ (in units of 100 K).",
            noteAr: "تُحل بالتكرار النقطي الثابت الوارد في المعيار (بأخذ متوسط التقديرين المتتاليين)، ويتوقف عندما يقل التغير عن [[1.5 × 10⁻⁴]] (بوحدات [[100 K]]).",
          },
          {
            en: "Predicted mean vote", ar: "متوسط التصويت المتوقع",
            tex: r`\begin{aligned} \mathrm{PMV} = \big[0.303\,e^{-0.036M} + 0.028\big]\Big\{&(M - W) - 3.05\times10^{-3}\big[5733 - 6.99\,(M - W) - p_a\big] - 0.42\big[(M - W) - 58.15\big] \\ &- 1.7\times10^{-5} M\,(5867 - p_a) - 0.0014\,M\,(34 - t_a) \\ &- 3.96\times10^{-8} f_{cl}\big[(t_{cl} + 273)^4 - (\bar t_r + 273)^4\big] - f_{cl}\,h_c\,(t_{cl} - t_a)\Big\} \end{aligned}`,
            noteEn: "The sweating term 0.42[(M − W) − 58.15] is set to 0 when M − W ≤ 58.15 W/m², as in the standard's program.",
            noteAr: "يُجعل حد التعرق [[0.42[(M − W) − 58.15] ]] صفراً عندما يكون [[M − W ≤ 58.15 W/m²]]، كما في برنامج المعيار.",
          },
          {
            en: "Predicted percentage dissatisfied", ar: "النسبة المتوقعة لغير الراضين",
            tex: r`\mathrm{PPD} = 100 - 95\,\exp\!\big(-0.03353\,\mathrm{PMV}^4 - 0.2179\,\mathrm{PMV}^2\big)`,
          },
        ],
      },
      {
        en: "Elevated air speed (ASHRAE 55-2020 §5.3.3, Appendix D)", ar: "سرعة الهواء المرتفعة (ASHRAE 55-2020 §5.3.3، الملحق D)",
        eqs: [
          {
            en: "Cooling effect", ar: "التأثير التبريدي",
            tex: r`\mathrm{SET}\big(t_a - CE,\ \bar t_r - CE,\ 0.1\big) = \mathrm{SET}\big(t_a,\ \bar t_r,\ v_{ar}\big), \qquad v_{ar} > 0.1`,
            where: [s(r`\mathrm{SET}`, "standard effective temperature of Gagge's two-node model (same humidity, activity and clothing)", "درجة الحرارة الفعّالة القياسية من نموذج غاغ ذي العقدتين (بالرطوبة والنشاط والملابس نفسها)", "°C"), s(r`CE`, "cooling effect of the air speed", "التأثير التبريدي لسرعة الهواء", "K")],
            noteEn: "Solved for CE ≥ 0 by bisection to 0.0005 K. The two-node model runs 60 one-minute steps from a neutral person, as in the standard's Appendix D program.",
            noteAr: "تُحل لـ [[CE ≥ 0]] بالتنصيف حتى [[0.0005 K]]. يجري نموذج العقدتين [[60]] خطوة من دقيقة واحدة انطلاقاً من شخص في حالة حياد، كما في برنامج الملحق D من المعيار.",
          },
          {
            en: "PMV with elevated air speed", ar: "PMV مع سرعة هواء مرتفعة",
            tex: r`\mathrm{PMV}_{55} = \begin{cases} \mathrm{PMV}\big(t_a,\ \bar t_r,\ v_{ar}\big) & v_{ar} \le 0.1 \\ \mathrm{PMV}\big(t_a - CE,\ \bar t_r - CE,\ 0.1\big) & v_{ar} > 0.1 \end{cases}`,
          },
        ],
      },
      {
        en: "Adaptive comfort (ASHRAE 55-2020 §5.4)", ar: "الراحة التكيفية (ASHRAE 55-2020 §5.4)",
        eqs: [
          {
            en: "Prevailing mean outdoor temperature", ar: "متوسط درجة الحرارة الخارجية السائد",
            tex: r`\bar t_{pma(out)}(d) = \frac{1}{7}\sum_{k=1}^{7} \bar t_{d-k}`,
            where: [s(r`\bar t_{d}`, "daily mean dry-bulb temperature of day d (the typical year wraps round from 1 January to December)", "المتوسط اليومي لدرجة الحرارة الجافة لليوم d (تلتف السنة النموذجية من 1 كانون الثاني إلى كانون الأول)", "°C")],
            noteEn: "The monthly band uses the mean of this value over the month's days.",
            noteAr: "يستعمل النطاق الشهري متوسط هذه القيمة على أيام الشهر.",
          },
          {
            en: "Neutral temperature and acceptability limits", ar: "درجة الحرارة المحايدة وحدود القبول",
            tex: r`t_{cmf} = 0.31\,\bar t_{pma(out)} + 17.8, \qquad 80\,\%:\ t_{cmf} \pm 3.5, \qquad 90\,\%:\ t_{cmf} \pm 2.5, \qquad 10 \le \bar t_{pma(out)} \le 33.5`,
            where: [s(r`t_{cmf}`, "neutral (comfort) operative temperature", "درجة الحرارة التشغيلية المحايدة (المريحة)", "°C")],
          },
        ],
      },
    ],
  },

  // ===================================================================== weather (tools/climate/build_epw.py, solar.py)
  weather: {
    groups: [
      {
        en: "From ERA5 to hourly values", ar: "من ERA5 إلى القيم الساعية",
        eqs: [
          {
            en: "Radiation from hourly accumulations", ar: "الإشعاع من التراكمات الساعية",
            tex: r`I_{gh} = \max\!\Big(0, \frac{\text{ssrd}}{3600}\Big), \qquad I_{bh} = \min\!\Big(\max\!\Big(0, \frac{\text{fdir}}{3600}\Big),\ I_{gh}\Big), \qquad L_\downarrow = \max\!\Big(0, \frac{\text{strd}}{3600}\Big)`,
            where: [s(r`\text{ssrd, fdir, strd}`, "ERA5 surface solar downwards, direct solar at the surface and thermal downwards, accumulated over the hour", "إشعاع ERA5 الشمسي الهابط عند السطح، والمباشر عند السطح، والحراري الهابط، متراكمة على الساعة", "J/m²"), s(r`I_{gh}, I_{bh}`, "global and direct horizontal irradiance", "الإشعاع الكلي والمباشر على سطح أفقي", "W/m²")],
          },
          {
            en: "Hour-mean sun height", ar: "متوسط ارتفاع الشمس في الساعة",
            tex: r`\overline{\cos\theta_z} = \frac{1}{12}\sum_{k=0}^{11} \max\!\Big(0,\ \cos\theta_z\big(t_{\text{end}} - 5\,(k + 0.5)\ \text{min}\big)\Big)`,
            where: [s(r`t_{\text{end}}`, "end of the ERA5 hour; the NOAA sun above, without refraction", "نهاية ساعة ERA5؛ وشمس NOAA أعلاه بلا انكسار", "UTC")],
          },
          {
            en: "Direct normal and diffuse", ar: "المباشر العمودي والمنتشر",
            tex: r`I_{bn} = \big[\,\overline{\cos\theta_z} > 0.035\,\big]\; \min\!\Big(\frac{I_{bh}}{\overline{\cos\theta_z}},\ I_{sc}\,E_r\Big), \qquad I_{dh} = \max\!\big(0,\ I_{gh} - I_{bn}\,\overline{\cos\theta_z}\big)`,
            where: [s(r`I_{sc}`, "solar constant, 1361 (Kopp and Lean 2011)", "الثابت الشمسي، 1361 (Kopp وLean 2011)", "W/m²"), s(r`E_r = 1/r^2`, "Earth–sun distance correction at mid-hour", "تصحيح المسافة بين الأرض والشمس في منتصف الساعة", "–")],
            noteEn: "cos θz > 0.035 means the sun is above about 2°. Extraterrestrial radiation in the file: I_sc·E_r (normal, 0 when the hour-mean cos θz is 0) and I_sc·E_r times the hour-mean cos θz (horizontal). The Perez sky in Radiation uses 1367 W/m², the value of its own paper and of gendaymtx.",
            noteAr: "الشرط [[cos θz > 0.035]] يعني أن الشمس أعلى من نحو 2°. والإشعاع خارج الغلاف الجوي في الملف: [[I_sc·E_r]] (عمودي، ويساوي 0 إذا كان متوسط [[cos θz]] للساعة 0) و[[I_sc·E_r]] مضروباً في متوسط [[cos θz]] للساعة (أفقي). أما سماء بيريز في الإشعاع فتستعمل 1367 W/m²، وهي قيمة بحثها وقيمة gendaymtx.",
          },
          {
            en: "Humidity from dew point (Magnus)", ar: "الرطوبة من نقطة الندى (ماغنوس)",
            tex: r`\phi = 100\,\exp\!\left(\frac{a\,t_d}{b + t_d} - \frac{a\,t}{b + t}\right), \qquad a = 17.625, \quad b = 243.04\ {}^\circ\text{C}, \qquad 1 \le \phi \le 100`,
            where: [s(r`t, t_d`, "2 m temperature and dew point (t_d capped at t)", "درجة الحرارة ونقطة الندى على ارتفاع 2 m (تُحدّ [[t_d]] بـ [[t]])", "°C")],
            noteEn: "Alduchov and Eskridge (1996). The charts then recompute humidity ratio and dew point from t and φ with the ASHRAE equations; the file stores relative humidity in whole percent, so the chart dew point can differ from the file's dew-point column by several tenths of a kelvin in dry hours (more at the month joins of release 2026.2).",
            noteAr: "Alduchov وEskridge (1996). ثم تعيد المخططات حساب نسبة الرطوبة ونقطة الندى من t وφ بمعادلات ASHRAE؛ ولأن الملف يخزن الرطوبة النسبية بأعداد صحيحة، قد تختلف نقطة الندى في المخططات عن عمود نقطة الندى في الملف ببضعة أعشار من الكلفن في الساعات الجافة (وأكثر عند وصل الأشهر في الإصدار 2026.2).",
          },
          {
            en: "Wind, cloud and rain", ar: "الريح والغيوم والمطر",
            tex: r`U = \sqrt{u_{10}^2 + v_{10}^2}, \qquad \theta = \big(270^\circ - \operatorname{atan2}(v_{10}, u_{10})\big) \bmod 360^\circ, \qquad N = \operatorname{round}(10\,\text{tcc}), \qquad P = 1000\,\text{tp}`,
            where: [s(r`u_{10}, v_{10}`, "eastward and northward wind at 10 m", "مركبتا الريح نحو الشرق ونحو الشمال على ارتفاع 10 m", "m/s"), s(r`N, P`, "sky cover in tenths; precipitation", "الغطاء الغيمي بالأعشار؛ الهطول", "–, mm")],
            noteEn: "θ is the direction the wind comes from; it is written as 0 when U < 0.1 m/s.",
            noteAr: "θ هو الاتجاه الذي تهب منه الريح؛ ويُكتب 0 عندما تكون [[U < 0.1 m/s]].",
          },
        ],
      },
      {
        en: "Elevation adjustment (lettered “b” releases)", ar: "تصحيح الارتفاع (الإصدارات ذات الحرف “b”)",
        eqs: [
          {
            en: "Temperature, humidity, dew point", ar: "درجة الحرارة والرطوبة ونقطة الندى",
            tex: r`\Delta z = z_{\text{site}} - z_{\text{grid}}, \quad t_{\text{site}} = t_{\text{grid}} - \Gamma\,\Delta z, \quad \phi_{\text{site}} = \phi_{\text{grid}}, \quad t_{d,\text{site}} = \min\!\left(\frac{b\,\gamma}{a - \gamma},\ t_{\text{site}}\right), \quad \gamma = \ln\frac{\phi}{100} + \frac{a\,t_{\text{site}}}{b + t_{\text{site}}}`,
            where: [s(r`\Gamma`, "lapse rate, 0.0065 (ISO 2533 standard atmosphere)", "معدل التناقص، 0.0065 (الغلاف الجوي القياسي ISO 2533)", "K/m"), s(r`z_{\text{grid}}, z_{\text{site}}`, "ERA5 terrain height and city elevation", "ارتفاع تضاريس ERA5 وارتفاع المدينة", "m")],
          },
          {
            en: "Pressure (hypsometric equation)", ar: "الضغط (المعادلة الهبسومترية)",
            tex: r`p_{\text{site}} = p_{\text{grid}}\,\exp\!\left(-\frac{g_0\,\Delta z}{R_d\,\bar T}\right), \qquad \bar T = 273.15 + \frac{t_{\text{grid}} + t_{\text{site}}}{2}`,
            where: [s(r`g_0, R_d`, "gravity 9.80665; gas constant of dry air 287.05", "الجاذبية 9.80665؛ ثابت الغاز للهواء الجاف 287.05", "m/s², J/(kg·K)")],
          },
        ],
      },
      {
        en: "Typical year (ISO 15927-4)", ar: "السنة النموذجية (ISO 15927-4)",
        eqs: [
          {
            en: "Finkelstein–Schafer statistic", ar: "إحصاءة فينكلستين–شيفر",
            tex: r`F_y\big(x_{(i)}\big) = \frac{i}{n + 1}, \qquad \Phi(x) = \frac{\#\{x_k \le x\}}{N + 1}, \qquad FS_{p,y} = \sum_{i=1}^{n} \Big|F_y\big(x_{(i)}\big) - \Phi\big(x_{(i)}\big)\Big|`,
            where: [
              s(r`x_{(i)}`, "daily values of month m in year y, sorted (n days)", "القيم اليومية للشهر m في السنة y مرتبة (n يوماً)", ""),
              s(r`\Phi`, "distribution of the same month over all years (N days)", "توزيع الشهر نفسه على كل السنوات (N يوماً)", "–"),
              s(r`p`, "daily mean temperature, daily total global radiation, daily mean relative humidity", "المتوسط اليومي لدرجة الحرارة، والمجموع اليومي للإشعاع الكلي، والمتوسط اليومي للرطوبة النسبية", ""),
            ],
          },
          {
            en: "Choice of each month", ar: "اختيار كل شهر",
            tex: r`S_y = \sum_p \operatorname{rank}_y\!\big(FS_{p,y}\big), \qquad y^{*} = \arg\min_{y \in Y_3} \big|\bar U_{m,y} - \bar U_m\big|`,
            where: [s(r`Y_3`, "the three years with the lowest S_y", "السنوات الثلاث ذات أدنى قيم S_y", "–"), s(r`\bar U_{m,y}, \bar U_m`, "mean wind speed of month m in year y, and over all years", "متوسط سرعة الريح للشهر m في السنة y، وعلى كل السنوات", "m/s")],
            noteEn: "Only years with at least 27 days of the month take part; 29 February is dropped.",
            noteAr: "لا تدخل إلا السنوات التي فيها 27 يوماً على الأقل من الشهر؛ ويُحذف 29 شباط.",
          },
          {
            en: "Joining the months", ar: "وصل الأشهر",
            tex: r`x_{j+k} = (1 - w_k)\,A(j + k) + w_k\,B(j + k), \qquad w_k = \frac{1 - \cos\big(\pi\,(k + 6.5)/12\big)}{2}, \qquad k = -6, \dots, 5`,
            where: [s(r`j`, "first hour of the later month B", "أول ساعة من الشهر اللاحق B", "–"), s(r`A, B`, "month A's own year carried on past its end, and month B's own year before its start", "سنة الشهر A ممتدة بعد نهايته، وسنة الشهر B قبل بدايته", "")],
            noteEn: "This cosine join is Noor's own method, not the smoothing of ISO 15927-4. It is used from release 2026.2b on, for temperature, dew point, pressure and longwave radiation; the dew point is then capped at the temperature and the humidity recomputed (Magnus, above). Release 2026.2 used a straight-line blend of each value on its own (see the Method text).",
            noteAr: "هذا الوصل بوزن جيب التمام طريقة خاصة بنور، وليس التنعيم الوارد في ISO 15927-4. ويُستعمل ابتداءً من الإصدار 2026.2b لدرجة الحرارة ونقطة الندى والضغط والإشعاع طويل الموجة؛ ثم تُحدّ نقطة الندى بدرجة الحرارة وتُعاد حساب الرطوبة (ماغنوس، أعلاه). أما الإصدار 2026.2 فاستعمل مزجاً خطياً لكل قيمة على حدة (انظر نص الطريقة).",
          },
        ],
      },
    ],
  },

  // ===================================================================== domes (src/analysis/domes.ts, src/ui/analyses/domes.ts)
  domes: {
    groups: [
      {
        en: "Sky dome", ar: "قبة السماء",
        eqs: [
          {
            en: "Patch value", ar: "قيمة الرقعة",
            tex: r`E_i = S_i + D_i, \qquad \bar q_i = \frac{1000\,E_i}{N_h}`,
            where: [
              s(r`S_i,\ D_i`, "direct and diffuse energy of sky patch i over the period (Radiation's cumulative sky)", "الطاقة المباشرة والمنتشرة للرقعة i خلال الفترة (سماء الإشعاع التراكمية)", "kWh/m²"),
              s(r`N_h`, "hour records in the period, night hours included", "عدد سجلات الساعات في الفترة، ومنها ساعات الليل", "h"),
              s(r`\bar q_i`, "average irradiance from patch i", "متوسط شدة الإشعاع من الرقعة i", "W/m²"),
            ],
          },
        ],
      },
      {
        en: "Radiation dome and rose", ar: "قبة الإشعاع والوردة",
        eqs: [
          {
            en: "Directions", ar: "الاتجاهات",
            tex: r`\mathbf{n}_{k,j} = (\cos h_k \sin A_j,\ \cos h_k \cos A_j,\ \sin h_k), \qquad h_k = \frac{90^\circ\,k}{N_h'},\ k = 0 \ldots N_h' - 1, \qquad A_j = \frac{360^\circ\,j}{N_a}`,
            where: [
              s(r`N_a,\ N_h'`, "directions around and heights of the dome: 72 and 18 (also 36 and 9, 24 and 6), plus the zenith; the rose: N_a = 36 (24, 16, 8) at one height h = its tilt", "عدد الاتجاهات حول القبة وعدد ارتفاعاتها: 72 و18 (أو 36 و9، أو 24 و6)، والاتجاه الرأسي؛ والوردة: [[N_a = 36]] (أو 24، 16، 8) عند ارتفاع واحد h هو ميلها", "–"),
              s(r`A_j`, "azimuth, clockwise from true north", "السمت، باتجاه عقارب الساعة من الشمال الحقيقي", "°"),
            ],
          },
          {
            en: "Energy on a plane facing n", ar: "الطاقة على سطح متجه إلى n",
            tex: r`R(\mathbf{n}) = \sum_i V_i\,\big(\mathbf{n}\cdot\mathbf{d}_i\big)^{+}\,(S_i + D_i) \;+\; \sum_i V_{\bar\imath}\,\big(\mathbf{n}\cdot\mathbf{d}_{\bar\imath}\big)^{+}\,G_i`,
            where: [
              s(r`\mathbf{d}_i,\ \mathbf{d}_{\bar\imath}`, "unit vector to sky patch i, and the same mirrored below the horizon (ground patch)", "متجه الوحدة نحو الرقعة السماوية i، ونظيره المعكوس تحت الأفق (رقعة الأرض)", "–"),
              s(r`V_i`, "1 if the ray from the centre (0.1 m off it) to the patch hits nothing, else 0; 1 for all with obstruction off", "يساوي 1 إذا لم يصطدم الشعاع من المركز (على بعد 0.1 m منه) نحو الرقعة بشيء، وإلا 0؛ و1 للجميع دون حجب", "–"),
              s(r`R(\mathbf{n})`, "energy on a small plane with normal n", "الطاقة على سطح صغير عموديه n", "kWh/m²"),
            ],
            noteEn: "The best orientation is the n with the largest R; it is reported as its azimuth and the panel tilt 90° − h.",
            noteAr: "أفضل توجيه هو n ذات أكبر R؛ ويُذكر سمتها وميل اللوح [[90° − h]].",
          },
          {
            en: "Ground patches: uniform ground (default)", ar: "رقع الأرض: أرض منتظمة (الافتراضي)",
            tex: r`G_i = L_g\,\omega_i, \qquad L_g = \frac{\rho}{1000\,\pi}\sum_{k \in \mathcal{P}} \big(I_{dh} + I_{bn}\sin\alpha\big)\times 1\ \text{h} \quad\Rightarrow\quad \sum_i \big(\mathbf{n}\cdot\mathbf{d}_{\bar\imath}\big)^{+} G_i \approx \rho\,H_{gh}\,\frac{1 - n_z}{2}`,
            where: [
              s(r`\omega_i`, "solid angle of patch i", "الزاوية المجسمة للرقعة i", "sr"),
              s(r`H_{gh}`, "global horizontal energy of the period", "الطاقة الأفقية الكلية للفترة", "kWh/m²"),
            ],
            noteEn: "Counted as diffuse, as in Radiation. The right-hand form is Liu and Jordan's isotropic ground, which the patch sum reproduces within 1 %.",
            noteAr: "يُعدّ منتشراً كما في الإشعاع. والصيغة اليمنى هي الأرض المتجانسة عند Liu وJordan، ويعيدها مجموع الرقع بفرق أقل من 1 %.",
          },
          {
            en: "Ground patches: Ladybug's convention", ar: "رقع الأرض: اصطلاح Ladybug",
            tex: r`G_i^{S} = \rho\,\frac{\omega_i}{2\pi}\sum_j S_j, \qquad G_i^{D} = \rho\,\frac{\omega_i}{2\pi}\sum_j D_j \quad\Rightarrow\quad \rho\,\frac{\sum_j (S_j + D_j)}{2}\,\frac{1 - n_z}{2}`,
            noteEn: "Inferred from Ladybug 0.2.11's outputs (no code read): its reflected light comes from half the plain sum of the sky patch values, the direct part G^S counted as direct.",
            noteAr: "مستنتج من مخرجات Ladybug 0.2.11 (دون قراءة شيفرته): يأتي ضوؤه المنعكس من نصف المجموع البسيط لقيم رقع السماء، ويُعدّ الجزء G^S مباشراً.",
          },
        ],
      },
    ],
  },
  // ===================================================================== pv (src/solar/pvmodel.ts, pvgrid.ts, pvrun.ts, pvtilt.ts)
  pv: {
    groups: [
      {
        en: "Irradiance on the panel (per cell and hour)", ar: "الإشعاع على اللوح (لكل خلية ولكل ساعة)",
        eqs: [
          {
            en: "Plane-of-array and effective irradiance", ar: "الإشعاع على مستوى اللوح والإشعاع الفعّال",
            tex: r`\begin{aligned} G &= b\,V_s \max(\cos\theta_s, 0) + \sum_{j} V_j \cos\theta_j\, E_j + L_g \sum_{k} V_k \cos\theta_k\, \omega_k \\ G_e &= b\,V_s \max(\cos\theta_s, 0)\,K_{\theta_s} + \sum_{j} V_j \cos\theta_j\, K_{\theta_j}\, E_j + L_g \sum_{k} V_k \cos\theta_k\, K_{\theta_k}\, \omega_k \end{aligned}`,
            where: [
              s(r`b`, "direct normal irradiance of the hour (climate file)", "الإشعاع المباشر العمودي للساعة (الملف المناخي)", "W/m²"),
              s(r`V_s, V_j, V_k`, "1 if the ray from the panel face to the sun, to sky patch j or to ground patch k is open, else 0", "[[1]] إذا كان الشعاع من وجه اللوح إلى الشمس أو إلى رقعة السماء j أو إلى رقعة الأرض k مفتوحاً، وإلا [[0]]", "–"),
              s(r`\theta_s, \theta_j, \theta_k`, "angles between the panel normal and the sun, patch j, patch k", "الزوايا بين عمودي اللوح والشمس والرقعة j والرقعة k", "°"),
              s(r`E_j`, "diffuse sky of the hour on a surface facing patch j (Perez all-weather sky, Radiation section)", "السماء المنتشرة للساعة على سطح يواجه الرقعة j (سماء بيريز لكل الأحوال، قسم الإشعاع)", "W/m²"),
              s(r`L_g, \omega_k`, "uniform ground radiance, L_g = ρ·(DHI + DNI·sin h)/π, and solid angle of ground patch k (ρ = 0.2 unless changed). The global horizontal irradiance here is the closure of the file's direct and diffuse values at the sun's altitude h, not the file's own GHI column. Rack cells use the roof's reflectance for ρ and see every ground patch in front of the panel", "إشعاعية الأرض المنتظمة [[L_g = ρ·(DHI + DNI·sin h)/π]] والزاوية المجسمة لرقعة الأرض k (انعكاسية الأرض [[ρ = 0.2]] ما لم تُغيَّر). والإشعاع الأفقي الكلي هنا هو إغلاق قيمتَي الملف المباشرة والمنتشرة عند ارتفاع الشمس h، لا عمود GHI في الملف نفسه. وتستعمل خلايا الحوامل انعكاسية السقف لـ ρ وترى كل رقع الأرض أمام اللوح", "W/m²/sr, sr"),
              s(r`K_\theta`, "incidence-angle modifier of the glass (next equations); 1 for an unglazed collector", "معامل زاوية السقوط للزجاج (المعادلات التالية)؛ يساوي [[1]] للمجمّع غير المزجّج", "–"),
              s(r`G, G_e`, "global irradiance before reflection at the cover, and effective irradiance reaching the cells", "الإشعاع الكلي قبل الانعكاس على الغطاء، والإشعاع الفعّال الواصل إلى الخلايا", "W/m²"),
            ],
            noteEn: "The sun is at hh:30 of each hour (NOAA), the panel face is the face that sees more sky, and a ray starts 0.1 m off the surface.",
            noteAr: "الشمس عند [[hh:30]] من كل ساعة (NOAA)، ووجه اللوح هو الوجه الذي يرى سماءً أكثر، ويبدأ الشعاع على بعد [[0.1 م]] من السطح.",
          },
        ],
      },
      {
        en: "Reflection at the module glass", ar: "الانعكاس على زجاج اللوح",
        eqs: [
          {
            en: "Refraction and Fresnel reflectance", ar: "الانكسار وانعكاسية فريزنل",
            tex: r`\begin{aligned} \sin\theta_2 &= \frac{\sin\theta_1}{n_2}, \qquad \sin\theta_3 = \frac{n_2}{n_3}\sin\theta_2 \\ r^{s}_{ij} &= \left(\frac{n_i\cos\theta_i - n_j\cos\theta_j}{n_i\cos\theta_i + n_j\cos\theta_j}\right)^{2}, \qquad r^{p}_{ij} = \left(\frac{n_i\cos\theta_j - n_j\cos\theta_i}{n_i\cos\theta_j + n_j\cos\theta_i}\right)^{2} \\ r^{0}_{ij} &= \left(\frac{n_i - n_j}{n_i + n_j}\right)^{2} \end{aligned}`,
            where: [
              s(r`n_1, n_2, n_3`, "refractive index of air (1), of the anti-reflective coating (1.29; the glass index when there is no coating), of the glass (1.526)", "معامل انكسار الهواء ([[1]])، والطلاء المانع للانعكاس ([[1.29]]؛ ويساوي معامل الزجاج إذا لا طلاء)، والزجاج ([[1.526]])", "–"),
              s(r`\theta_1, \theta_2, \theta_3`, "ray angle from the normal in air, in the coating, in the glass", "زاوية الشعاع عن العمودي في الهواء وفي الطلاء وفي الزجاج", "°"),
              s(r`r^{s}_{ij}, r^{p}_{ij}`, "reflectance of interface i to j for the two polarisations; r⁰ at normal incidence", "انعكاسية السطح الفاصل i إلى j للاستقطابين؛ و[[r⁰]] عند السقوط العمودي", "–"),
            ],
          },
          {
            en: "Transmittance and incidence-angle modifier", ar: "النفاذية ومعامل زاوية السقوط",
            tex: r`\begin{aligned} \tau_x &= \frac{(1 - r^{x}_{12})(1 - r^{x}_{23})}{1 - r^{x}_{12}\, r^{x}_{23}}\; e^{-K L/\cos\theta_3}, \qquad x \in \{s, p\} \\ \tau_0 &= \frac{(1 - r^{0}_{12})(1 - r^{0}_{23})}{1 - r^{0}_{12}\, r^{0}_{23}}\; e^{-K L}, \qquad K_\theta = \frac{(\tau_s + \tau_p)/2}{\tau_0} \end{aligned}`,
            where: [
              s(r`K, L`, "extinction coefficient and thickness of the glass (4 per metre, 2 mm)", "معامل الخمود وسماكة الزجاج ([[4]] لكل متر، [[2 ملم]])", "1/m, m"),
              s(r`K_\theta`, "incidence-angle modifier: transmittance at θ₁ relative to normal incidence; 0 when cos θ₁ ≤ 0", "معامل زاوية السقوط: النفاذية عند θ₁ نسبةً إلى السقوط العمودي؛ ويساوي [[0]] إذا [[cos θ₁ ≤ 0]]", "–"),
            ],
            noteEn: "The physical model of De Soto, Klein and Beckman (2006) with an anti-reflective layer; it is applied to every sun, sky and ground direction with its own angle. Collectors use plain glass (no coating); an unglazed collector has no cover.",
            noteAr: "النموذج الفيزيائي لـ De Soto وKlein وBeckman (2006) مع طبقة مانعة للانعكاس؛ ويُطبَّق على كل اتجاه للشمس والسماء والأرض بزاويته الخاصة. تستعمل المجمّعات زجاجاً عادياً بلا طلاء، ولا غطاء للمجمّع غير المزجّج.",
          },
        ],
      },
      {
        en: "Cell temperature and DC power", ar: "حرارة الخلية وقدرة التيار المستمر",
        eqs: [
          {
            en: "Cell temperature (SAM NOCT model)", ar: "حرارة الخلية (نموذج NOCT في SAM)",
            tex: r`T_c = T_a + k\,G, \qquad k = \frac{T_N - 20}{800}\left(1 - \frac{\eta}{0.9}\right)\frac{9.5}{5.7 + 3.8\, f\, v}, \qquad f = \begin{cases} 0.51 & z \le 5 \\ 0.61 & z > 5 \end{cases}`,
            where: [
              s(r`T_a, v`, "air temperature and 10 m wind speed of the hour (climate file)", "حرارة الهواء وسرعة الرياح على ارتفاع [[10 م]] للساعة (الملف المناخي)", "°C, m/s"),
              s(r`T_N`, "nominal operating cell temperature, chosen cell by cell: 49 flush on the roof, 45 on open racks", "حرارة الخلية التشغيلية الاسمية، تُختار لكل خلية: [[49]] للألواح الملاصقة للسقف، و[[45]] للحوامل المفتوحة", "°C"),
              s(r`\eta`, "module efficiency at standard conditions", "كفاءة اللوح في الظروف القياسية", "–"),
              s(r`z`, "height of the cell above the lowest point of the model (wind factor f is that of two storeys or higher above 5 m; SAM: one storey or lower 0.51, two or higher 0.61)", "ارتفاع الخلية فوق أخفض نقطة في النموذج (يرتفع معامل الرياح f إلى قيمة طابقين فأكثر فوق [[5 م]]؛ في SAM: طابق أو أقل [[0.51]]، وطابقان أو أكثر [[0.61]])", "m"),
            ],
          },
          {
            en: "DC power (PVWatts)", ar: "قدرة التيار المستمر (PVWatts)",
            tex: r`\frac{P_{dc}}{P_0} = \max\!\left(0,\; \frac{G_e}{1000}\,\big[1 + \gamma\,(T_c - 25)\big]\right)`,
            where: [
              s(r`P_0`, "array rating at standard conditions (area × coverage × η × 1 kW/m²)", "قدرة المصفوفة في الظروف القياسية (المساحة × التغطية × η × [[1 كيلوواط/م²]])", "kWp"),
              s(r`\gamma`, "power temperature coefficient: −0.0037 standard, −0.0035 premium, −0.0032 thin film (η 19, 21, 18 %)", "معامل حرارة القدرة: [[−0.0037]] قياسي، [[−0.0035]] ممتاز، [[−0.0032]] غشاء رقيق (η [[19]] و[[21]] و[[18 %]])", "1/°C"),
            ],
          },
        ],
      },
      {
        en: "System losses and inverter", ar: "فواقد المنظومة والعاكس",
        eqs: [
          {
            en: "Losses multiply", ar: "الفواقد تُضرب",
            tex: r`L = 1 - \prod_{i=1}^{10}\left(1 - \frac{L_i}{100}\right), \qquad P_{dc}^{\mathrm{sys}} = (1 - L)\sum_{c} P_{dc,c}`,
            where: [
              s(r`L_i`, "dust 3.1 / 8.2 / 13.6 % (cleaned daily / weekly / monthly; 2 % for PVWatts), shading 0 (traced by Noor), snow 0, mismatch 2, wiring 2, connections 0.5, light-induced degradation 1.5, nameplate 1, age 0, availability 3", "الغبار [[3.1]] / [[8.2]] / [[13.6 %]] (تنظيف يومي / أسبوعي / شهري؛ و[[2 %]] في PVWatts)، التظليل [[0]] (يتتبعه نور)، الثلج [[0]]، عدم التطابق [[2]]، الأسلاك [[2]]، التوصيلات [[0.5]]، التدهور بالضوء [[1.5]]، لوحة الاسم [[1]]، العمر [[0]]، الجاهزية [[3]]", "%"),
              s(r`L`, "total loss (14.1 % with the PVWatts list; 21.9 % with monthly cleaning and traced shading)", "الفقد الكلي ([[14.1 %]] بقائمة PVWatts؛ و[[21.9 %]] مع تنظيف شهري وتظليل متتبَّع)", "–"),
            ],
          },
          {
            en: "Dust: average over a cleaning cycle", ar: "الغبار: المتوسط على دورة تنظيف",
            tex: r`\begin{aligned} \bar{L}_1 &= \frac{d_1}{2}, \qquad \bar{L}_7 = \frac{1}{7}\left[\frac{d_1}{2} + 6\,\frac{d_1 + d_7}{2}\right] \\ \bar{L}_{30} &= \frac{1}{30}\left[\frac{d_1}{2} + 6\,\frac{d_1 + d_7}{2} + 23\,\frac{d_7 + d_{30}}{2}\right] \end{aligned}`,
            where: [
              s(r`d_1, d_7, d_{30}`, "measured efficiency loss after 1 day (6.24), 1 week (11.8) and 1 month (18.74) without cleaning, Baghdad (Saidan et al. 2016)", "فقد الكفاءة المقيس بعد يوم ([[6.24]]) وأسبوع ([[11.8]]) وشهر ([[18.74]]) دون تنظيف، بغداد (Saidan وآخرون 2016)", "%"),
              s(r`\bar{L}_n`, "mean loss with cleaning every n days: straight lines between the measured points, 0 just after cleaning", "متوسط الفقد مع التنظيف كل n يوماً: خطوط مستقيمة بين النقاط المقيسة، و[[0]] بعد التنظيف مباشرة", "%"),
            ],
          },
          {
            en: "Inverter (PVWatts part-load curve)", ar: "العاكس (منحنى الحمل الجزئي في PVWatts)",
            tex: r`\eta_{\mathrm{inv}} = \frac{\eta_{n}}{\eta_{r}}\left(-0.0162\,z - \frac{0.0059}{z} + 0.9858\right), \qquad z = \frac{P_{dc}}{P_{dc0}}, \qquad P_{ac} = \min\!\big(\eta_{n}\,P_{dc0},\; \eta_{\mathrm{inv}}\,P_{dc}\big)`,
            where: [
              s(r`\eta_n, \eta_r`, "nominal efficiency 0.96 and reference efficiency 0.9637", "الكفاءة الاسمية [[0.96]] والكفاءة المرجعية [[0.9637]]", "–"),
              s(r`P_{dc0}`, "inverter rating on the DC side, P_ac0/η_n, where the AC nameplate P_ac0 is the array kWp divided by the DC/AC ratio R (1.2); AC is clipped at P_ac0", "قدرة العاكس من جهة التيار المستمر [[P_ac0/η_n]]، حيث القدرة المتناوبة المقنَّنة [[P_ac0]] هي kWp للمصفوفة مقسوماً على نسبة DC/AC ([[1.2]])؛ ويُقصّ التيار المتناوب عند [[P_ac0]]", "kW"),
            ],
            noteEn: "P_ac is 0 when P_dc ≤ 0. It is applied to the whole system's hourly total, not cell by cell.",
            noteAr: "تساوي [[P_ac]] صفراً إذا [[P_dc ≤ 0]]. ويُطبَّق على مجموع المنظومة الساعي كله لا خلية بخلية.",
          },
        ],
      },
      {
        en: "Racks and the best tilt", ar: "الحوامل وأفضل ميل",
        eqs: [
          {
            en: "Rows that do not shade each other", ar: "صفوف لا يظلّل بعضها بعضاً",
            tex: r`\mathrm{GCR} = \min\!\left(1,\; \frac{1}{\cos\beta + \sin\beta/\tan\theta_p}\right), \qquad \tan\theta_p = \frac{\tan h}{\cos(\gamma_s - \gamma_r)}, \qquad h = 90^\circ - |\varphi| - 23.44^\circ \text{ at noon}`,
            where: [
              s(r`\beta`, "rack tilt", "ميل الحامل", "°"),
              s(r`h, \gamma_s`, "sun altitude and azimuth on the winter solstice at solar noon (GCR is 1 for β = 0 and 0.2 if h ≤ 1.15°). When the rack faces more than 60° away from the noon sun (east or west racks) the 9:00 or 15:00 solar hour is used instead, whichever has the sun nearer the front; a rack facing away from the sun all day uses θ_p = h", "ارتفاع الشمس وسمتها في الانقلاب الشتوي عند الظهر الشمسي (التغطية [[1]] إذا [[β = 0]]، و[[0.2]] إذا [[h ≤ 1.15°]]). وإذا انحرف الحامل أكثر من [[60°]] عن شمس الظهر (حوامل شرقية أو غربية) تُستعمل الساعة الشمسية [[9:00]] أو [[15:00]]، أيهما أقرب فيها الشمس إلى واجهة الحامل؛ وحامل يعطي ظهره للشمس طوال النهار يستعمل [[θ_p = h]]", "°"),
              s(r`\gamma_r`, "direction the rack faces (azimuth from north)", "اتجاه مواجهة الحامل (السمت من الشمال)", "°"),
              s(r`\mathrm{GCR}`, "panel area per m² of flat roof (also its share of the roof's kWp)", "مساحة الألواح لكل م² من السقف المسطح (وهي نصيبه من قدرة المنظومة)", "–"),
            ],
          },
          {
            en: "Row shading on racks (two-dimensional row geometry)", ar: "تظليل الصفوف على الحوامل (هندسة الصفوف ثنائية الأبعاد)",
            tex: r`\tan\theta_p = \frac{\sin h}{\cos h\,\cos(\gamma_s - \gamma_r)}, \qquad f_s = \mathrm{clamp}_{[0,1]}\!\left(1 - \frac{\sin\theta_p}{\mathrm{GCR}\,\sin(\theta_p + \beta)}\right), \qquad b \to b\,(1 - f_s)`,
            where: [
              s(r`\theta_p`, "profile angle: elevation of the sun (or of a sky patch) seen along the rows, for a sun in front of the rack (cos(γ_s − γ_r) > 0); no row shading when the sun is behind the rack", "زاوية المقطع: ارتفاع الشمس (أو رقعة سماء) مرئياً على امتداد الصفوف، لشمس أمام الحامل ([[cos(γ_s − γ_r) > 0]])؛ ولا تظليل بين الصفوف إذا كانت الشمس خلف الحامل", "°"),
              s(r`h, \gamma_s, \gamma_r`, "sun altitude, sun azimuth and the direction the rack faces", "ارتفاع الشمس وسمتها واتجاه مواجهة الحامل", "°"),
              s(r`f_s`, "share of the row in the shadow of the row in front (Appelbaum and Bany 1979); the same factor (1 − f_s) weights each sky patch in front of the rack, so the low sky is partly hidden (the masking angle of Passias and Källbäck 1984 is the patch direction for which f_s first becomes 0)", "نسبة الصف الواقعة في ظل الصف الذي أمامه (Appelbaum وBany 1979)؛ ويُوزَن بالعامل نفسه [[(1 − f_s)]] كل رقعة سماء أمام الحامل، فيُحجب جزء من السماء المنخفضة (وزاوية الحجب عند Passias وKällbäck 1984 هي اتجاه الرقعة الذي يصبح عنده [[f_s]] صفراً لأول مرة)", "–"),
            ],
            noteEn: "Linear model: rows of unlimited length, no electrical mismatch from partly shaded strings. Tested against pvlib's row model: the beam share lost is 1.3 % (Baghdad, 30°, GCR 0.61), the same as pvlib.shading.shaded_fraction1d.",
            noteAr: "نموذج خطي: صفوف غير محدودة الطول ودون فقد كهربائي من تظليل جزئي للسلاسل. اختُبر بنموذج الصفوف في pvlib: حصة الإشعاع المباشر المفقودة [[1.3 %]] (بغداد، [[30°]]، تغطية [[0.61]])، وهي نفسها في [[pvlib.shading.shaded_fraction1d]].",
          },
          {
            en: "Optimum tilt for the latitude (Jacobson and Jadhav 2018)", ar: "الميل الأمثل لخط العرض (Jacobson وJadhav 2018)",
            tex: r`\beta_{\mathrm{opt}} = 1.3793 + \varphi\,\big(1.2011 + \varphi\,(-0.014404 + 0.000080509\,\varphi)\big), \qquad \varphi = \min(|\varphi_{\text{site}}|, 65^\circ)`,
            where: [s(r`\varphi_{\text{site}}`, "site latitude (Baghdad 33.3° gives 28.4°)", "خط عرض الموقع (بغداد [[33.3°]] تعطي [[28.4°]])", "°")],
          },
          {
            en: "Usable cells", ar: "الخلايا الصالحة",
            tex: r`u_c = \big[\, S_c \ge 0.8\, S^{*} \,\big]`,
            where: [
              s(r`S_c`, "yearly yield of cell c per kWp (PV) or per m² (hot water), shading included", "الإنتاج السنوي للخلية c لكل kWp (كهرباء) أو لكل م² (ماء ساخن)، مع التظليل", "kWh"),
              s(r`S^{*}`, "best yield of an unshaded plane over tilts 0–90° (5° steps) and directions 0–350° (10° steps)", "أفضل إنتاج لمستوٍ غير مظلَّل على الميول [[0–90°]] (خطوة [[5°]]) والاتجاهات [[0–350°]] (خطوة [[10°]])", "kWh"),
            ],
            noteEn: "Only usable cells count in the system total (kWp, area, energy).",
            noteAr: "الخلايا الصالحة وحدها تُحتسب في مجموع المنظومة (القدرة والمساحة والطاقة).",
          },
        ],
      },
      {
        en: "Solar hot water", ar: "الماء الساخن بالطاقة الشمسية",
        eqs: [
          {
            en: "Collector efficiency curve", ar: "منحنى كفاءة المجمّع",
            tex: r`q = \max\!\big(0,\; \eta_0\,(1 - s)\, G_e - a_1\,\Delta T - a_2\,\Delta T^{2}\big), \qquad \Delta T = T_f - T_a`,
            where: [
              s(r`q`, "useful heat per m² of aperture in the hour (0 when G ≤ 0)", "الحرارة المفيدة لكل م² من فتحة المجمّع في الساعة ([[0]] إذا [[G ≤ 0]])", "W/m²"),
              s(r`\eta_0, a_1, a_2`, "glazed flat plate 0.78, 3.2, 0.015; evacuated tube 0.76, 1.2, 0.008; unglazed 0.90, 20, 0 (IEA SHC 2004)", "اللوح المسطح المزجّج [[0.78]] و[[3.2]] و[[0.015]]؛ الأنابيب المفرغة [[0.76]] و[[1.2]] و[[0.008]]؛ غير المزجّج [[0.90]] و[[20]] و[[0]] (IEA SHC 2004)", "–, W/m²/K, W/m²/K²"),
              s(r`s`, "dust loss of the cover's transmission (same presets as for PV: 3.1 / 8.2 / 13.6 %; Hegazy 2001 measured dust lowering the transmittance of collector covers). It acts on the optical term only: the heat-loss terms do not shrink with dust", "فقد الغبار في نفاذية الغطاء (القيم المسبقة نفسها للكهرباء: [[3.1]] / [[8.2]] / [[13.6 %]]؛ قاس Hegazy 2001 هبوط نفاذية أغطية المجمّعات بالغبار). ويؤثر في الحد البصري وحده: فلا تتناقص حدود الفقد الحراري مع الغبار", "–"),
              s(r`T_f`, "mean fluid temperature: 50 (glazed, evacuated) or 30 (unglazed), editable", "متوسط حرارة المائع: [[50]] (المزجّج والمفرغ) أو [[30]] (غير المزجّج)، قابل للتعديل", "°C"),
            ],
          },
        ],
      },
    ],
  },

  // ===================================================================== sky (src/urban/svf.ts)
  sky: {
    groups: [
      {
        en: "Sky directions", ar: "اتجاهات السماء",
        eqs: [
          {
            en: "Equal-solid-angle hemisphere", ar: "نصف كرة متساوي الزاوية المجسمة",
            tex: r`z_i = \frac{i + 0.5}{N}, \qquad \phi_i = i\,\pi\,(3 - \sqrt{5}), \qquad \mathbf{s}_i = \big(\sqrt{1 - z_i^{2}}\,\sin\phi_i,\; \sqrt{1 - z_i^{2}}\,\cos\phi_i,\; z_i\big), \qquad \Delta\Omega = \frac{2\pi}{N}`,
            where: [
              s(r`N`, "number of sky directions (2048; 1024 or 4096 in Advanced)", "عدد اتجاهات السماء ([[2048]]؛ و[[1024]] أو [[4096]] في متقدم)", "–"),
              s(r`\mathbf{s}_i`, "unit vector of direction i, z up (rotated by the north angle); i = 0, …, N − 1", "متجه الوحدة للاتجاه i، المحور z إلى الأعلى (يُدار بزاوية الشمال)؛ [[i = 0, …, N − 1]]", "–"),
              s(r`\Delta\Omega`, "solid angle each direction stands for: the same for all, because z is uniform in (0, 1)", "الزاوية المجسمة التي يمثلها كل اتجاه: واحدة للكل لأن [[z]] منتظم في [[(0, 1)]]", "sr"),
            ],
          },
        ],
      },
      {
        en: "Sky view factor and sky exposure", ar: "معامل رؤية السماء وانكشاف السماء",
        eqs: [
          {
            en: "Sky view factor of a cell", ar: "معامل رؤية السماء لخلية",
            tex: r`\mathrm{SVF} = \frac{1}{\pi}\int_{\text{sky}} \cos\theta\, d\omega \;\approx\; \frac{2}{N}\sum_{i=1}^{N} V_i \max(\mathbf{n}\cdot\mathbf{s}_i,\, 0)`,
            where: [
              s(r`V_i`, "1 if the ray from the cell in direction i reaches the sky, 0 if the model blocks it (ray starts 0.1 m off the surface)", "[[1]] إذا وصل الشعاع من الخلية في الاتجاه i إلى السماء، و[[0]] إذا حجبه النموذج (يبدأ الشعاع على بعد [[0.1 م]] من السطح)", "–"),
              s(r`\mathbf{n}`, "unit normal of the face used: the face that sees more sky for a surface cell, the upper side for a ground cell", "متجه العمود للوجه المستعمل: الوجه الذي يرى سماءً أكثر لخلية السطح، والجهة العلوية لخلية الأرض", "–"),
            ],
            noteEn: "An open horizontal cell gives 1 and an open vertical wall 0.5. Ground cells are lifted by the ground height (1.1 m by default) before the rays are cast.",
            noteAr: "تعطي الخلية الأفقية المفتوحة [[1]] والجدار الرأسي المفتوح [[0.5]]. وتُرفع خلايا الأرض بارتفاع الأرض ([[1.1 م]] افتراضياً) قبل إطلاق الأشعة.",
          },
          {
            en: "Sky exposure of a cell", ar: "انكشاف السماء لخلية",
            tex: r`E = \frac{1}{N}\sum_{i=1}^{N} V_i\,[\mathbf{n}\cdot\mathbf{s}_i > 0]`,
            where: [s(r`E`, "visible solid angle of the sky in front of the face, as a share of the hemisphere's 2π", "الزاوية المجسمة المرئية من السماء أمام الوجه كنسبة من [[2π]] نصف الكرة", "–")],
            noteEn: "No cosine weighting: for a canyon of H/W = 0.5 it is 0.50 where SVF is 0.71.",
            noteAr: "بلا وزن بجيب التمام: لشارع [[H/W = 0.5]] تساوي [[0.50]] بينما SVF [[0.71]].",
          },
        ],
      },
      {
        en: "Street canyon", ar: "الشارع",
        eqs: [
          {
            en: "Analytic canyon, at the traced height", ar: "الشارع التحليلي عند ارتفاع التتبّع",
            tex: r`\mathrm{SVF}_{\text{canyon}}(z) = \cos\!\Big(\arctan\frac{2\,(H - z)}{W}\Big), \qquad z = 1.1\ \text{m}`,
            where: [
              s(r`H, W`, "wall height and street width: means over the samples with a wall on both sides; H from the ground", "ارتفاع الجدار وعرض الشارع: متوسطان على العينات ذات الجدار على الجانبين؛ وH من الأرض", "m"),
              s(r`z`, "height of the point above the street floor: that of the traced samples", "ارتفاع النقطة فوق أرضية الشارع: ارتفاع العينات المتتبَّعة", "m"),
            ],
            noteEn: "On the centre line of an infinitely long canyon with walls of equal height the walls rise H − z above the point, W/2 away. Oke (1981) gives the floor value, z = 0: cos(atan(2H/W)). Noor shows it at the traced height so the two are compared at the same point; H/W stays measured from the ground.",
            noteAr: "على المحور الأوسط لشارع طويل بلا نهاية جداراه بالارتفاع نفسه يرتفع الجداران [[H − z]] فوق النقطة على بعد [[W/2]]. ويعطي Oke (1981) قيمة الأرضية [[z = 0]]: [[cos(atan(2H/W))]]. ويعرضها نور عند ارتفاع التتبّع لتُقارَن القيمتان عند النقطة نفسها؛ وتبقى H/W مقيسة من الأرض.",
          },
          {
            en: "Wall top found by the ray", ar: "أعلى الجدار من الشعاع",
            tex: r`H = z_0 + d\,\sin\gamma^{*} - z_{\text{ground}}`,
            where: [
              s(r`\gamma^{*}`, "highest elevation angle at which the ray still hits the facing obstruction (steps of 5°, then ten halvings)", "أعلى زاوية ارتفاع ما زال الشعاع عندها يصيب العائق المقابل (خطوات [[5°]] ثم عشرة تنصيفات)", "°"),
              s(r`d, z_0`, "distance of that hit and the sample height (ground + 1.1 m)", "مسافة تلك الإصابة وارتفاع العينة (الأرض + [[1.1 م]])", "m"),
            ],
          },
        ],
      },
    ],
  },

  // ===================================================================== groundTemp (src/urban/groundtemp.ts, groundcells.ts, groundrun.ts)
  groundTemp: {
    groups: [
      {
        en: "Sun and sky on the cell", ar: "الشمس والسماء على الخلية",
        eqs: [
          {
            en: "Shortwave reaching the cell in hour h", ar: "الإشعاع القصير الموجة الواصل إلى الخلية في الساعة h",
            tex: r`G_h = \sum_{p=1}^{145} V_p\,\tau_p\,D_{h,p}\,\max(\mathbf{n}\cdot\mathbf{s}_p,0) \;+\; V_{\odot}\,\tau_{\odot}\,I_{\mathrm{dn},h}\,\max(\mathbf{n}\cdot\mathbf{s}_{\odot},0)`,
            where: [
              s(r`D_{h,p}`, "diffuse irradiance of Tregenza patch p in hour h, normal to the patch (Perez sky)", "الإشعاع المنتشر لرقعة Tregenza رقم p في الساعة h، عمودياً على الرقعة (سماء Perez)", "W/m²"),
              s(r`I_{\mathrm{dn},h}`, "direct normal irradiance of the hour", "الإشعاع المباشر العمودي للساعة", "W/m²"),
              s(r`V_p,\,V_{\odot}`, "1 if the ray from the cell (0.1 m above it) reaches the patch centre or the sun, 0 if the model blocks it", "[[1]] إذا وصل الشعاع من الخلية (على [[0.1 م]] فوقها) إلى مركز الرقعة أو الشمس، و[[0]] إذا حجبه النموذج", "–"),
              s(r`\tau_p,\,\tau_{\odot}`, "product of the transmittances of the tree crowns on the ray (leafless value in leaf-off months; 1 with no tree)", "حاصل ضرب نفاذيات تيجان الأشجار على الشعاع (قيمة التاج العاري في أشهر التساقط؛ [[1]] بلا أشجار)", "–"),
            ],
          },
          {
            en: "Sky view of the cell", ar: "رؤية السماء للخلية",
            tex: r`F_{\mathrm{sky}} = \frac{\sum_p V_p\,\tau_p\,\max(\mathbf{n}\cdot\mathbf{s}_p,0)\,\Omega_p}{\sum_p \max(s_{p,z},0)\,\Omega_p}`,
            where: [s(r`\Omega_p`, "solid angle of patch p", "الزاوية المجسمة للرقعة p", "sr")],
            noteEn: "τ of the day shown is used for the whole run.", noteAr: "تُستعمل τ اليوم المعروض للتشغيل كله.",
          },
        ],
      },
      {
        en: "Surface energy balance", ar: "موازنة الطاقة عند السطح",
        eqs: [
          {
            en: "Net heat into the surface", ar: "صافي الحرارة الداخلة إلى السطح",
            tex: r`q(T_s) = \alpha G + \varepsilon\left[F_{\mathrm{sky}} L_{\mathrm{sky}} + (1-F_{\mathrm{sky}})\,\sigma T_a^{4}\right] - \varepsilon\sigma T_s^{4} - h_c\,(T_s - T_a) - \lambda E`,
            where: [
              s(r`\alpha,\,\varepsilon`, "solar absorptance and thermal emissivity of the surface material", "الامتصاصية الشمسية والانبعاثية الحرارية لمادة السطح", "–"),
              s(r`L_{\mathrm{sky}}`, "horizontal infrared radiation from the sky (climate file)", "الإشعاع تحت الأحمر الأفقي من السماء (ملف المناخ)", "W/m²"),
              s(r`T_a,\,T_s`, "air and surface temperature (K in the σT⁴ terms); T_a interpolated linearly inside the hour", "حرارة الهواء والسطح (بالكلفن في حدود σT⁴)؛ وT_a مستكمَلة خطّياً داخل الساعة", "°C"),
              s(r`\sigma`, "Stefan-Boltzmann constant, 5.670374419 × 10⁻⁸", "ثابت ستيفان-بولتزمان [[5.670374419 × 10⁻⁸]]", "W/m²K⁴"),
            ],
          },
          {
            en: "Convection (DOE-2, as EnergyPlus)", ar: "الحمل الحراري (DOE-2، كما في EnergyPlus)",
            tex: r`h_n = \begin{cases} \dfrac{9.482\,|\Delta T|^{1/3}}{7.238 - 1} & T_s > T_a \\[1ex] \dfrac{1.810\,|\Delta T|^{1/3}}{1.382 + 1} & T_s < T_a \end{cases} \qquad h_c = h_n + R_f\left(\sqrt{h_n^{2} + \left(3.26\,V^{0.89}\right)^{2}} - h_n\right)`,
            where: [
              s(r`\Delta T`, "air minus surface temperature", "حرارة الهواء ناقص حرارة السطح", "K"),
              s(r`R_f`, "roughness multiplier of the material: 2.17, 1.67, 1.52, 1.13, 1.11 or 1.00 (very rough to very smooth)", "معامل خشونة المادة: [[2.17]] أو [[1.67]] أو [[1.52]] أو [[1.13]] أو [[1.11]] أو [[1.00]] (من الخشن جداً إلى الأملس جداً)", "–"),
            ],
          },
          {
            en: "Wind at 1.1 m", ar: "الرياح على ارتفاع 1.1 م",
            tex: r`V = V_{10}\left(\frac{270}{10}\right)^{0.14}\left(\frac{1.1}{\delta}\right)^{\alpha_t}`,
            where: [
              s(r`V_{10}`, "wind speed of the climate file (10 m, open country)", "سرعة الرياح في ملف المناخ (على [[10 م]]، أرض مفتوحة)", "m/s"),
              s(r`\alpha_t,\,\delta`, "terrain exponent and boundary-layer thickness: 0.14, 270 m open; 0.22, 370 m suburbs; 0.33, 460 m city centre", "أس التضاريس وسُمك الطبقة الحدية: [[0.14]] و[[270 م]] مفتوحة؛ [[0.22]] و[[370 م]] ضواحٍ؛ [[0.33]] و[[460 م]] مركز مدينة", "–, m"),
            ],
          },
          {
            en: "Evaporation (grass and water)", ar: "التبخر (العشب والماء)",
            tex: r`\lambda E = \frac{\rho_a c_p\,\big(e_s(T_s) - e_a\big)}{\gamma\,(r_a + r_s)}, \quad r_a = \frac{\rho_a c_p}{h_c}, \quad e_s(T) = 610.8\,\exp\!\frac{17.27\,T}{T + 237.3}, \quad \gamma = \frac{c_p\,p}{0.622 \cdot 2.45\times10^{6}}`,
            where: [
              s(r`\rho_a`, "air density p / (287.05 T_a)", "كثافة الهواء [[p / (287.05 T_a)]]", "kg/m³"),
              s(r`c_p`, "specific heat of air, 1005", "الحرارة النوعية للهواء [[1005]]", "J/kg·K"),
              s(r`e_a`, "vapour pressure of the air, e_s(T_a) × RH / 100", "ضغط بخار الهواء [[e_s(T_a) × RH / 100]]", "Pa"),
              s(r`r_s`, "surface resistance: grass 50 by day, 200 at night; water 0; dry surfaces have no evaporation", "مقاومة السطح: العشب [[50]] نهاراً و[[200]] ليلاً؛ الماء [[0]]؛ والأسطح الجافة بلا تبخر", "s/m"),
            ],
          },
        ],
      },
      {
        en: "Heat flow in the ground", ar: "انتقال الحرارة في الأرض",
        eqs: [
          {
            en: "Implicit finite volumes", ar: "الحجوم المحددة الضمنية",
            tex: r`\frac{C_i}{\Delta t}\left(T_i^{\,k+1} - T_i^{\,k}\right) = K_{i-1}\left(T_{i-1}^{\,k+1} - T_i^{\,k+1}\right) + K_{i}\left(T_{i+1}^{\,k+1} - T_i^{\,k+1}\right) + [i = 0]\left(q(T^{*}) + q'(T^{*})\,(T_0^{\,k+1} - T^{*})\right)`,
            where: [
              s(r`C_i`, "heat capacity of node i: half of ρ c Δz of each interval beside it", "السعة الحرارية للعقدة i: نصف [[ρ c Δz]] لكل فترة مجاورة لها", "J/m²K"),
              s(r`K_i`, "conductance k / Δz of the interval between nodes i and i + 1 (k = 1000 inside water: well mixed)", "الموصلية [[k / Δz]] للفترة بين العقدتين i وi + 1 ([[k = 1000]] داخل الماء: تام الخلط)", "W/m²K"),
              s(r`\Delta t`, "time step, 300", "الخطوة الزمنية [[300]]", "s"),
              s(r`T^{*}`, "the surface temperature the flux is linearised about: the old value, then the first pass's result (two passes per step)", "حرارة السطح التي يُخطَّط التدفق حولها: القيمة السابقة ثم ناتج التمريرة الأولى (تمريرتان في كل خطوة)", "°C"),
            ],
            noteEn: "Node 0 is the surface; the last node, 2 m down, is held at the annual mean air temperature. Spacing 4 mm at the surface and at each change of material, ×1.25 per node; solved with the tridiagonal (Thomas) algorithm. The value shown for an hour is the mean of its 12 steps.",
            noteAr: "العقدة 0 هي السطح؛ والعقدة الأخيرة على عمق 2 م تُثبَّت عند المتوسط السنوي لحرارة الهواء. التباعد 4 مم عند السطح وعند كل تغيّر في المادة، ويزداد ×1.25 لكل عقدة؛ ويُحلّ بخوارزمية المصفوفة ثلاثية الأقطار (توماس). والقيمة المعروضة لساعة هي متوسط خطواتها الاثنتي عشرة.",
          },
        ],
      },
    ],
  },
  // ===================================================================== outdoorComfort (src/urban/mrt.ts, mrtrun.ts, comfortrun.ts, src/climate/utci.ts)
  outdoorComfort: {
    groups: [
      {
        en: "Weights of the six planes", ar: "أوزان المستويات الستة",
        eqs: [
          {
            en: "Weight of a direction on a plane", ar: "وزن الاتجاه على مستوى",
            tex: r`w_{d,i} = \frac{\pi\,c_{d,i}\,\Omega_d}{\sum_{e=1}^{290} c_{e,i}\,\Omega_e}, \qquad c_{d,i} = \max(\mathbf{s}_d\cdot\mathbf{n}_i,\,0), \qquad \sum_{d=1}^{290} w_{d,i} = \pi`,
            where: [
              s(r`\mathbf{s}_d,\,\Omega_d`, "unit vector and solid angle of direction d: the 145 Tregenza patch centres and their mirror images below the horizon", "متجه الوحدة والزاوية المجسمة للاتجاه d: مراكز رقع Tregenza الـ[[145]] وصورها المعكوسة تحت الأفق", "–, sr"),
              s(r`\mathbf{n}_i`, "normal of plane i of the person: east, west, north, south (true directions, whatever the model's north angle), up, down", "عمود المستوى i للشخص: الشرق والغرب والشمال والجنوب (الاتجاهات الحقيقية، مهما كانت زاوية الشمال في النموذج)، وأعلى وأسفل", "–"),
            ],
            noteEn: "Each plane's weights are scaled to sum to exactly π, so a uniform radiance L gives πL on every plane. Without the scaling the 290 directions sum to between 0.991 π and 1.005 π.",
            noteAr: "تُقاس أوزان كل مستوى ليساوي مجموعها π تماماً، فتعطي إشعاعية منتظمة L القيمة πL على كل مستوى. وبلا القياس يقع مجموع الاتجاهات الـ[[290]] بين [[0.991 π]] و[[1.005 π]].",
          },
        ],
      },
      {
        en: "What each direction sends to the person", ar: "ما يرسله كل اتجاه إلى الشخص",
        eqs: [
          {
            en: "Longwave radiance of a direction (before trees)", ar: "الإشعاعية الطويلة الموجة للاتجاه (قبل الأشجار)",
            tex: r`\ell_{d,h} = \begin{cases} L_{\mathrm{sky},h}\,/\,\pi & d \in \mathcal{S} \\[1ex] \big[\varepsilon_c\,\sigma T_{c,h}^{4} + (1-\varepsilon_c)\,\big(k_c\,L_{\mathrm{sky},h} + (1-k_c)\,\sigma T_{a,h}^{4}\big)\big]\,/\,\pi & d \in \mathcal{C} \\[1ex] \sigma T_{a,h}^{4}\,/\,\pi & d \in \mathcal{A} \end{cases}`,
            where: [
              s(r`\mathcal{S},\,\mathcal{C},\,\mathcal{A}`, "directions that see the sky; that hit a surface cell or open ground (the closest hit, matched to the nearest cell within 1.5 cells that faces the ray, lies on the plane of the hit (2 cm + 1 % of a cell; then half a cell for curved faces) and sees the hit point; else the open-ground reference if the hit is the ground plane); that hit a surface with no cell near", "الاتجاهات التي ترى السماء؛ والتي تصيب خلية سطح أو أرضاً مكشوفة (أقرب إصابة، مطابَقة لأقرب خلية ضمن [[1.5]] خلية تواجه الشعاع وتقع على مستوى الإصابة ([[2 سم]] + [[1 %]] من الخلية، ثم نصف خلية للسطوح المنحنية) وترى نقطة الإصابة؛ وإلا المرجع المكشوف إن كانت الإصابة مستوى الأرض)؛ والتي تصيب سطحاً لا خلية قربه", "–"),
              s(r`k_c`, "share of the cell's hemisphere that receives the sky's infrared: its sky view times √((1 + cos tilt)/2), as in its surface model (1 for open ground); the rest arrives at air temperature", "حصة نصف كرة الخلية التي تستقبل تحت الأحمر من السماء: رؤيتها للسماء مضروبة في [[√((1 + cos الميل)/2)]]، كما في نموذج سطحها ([[1]] للأرض المكشوفة)؛ والباقي يصل بحرارة الهواء", "–"),
              s(r`L_{\mathrm{sky},h}`, "horizontal infrared radiation from the sky in hour h (climate file)", "الإشعاع تحت الأحمر الأفقي من السماء في الساعة h (ملف المناخ)", "W/m²"),
              s(r`\varepsilon_c,\,T_{c,h}`, "emissivity and hour-mean surface temperature of the matched cell (or of the open ground)", "انبعاثية الخلية المطابَقة وحرارة سطحها المتوسطة للساعة (أو الأرض المكشوفة)", "–, K"),
              s(r`T_{a,h}`, "mean air temperature of hour h: the average of the file's values at its start and end", "متوسط حرارة الهواء في الساعة h: متوسط قيمتي الملف في بدايتها ونهايتها", "K"),
              s(r`\sigma`, "Stefan-Boltzmann constant, 5.670374419 × 10⁻⁸", "ثابت ستيفان-بولتزمان [[5.670374419 × 10⁻⁸]]", "W/m²K⁴"),
            ],
          },
          {
            en: "Sunlight reflected by a surface (one bounce, Lambertian)", ar: "ضوء الشمس المنعكس عن سطح (ارتداد واحد، لامبرتي)",
            tex: r`r_{d,h} = [\,d \in \mathcal{C}\,]\;\rho_c\,\frac{E_{c,h}}{\pi}`,
            where: [
              s(r`\rho_c`, "solar reflectance of the matched cell: 1 − α (α its solar absorptance); for glass its outside solar reflectance ρ_sol (0.08 when the library has none)", "الانعكاسية الشمسية للخلية المطابَقة: [[1 − α]] (α امتصاصيتها الشمسية)؛ وللزجاج انعكاسيته الشمسية الخارجية ρ_sol ([[0.08]] إن لم تكن في المكتبة)", "–"),
              s(r`E_{c,h}`, "shortwave that reached the cell in hour h: sun, sky and ground-reflected light, trees applied (the cell's own run)", "الإشعاع القصير الذي بلغ الخلية في الساعة h: الشمس والسماء والضوء المنعكس من الأرض، مع الأشجار (تشغيل الخلية نفسها)", "W/m²"),
            ],
            noteEn: "Open-sky and air directions reflect nothing. The sunlight a glass cell transmits goes into the room and is not returned.",
            noteAr: "اتجاهات السماء المفتوحة والهواء لا تعكس شيئاً. وضوء الشمس الذي ينفذه الزجاج يدخل الغرفة ولا يعود.",
          },
          {
            en: "Tree crowns on the ray", ar: "تيجان الأشجار على الشعاع",
            tex: r`\tau_{d,h} = \prod_{j \in J_d} \tau_{j,h}, \qquad \ell'_{d,h} = \tau_{d,h}\,\ell_{d,h} + (1-\tau_{d,h})\,\frac{\sigma T_{a,h}^{4}}{\pi}, \qquad r'_{d,h} = \tau_{d,h}\,r_{d,h}`,
            where: [
              s(r`J_d`, "crowns the ray crosses between the person and the hit (the whole ray for the sky)", "التيجان التي يعبرها الشعاع بين الشخص والإصابة (الشعاع كله للسماء)", "–"),
              s(r`\tau_{j,h}`, "transmittance of crown j (leafless value in leaf-off months); τ is 0 if a trunk is on the ray", "نفاذية التاج j (قيمة التاج العاري في أشهر التساقط)؛ وτ تساوي [[0]] إن كان جذع على الشعاع", "–"),
            ],
            noteEn: "A crown radiates at air temperature over the share 1 − τ and reflects no sunlight. The sky's diffuse shortwave below is multiplied by τ in the same way.",
            noteAr: "يشعّ التاج بحرارة الهواء في الحصة [[1 − τ]] ولا يعكس ضوء الشمس. ويُضرب الإشعاع القصير المنتشر للسماء أدناه في τ بالطريقة نفسها.",
          },
        ],
      },
      {
        en: "Planes and mean radiant temperature", ar: "المستويات ومتوسط درجة الحرارة المشعّة",
        eqs: [
          {
            en: "Irradiance on the six planes in hour h", ar: "الإشعاع على المستويات الستة في الساعة h",
            tex: r`K_{i,h} = \sum_{d \in \mathcal{S}} \tau_{d,h}\,D_{h,d}\,c_{d,i} \;+\; \sum_{d=1}^{290} r'_{d,h}\,w_{d,i} \;+\; [\,i = \mathrm{up}\,]\,B_h\,\sin\gamma_h, \qquad L_{i,h} = \sum_{d=1}^{290} w_{d,i}\,\ell'_{d,h}`,
            where: [
              s(r`D_{h,d}`, "diffuse irradiance of sky patch d in hour h, on a surface facing it (Perez sky, as for the ground cells)", "الإشعاع المنتشر لرقعة السماء d في الساعة h، على سطح يواجهها (سماء Perez، كما لخلايا الأرض)", "W/m²"),
              s(r`K_{i,h},\,L_{i,h}`, "shortwave and longwave irradiance on plane i", "الإشعاع القصير والطويل على المستوى i", "W/m²"),
            ],
          },
          {
            en: "Direct sun", ar: "الشمس المباشرة",
            tex: r`B_h = V_{\odot,h}\,\tau_{\odot,h}\,I_{\mathrm{dn},h}`,
            where: [
              s(r`I_{\mathrm{dn},h},\,\gamma_h`, "direct normal irradiance of the hour and the sun's altitude (hours with the sun up only)", "الإشعاع المباشر العمودي للساعة وارتفاع الشمس (في ساعات وجود الشمس فوق الأفق فقط)", "W/m², °"),
              s(r`V_{\odot,h}`, "1 if no triangle of the model is on the ray from the person to the sun, 0 if one is", "[[1]] إن لم يكن على الشعاع من الشخص إلى الشمس أي مثلث من النموذج، و[[0]] إن وُجد", "–"),
              s(r`\tau_{\odot,h}`, "product of the transmittances of the crowns on that ray (1 with no tree)", "حاصل ضرب نفاذيات التيجان على ذلك الشعاع ([[1]] بلا أشجار)", "–"),
            ],
          },
          {
            en: "Mean radiant temperature (six directions)", ar: "متوسط درجة الحرارة المشعّة (ستة اتجاهات)",
            tex: r`S_h = \alpha_k \Big(f_{\mathrm{cyl}}\,B_h\cos\gamma_h + \sum_{i=1}^{6} F_i\,K_{i,h}\Big) + \varepsilon_p \sum_{i=1}^{6} F_i\,L_{i,h}, \qquad T_{\mathrm{mrt},h} = \left(\frac{S_h}{\varepsilon_p\,\sigma}\right)^{1/4} - 273.15`,
            where: [
              s(r`F_i`, "plane weights of the person: 0.22 for each of the four sides, 0.06 up and 0.06 down (they add to 1)", "أوزان مستويات الشخص: [[0.22]] لكل جانب من الجوانب الأربعة، و[[0.06]] لأعلى و[[0.06]] لأسفل (مجموعها [[1]])", "–"),
              s(r`f_{\mathrm{cyl}}`, "projected-area factor of a standing person taken as a vertical cylinder, 0.28 (SOLWEIG): the direct beam does not depend on the sun's azimuth", "عامل المساحة المسقطة لشخص واقف يُعامَل أسطوانةً رأسية، [[0.28]] (SOLWEIG): فلا تعتمد الحزمة المباشرة على سمت الشمس", "–"),
              s(r`\alpha_k,\,\varepsilon_p`, "shortwave absorptance 0.70 and longwave emissivity 0.97 of the person (ISO 7726; current SOLWEIG)", "امتصاصية الشخص للموجة القصيرة [[0.70]] وانبعاثيته للموجة الطويلة [[0.97]] (ISO 7726؛ SOLWEIG الحالي)", "–"),
              s(r`T_{\mathrm{mrt},h}`, "mean radiant temperature of the standing person (body centre 1.1 m above the ground cell)", "متوسط درجة الحرارة المشعّة للشخص الواقف (مركز الجسم على [[1.1 م]] فوق خلية الأرض)", "°C"),
            ],
            noteEn: "In a uniform enclosure at T (no shortwave) this gives exactly T.",
            noteAr: "في حيّز منتظم عند حرارة T (بلا موجة قصيرة) تعطي هذه المعادلة T تماماً.",
          },
        ],
      },
      {
        en: "UTCI", ar: "UTCI",
        eqs: [
          {
            en: "Vapour pressure", ar: "ضغط البخار",
            tex: r`P_a = \frac{\mathrm{RH}}{100}\cdot\frac{e^{\,g(T)}}{1000}, \qquad g(T) = 2.7150305\,\ln T - \frac{2836.5744}{T^{2}} - \frac{6028.076559}{T} + 19.54263612 - 0.02737830188\,T + 1.6261698\times10^{-5}\,T^{2} + 7.0229056\times10^{-10}\,T^{3} - 1.8680009\times10^{-13}\,T^{4}`,
            where: [
              s(r`T`, "air temperature in K, T_a + 273.15", "حرارة الهواء بالكلفن، [[T_a + 273.15]]", "K"),
              s(r`\mathrm{RH}`, "relative humidity of the hour: the mean of the file's values at its start and end, like the air temperature", "الرطوبة النسبية للساعة: متوسط قيمتي الملف في بدايتها ونهايتها، مثل حرارة الهواء", "%"),
              s(r`P_a`, "vapour pressure (the formula UTCI was fitted with, not the one of the comfort chart)", "ضغط البخار (الصيغة التي ضُبط بها UTCI، لا صيغة مخطط الراحة)", "kPa"),
            ],
          },
          {
            en: "UTCI: the operational polynomial", ar: "UTCI: متعددة الحدود التشغيلية",
            tex: r`\mathrm{UTCI} = T_a + f(T_a,\,v,\,D,\,P_a) = T_a + \sum_{j=1}^{210} a_j\,T_a^{\,p_j}\,v^{\,q_j}\,D^{\,r_j}\,P_a^{\,u_j}, \qquad D = T_{\mathrm{mrt}} - T_a, \quad v = \max(v_{10},\,0.5)`,
            where: [
              s(r`a_j;\ p_j,\,q_j,\,r_j,\,u_j`, "coefficient and the powers of T_a, v, D and P_a of term j (the table of Bröde et al. 2012 in src/climate/utci.ts, checked against pythermalcomfort)", "معامل الحد j وأسس [[T_a]] و[[v]] و[[D]] و[[P_a]] فيه (جدول Bröde وآخرين 2012 في [[src/climate/utci.ts]]، مفحوص مقابل pythermalcomfort)", "–"),
              s(r`T_a,\,v_{10}`, "hour-mean air temperature and 10 m wind of the climate file (the same for every person); wind under 0.5 m/s is evaluated at 0.5", "حرارة الهواء ورياح [[10 م]] في ملف المناخ (نفسها لكل شخص)؛ والرياح الأقل من [[0.5 م/ث]] تُقيَّم عند [[0.5]]", "°C, m/s"),
            ],
            noteEn: "Valid for T_a −50 to 50 °C, D −30 to 70 K, v₁₀ 0.5 to 17 m/s, RH 0 to 100 %, P_a up to 5 kPa; a calm hour is evaluated at 0.5 m/s and counted; an hour with T_a above 50 °C is evaluated at T_a = 50 °C with its own P_a (always 40.6 °C or more: very strong heat stress or worse, the real value higher); any other value outside is left blank.",
            noteAr: "تصح لـ [[T_a]] من [[−50]] إلى [[50 °م]]، و[[D]] من [[−30]] إلى [[70 K]]، و[[v₁₀]] من [[0.5]] إلى [[17 م/ث]]، والرطوبة من [[0]] إلى [[100 %]]، و[[P_a]] حتى [[5 kPa]]؛ والساعة الهادئة تُقيَّم عند [[0.5 م/ث]] وتُحصى؛ والساعة التي يزيد فيها [[T_a]] على [[50 °م]] تُقيَّم عند [[T_a = 50 °م]] مع [[P_a]] الخاص بها (دائماً [[40.6 °م]] أو أكثر: إجهاد حراري قوي جداً أو أشد، والقيمة الحقيقية أعلى)؛ وأي قيمة أخرى خارج المدى تُترك فارغة.",
          },
          {
            en: "One hour for every person: seven coefficients and a Horner sum", ar: "ساعة واحدة لكل الأشخاص: سبعة معاملات ومجموع هورنر",
            tex: r`c_k = [\,k = 0\,]\,T_a + \sum_{j=1}^{210} [\,r_j = k\,]\;a_j\,T_a^{\,p_j}\,v^{\,q_j}\,P_a^{\,u_j}\quad(k = 0,\dots,6), \qquad \mathrm{UTCI} = c_0 + D\Big(c_1 + D\Big(c_2 + D\big(c_3 + D(c_4 + D(c_5 + D\,c_6))\big)\Big)\Big)`,
            where: [
              s(r`c_k`, "coefficient of D^k for the hour (T_a, v and P_a are shared by every person in an hour); c₀ includes the leading T_a", "معامل [[D^k]] للساعة ([[T_a]] و[[v]] و[[P_a]] مشتركة بين كل الأشخاص في الساعة)؛ و[[c₀]] تشمل [[T_a]] الأول", "°C / K^k"),
            ],
            noteEn: "A map costs one collapse per hour and one 7-term sum per person and hour; the result equals the 210-term sum to about 10⁻¹¹ °C.",
            noteAr: "تكلّف الخريطة اختزالاً واحداً في الساعة ومجموعاً من 7 حدود لكل شخص وساعة؛ والناتج يساوي مجموع الحدود الـ210 إلى نحو [[10⁻¹¹ °م]].",
          },
        ],
      },
      {
        en: "PET (physiological equivalent temperature)", ar: "PET (درجة الحرارة الفسيولوجية المكافئة)",
        eqs: [
          {
            en: "Wind at body height", ar: "الرياح على ارتفاع الجسم",
            tex: r`v_{1.1} = v_{10}\,\frac{\ln(1.1/z_0)}{\ln(10/z_0)}, \qquad z_0 = 0.03\ \mathrm{m}`,
            where: [
              s(r`v_{10},\,v_{1.1}`, "hour-mean wind of the climate file at 10 m, and at the body's centre (1.1 m): about 0.62 times the 10 m wind", "رياح ملف المناخ (متوسط الساعة) على [[10 م]]، وعلى مركز الجسم ([[1.1 م]]): نحو [[0.62]] من رياح [[10 م]]", "m/s"),
              s(r`z_0`, "roughness length of open terrain (Noor's choice; PET, unlike UTCI, is defined with the wind at the body)", "طول الخشونة لأرض مفتوحة (اختيار نور؛ فـ PET، خلافاً لـ UTCI، معرَّف بالرياح عند الجسم)", "m"),
            ],
          },
          {
            en: "The body outdoors: three node balances", ar: "الجسم في الخارج: موازنات العقد الثلاث",
            tex: r`\underbrace{M + E_{\mathrm{re}} - H_{cs}}_{\text{core}} = 0, \qquad \underbrace{R_{sk} + C_{sk} + E_{sk} + H_{cs} - H_{sc}}_{\text{skin}} = 0, \qquad \underbrace{R_{cl} + C_{cl} + H_{sc}}_{\text{clothing}} = 0 \quad\Rightarrow\quad T_{c},\,T_{sk},\,T_{cl}`,
            where: [
              s(r`M`, "metabolic heat: the basal metabolism of the person (by sex, age, height and weight) plus the activity (80 W for the standard person), per Du Bois area", "الحرارة الأيضية: الأيض الأساسي للشخص (بحسب الجنس والعمر والطول والوزن) مضافاً إليه النشاط ([[80 واط]] للشخص القياسي)، لكل وحدة من مساحة Du Bois", "W/m²"),
              s(r`E_{\mathrm{re}},\,E_{sk}`, "heat exchanged by breathing, and by sweat and vapour diffusion at the skin (Woodcock ratio 0.38)", "الحرارة المتبادلة بالتنفس، وبالتعرّق وانتشار البخار عند الجلد (نسبة Woodcock [[0.38]])", "W/m²"),
              s(r`R,\,C`, "radiation (from T_mrt) and convection (from T_a and the wind) of the bare skin and of the clothing surface", "الإشعاع (من [[T_mrt]]) والحمل (من [[T_a]] والرياح) للجلد المكشوف ولسطح الملابس", "W/m²"),
              s(r`H_{cs},\,H_{sc}`, "heat carried from core to skin by the blood (controlled by the core and skin temperatures), and conducted from skin through the clothing", "الحرارة التي ينقلها الدم من الجوف إلى الجلد (يتحكم بها حرّ الجوف والجلد)، والحرارة الموصلة من الجلد عبر الملابس", "W/m²"),
            ],
            noteEn: "Solved together for the core, skin and clothing temperatures by a damped Newton method (Walther & Goestchel 2018 form of Höppe's model). Where no solution exists the value is left blank.",
            noteAr: "تُحل معاً لحرارة الجوف والجلد والملابس بطريقة نيوتن المخمَّدة (صيغة Walther و Goestchel 2018 لنموذج Höppe). وحيث لا حل تُترك القيمة فارغة.",
          },
          {
            en: "PET: the reference room", ar: "PET: الغرفة المرجعية",
            tex: r`\big(M + E_{\mathrm{re}} + R + C + E_{sk}\big)\big(T_{c},\,T_{sk},\,T_{cl};\ T_a = T_{\mathrm{mrt}} = \mathrm{PET},\ v = 0.1\ \mathrm{m/s},\ e = 12\ \mathrm{hPa},\ 0.9\ \mathrm{clo},\ 80\ \mathrm{W}\big) = 0`,
            where: [
              s(r`\mathrm{PET}`, "the air temperature of an indoor room in which the same person keeps the core, skin and clothing temperatures found outdoors", "حرارة هواء غرفة داخلية يحتفظ فيها الشخص نفسه بحرارة الجوف والجلد والملابس التي وُجدت في الخارج", "°C"),
            ],
            noteEn: "Classes (Matzarakis & Mayer 1996): extreme cold stress below 4 °C, then 8, 13, 18, 23 (no stress 18 to 23), 29, 35, 41, extreme heat stress above 41 °C.",
            noteAr: "الفئات (Matzarakis و Mayer 1996): إجهاد برد شديد جداً تحت [[4 °م]]، ثم [[8]] و[[13]] و[[18]] و[[23]] (لا إجهاد من [[18]] إلى [[23]]) و[[29]] و[[35]] و[[41]]، وإجهاد حراري شديد جداً فوق [[41 °م]].",
          },
        ],
      },
    ],
  },
  // ===================================================================== daylight (src/daylight/*.ts)
  daylight: {
    groups: [
      {
        en: "Materials sent to Radiance", ar: "المواد المرسلة إلى Radiance",
        eqs: [
          {
            en: "Glass transmissivity from visible transmittance", ar: "نفاذية الزجاج من النفاذية المرئية",
            tex: r`t_n = \frac{\sqrt{0.8402528435 + 0.0072522239\,T_n^{2}} - 0.9166530661}{0.0036261119\,T_n}`,
            where: [
              s(r`T_n`, "visible transmittance of the glazing at normal incidence (library value), limited to 0.01–0.99", "النفاذية المرئية للزجاج عند السقوط العمودي (قيمة المكتبة)، محدودة بين [[0.01]] و[[0.99]]", "–"),
              s(r`t_n`, "transmissivity written in the Radiance glass modifier (the same for red, green and blue)", "النفاذية المكتوبة في معدِّل glass في Radiance (نفسها للأحمر والأخضر والأزرق)", "–"),
            ],
            noteEn: "Radiance's glass adds the two surface reflections itself, so its transmissivity is higher than the transmittance of the pane (the manual's example: 0.88 gives 0.96).",
            noteAr: "يضيف glass في Radiance الانعكاسين على السطحين بنفسه، فتكون نفاذيته أعلى من نفاذية اللوح (مثال الدليل: [[0.88]] يعطي [[0.96]]).",
          },
          {
            en: "Opaque surface", ar: "السطح المعتم",
            tex: r`\text{plastic}\;(\rho,\rho,\rho;\; \text{spec},\; \text{rough})`,
            where: [s(r`\rho`, "visible reflectance of the material (library value or its stated default)", "الانعكاسية المرئية للمادة (قيمة المكتبة أو افتراضيها المعلن)", "–")],
          },
        ],
      },
      {
        en: "Illuminance and daylight factor", ar: "الإضاءة ومعامل ضوء النهار",
        eqs: [
          {
            en: "Illuminance of a sensor", ar: "إضاءة الحسّاس",
            tex: r`E = 179\,(0.265\,R + 0.670\,G + 0.065\,B)`,
            where: [
              s(r`R, G, B`, "irradiance Radiance reports at the sensor, in each channel", "الإشعاع الذي يبلّغ عنه Radiance عند الحسّاس في كل قناة", "W/m²"),
              s(r`E`, "illuminance on the sensor's upper side", "الإضاءة على الوجه العلوي للحسّاس", "lx"),
              s(r`179`, "luminous efficacy of white light used by Radiance", "الفعالية الضوئية للضوء الأبيض التي يستعملها Radiance", "lm/W"),
            ],
          },
          {
            en: "CIE standard overcast sky and daylight factor", ar: "سماء CIE القياسية الملبّدة ومعامل ضوء النهار",
            tex: r`L(\gamma) = L_z\,\frac{1 + 2\sin\gamma}{3}, \qquad E_{\text{out}} = \frac{7}{9}\,\pi\,L_z = 179 \times 55.866 = 10\,000\ \text{lx}, \qquad \mathrm{DF} = 100\,\frac{E}{E_{\text{out}}}`,
            where: [
              s(r`\gamma`, "altitude of a sky point above the horizon", "ارتفاع نقطة من السماء فوق الأفق", "°"),
              s(r`L_z`, "zenith luminance, set so that an unobstructed horizontal plane gets E_out", "سطوع السمت، مضبوط ليعطي مستوى أفقياً غير محجوب الإضاءة [[E_out]]", "cd/m²"),
              s(r`\mathrm{DF}`, "daylight factor of the sensor", "معامل ضوء النهار للحسّاس", "%"),
            ],
            noteEn: "Moon & Spencer (1942) / CIE S 011. The ground below the horizon glows with the ground reflectance (0.2 by default). The summary share is the area of cells with DF ≥ 2 %, divided by the area of all cells.",
            noteAr: "Moon & Spencer (1942) / CIE S 011. وتتوهّج الأرض تحت الأفق بانعكاسية الأرض ([[0.2]] افتراضياً). والنسبة في الملخص هي مساحة الخلايا ذات [[DF ≥ 2 %]] مقسومة على مساحة كل الخلايا.",
          },
        ],
      },
      {
        en: "Annual daylight coefficients", ar: "معاملات ضوء النهار السنوية",
        eqs: [
          {
            en: "Hourly illuminance with the exact sun", ar: "الإضاءة الساعية مع الشمس الدقيقة",
            tex: r`E(s,h) = 179 \sum_{c} w_c \Big[ \sum_{p} \mathrm{DC}^{\text{tot}}_{s,p,c}\, S^{\text{tot}}_{p,h,c} \;-\; \sum_{p} \mathrm{DC}^{\text{dir}}_{s,p,c}\, S^{\text{dir}}_{p,h,c} \;+\; \mathrm{SUN}_{s,h,c} \Big]`,
            where: [
              s(r`\mathrm{DC}^{\text{tot}}`, "rcontrib: sensor irradiance per unit radiance of sky patch p (145 Tregenza patches and the ground), all bounces", "rcontrib: إشعاع الحسّاس لكل وحدة سطوع من رقعة السماء p ([[145]] رقعة تريغنزا والأرض)، بكل الارتدادات", "sr"),
              s(r`S^{\text{tot}}`, "gendaymtx: radiance of every patch in hour h, with the sun spread over the nearest patches", "gendaymtx: سطوع كل رقعة في الساعة h، والشمس موزعة على أقرب الرقع", "W/(m²·sr)"),
              s(r`\mathrm{DC}^{\text{dir}},\, S^{\text{dir}}`, "the same two terms for direct sky view only (one bounce, black opaque surfaces) and the sun-only sky (gendaymtx -d); their product is the smeared sun taken out", "الحدّان نفساهما لرؤية السماء المباشرة فقط (ارتداد واحد وأسطح معتمة سوداء) ولسماء الشمس وحدها ([[gendaymtx -d]])؛ وحاصل ضربهما الشمس الموزعة التي تُزال", "sr; W/(m²·sr)"),
              s(r`\mathrm{SUN}`, "rcontrib with no bounces: the sun of hour h at its true position, coefficient times the sun's radiance (gendaymtx -D)", "rcontrib بلا ارتدادات: شمس الساعة h في موضعها الحقيقي، المعامل في سطوع الشمس ([[gendaymtx -D]])", "W/m²"),
              s(r`w_c`, "photopic weights 0.265, 0.670, 0.065 for red, green, blue", "أوزان الرؤية الضوئية [[0.265]] و[[0.670]] و[[0.065]] للأحمر والأخضر والأزرق", "–"),
            ],
            noteEn: "Subramaniam (2017). Hours are the weather file's records (hh:00 to hh+1:00, local standard time; sun at hh:30). A small negative difference of the two sky terms in the dark is set to zero. Direct sun alone, for ASE, is 179 Σc wc SUN.",
            noteAr: "Subramaniam (2017). الساعات هي سجلات ملف الطقس (من [[hh:00]] إلى [[hh+1:00]] بالتوقيت المحلي القياسي؛ والشمس عند [[hh:30]]). وأي فرق سالب صغير بين حدّي السماء في العتمة يُجعل صفراً. والشمس المباشرة وحدها، من أجل ASE، هي [[179 Σc wc SUN]].",
          },
        ],
      },
      {
        en: "Metrics over the occupied hours", ar: "المقاييس على ساعات الإشغال",
        eqs: [
          {
            en: "Daylight autonomy, continuous DA and UDI", ar: "استقلالية ضوء النهار والمستمرة وUDI",
            tex: r`\mathrm{DA} = \frac{1}{N}\sum_{h\in O} [E_h \ge 300], \qquad \mathrm{cDA} = \frac{1}{N}\sum_{h\in O} \min\!\Big(1, \frac{E_h}{300}\Big), \qquad \mathrm{UDI}_{\text{useful}} = \frac{1}{N}\sum_{h\in O} [100 \le E_h \le 3000]`,
            where: [
              s(r`O,\; N`, "occupied hours of the year (every day 8:00 to 18:00 by default) and their number (3,650)", "ساعات الإشغال في السنة (كل يوم من [[8:00]] إلى [[18:00]] افتراضياً) وعددها ([[3,650]])", "h"),
              s(r`E_h`, "illuminance of the sensor in hour h", "إضاءة الحسّاس في الساعة h", "lx"),
              s(r`[\cdot]`, "1 when the condition holds, else 0; UDI below is E < 100 and above is E > 3000", "[[1]] إذا تحقق الشرط وإلا [[0]]؛ وUDI الأدنى هو [[E < 100]] والأعلى [[E > 3000]]", "–"),
            ],
            noteEn: "Reinhart & Walkenhorst (2001); Rogers (2006); Nabil & Mardaljevic (2005).",
            noteAr: "Reinhart & Walkenhorst (2001)؛ Rogers (2006)؛ Nabil & Mardaljevic (2005).",
          },
          {
            en: "Spatial daylight autonomy and annual sunlight exposure", ar: "الاستقلالية المكانية والتعرض السنوي لضوء الشمس",
            tex: r`\mathrm{sDA} = \frac{\sum_i a_i\,[\mathrm{DA}_i \ge 0.5]}{\sum_i a_i}, \qquad \mathrm{ASE} = \frac{\sum_i a_i\,[H_i > 250]}{\sum_i a_i}, \qquad H_i = \sum_{h\in O} [E^{\text{sun}}_{i,h} \ge 1000]`,
            where: [
              s(r`a_i`, "area of cell i", "مساحة الخلية i", "m²"),
              s(r`E^{\text{sun}}`, "illuminance from direct sun alone, no reflections (179 Σc wc SUN)", "الإضاءة من الشمس المباشرة وحدها دون انعكاسات ([[179 Σc wc SUN]])", "lx"),
              s(r`H_i`, "occupied hours with at least 1000 lx of direct sun", "ساعات الإشغال التي فيها [[1000]] لوكس على الأقل من الشمس المباشرة", "h"),
            ],
            noteEn: "IES LM-83. sDA is counted with the operable blinds below; ASE with the blinds open, as LM-83 prescribes.",
            noteAr: "IES LM-83. تُحسب الاستقلالية المكانية مع الستائر القابلة للتشغيل أدناه، وASE والستائر مفتوحة كما يقضي LM-83.",
          },
        ],
      },
      {
        en: "Operable blinds (IES LM-83)", ar: "الستائر القابلة للتشغيل (IES LM-83)",
        eqs: [
          {
            en: "When a window group's blinds close", ar: "متى تُغلق ستائر مجموعة نوافذ",
            tex: r`\mathrm{closed}_g(h) = \Big[\, \sum_{i\in Z_g} [E^{\text{sun}}_{g,i,h} > 1000] \;>\; 0.02\,|Z_g| \,\Big], \qquad h \in O`,
            where: [
              s(r`g`, "window group: exterior glass facing one of 8 compass sectors of 45°, or the roof (outward normal within 45° of up)", "مجموعة النوافذ: زجاج خارجي يواجه أحد [[8]] قطاعات من [[45°]]، أو السقف (عموده الخارجي ضمن [[45°]] من الأعلى)", "–"),
              s(r`Z_g,\;|Z_g|`, "the group's zone: the sensors whose nearest exterior glass is in g, and their number", "منطقة المجموعة: الحسّاسات التي أقرب زجاج خارجي إليها في g، وعددها", "–"),
              s(r`E^{\text{sun}}_{g,i,h}`, "direct sun at sensor i in hour h through the glass of g alone (179 Σc wc SUN_g)", "الشمس المباشرة عند الحسّاس i في الساعة h عبر زجاج g وحده ([[179 Σc wc SUN_g]])", "lx"),
            ],
            noteEn: "IES LM-83-12 §2.2.6 as quoted by its users. Hour by hour: the blinds reopen as soon as the condition no longer holds.",
            noteAr: "IES LM-83-12 البند [[2.2.6]] كما ينقله مستخدموه. ساعة بساعة: تُفتح الستائر حالما يزول الشرط.",
          },
          {
            en: "Illuminance with the blinds", ar: "الإضاءة مع الستائر",
            tex: r`E(s,h) = E_{\text{base}}(s,h) + \sum_g \begin{cases} 179 \sum_c w_c\, \mathrm{DC}^{\text{tot}}_{g,\text{closed}}\, S^{\text{tot}} & \mathrm{closed}_g(h) \\ 179 \sum_c w_c \big( \mathrm{DC}^{\text{tot}}_g S^{\text{tot}} - \mathrm{DC}^{\text{dir}}_g S^{\text{dir}} + \mathrm{SUN}_g \big) & \text{otherwise} \end{cases}`,
            where: [
              s(r`E_{\text{base}}`, "the annual formula above with the glass of every group black (light through glass with no outside side only)", "معادلة الضوء السنوي أعلاه وزجاج كل المجموعات أسود (الضوء عبر الزجاج الذي لا جانب خارجياً له فقط)", "lx"),
              s(r`\mathrm{DC}_g`, "coefficients with only g's glass clear, the other groups' glass black", "المعاملات وزجاج g وحده صافٍ وزجاج المجموعات الأخرى أسود", "sr"),
              s(r`\mathrm{DC}^{\text{tot}}_{g,\text{closed}}`, "the same with g's glass replaced by the closed blind: a perfect diffuser of transmittance Tn · τ_blind and reflectance 0.08, no direct part", "الشيء نفسه وزجاج g مستبدل بالستارة المغلقة: ناشر تام بنفاذية [[Tn · τ_blind]] وانعكاسية [[0.08]]، بلا جزء مباشر", "sr"),
              s(r`\tau_{\text{blind}}`, "0.05 for a blind of unknown type, 0.20 for white louvres (reflectance over 80 %), or your own value", "[[0.05]] لستارة غير معروفة النوع، و[[0.20]] للشرائح البيضاء (انعكاسية أكثر من [[80 %]])، أو قيمتك", "–"),
            ],
            noteEn: "LM-83-12 §2.2.7 as quoted by its users. Light is linear in the scene, so the base and the groups add up to the run without blinds when no blind closes (checked).",
            noteAr: "LM-83-12 البند [[2.2.7]] كما ينقله مستخدموه. الضوء خطي في المشهد، فمجموع الأساس والمجموعات يساوي التشغيل بلا ستائر حين لا تُغلق أي ستارة (جرى التحقق من ذلك).",
          },
        ],
      },
    ],
  },

  // ===================================================================== crossVent (src/ventilation/airflow.ts, annual.ts)
  crossVent: {
    groups: [
      {
        en: "Wind and wind pressure", ar: "الرياح وضغطها",
        eqs: [
          {
            en: "Wind at a window's mid height", ar: "الرياح عند منتصف ارتفاع النافذة",
            tex: r`U(z) = U_{10}\left(\frac{270}{10}\right)^{0.14}\left(\frac{z}{\delta}\right)^{\alpha}`,
            where: [
              s(r`U_{10}`, "wind speed of the climate file (10 m over open country)", "سرعة الرياح في ملف المناخ (عند [[10 م]] فوق أرض مفتوحة)", "m/s"),
              s(r`z`, "height of the window's middle above the ground", "ارتفاع منتصف النافذة فوق الأرض", "m"),
              s(r`\alpha,\;\delta`, "terrain exponent and boundary-layer thickness: 0.14, 270 m open country; 0.22, 370 m suburbs; 0.33, 460 m city centre; 0.10, 210 m open water", "أس التضاريس وسُمك الطبقة الحدّية: [[0.14]] و[[270 م]] أرض مفتوحة؛ [[0.22]] و[[370 م]] ضواحٍ؛ [[0.33]] و[[460 م]] مركز مدينة؛ [[0.10]] و[[210 م]] مسطح مائي", "–, m"),
            ],
            noteEn: "EnergyPlus's local wind speed with its weather-station defaults.",
            noteAr: "سرعة الرياح المحلية في EnergyPlus بالقيم الافتراضية لمحطة الرصد.",
          },
          {
            en: "Low-rise wall (Swami & Chandra 1988)", ar: "جدار مبنى منخفض (Swami وChandra 1988)",
            tex: r`C_p(\theta, G) = 0.6\,\ln\!\Big(1.248 - 0.703\sin\tfrac{\theta}{2} - 1.175\sin^2\theta + 0.131\sin^3(2G\theta) + 0.769\cos\tfrac{\theta}{2} + 0.07\,G^2\sin^2\tfrac{\theta}{2} + 0.717\cos^2\tfrac{\theta}{2}\Big)`,
            where: [
              s(r`\theta`, "angle between the wind (where it comes from) and the façade's outward normal", "الزاوية بين الرياح (من حيث تهب) والعمود الخارجي للواجهة", "rad"),
              s(r`G`, "ln of the side ratio: the façade's width over the other side's", "لوغاريتم نسبة الضلعين: عرض الواجهة على عرض الضلع الآخر", "–"),
            ],
            noteEn: "Evaluated at 0°, 30°, … 330° of wind direction and linear in between, as EnergyPlus. High-rise walls and roofs: the Akins et al. (1979) tables, linear in the side ratio.",
            noteAr: "تُحسب عند [[0°]] و[[30°]] … [[330°]] من اتجاه الرياح وخطياً بينها، كما في EnergyPlus. جدران المباني المرتفعة والأسقف: جداول Akins وزملائه (1979)، خطياً في نسبة الضلعين.",
          },
        ],
      },
      {
        en: "Flow through the windows", ar: "الجريان عبر النوافذ",
        eqs: [
          {
            en: "Large opening, two-way where needed", ar: "فتحة كبيرة، باتجاهين عند الحاجة",
            tex: r`\Delta p_j(z) = \tfrac12\rho_o C_{p,j} U_j^2 - p_{in} - (\rho_o - \rho_i)\,g\,z, \qquad \dot m_j = C_d\,w_j \int_{z_{0,j}}^{z_{1,j}} \operatorname{sign}(\Delta p_j)\sqrt{2\,\rho_{\uparrow}\,|\Delta p_j(z)|}\;dz`,
            where: [
              s(r`p_{in}`, "indoor pressure at floor level, over the outdoor static pressure there", "ضغط الداخل عند مستوى الأرضية، فوق الضغط الساكن الخارجي هناك", "Pa"),
              s(r`\rho_o,\;\rho_i`, "outdoor and indoor air density, dry air at the file's pressure; indoor air ΔT warmer", "كثافة الهواء الخارجي والداخلي، هواء جاف بضغط الملف؛ والداخل أدفأ بـ ΔT", "kg/m³"),
              s(r`\rho_{\uparrow}`, "density of the side the air comes from: ρ_o where Δp > 0, ρ_i where Δp < 0", "كثافة الجانب الذي يأتي منه الهواء: ρ_o حيث [[Δp > 0]] وρ_i حيث [[Δp < 0]]", "kg/m³"),
              s(r`C_d,\;w_j`, "discharge coefficient 0.6; open width = open area / window height", "معامل التصريف [[0.6]]؛ والعرض المفتوح هو المساحة المفتوحة مقسومة على ارتفاع النافذة", "–, m"),
              s(r`z_{0,j},\;z_{1,j}`, "bottom and top of window j above the ground", "أسفل النافذة j وأعلاها فوق الأرض", "m"),
            ],
            noteEn: "The integral is taken in closed form on each side of the neutral level.",
            noteAr: "يُحسب التكامل بصيغة مغلقة على جانبي المستوى المحايد.",
          },
          {
            en: "Mass balance and the room's air", ar: "توازن الكتلة وهواء الغرفة",
            tex: r`\sum_j \dot m_j(p_{in}) = 0, \qquad Q = \frac{1}{\rho_o}\sum_j \max(\dot m_j^{+}, 0), \qquad Q_{1} = \max\!\big(Q,\; 0.025\,A\,U_{top}\big)`,
            where: [
              s(r`\dot m_j^{+}`, "the inward part of window j's flow", "الجزء الداخل من جريان النافذة j", "kg/s"),
              s(r`Q_1,\;A,\;U_{top}`, "flow of a single-sided room; its open area; the wind at the top of its highest window", "جريان الغرفة أحادية الجانب؛ ومساحتها المفتوحة؛ والرياح عند أعلى نافذتها الأعلى", "m³/s, m², m/s"),
            ],
            noteEn: "Single-sided: no two windows on walls at least 90° apart. 0.025·A·U: Warren & Parkins (1985), CIBSE AM10.",
            noteAr: "أحادية الجانب: ليس فيها نافذتان على جدارين يفصل بينهما [[90°]] على الأقل. [[0.025·A·U]]: Warren وParkins (1985)، CIBSE AM10.",
          },
          {
            en: "Air changes and useful hours", ar: "تبديلات الهواء والساعات المفيدة",
            tex: r`\mathrm{ACH} = \frac{3600\,Q}{V}, \qquad \mathrm{useful}(h) = \big[\,T_{min} \le T_o(h) \le 0.33\,\min(30, \max(10, \theta_{rm})) + 18.8 + 3\,\big]`,
            where: [
              s(r`V`, "room volume, from its faces (divergence theorem)", "حجم الغرفة، من أوجهها (مبرهنة التباعد)", "m³"),
              s(r`T_{min}`, "lowest outdoor temperature counted as useful (20 °C by default)", "أدنى حرارة خارجية تُعدّ مفيدة ([[20 °C]] افتراضياً)", "°C"),
              s(r`\theta_{rm}`, "running mean outdoor temperature (α = 0.8)", "المتوسط الجاري لحرارة الخارج ([[α = 0.8]])", "°C"),
            ],
            noteEn: "EN 16798-1 category II upper limit; the standard gives it for θ_rm from 10 to 30 °C.",
            noteAr: "الحد الأعلى للفئة II في EN 16798-1؛ يعطيه المعيار لقيم θ_rm من [[10]] إلى [[30 °C]].",
          },
        ],
      },
    ],
  },

  // ===================================================================== solarAccess (src/urban/envelope.ts)
  solarAccess: {
    groups: [
      {
        en: "Vertical sky component", ar: "مركّبة السماء الرأسية",
        eqs: [
          {
            en: "CIE standard overcast sky", ar: "سماء CIE الملبّدة القياسية",
            tex: r`L(\gamma) = L_z\,\frac{1 + 2\sin\gamma}{3}, \qquad E_h = L_z\,\frac{2\pi}{3}\int_0^{\pi/2}(1 + 2\sin\gamma)\sin\gamma\cos\gamma\,d\gamma = \frac{7\pi}{9}\,L_z`,
            where: [
              s(r`\gamma`, "altitude of a sky point above the horizon", "ارتفاع نقطة من السماء فوق الأفق", "°"),
              s(r`L_z, E_h`, "zenith luminance, and the illuminance an unobstructed horizontal plane gets from the whole sky", "سطوعية السمت، والإضاءة التي يتلقاها مستوى أفقي غير محجوب من السماء كلها", "cd/m², lx"),
            ],
          },
          {
            en: "Vertical sky component of a cell", ar: "مركّبة السماء الرأسية لخلية",
            tex: r`\mathrm{VSC} = \frac{18}{7N}\,\max_{\sigma = \pm 1}\ \sum_{i=1}^{N} V_i\,\frac{1 + 2 z_i}{3}\,\max(\sigma\,\mathbf{n}\cdot\mathbf{s}_i,\, 0)`,
            where: [
              s(r`z_i`, "sin γ of direction i: the z component of the sky direction", "[[sin γ]] للاتجاه i: المركّبة z لاتجاه السماء", "–"),
              s(r`\mathbf{n}, \sigma`, "unit normal of the cell, and the face: both faces are tested and the one that receives more sky counts (two-sided)", "متجه العمود للخلية، والوجه: يُختبر الوجهان ويُحتسب الذي يتلقى من السماء أكثر (وجهان)", "–"),
              s(r`V_i`, "1 if direction i reaches the sky from the face it is in front of, 0 if the model blocks it", "[[1]] إذا وصل الاتجاه i إلى السماء من الوجه الذي أمامه، و[[0]] إذا حجبه النموذج", "–"),
            ],
            noteEn: "This is the sum of L(γ) cos θ ΔΩ divided by E_h, with ΔΩ = 2π/N. An open vertical window gives (π/6 + 4/9) · 9/(7π) = 0.3962, an open roof light 1. Imported normals are often flipped; with both faces tested, a flipped one does no harm, and the inner face of a closed building sees nothing.",
            noteAr: "هذا مجموع [[L(γ) cos θ ΔΩ]] مقسوماً على [[E_h]] مع [[ΔΩ = 2π/N]]. وتعطي النافذة الرأسية المفتوحة [[(π/6 + 4/9) · 9/(7π) = 0.3962]] وفتحة السقف المفتوحة [[1]]. والأعمدة المستوردة كثيراً ما تكون مقلوبة؛ وباختبار الوجهين لا يضر المقلوب منها، والوجه الداخلي لمبنى مغلق لا يرى شيئاً.",
          },
          {
            en: "Share of window cells at the guideline", ar: "نسبة خلايا النوافذ عند الحد الإرشادي",
            tex: r`S = \frac{\#\{c : |n_{z,c}| \le 0.3,\ \mathrm{VSC}_c \ge 27\,\%\}}{\#\{c : |n_{z,c}| \le 0.3\}}`,
            where: [s(r`n_{z,c}`, "z component of the unit normal of cell c: vertical cells are the window cells, whatever the map shows", "المركّبة z لمتجه عمود الخلية c: الخلايا الرأسية هي خلايا النوافذ، أياً كان ما تعرضه الخريطة", "–")],
            noteEn: "BRE 209 §2.2.7 applies the 27 % test to windows. It calls an existing window noticeably affected when its VSC is below 27 % and below 0.8 times its former value; the second test needs a run before and after the change.",
            noteAr: "يطبّق BRE 209 §2.2.7 اختبار [[27 %]] على النوافذ. ويعدّ النافذة القائمة متأثرة تأثراً ملحوظاً حين تكون VSC أقل من [[27 %]] وأقل من [[0.8]] من قيمتها السابقة؛ والاختبار الثاني يحتاج حساباً قبل التغيير وبعده.",
          },
        ],
      },
      {
        en: "Solar envelope", ar: "المغلَّف الشمسي",
        eqs: [
          {
            en: "Which sun positions count", ar: "مواضع الشمس المحتسبة",
            tex: r`K = \big\{k : \alpha_k \ge \alpha_{\min},\ \ |H_k| \le H_{\text{cut}}\big\}, \qquad H = \operatorname{atan2}\!\big(-E,\ U\cos\varphi - N\sin\varphi\big)`,
            where: [
              s(r`\alpha_{\min}`, "lowest altitude that counts: 10° by default (BRE 209, 2022, §3.3.8: sunlight at 10° or less does not count)", "أدنى ارتفاع يُحتسب: [[10°]] افتراضياً (BRE 209، 2022، §3.3.8: لا يُحتسب ضوء الشمس عند [[10°]] أو أقل)", "°"),
              s(r`H, H_{\text{cut}}`, "hour angle of the sun (from apparent solar noon) and the optional cut-off (Knowles; none by default)", "الزاوية الساعية للشمس (من الظهر الشمسي الظاهري) والحد الاختياري (Knowles؛ لا حد افتراضياً)", "h"),
              s(r`E, N, U, \varphi`, "east, north and up components of the sun vector, and the latitude", "المركّبات الشرقية والشمالية والعلوية لمتجه الشمس، وخط العرض", "–, °"),
            ],
            noteEn: "The engine and the panel use the same test, so the panel's count of sun positions is the engine's. With E = −cos δ sin H, N = sin δ cos φ − cos δ cos H sin φ and U = sin δ sin φ + cos δ cos H cos φ, U cos φ − N sin φ = cos δ cos H, so the atan2 returns H.",
            noteAr: "يستعمل المحرك واللوحة الاختبار نفسه، فعدد مواضع الشمس في اللوحة هو عدد المحرك. ومع [[E = −cos δ sin H]] و[[N = sin δ cos φ − cos δ cos H sin φ]] و[[U = sin δ sin φ + cos δ cos H cos φ]] يكون [[U cos φ − N sin φ = cos δ cos H]]، فيعيد atan2 الزاوية H.",
          },
          {
            en: "Rights envelope of a cell (upper bound)", ar: "مغلَّف الحقوق لخلية (الحد الأعلى)",
            tex: r`h_R(c) = \min_{k \in K}\ \min_{q \in P_k,\ d_k(q) < \infty} \big(q_z + d_k(q)\,\tan\alpha_k\big), \qquad d_k(q) = \min\{\,d \ge 0 : q + d\,\mathbf{u}_k \in c\,\}`,
            where: [
              s(r`c`, "a lattice cell: the square of side Δ centred on a lattice point", "خلية الشبكة: المربع الذي ضلعه Δ ومركزه نقطة من الشبكة", "m"),
              s(r`\alpha_k, \mathbf{u}_k`, "altitude of sun position k and the horizontal unit vector towards it", "ارتفاع موضع الشمس k والمتجه الأفقي للوحدة نحوه", "°, –"),
              s(r`P_k`, "protected surfaces at sun k: the kept context triangles (not over the site, not ground), or the shadow fence; the south-facing and fence options keep only the faces that pass for sun k", "الأسطح المحمية عند الشمس k: مثلثات السياق المُبقاة (لا فوق الموقع ولا أرض)، أو سياج الظل؛ ويُبقي خيارا الجنوب والسياج الأوجه التي تجتاز الاختبار عند الشمس k فقط", "–"),
              s(r`d_k(q)`, "horizontal distance from q towards the sun to the cell: 0 inside the cell, ∞ when the half-line misses it", "البعد الأفقي من q نحو الشمس إلى الخلية: [[0]] داخل الخلية، و[[∞]] حين لا يصيبها نصف المستقيم", "m"),
            ],
            noteEn: "A mass filling the cell shades q when its height exceeds q_z + d tan α for some point of the cell, so the height must hold for the nearest one. The points with d_k(q) < ∞ are the cell itself and the strips behind its (at most two) edges that face away from the sun; on each, d_k is linear, so each triangle clipped to them takes its smallest value at a corner: exact, with no sampling.",
            noteAr: "تظلّل الكتلة التي تملأ الخلية النقطة q حين يتجاوز ارتفاعها [[q_z + d tan α]] لنقطة ما من الخلية، فيجب أن يصح الارتفاع لأقربها. والنقاط ذات [[d_k(q) < ∞]] هي الخلية نفسها والأشرطة خلف حافتيها (على الأكثر) المعرضتين عن الشمس؛ و[[d_k]] خطية على كل منها، فيأخذ كل مثلث مقصوص عليها أصغر قيمة عند رأس: دقيق بلا عينات.",
          },
          {
            en: "Collection envelope of a cell (lower bound)", ar: "مغلَّف الاستقبال لخلية (الحد الأدنى)",
            tex: r`h_C(c) = \max_{k \in K}\ \max_{q \in O,\ e_k(q) < \infty} \big(q_z - e_k(q)\,\tan\alpha_k\big), \qquad e_k(q) = \min\{\,d \ge 0 : q - d\,\mathbf{u}_k \in c\,\}`,
            where: [s(r`O`, "obstacles: the kept context triangles", "العوائق: مثلثات السياق المُبقاة", "–")],
            noteEn: "The lowest height of the cell from which the sun is seen over every obstacle point in its direction, for every point of the cell.",
            noteAr: "أخفض ارتفاع للخلية ترى منه الشمس فوق كل نقطة عائق في اتجاهها، لكل نقطة من الخلية.",
          },
          {
            en: "Context left out", ar: "السياق المستبعد",
            tex: r`\text{left out} \iff \operatorname{plan}(T) \cap \text{site} \ne \varnothing\ \ \lor\ \ \big(|n_z| \ge \cos 10^\circ\,|\mathbf{n}| \ \land\ \max_{v \in T} v_z \le z_g + 0.3\ \text{m}\big), \qquad z_g = \max\!\big(z_0,\ \min_{T \cap \text{site}} z\big)`,
            where: [
              s(r`T, \mathbf{n}`, "a context triangle and its normal", "مثلث سياق وعموده", "–"),
              s(r`z_g`, "ground level: the base height, or the lowest context point over the site when that is higher", "مستوى الأرض: ارتفاع القاعدة، أو أخفض نقطة سياق فوق الموقع إن كانت أعلى", "m"),
            ],
            noteEn: "Overlap with the site means more than 1 cm inside it, so a neighbour's wall on the boundary line stays. The second test (ground) is skipped when the ground around the site is protected (Advanced).",
            noteAr: "التداخل مع الموقع يعني أكثر من [[1 سم]] داخله، فيبقى جدار الجار القائم على خط الحد. ويُترك الاختبار الثاني (الأرض) حين تُحمى الأرض حول الموقع («متقدم»).",
          },
          {
            en: "Heights and volume", ar: "الارتفاعات والحجم",
            tex: r`h_i = \min\!\big(h_{\max},\ \max(0,\ h_R(c_i) - z_0)\big), \qquad V = \Delta^{2}\sum_i h_i`,
            where: [
              s(r`z_0, h_{\max}`, "base height and height cap", "ارتفاع القاعدة وحد الارتفاع", "m"),
              s(r`\Delta`, "lattice spacing (the cell side); V is the buildable volume (rights)", "تباعد الشبكة (ضلع الخلية)؛ و[[V]] الحجم القابل للبناء (الحقوق)", "m"),
            ],
            noteEn: "Where no protected surface limits a cell, its height is the cap. Every protected surface is protected at every counted sun position, even where it is already shaded or faces away from the sun. V counts the cells whose centre is inside the site whole.",
            noteAr: "حيث لا يحدّ خليةً سطح محمي يكون ارتفاعها حد الارتفاع. وكل سطح محمي محمي عند كل موضع شمس محتسب، حتى حيث هو مظلل أصلاً أو معرض عن الشمس. ويَعدّ V الخلايا التي يقع مركزها داخل الموقع كاملة.",
          },
        ],
      },
    ],
  },
};

/** Every TeX string of the page, display equations and symbols (for the MathML generator and the test). */
export function allTex(): { display: string[]; inline: string[] } {
  const display = new Set<string>(), inline = new Set<string>();
  for (const sec of Object.values(FORMULAS)) {
    for (const g of sec!.groups) for (const e of g.eqs) {
      display.add(e.tex);
      for (const w of e.where ?? []) inline.add(w.tex);
    }
  }
  return { display: [...display], inline: [...inline] };
}
