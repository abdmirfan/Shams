/**
 * Methods text in visible sections that describes hidden analyses (src/ui/analyses/hidden.ts) as
 * available (review ACC-10): the materials and model sections named the daylight study and the
 * energy simulations, which a student cannot open while they are hidden. Each group applies while
 * every analysis it lists is hidden; the edits work as the trees edits do (methods-trees.ts:
 * [exact text, replacement], an empty paragraph is dropped). test/methods-trees.test.ts checks that
 * every text still exists, so an edit cannot rot silently.
 */
import { isAnalysisHidden } from "./analyses/hidden";
import type { TreeEdit } from "./methods-trees";

export interface HiddenTextGroup {
  analyses: string[];
  en: TreeEdit[];
  ar: TreeEdit[];
}

export const HIDDEN_TEXT_GROUPS: HiddenTextGroup[] = [
  {
    analyses: ["daylight"],
    en: [
      [" Only the daylight study (Radiance) uses a partial transmittance: each glazing's visible transmittance, or Honeybee's 0.64 of the generic window when the glazing has no value of its own (see Daylight).", ""],
      ["Three analyses use the materials: daylight (the visible reflectance of opaque materials, with their specularity and roughness, and the visible transmittance of glazing), ground temperature", "Two analyses use the materials: ground temperature"],
    ],
    ar: [
      [" ودراسة الإضاءة الطبيعية (Radiance) وحدها تستعمل نفاذية جزئية: النفاذية المرئية لكل زجاج، أو نفاذية Honeybee البالغة 0.64 للنافذة العامة إن لم تكن للزجاج قيمة خاصة به (انظر الإضاءة الطبيعية).", ""],
      ["تستعمل ثلاث دراسات المواد: الإضاءة الطبيعية (الانعكاسية المرئية للمواد المعتمة مع لمعانها وخشونتها، والنفاذية المرئية للزجاج)، وحرارة الأرض", "تستعمل دراستان المواد: حرارة الأرض"],
    ],
  },
  {
    analyses: ["energyYear", "powerCut"],
    en: [
      ["Energy simulations model glazing from its panes and gaps with EnergyPlus's own window model (NFRC-type conditions, pane conductivity 0.9 W/m·K from IGDB), not from the EN 673 / EN 410 values shown. The two methods differ: double clear glazing is [[2.87]] W/m²K in Noor and [[2.69]] W/m²K in EnergyPlus; SHGC agrees within [[0.02]]. A custom glazing given only U, SHGC and VT uses EnergyPlus's simple glazing model, which ran up to [[6.5 %]] warmer in cooling than the same glass as layers in the BESTEST cases.", ""],
    ],
    ar: [
      ["تحاكي حسابات الطاقة الزجاج من ألواحه وفجواته بنموذج النوافذ الخاص بـ EnergyPlus (ظروف من نوع NFRC، وموصلية اللوح [[0.9]] W/m·K من IGDB)، لا من قيم EN 673 / EN 410 المعروضة. والطريقتان تختلفان: الزجاج المزدوج الشفاف [[2.87]] W/m²K في نور و[[2.69]] W/m²K في EnergyPlus، ويتفق SHGC ضمن [[0.02]]. والزجاج المخصص المعطى بقيم U وSHGC وVT فقط يستعمل نموذج الزجاج المبسط في EnergyPlus، وقد أعطى في حالات BESTEST حمل تبريد أعلى بما يصل إلى [[6.5 %]] من الزجاج نفسه مُمثَّلاً بطبقاته.", ""],
    ],
  },
];

/** The edits for the analyses hidden now, in one language. */
export function hiddenTextEdits(lang: "en" | "ar"): TreeEdit[] {
  return HIDDEN_TEXT_GROUPS.filter((g) => g.analyses.every(isAnalysisHidden)).flatMap((g) => g[lang]);
}
