/**
 * Methods text about the trees tool, left out while the tool is hidden (src/ui/analyses/hidden.ts):
 * with it hidden no tree is placed or counted, so the sentences that describe trees as a feature
 * are dropped or reworded. Trees drawn as meshes in the model are still ordinary geometry, and are
 * mentioned as such. Each pair is [exact text, replacement]; an empty replacement on a whole
 * paragraph removes the paragraph. test/methods-trees.test.ts checks that every text still exists.
 */
import { isAnalysisHidden } from "./analyses/hidden";

export type TreeEdit = [from: string, to: string];

export const TREE_EDITS_EN: TreeEdit[] = [
  ["For radiation without trees the tooltip also gives", "For radiation the tooltip also gives"],
  ["With trees in the scene the radiation tooltip gives the total only.", ""],
  ["Trees are only as good as the model of them.", "Anything modelled as a mesh, a tree for example, is only as good as its model."],
  ["; trees set to Context are protected too, crowns included", ""],
  ["; both pass through tree crowns at the crown's transmittance τ (the leafless τ in leaf-off months)", ""],
  [" (crowns counted by their τ)", ""],
  ["the rest of the view (buildings, trees) is taken", "the rest of the view (the buildings) is taken"],
  ["Cells with the same material, orientation, sun, sky and trees share", "Cells with the same material, orientation, sun and sky share"],
  ["Walls and trees around a cell are taken", "Walls around a cell are taken"],
  ["the shelter of buildings and trees is not modelled", "the shelter of buildings is not modelled"],
  [", and a dense crown lowered the daily peak from [[71]] to [[42 °C]]", ""],
  ["with its own sun, sky view and trees,", "with its own sun and sky view,"],
  ["the whole sky, the sun and no tree, run", "the whole sky and the sun, run"],
  ["ground-reflected light, trees applied, as in", "ground-reflected light, as in"],
  ["Tree crowns between the person and the hit pass the fraction τ of what is behind them (the product of the τ of each crown crossed, the leafless value in leaf-off months; [[0]] if a trunk is on the ray) and radiate at air temperature over the rest, 1 − τ; they reflect no sunlight. ", ""],
  [" (through crowns at τ): with B that beam (DNI·τ)", ": with B that beam (DNI)"],
  ["beyond the first, none from tree crowns (they only transmit and emit), and no specular", "beyond the first, and no specular"],
  ["A crown is a transmittance and an emitter at air temperature: the sunlight scattered inside a crown that lights its underside, and its own sunlit leaves, are not modelled.", ""],
];

export const TREE_EDITS_AR: TreeEdit[] = [
  ["وفي الإشعاع من غير أشجار", "وفي الإشعاع"],
  ["إذا كانت في المشهد أشجار فلا تعطي نافذة الإشعاع إلا القيمة الكلية.", ""],
  ["ودقة الأشجار بقدر دقة نمذجتها", "وأي شيء نُمذج بمجسّم، كالشجرة مثلاً، بقدر دقة نمذجته"],
  ["؛ والأشجار المضبوطة على «سياق» محمية أيضاً بتيجانها", ""],
  ["ويمرّ كلاهما عبر تيجان الأشجار بنفاذية التاج τ (وτ العارية في أشهر التساقط)", ""],
  [" (والتيجان محسوبة بـ τ)", ""],
  ["ويُعدّ باقي المنظر (المباني والأشجار)", "ويُعدّ باقي المنظر (المباني)"],
  ["والاتجاه والشمس والسماء والأشجار", "والاتجاه والشمس والسماء"],
  ["تُعدّ الجدران والأشجار حول الخلية", "تُعدّ الجدران حول الخلية"],
  ["بالمباني والأشجار، فيفقد", "بالمباني، فيفقد"],
  ["، وخفّض تاج كثيف القمة اليومية من [[71]] إلى [[42 °م]]", ""],
  ["بشمسها ورؤيتها للسماء وأشجارها", "بشمسها ورؤيتها للسماء"],
  ["ترى السماء كلها والشمس ولا شجرة فيها", "ترى السماء كلها والشمس"],
  ["مع الأشجار، كما في تشغيل", "كما في تشغيل"],
  ["وتيجان الأشجار بين الشخص والإصابة تمرّر النسبة τ مما خلفها (حاصل ضرب τ كل تاج يعبره الشعاع، وقيمة التاج العاري في أشهر التساقط؛ و[[0]] إن كان جذع على الشعاع) وتشعّ بحرارة الهواء في الباقي، 1 − τ؛ ولا تعكس ضوء الشمس. ", ""],
  [" (عبر التيجان بـ τ): برمز B لتلك الحزمة ([[DNI·τ]])", ": برمز B لتلك الحزمة ([[DNI]])"],
  ["ولا من تيجان الأشجار (فهي تمرّر وتبعث فقط)،", ""],
  ["التاج نفاذية ومصدر بعث بحرارة الهواء: وضوء الشمس المبعثر داخل التاج الذي ينير جهته السفلى وأوراقه المشمسة نفسها غير منمذجين.", ""],
];

/** True while the trees tool is hidden: its text is then edited out of the Methods page. */
export const treeTextHidden = () => isAnalysisHidden("trees");

/** `content` with the edits applied to every string; paragraphs that become empty are dropped from their list. */
export function withoutTreeText<T>(content: T, edits: TreeEdit[]): T {
  const fix = (s: string) => edits.reduce((acc, [from, to]) => acc.split(from).join(to), s);
  const walk = (x: unknown): unknown => {
    if (typeof x === "string") return fix(x);
    if (Array.isArray(x)) return x.flatMap((y) => { const z = walk(y); return z === "" && y !== "" ? [] : [z]; });
    if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, walk(v)]));
    return x;
  };
  return walk(content) as T;
}
