/**
 * Text of the in-app "Preparing your model" guide, English and Arabic.
 *
 * Every rule here describes what the importer does (src/import/*). Lists that
 * the code owns (accepted formats, glass words, context words, thresholds)
 * are read from the code, so the guide cannot drift from it; test/guide.test.ts
 * checks that. Button and setting names come from the UI strings (S).
 *
 * Markup: [[text]] is shown left-to-right inside its own bidi isolate (file
 * names, menu paths, layer names), so Arabic sentences do not scramble it.
 */
import { en, type Strings } from "../i18n/en";
import { ar } from "../i18n/ar";
import { GLASS_OPACITY, GLASS_WORDS, NOT_GLASS_WORDS } from "../import/glass";
import { FORMATS } from "../import/pipeline";
import { CONTEXT_WORDS, EDGE_TRIANGLE_LIMIT, MAX_FILE_BYTES } from "../import/types";
import type { SectionId } from "./methods-content";

export type GuideSectionId = "checklist" | "formats" | "units" | "context" | "glass" | "clean" | "big" | "apps" | "trouble";
export const GUIDE_SECTION_IDS: GuideSectionId[] = ["checklist", "formats", "units", "context", "glass", "clean", "big", "apps", "trouble"];
export type DiagramId = "layers" | "glass" | "solids" | "north";

export type Block =
  | { k: "p"; t: string }
  | { k: "ul"; items: string[] }
  | { k: "ol"; items: string[] }
  | { k: "h4"; t: string }
  | { k: "note"; t: string }
  | { k: "svg"; id: DiagramId; cap: string }
  | { k: "table"; head: string[]; rows: string[][] }
  /** A link that opens a section of the Methods page. */
  | { k: "methods"; section: SectionId; t: string };

export interface GuideSection { id: GuideSectionId; title: string; blocks: Block[] }
export interface GuideContent {
  title: string;
  button: string;
  intro: string;
  contents: string;
  print: string;
  close: string;
  sections: GuideSection[];
}

/** The extensions Noor opens, from the importer itself. */
export const ACCEPTED_EXTENSIONS = Object.keys(FORMATS);

const GB = (MAX_FILE_BYTES / 1024 ** 3).toFixed(1);
const EDGE_M = (EDGE_TRIANGLE_LIMIT / 1e6).toFixed(1);
/** Word lists as they are matched in the code, shown left to right. */
const listOf = (w: string[]) => w.map((x) => `[[${x}]]`).join(", ");
const glassWords = listOf(GLASS_WORDS);
const contextWords = listOf(CONTEXT_WORDS);
const notGlassWords = listOf(NOT_GLASS_WORDS);

function english(S: Strings): GuideContent {
  const A = S.assign, G = S.glass, R = S.report;
  const sizeFix = `${S.units}`;
  return {
    title: "Preparing your model",
    button: "How to prepare your model",
    intro: "Noor can only be as accurate as the model it is given. These pages show how to export from your design program so that Noor finds the right size, the right buildings and the right glass. Ten minutes here saves a lot of fixing later.",
    contents: "Contents",
    print: "Print",
    close: "Close",
    sections: [
      {
        id: "checklist", title: "1. Quick checklist",
        blocks: [
          { k: "ul", items: [
            "One file, one model. Noor opens one model at a time, so the buildings and their surroundings must be in the same file.",
            "One layer (or named group) for each building you want results for. Name it clearly, for example [[Building_A]].",
            `Neighbours, ground, trees and anything you only need for shadows go on their own layers. Layer names containing words such as ${contextWords} start as Context automatically.`,
            `Glass on its own layer or material, named with ${glassWords} (or made transparent, opacity below ${GLASS_OPACITY}).`,
            "Real size, in metres or millimetres, from a format that stores its units (3DM, IFC, glTF, DAE). If you export OBJ or STL, choose the unit on export and check it in Noor.",
            "Closed solids where you can, no duplicate faces, no hidden or construction geometry, and simple masses for furniture and trees.",
            "Know which way north is: Noor does not read it from the file. Check the north arrow after opening and set the north angle if needed.",
          ] },
          { k: "p", t: "After opening, always look at the Import report in the Model panel: size, units, up axis and layer list tell you at once if something is off." },
        ],
      },
      {
        id: "formats", title: "2. Which format to choose",
        blocks: [
          { k: "p", t: "Pick the richest format your program can write. Rich formats carry units, layers and material transparency, which Noor uses." },
          { k: "table", head: ["Format", "Use it for", "Units and up axis", "What Noor sees"], rows: [
            ["[[.3dm]]", "Rhino and Grasshopper. The best choice.", "Units from the file; Z-up", "Layers (with sub-layer paths), objects, blocks, material transparency. Hidden objects and layers off are skipped; curves and points are ignored."],
            ["[[.ifc]]", "Revit, Archicad and other BIM programs.", "Project length unit; Z-up", "One layer per storey and IFC class. Windows and curtain-wall glass found automatically. Furniture and building services left out by default."],
            ["[[.dae]]", "SketchUp (Pro) and other programs.", "Units and up axis from the file", "Top-level groups become layers. Safest choice from SketchUp."],
            ["[[.obj]]", "SketchUp, Blender, 3ds Max and most others.", "No units stored: guessed. Up axis detected.", "Groups or objects become layers. Open the .mtl together with the .obj to keep colours and transparency."],
            ["[[.glb]] [[.gltf]]", "Blender and web tools.", "Metres, Y-up (by definition)", "Top-level nodes become layers. Use .glb, or a .gltf with the data inside; a .gltf with a separate .bin is refused."],
            ["[[.fbx]]", "3ds Max, Maya, Blender.", "Unit and up axis from the file settings; centimetres if missing", "Top-level nodes become layers."],
            ["[[.stl]]", "Last resort.", "No units stored: guessed. Up axis detected.", "No materials. A binary STL is one lump; an ASCII STL gives one layer per named solid. Noor can only split each into connected pieces, and cannot find glass."],
            ["[[.ply]] [[.3ds]]", "Rare. Only if nothing else is possible.", "No units stored: guessed.", "PLY has no layers. 3DS: each named mesh becomes a layer."],
            ["[[.noorlink]]", "Made by Noor's live link with Rhino 8 or Revit 2027 (Model panel, Live link); a saved project keeps it as its model.", "Metres; Z-up", "Rhino layers or Revit categories, objects, materials and glass. Revit site categories start as context."],
          ] },
          { k: "p", t: "Not accepted: [[.skp]] (export from SketchUp as DAE or OBJ) and [[.dwg]] / [[.dxf]] (export the 3D model as 3DM, IFC, OBJ or DAE). Texture images are ignored." },
        ],
      },
      {
        id: "units", title: "3. Units, north and location",
        blocks: [
          { k: "p", t: "Model at real size, in metres or millimetres. Noor measures in metres internally, so a model that is 10 times too big gives wrong shadows and sun hours." },
          { k: "h4", t: "How Noor finds the units" },
          { k: "table", head: ["Format", "Where the unit comes from", "If it cannot be found"], rows: [
            ["3DM", "The model units of the Rhino file (mm, cm, m, in, ft).", "Other units, such as kilometres, are read as metres, with a warning."],
            ["IFC", "The project length unit.", "Read as metres, with a warning."],
            ["glTF / GLB", "Always metres.", "-"],
            ["DAE", "The [[<unit meter>]] value in the file.", "Read as metres."],
            ["FBX", "The unit scale in the file settings.", "Read as centimetres (the FBX default), with a warning."],
            ["OBJ, STL, PLY, 3DS", "Not stored. Noor tries metres, millimetres and centimetres and keeps one that gives a plausible building (2 to 600 m tall, 1 m to 20 km wide). If several fit, the one whose smallest details are closest to 15 cm wins.", "If none fits (a flat model, for example), the plan size alone decides, metres first. If even that fails, millimetres are chosen when they make the plan under 20 km, otherwise metres. Inches and feet are never guessed."],
          ] },
          { k: "p", t: `When the unit is a guess, the Model panel says so. If the size looks wrong, change it in ${sizeFix}. A warning also appears when the model is taller than 300 m or lower than 1.5 m.` },
          { k: "svg", id: "north", cap: "Plan view of a Z-up model. North is the +Y direction, east is +X. In Y-up files north is the file's -Z direction." },
          { k: "h4", t: "North" },
          { k: "p", t: `Noor does not read a north direction from the file. It assumes the top of the plan (+Y) is north. If your site is rotated, either rotate the model so +Y is north before exporting, or enter the angle in ${S.rail.site} > ${S.site.north}. Always check the north arrow in the 3D view.` },
          { k: "h4", t: "Location" },
          { k: "p", t: `The city and its sun and climate come from the ${S.rail.site} panel, not from the file. Where the model sits in the file does not matter: Noor moves it to the origin for you (centred in plan, its ground at z = 0: the ground floor storey of an IFC file, else the lowest point; correct it with the ground level in the Model panel if the model has a basement or footings), keeping everything in its place relative to everything else. Files far from the origin, such as georeferenced ones, are handled in double precision. Do not move or scale parts of the model separately before exporting.` },
          { k: "methods", section: "model", t: S.methods.link },
        ],
      },
      {
        id: "context", title: "4. Separating the building from its context",
        blocks: [
          { k: "p", t: "Noor gives results only to Analysis geometry. Context geometry (neighbours, ground, trees) only casts shadows. So Noor must know which is which. The easiest way is to separate them in your model." },
          { k: "svg", id: "layers", cap: "One layer per building you want results for. Everything else on context layers." },
          { k: "h4", t: "Before exporting" },
          { k: "ol", items: [
            "Make one layer (or one named group) for each building. Do not mix two buildings on one layer.",
            `Put neighbours, terrain, roads and trees on separate layers. Names with one of the words ${contextWords} (a whole word, also as a plural, in any case: [[Context_Trees]], [[NeighbourBuildings]], but not [[Composite]] or [[Ground Floor]]) are set to Context on import; other layers start as Analysis. In IFC files the class decides: [[IfcSite]] and [[IfcGeographicElement]] start as Context.`,
            "Keep the building you study complete: all its floors, roof, parapets, balconies, overhangs and shading devices, because they change the shadow.",
            "Keep context simple: boxes or simple masses are enough.",
            "Studying one apartment on an upper floor? Model it at its real height, with the floors above and below as simple masses and the neighbouring buildings, all in the same file. Noor keeps their heights relative to each other. An apartment on its own, with nothing around it, gets the same sun on the 10th floor as on the ground.",
            "Remove what you do not need (other design options, interiors of context buildings).",
          ] },
          { k: "h4", t: "How Noor separates buildings inside one layer" },
          { k: "p", t: "Objects stay as they are in the file: each Rhino object, IFC element or glTF/FBX/DAE mesh is one object. Only a layer that holds a single object is cut into connected pieces: an STL, a whole site saved as one mesh, and every OBJ group (in an OBJ each group is its own layer with one object):" },
          { k: "ul", items: [
            "Closed shells (watertight solids) become one piece each, even when houses touch along a party wall.",
            "Open surfaces (single walls, ground, roofs without walls) are joined to everything they touch.",
          ] },
          { k: "p", t: "Where this fails:" },
          { k: "ul", items: [
            "Buildings made of open surfaces that touch each other or the ground are joined into one big piece. Keep the ground on its own layer.",
            "A building modelled as several closed solids (walls, slabs and roof saved separately) is cut into several pieces.",
          ] },
          { k: "h4", t: "Fixing it inside Noor" },
          { k: "ol", items: [
            `In the Model panel, switch a whole layer between ${R.analysis} and ${R.context}.`,
            `Turn on ${A.toggle}. Click an object, or Shift + drag a box or lasso, with the target ${A.markContext} or ${A.markAnalysis}. A box dragged left to right takes what is entirely inside it; right to left takes everything it touches.`,
            `With the target ${A.select}, pick several pieces and press ${A.group}. They then act as one building. ${A.split} undoes it. Ctrl+Z undoes any step.`,
            `If objects sit on top of each other with the same footprint (floors of one building), Noor offers to group each stack. It only suggests; nothing is grouped by itself. The suggestion is not offered for IFC files.`,
          ] },
          { k: "note", t: "IFC layers are named by storey and class, not by building. If an IFC contains several buildings, mark the neighbours as Context by clicking, or leave them out of the export." },
        ],
      },
      {
        id: "glass", title: "5. Glass and windows",
        blocks: [
          { k: "p", t: "Glass is marked in Noor as a material class and shown in pale blue. It matters when you let sunlight through glass (see below)." },
          { k: "svg", id: "glass", cap: "Windows on their own layer or material, named so that Noor can recognise them." },
          { k: "h4", t: "How Noor finds glass" },
          { k: "ul", items: [
            `Names: a material or layer name that contains any of ${glassWords} (any case, anywhere in the name), so "Fiberglass" counts as glass too. A "window" name that also names an opaque part (frame, sill, mullion, transom, lintel, jamb, reveal, handle) is not glass unless it also says glass: "Window_frames" is not glass, "Window glass" is. Object names are not checked.`,
            `Transparency: a source opacity below ${GLASS_OPACITY}. That is the .mtl [[d]] or [[Tr]] value in OBJ, alpha in glTF, colour alpha in IFC, and the transparency of the Rhino render material (opacity = 1 - transparency). A see-through material is not glass when its material or object name contains any of ${notGlassWords}: water, pools and room or space volumes are often drawn see-through.`,
            "IFC: every IfcWindow (its transparent parts; the whole window if none is transparent) and every IfcPlate inside an IfcCurtainWall. IFC layer names are not used for glass.",
          ] },
          { k: "h4", t: "What to do when exporting" },
          { k: "ul", items: [
            "Put windows and glazing on a layer called Glass or Windows, or give them a material with a name such as [[Glass]] or [[Glazing]]. Make that material transparent.",
            "Keep frames, sills and mullions on a different layer or material so they are not counted as glass.",
            `In Revit and Archicad, export real windows and curtain walls; Noor reads the IFC classes.`,
          ] },
          { k: "h4", t: "When it goes wrong" },
          { k: "p", t: `Glass detection follows rules, so a frame named "window" or a tinted opaque panel can be wrong. Look for the pale-blue surfaces. Turn on ${A.toggle}, choose the target ${G.mark} and click an object to mark or unmark it (Shift + drag for many).` },
          { k: "h4", t: `The setting "${G.transmits}"` },
          { k: "p", t: "Off by default, as in Ladybug: glass casts shadows and blocks the sun like any wall. On: glass casts no shadow at all and sun passes through completely (its tint and transmittance are not applied). The setting applies to sun hours and radiation alike, and exports state which one was used." },
          { k: "methods", section: "model", t: S.methods.link },
        ],
      },
      {
        id: "clean", title: "6. Clean geometry",
        blocks: [
          { k: "ul", items: [
            "Closed solids where possible. In a layer that holds a single object, Noor separates buildings by closed shells and turns a closed shell saved inside out to face outwards (the import report counts them).",
            "Open surfaces are fine for results, because building surfaces are tested from both sides, but they cannot be separated into buildings automatically.",
            "Keep the ground facing up. The ground is tested from its upper side only.",
            "No duplicate or overlapping faces. They double the work and confuse the splitting, because an edge shared by three or more faces is read as a party wall.",
            "Delete hidden and construction geometry: section planes, cutting solids, helper boxes, old options. Anything exported casts a shadow. In Rhino, objects that are hidden or on layers that are off are skipped; other programs may export them.",
            "Simplify very detailed parts: furniture, cars, people and trees as simple masses. Every extra million triangles costs import and analysis time without changing the sun on the building.",
            "Curves, points, text and dimensions are ignored. Only surfaces count.",
          ] },
        ],
      },
      {
        id: "big", title: "7. Big models: hotels, hospitals, districts",
        blocks: [
          { k: "ul", items: [
            "Export the envelope only: facade, roof, floors that matter for the shape, balconies and shading. Interior walls, rooms and equipment do not change the sun on the outside.",
            `IFC: furniture and building services (pipes, ducts, lights, equipment) are left out by default and the import report lists what was left out. Roof equipment such as tanks, solar devices, chillers and cooling towers, and anything modelled as a proxy, is always kept. To include everything, switch on "${R.ifcServices}" and press "${R.reimport}".`,
            "Split huge sites in two: the area you analyse, modelled in detail, and the surroundings, simplified to massing boxes on Context layers.",
            `Files larger than ${GB} GB are refused. Above ${EDGE_M} million triangles the edge lines are switched off to keep the view smooth.`,
            "Import runs in the background with a progress bar and can be cancelled.",
            "For results on huge models, give Noor a smaller analysis area and let the rest be context: only Analysis surfaces get a grid of cells.",
          ] },
        ],
      },
      {
        id: "apps", title: "8. Step by step for each program",
        blocks: [
          { k: "note", t: "Menu names change between versions. Where a name is only a hint, it says so. Names for Revit were checked against Autodesk's Revit 2025 IFC export help; those for SketchUp against SketchUp's OBJ export help; those for Rhino against the Rhino 8 Save help." },
          { k: "h4", t: "Rhino and Grasshopper (3DM)" },
          { k: "ol", items: [
            "Check Document Properties > Units: model in metres or millimetres, at real size.",
            "One layer per building, for example [[Building_A]]. Put context on layers such as [[Context]] or [[Neighbours]], and ground on [[Terrain]]. Sub-layers are read with their full path.",
            "Windows on a layer [[Glass]], or give them a transparent render material.",
            "Delete or hide what you do not need. Blocks are fine; they are expanded.",
            "Use Save As and choose .3dm. Do not tick \"Save small\" (it deletes the render meshes): Noor reads the meshes stored in the file. Without them it meshes flat Breps and extrusions itself, but curved ones cannot be shown. Do not tick \"Save geometry only\" either: it drops layers, materials and units. If Noor reports objects without a display mesh, shade a viewport and save again.",
            "Grasshopper: bake the geometry to named layers (bake meshes or Breps, not curves), then save the 3DM.",
          ] },
          { k: "h4", t: "SketchUp (DAE or OBJ)" },
          { k: "ol", items: [
            "Make each building a group and name it in Entity Info. Make the context a different group. Delete or hide what you do not need. SketchUp does not write layers (tags) as Noor layers, so groups are what separate things.",
            "Give glass a transparent material called [[Glass]].",
            "In SketchUp Pro: File > Export > 3D Model. Choose Collada (.dae): units and up axis are written in the file, so Noor reads them correctly.",
            "For OBJ, open Options: tick Triangulate All Faces, untick Export Two-Sided Faces (it doubles every face), untick Export Edges and Export Texture Maps, and set Units to Meters (or Millimeters). Noor only guesses metres, millimetres or centimetres, never inches or feet. Ticking Swap YZ Coordinates (Y Is Up) matches Noor's default for OBJ.",
            "After opening, check the layer list. If it shows only one layer, split with the Assign tools or export as DAE.",
          ] },
          { k: "h4", t: "Revit (IFC)" },
          { k: "ol", items: [
            "Make a 3D view that shows only what Noor needs: the building envelope and the context. Hide furniture, MEP, rooms and annotations.",
            "File tab > Export > IFC. In Modify setup, on the General tab, choose IFC 2x3 Coordination View 2.0 or IFC4 Reference View. Split Walls, Columns, Ducts by Level (also on the General tab) is optional and not needed.",
            "On the Additional Content tab, tick Export only elements visible in view and choose your 3D view. Leave Export rooms in 3D views and Export 2D plan view elements off.",
            "On the Level of Detail tab, Low or Medium is enough for sun studies.",
            "Windows are exported as IfcWindow and curtain walls as IfcCurtainWall; Noor treats their glass panels (IfcPlate) as glass. Check the pale-blue surfaces after opening.",
            "Noor opens one file. If the neighbours are linked models, include them in the one IFC (Additional Content tab, Linked Files: export in the same IfcProject or IfcSite, not as separate IFCs) or model them as simple masses. The IFC layer named IfcSite counts as Context, because its name contains \"site\".",
          ] },
          { k: "h4", t: "Archicad (IFC)" },
          { k: "ol", items: [
            "Show only what you want to export: use a layer combination or a 3D view that shows the envelope and the context.",
            "File > Save As and choose IFC, or the IFC export under File > Interoperability (the name depends on the version). Choose an IFC translator such as a Coordination View or Design Transfer one, and check what its settings export (look for options on visible elements, furniture and MEP).",
            "Open the result and check the import report, as with any IFC. This part is kept general because menu names differ between Archicad versions.",
          ] },
          { k: "h4", t: "Blender, 3ds Max, other programs" },
          { k: "ul", items: [
            "Export GLB (units are metres, Y-up), or OBJ with the unit set to metres, or FBX.",
            "Name collections or objects after the buildings, and name transparent materials [[Glass]].",
          ] },
        ],
      },
      {
        id: "trouble", title: "9. Troubleshooting",
        blocks: [
          { k: "table", head: ["Symptom", "Likely cause", "Fix"], rows: [
            ["The whole site is one building.", "Everything is on one layer or in one object, and open surfaces touch each other or the ground.", `One layer per building. In Noor: ${A.title}, then ${A.markContext}.`],
            ["One building is in several pieces.", "It is made of several closed solids (separate slabs, walls, roof).", `Select the pieces and press ${A.group}, or accept the stacked-floors suggestion. Or join the solids in your program.`],
            ["The model is tiny or huge.", "Units missing in the file and guessed wrongly, or the model was not at real size.", `Change ${S.units} in the Model panel. Next time export in metres, or from a format that stores units.`],
            ["The model lies on its side, or north is wrong.", "The up axis was guessed, or the model is not oriented to north.", `Change ${S.upAxis}. Set ${S.site.north} in the ${S.rail.site} panel.`],
            ["Surfaces look dark or inside out.", "Open surfaces were saved with flipped faces. Noor draws both sides, and sun hours test both, so results are not wrong.", "Flip them in your program (Rhino: Dir; SketchUp: Reverse Faces). A ground facing down gets no results: flip it."],
            ["Glass is not detected.", `The name has none of the glass words and the material is opaque.`, `Rename the material or layer, make it transparent, or mark it with the ${G.mark} target.`],
            ["Frames are shown as glass.", "A frame uses a transparent material, or a material or layer named \"window\" without saying frame, sill or mullion.", `Rename it (for example \"Window_frame\"), make it opaque, or click it with the ${G.mark} target to unmark it.`],
            ["Neighbours get results.", "They are on an Analysis layer, or on the same layer as the building.", `Name the layer with a context word, switch it to ${R.context}, or mark the objects by clicking.`],
            ["Colours are missing from an OBJ.", "The .mtl file was not opened with it.", "Select the .obj and the .mtl together when opening."],
            ["\"Rhino objects had no display mesh\".", "The 3DM was saved without display meshes.", "Shade a viewport in Rhino, save without \"Save small\", open again."],
            ["Import is slow.", "Interiors, furniture, services or very detailed objects.", "Export the envelope only, leave services out, simplify details. Cancel with the button in the Model panel."],
          ] },
        ],
      },
    ],
  };
}

function arabic(S: Strings): GuideContent {
  const A = S.assign, G = S.glass, R = S.report;
  return {
    title: "تجهيز النموذج",
    button: "كيف تجهّز النموذج",
    intro: "لا تزيد دقة نور على دقة النموذج الذي يُعطى له. تشرح هذه الصفحات كيف تصدّر من برنامج التصميم حتى يجد نور الحجم الصحيح والمباني الصحيحة والزجاج الصحيح. عشر دقائق هنا توفّر كثيراً من التصحيح لاحقاً.",
    contents: "المحتويات",
    print: "طباعة",
    close: "إغلاق",
    sections: [
      {
        id: "checklist", title: "١. قائمة تحقق سريعة",
        blocks: [
          { k: "ul", items: [
            "ملف واحد ونموذج واحد. يفتح نور نموذجاً واحداً في كل مرة، لذا يجب أن تكون المباني ومحيطها في الملف نفسه.",
            "طبقة واحدة (أو مجموعة مسمّاة) لكل مبنى تريد نتائجه. سمِّها بوضوح، مثل [[Building_A]].",
            `المباني المجاورة والأرض والأشجار وكل ما تحتاجه للظلال فقط توضع على طبقات خاصة بها. الطبقات التي تحوي أسماؤها كلمات مثل ${contextWords} تبدأ كسياق تلقائياً.`,
            `الزجاج على طبقة أو مادة خاصة به، باسم يحوي إحدى الكلمات ${glassWords} (أو يُجعل شفافاً بعتامة أقل من ${GLASS_OPACITY}).`,
            "الحجم الحقيقي بالمتر أو المليمتر، وبصيغة تحفظ الوحدات (3DM أو IFC أو glTF أو DAE). عند تصدير OBJ أو STL اختر الوحدة أثناء التصدير وتحقق منها في نور.",
            "مجسمات مغلقة قدر الإمكان، دون أوجه مكررة، ودون هندسة مخفية أو هندسة رسم مساعدة، وكتل بسيطة للأثاث والأشجار.",
            "اعرف اتجاه الشمال: لا يقرؤه نور من الملف. تحقق من سهم الشمال بعد الفتح واضبط زاوية الشمال عند الحاجة.",
          ] },
          { k: "p", t: "بعد الفتح انظر دائماً إلى تقرير الاستيراد في لوحة النموذج: الأبعاد والوحدات والمحور العمودي وقائمة الطبقات تكشف فوراً أي خلل." },
        ],
      },
      {
        id: "formats", title: "٢. أي صيغة تختار",
        blocks: [
          { k: "p", t: "اختر أغنى صيغة يستطيع برنامجك كتابتها. الصيغ الغنية تحمل الوحدات والطبقات وشفافية المواد، وهي ما يستخدمه نور." },
          { k: "table", head: ["الصيغة", "تُستخدم مع", "الوحدات والمحور العمودي", "ما يراه نور"], rows: [
            ["[[.3dm]]", "رينو وغراسهوبر. الخيار الأفضل.", "الوحدات من الملف؛ المحور Z عمودي", "الطبقات (مع مسار الطبقات الفرعية) والعناصر والكتل وشفافية المواد. تُتجاوز العناصر المخفية والطبقات المطفأة، وتُهمل المنحنيات والنقاط."],
            ["[[.ifc]]", "ريفيت وأرشيكاد وبرامج BIM الأخرى.", "وحدة الطول في المشروع؛ المحور Z عمودي", "طبقة لكل طابق وصنف IFC. تُكتشف النوافذ وزجاج الواجهات الستارية تلقائياً. يُستبعد الأثاث وخدمات المبنى افتراضياً."],
            ["[[.dae]]", "سكتش أب (Pro) وغيره.", "الوحدات والمحور العمودي من الملف", "المجموعات العليا تصبح طبقات. الخيار الأسلم من سكتش أب."],
            ["[[.obj]]", "سكتش أب وبلندر وثري دي ماكس ومعظم البرامج.", "الوحدات غير مخزنة: تُخمَّن. يُكتشف المحور العمودي.", "المجموعات أو العناصر تصبح طبقات. افتح ملف [[.mtl]] مع [[.obj]] للحفاظ على الألوان والشفافية."],
            ["[[.glb]] [[.gltf]]", "بلندر وأدوات الويب.", "متر، والمحور Y عمودي (بالتعريف)", "العقد العليا تصبح طبقات. استخدم [[.glb]] أو [[.gltf]] ببياناته داخله؛ يُرفض [[.gltf]] الذي له ملف [[.bin]] منفصل."],
            ["[[.fbx]]", "ثري دي ماكس ومايا وبلندر.", "الوحدة والمحور العمودي من إعدادات الملف؛ سنتيمتر إن غابت", "العقد العليا تصبح طبقات."],
            ["[[.stl]]", "الملاذ الأخير.", "الوحدات غير مخزنة: تُخمَّن. يُكتشف المحور العمودي.", "بلا مواد. ملف STL الثنائي كتلة واحدة، أما ملف STL النصي (ASCII) فيعطي طبقة لكل مجسم مسمّى. لا يستطيع نور إلا تقسيم كل منها إلى أجزاء متصلة، ولا يستطيع إيجاد الزجاج."],
            ["[[.ply]] [[.3ds]]", "نادرة. فقط إن لم يتوفر غيرها.", "الوحدات غير مخزنة: تُخمَّن.", "PLY بلا طبقات. في 3DS يصبح كل مجسم مسمّى طبقة."],
            ["[[.noorlink]]", "يصنعه الربط المباشر في نور مع رينو 8 أو ريفيت 2027 (لوحة النموذج، الربط المباشر)؛ ويحفظه المشروع نموذجاً له.", "متر؛ المحور Z عمودي", "طبقات رينو أو فئات ريفيت، والعناصر والمواد والزجاج. تبدأ فئات الموقع في ريفيت كسياق."],
          ] },
          { k: "p", t: "غير مقبول: [[.skp]] (صدّر من سكتش أب بصيغة DAE أو OBJ) و[[.dwg]] / [[.dxf]] (صدّر النموذج ثلاثي الأبعاد بصيغة 3DM أو IFC أو OBJ أو DAE). تُهمل صور الخامات." },
        ],
      },
      {
        id: "units", title: "٣. الوحدات والشمال والموقع",
        blocks: [
          { k: "p", t: "اعمل النموذج بالحجم الحقيقي، بالمتر أو المليمتر. يقيس نور داخلياً بالمتر، فالنموذج الأكبر عشر مرات يعطي ظلالاً وساعات شمس خاطئة." },
          { k: "h4", t: "كيف يجد نور الوحدات" },
          { k: "table", head: ["الصيغة", "مصدر الوحدة", "إذا لم توجد"], rows: [
            ["3DM", "وحدات النموذج في ملف رينو (مم، سم، م، إنش، قدم).", "الوحدات الأخرى، كالكيلومتر، تُقرأ أمتاراً مع تحذير."],
            ["IFC", "وحدة الطول في المشروع.", "تُقرأ أمتاراً مع تحذير."],
            ["glTF / GLB", "دائماً بالمتر.", "-"],
            ["DAE", "قيمة [[<unit meter>]] في الملف.", "تُقرأ أمتاراً."],
            ["FBX", "مقياس الوحدة في إعدادات الملف.", "تُقرأ سنتيمترات (الافتراضي في FBX) مع تحذير."],
            ["OBJ وSTL وPLY و3DS", "غير مخزنة. يجرّب نور المتر والمليمتر والسنتيمتر ويبقي ما يعطي مبنى معقولاً (ارتفاع من 2 إلى 600 م، وعرض من 1 م إلى 20 كم). إن صلح أكثر من واحد يفوز ما كانت أصغر تفاصيله الأقرب إلى 15 سم.", "إن لم يصلح أي منها (كنموذج مسطّح مثلاً) يُحكم بأبعاد المسقط وحدها مع تقديم المتر. فإن لم يصلح ذلك أيضاً اختير المليمتر إذا جعل المسقط أقل من 20 كم، وإلا المتر. لا تُخمَّن البوصات والأقدام أبداً."],
          ] },
          { k: "p", t: `عندما تكون الوحدة تخميناً تقول لوحة النموذج ذلك. إن بدا الحجم خاطئاً فغيّرها في ${S.units}. يظهر تحذير أيضاً إذا زاد ارتفاع النموذج على 300 م أو قلّ عن 1.5 م.` },
          { k: "svg", id: "north", cap: "مسقط لنموذج محوره العمودي Z. الشمال هو اتجاه +Y والشرق +X. في الملفات ذات المحور العمودي Y الشمال هو اتجاه -Z في الملف." },
          { k: "h4", t: "الشمال" },
          { k: "p", t: `لا يقرأ نور اتجاه الشمال من الملف. يفترض أن أعلى المسقط (+Y) هو الشمال. إن كان نموذجك مُداراً عن الشمال فأدِره قبل التصدير ليكون +Y شمالاً، أو أدخل الزاوية في ${S.rail.site} > ${S.site.north}. تحقق دائماً من سهم الشمال في العرض ثلاثي الأبعاد.` },
          { k: "h4", t: "الموقع" },
          { k: "p", t: `المدينة وما يتبعها من شمس ومناخ تأتي من لوحة ${S.rail.site} لا من الملف. ومكان النموذج داخل الملف لا يهم: ينقله نور إلى نقطة الأصل (في منتصف المسقط وأرضه عند z = 0: الطابق الأرضي في ملف IFC، وإلا فأخفض نقطة فيه؛ صحّحها بمنسوب الأرض في لوحة النموذج إن كان في النموذج قبو أو أساسات) مع إبقاء كل شيء في مكانه بالنسبة لغيره. الملفات البعيدة عن نقطة الأصل، كالمرجعة جغرافياً، تُعالج بدقة مضاعفة. لا تحرّك أجزاء من النموذج أو تغيّر مقياسها كلاً على حدة قبل التصدير.` },
          { k: "methods", section: "model", t: S.methods.link },
        ],
      },
      {
        id: "context", title: "٤. فصل المبنى عن محيطه",
        blocks: [
          { k: "p", t: "يعطي نور النتائج لهندسة التحليل فقط. أما هندسة السياق (المباني المجاورة والأرض والأشجار) فتُلقي ظلالاً فقط. لذلك يجب أن يميّز نور بينهما. أسهل طريقة هي الفصل بينهما في نموذجك." },
          { k: "svg", id: "layers", cap: "طبقة لكل مبنى تريد نتائجه. وكل ما عداه على طبقات السياق." },
          { k: "h4", t: "قبل التصدير" },
          { k: "ol", items: [
            "اصنع طبقة (أو مجموعة مسمّاة) لكل مبنى. لا تخلط مبنيين على طبقة واحدة.",
            `ضع المباني المجاورة والتضاريس والطرق والأشجار على طبقات منفصلة. الأسماء التي فيها إحدى الكلمات ${contextWords} (كلمة كاملة، ومع الجمع، بأي حالة أحرف: [[Context_Trees]] و[[NeighbourBuildings]]، لا [[Composite]] ولا [[Ground Floor]]) تُضبط سياقاً عند الاستيراد؛ وتبدأ بقية الطبقات تحليلاً. وفي ملفات IFC يحكم الصنف: [[IfcSite]] و[[IfcGeographicElement]] تبدآن سياقاً.`,
            "أبقِ المبنى الذي تدرسه كاملاً: كل طوابقه وسطحه ودروات السطح والشرفات والبروزات وعناصر التظليل، لأنها تغيّر الظل.",
            "اجعل السياق بسيطاً: تكفي الصناديق أو الكتل البسيطة.",
            "تدرس شقة واحدة في طابق علوي؟ نمذِجها على ارتفاعها الحقيقي، مع الطوابق التي فوقها وتحتها ككتل بسيطة والمباني المجاورة، كلها في الملف نفسه. يحافظ نور على ارتفاعاتها بعضها نسبةً إلى بعض. أما الشقة وحدها دون ما يحيط بها فتنال الشمس نفسها في الطابق العاشر كما على الأرض.",
            "احذف ما لا تحتاجه (خيارات التصميم الأخرى، وداخل المباني المجاورة).",
          ] },
          { k: "h4", t: "كيف يفصل نور المباني داخل طبقة واحدة" },
          { k: "p", t: "تبقى العناصر كما هي في الملف: كل عنصر رينو أو عنصر IFC أو مجسم glTF/FBX/DAE هو عنصر واحد. ولا تُقطَّع إلى أجزاء متصلة إلا الطبقة التي تحوي عنصراً واحداً: ملف STL، أو موقع كامل محفوظ كمجسم واحد، وكل مجموعة في ملف OBJ (ففي OBJ تكون كل مجموعة طبقة مستقلة فيها عنصر واحد):" },
          { k: "ul", items: [
            "القشور المغلقة (المجسمات المحكمة) تصبح كل منها قطعة، حتى لو تلاصقت البيوت على جدار مشترك.",
            "الأسطح المفتوحة (جدران مفردة، أرض، أسطح بلا جدران) تُوصل بكل ما تلمسه.",
          ] },
          { k: "p", t: "وهذا يفشل في الحالات التالية:" },
          { k: "ul", items: [
            "المباني المكوّنة من أسطح مفتوحة تتلامس مع بعضها أو مع الأرض تُوصل في قطعة كبيرة واحدة. أبقِ الأرض على طبقة خاصة.",
            "المبنى المنمذج بعدة مجسمات مغلقة (جدران وبلاطات وسقف محفوظة منفصلة) يُقطَّع إلى عدة قطع.",
          ] },
          { k: "h4", t: "الإصلاح داخل نور" },
          { k: "ol", items: [
            `في لوحة النموذج بدّل طبقة كاملة بين ${R.analysis} و${R.context}.`,
            `فعّل «${A.toggle}». انقر على عنصر، أو اسحب مربعاً أو تحديداً حراً مع Shift، والهدف «${A.markContext}» أو «${A.markAnalysis}». المربع المسحوب من اليسار إلى اليمين يأخذ ما يقع بالكامل داخله، ومن اليمين إلى اليسار يأخذ كل ما يلمسه.`,
            `مع الهدف «${A.select}» اختر عدة قطع واضغط «${A.group}». تعمل عندئذ كمبنى واحد. و«${A.split}» يتراجع عن ذلك. Ctrl+Z يتراجع عن أي خطوة.`,
            "إذا تراكبت عناصر فوق بعضها بالمسقط نفسه (طوابق مبنى واحد) يقترح نور تجميع كل مجموعة. هو يقترح فقط؛ لا يُجمَّع شيء من تلقاء نفسه. ولا يُعرض هذا الاقتراح لملفات IFC.",
          ] },
          { k: "note", t: "طبقات IFC تُسمّى بالطابق والصنف لا بالمبنى. إن احتوى ملف IFC عدة مبانٍ فحدّد المباني المجاورة كسياق بالنقر، أو اتركها خارج التصدير." },
        ],
      },
      {
        id: "glass", title: "٥. الزجاج والنوافذ",
        blocks: [
          { k: "p", t: "يُعلَّم الزجاج في نور كصنف مادة ويظهر بالأزرق الفاتح. وهو مهم عند السماح بمرور ضوء الشمس عبر الزجاج (انظر أدناه)." },
          { k: "svg", id: "glass", cap: "النوافذ على طبقة أو مادة خاصة بها، باسم يستطيع نور التعرف عليه." },
          { k: "h4", t: "كيف يجد نور الزجاج" },
          { k: "ul", items: [
            `الأسماء: اسم مادة أو طبقة يحوي إحدى الكلمات ${glassWords} (بأي حالة أحرف وفي أي موضع من الاسم)، فيُعدّ [[Fiberglass]] زجاجاً أيضاً. أما الاسم الذي فيه «window» ويسمّي معه جزءاً معتماً (frame أو sill أو mullion أو transom أو lintel أو jamb أو reveal أو handle) فلا يُعدّ زجاجاً ما لم يذكر الزجاج صراحة: [[Window_frames]] ليس زجاجاً، و[[Window glass]] زجاج. لا تُفحص أسماء العناصر.`,
            `الشفافية: عتامة المصدر أقل من ${GLASS_OPACITY}. وهي قيمة [[d]] أو [[Tr]] في ملف mtl لـ OBJ، وألفا في glTF، وألفا اللون في IFC، وشفافية مادة العرض في رينو (العتامة = 1 - الشفافية). ولا تُعدّ المادة الشفافة زجاجاً إذا احتوى اسم مادتها أو اسم العنصر إحدى الكلمات ${notGlassWords}: فالماء والمسابح وأحجام الغرف والفراغات تُرسم شفافة كثيراً.`,
            "IFC: كل IfcWindow (أجزاؤه الشفافة، أو النافذة كلها إن لم يكن فيها جزء شفاف) وكل IfcPlate داخل IfcCurtainWall. لا تُستخدم أسماء طبقات IFC للزجاج.",
          ] },
          { k: "h4", t: "ما تفعله عند التصدير" },
          { k: "ul", items: [
            "ضع النوافذ والتزجيج على طبقة اسمها [[Glass]] أو [[Windows]]، أو أعطها مادة باسم مثل [[Glass]] أو [[Glazing]]. واجعل المادة شفافة.",
            "أبقِ الإطارات والعتبات والقوائم على طبقة أو مادة أخرى كي لا تُعدّ زجاجاً.",
            "في ريفيت وأرشيكاد صدّر النوافذ والواجهات الستارية الحقيقية؛ يقرأ نور أصناف IFC.",
          ] },
          { k: "h4", t: "عندما يخطئ" },
          { k: "p", t: `يعمل اكتشاف الزجاج بقواعد، فقد يخطئ مع إطار اسمه «window» أو لوح معتم ملوّن. انظر إلى الأسطح الزرقاء الفاتحة. فعّل «${A.toggle}» واختر الهدف «${G.mark}» وانقر على عنصر لتعليمه أو إلغاء تعليمه (Shift مع السحب لعدة عناصر).` },
          { k: "h4", t: `إعداد «${G.transmits}»` },
          { k: "p", t: "مُطفأ افتراضياً كما في Ladybug: يلقي الزجاج ظلالاً ويحجب الشمس مثل أي جدار. وعند التشغيل: لا يلقي الزجاج أي ظل وتمر الشمس عبره كاملة (لا يُطبَّق لونه ولا نفاذيته). ويسري هذا الإعداد على ساعات الشمس والإشعاع معاً، وتذكر ملفات التصدير أي الحالتين استُخدمت." },
          { k: "methods", section: "model", t: S.methods.link },
        ],
      },
      {
        id: "clean", title: "٦. هندسة نظيفة",
        blocks: [
          { k: "ul", items: [
            "مجسمات مغلقة قدر الإمكان. في الطبقة التي تحوي عنصراً واحداً يفصل نور المباني بحسب القشور المغلقة، ويقلب القشرة المغلقة المحفوظة مقلوبة لتواجه الخارج (يعدّها تقرير الاستيراد).",
            "الأسطح المفتوحة مقبولة للنتائج، لأن أسطح المباني تُفحص من الجهتين، لكنها لا تُفصل إلى مبانٍ تلقائياً.",
            "اجعل الأرض متجهة إلى الأعلى. تُفحص الأرض من وجهها العلوي فقط.",
            "لا أوجه مكررة أو متراكبة. فهي تضاعف العمل وتربك التقسيم، لأن حافة تشترك فيها ثلاثة أوجه أو أكثر تُقرأ جداراً مشتركاً.",
            "احذف الهندسة المخفية والمساعدة: مستويات القطع، ومجسمات القص، وصناديق المساعدة، والخيارات القديمة. كل ما يُصدَّر يلقي ظلاً. في رينو تُتجاوز العناصر المخفية والطبقات المطفأة؛ أما برامج أخرى فقد تصدّرها.",
            "بسّط الأجزاء الدقيقة جداً: الأثاث والسيارات والأشخاص والأشجار ككتل بسيطة. كل مليون مثلث إضافي يكلّف وقتاً في الاستيراد والتحليل دون أن يغيّر الشمس على المبنى.",
            "تُهمل المنحنيات والنقاط والنصوص والأبعاد. تُحسب الأسطح فقط.",
          ] },
        ],
      },
      {
        id: "big", title: "٧. النماذج الكبيرة: فنادق ومستشفيات ومناطق",
        blocks: [
          { k: "ul", items: [
            "صدّر الغلاف الخارجي فقط: الواجهة والسطح والطوابق المؤثرة في الشكل والشرفات والتظليل. الجدران الداخلية والغرف والمعدات لا تغيّر الشمس على الخارج.",
            `IFC: يُستبعد الأثاث وخدمات المبنى (الأنابيب ومجاري الهواء والإنارة والمعدات) افتراضياً، ويسرد تقرير الاستيراد ما استُبعد. أما معدات السطح كالخزانات والألواح الشمسية والمبرّدات وأبراج التبريد، وكل ما نُمذج كـ proxy، فيبقى دائماً. لتضمين كل شيء فعّل «${R.ifcServices}» ثم اضغط «${R.reimport}».`,
            "قسّم المواقع الضخمة إلى قسمين: المنطقة التي تحلّلها بتفصيل، والمحيط مبسطاً إلى كتل على طبقات السياق.",
            `تُرفض الملفات الأكبر من ${GB} غيغابايت. وفوق ${EDGE_M} مليون مثلث تُطفأ خطوط الحواف ليبقى العرض سلساً.`,
            "يعمل الاستيراد في الخلفية مع شريط تقدم ويمكن إلغاؤه.",
            "للنتائج على النماذج الضخمة أعطِ نور منطقة تحليل أصغر واترك الباقي سياقاً: فقط أسطح التحليل تحصل على شبكة خلايا.",
          ] },
        ],
      },
      {
        id: "apps", title: "٨. خطوة بخطوة لكل برنامج",
        blocks: [
          { k: "note", t: "تتغير أسماء القوائم بين الإصدارات. وحيثما كان الاسم مجرد إرشاد فهذا مذكور. روجعت أسماء ريفيت على مساعدة Autodesk لتصدير IFC في ريفيت 2025، وأسماء سكتش أب على مساعدة تصدير OBJ في سكتش أب، وأسماء رينو على مساعدة الحفظ في رينو 8." },
          { k: "h4", t: "رينو وغراسهوبر (3DM)" },
          { k: "ol", items: [
            "تحقق من Document Properties > Units: النموذج بالمتر أو المليمتر وبالحجم الحقيقي.",
            "طبقة لكل مبنى، مثل [[Building_A]]. وضع السياق على طبقات مثل [[Context]] أو [[Neighbours]]، والأرض على [[Terrain]]. تُقرأ الطبقات الفرعية بمسارها الكامل.",
            "النوافذ على طبقة [[Glass]]، أو أعطها مادة عرض شفافة.",
            "احذف أو أخفِ ما لا تحتاجه. الكتل (Blocks) مقبولة؛ فهي تُفكّ.",
            "استخدم Save As واختر ‎.3dm. لا تفعّل «Save small» (فهو يحذف شبكات العرض): يقرأ نور الشبكات المخزنة في الملف، وبدونها يُنشئ بنفسه شبكة أجسام Brep والبثق المستوية، أما المنحنية فلا تظهر. ولا تفعّل «Save geometry only» كذلك: فهو يُسقط الطبقات والمواد والوحدات. إن أبلغ نور عن عناصر بلا شبكة عرض فظلّل نافذة عرض واحفظ من جديد.",
            "غراسهوبر: اخبز (Bake) الهندسة إلى طبقات مسمّاة (شبكات أو Breps لا منحنيات)، ثم احفظ ملف 3DM.",
          ] },
          { k: "h4", t: "سكتش أب (DAE أو OBJ)" },
          { k: "ol", items: [
            "اجعل كل مبنى مجموعة (Group) وسمِّها في Entity Info. واجعل السياق مجموعة أخرى. احذف أو أخفِ ما لا تحتاجه. لا يكتب سكتش أب الوسوم (Tags) كطبقات في نور، فالمجموعات هي ما يفصل الأشياء.",
            "أعطِ الزجاج مادة شفافة باسم [[Glass]].",
            "في سكتش أب Pro: File > Export > 3D Model. اختر Collada (‎.dae): تُكتب الوحدات والمحور العمودي في الملف فيقرؤها نور صحيحة.",
            "لصيغة OBJ افتح Options: فعّل Triangulate All Faces، وألغِ Export Two-Sided Faces (فهو يضاعف كل وجه)، وألغِ Export Edges وExport Texture Maps، واجعل Units بالأمتار (Meters) أو المليمترات (Millimeters). لا يخمّن نور إلا المتر والمليمتر والسنتيمتر، ولا يخمّن البوصة أو القدم. وتفعيل Swap YZ Coordinates (Y Is Up) يوافق الافتراضي في نور لصيغة OBJ.",
            "بعد الفتح تحقق من قائمة الطبقات. إن ظهرت طبقة واحدة فقط فاستخدم أدوات التحديد بالنقر للفصل أو صدّر بصيغة DAE.",
          ] },
          { k: "h4", t: "ريفيت (IFC)" },
          { k: "ol", items: [
            "أنشئ منظوراً ثلاثي الأبعاد يعرض ما يحتاجه نور فقط: غلاف المبنى والسياق. أخفِ الأثاث وأنظمة MEP والغرف والتعليقات.",
            "تبويب File > Export > IFC. في Modify setup، على تبويب General، اختر IFC 2x3 Coordination View 2.0 أو IFC4 Reference View. وخيار Split Walls, Columns, Ducts by Level (على تبويب General أيضاً) اختياري وغير لازم.",
            "في تبويب Additional Content فعّل Export only elements visible in view واختر المنظور ثلاثي الأبعاد. اترك Export rooms in 3D views وExport 2D plan view elements مطفأتين.",
            "في تبويب Level of Detail يكفي Low أو Medium لدراسات الشمس.",
            "تُصدَّر النوافذ بصنف IfcWindow والواجهات الستارية بصنف IfcCurtainWall؛ ويعامل نور ألواحها الزجاجية (IfcPlate) كزجاج. تحقق من الأسطح الزرقاء الفاتحة بعد الفتح.",
            "يفتح نور ملفاً واحداً. إن كانت المباني المجاورة نماذج مرتبطة فضمّها في ملف IFC الواحد (تبويب Additional Content، إعداد Linked Files: التصدير في IfcProject أو IfcSite نفسه، لا كملفات IFC منفصلة) أو نمذِجها ككتل بسيطة. وطبقة IFC المسماة IfcSite تُعدّ سياقاً لأن اسمها يحوي «site».",
          ] },
          { k: "h4", t: "أرشيكاد (IFC)" },
          { k: "ol", items: [
            "أظهر ما تريد تصديره فقط: استخدم تركيبة طبقات أو منظوراً ثلاثي الأبعاد يعرض الغلاف والسياق.",
            "File > Save As واختر IFC، أو تصدير IFC تحت File > Interoperability (يختلف الاسم باختلاف الإصدار). اختر مترجم IFC من نوع Coordination View أو Design Transfer، وتحقق مما تصدّره إعداداته (ابحث عن خيارات العناصر المرئية والأثاث وMEP).",
            "افتح الناتج وراجع تقرير الاستيراد كما في أي IFC. بقي هذا الجزء عاماً لأن أسماء القوائم تختلف بين إصدارات أرشيكاد.",
          ] },
          { k: "h4", t: "بلندر وثري دي ماكس وغيرها" },
          { k: "ul", items: [
            "صدّر GLB (الوحدات بالمتر والمحور Y عمودي)، أو OBJ بوحدة المتر، أو FBX.",
            "سمِّ المجموعات أو العناصر بأسماء المباني، وسمِّ المواد الشفافة [[Glass]].",
          ] },
        ],
      },
      {
        id: "trouble", title: "٩. حل المشكلات",
        blocks: [
          { k: "table", head: ["العَرَض", "السبب المحتمل", "الحل"], rows: [
            ["الموقع كله مبنى واحد.", "كل شيء على طبقة واحدة أو في عنصر واحد، وأسطح مفتوحة تتلامس مع بعضها أو مع الأرض.", `طبقة لكل مبنى. في نور: «${A.title}» ثم «${A.markContext}».`],
            ["مبنى واحد في عدة قطع.", "مكوّن من عدة مجسمات مغلقة (بلاطات وجدران وسقف منفصلة).", `اختر القطع واضغط «${A.group}»، أو اقبل اقتراح الطوابق المتراكبة. أو ادمج المجسمات في برنامجك.`],
            ["النموذج صغير جداً أو ضخم جداً.", "الوحدات غائبة عن الملف وخُمّنت خطأً، أو لم يكن النموذج بالحجم الحقيقي.", `غيّر «${S.units}» في لوحة النموذج. وفي المرة القادمة صدّر بالمتر أو بصيغة تحفظ الوحدات.`],
            ["النموذج مستلقٍ على جنبه، أو الشمال خاطئ.", "خُمّن المحور العمودي، أو النموذج غير موجَّه إلى الشمال.", `غيّر «${S.upAxis}». واضبط «${S.site.north}» في لوحة ${S.rail.site}.`],
            ["الأسطح تبدو معتمة أو مقلوبة.", "حُفظت أسطح مفتوحة بأوجه مقلوبة. يرسم نور الوجهين، وساعات الشمس تفحصهما، فالنتائج غير خاطئة.", "اقلبها في برنامجك (رينو: Dir؛ سكتش أب: Reverse Faces). والأرض المتجهة إلى الأسفل لا تعطي نتائج: اقلبها."],
            ["لم يُكتشف الزجاج.", "الاسم لا يحوي أياً من كلمات الزجاج والمادة معتمة.", `غيّر اسم المادة أو الطبقة، أو اجعلها شفافة، أو علّمها بهدف «${G.mark}».`],
            ["الإطارات تظهر كزجاج.", "الإطار يستخدم مادة شفافة، أو مادة أو طبقة اسمها «window» دون ذكر frame أو sill أو mullion.", `غيّر الاسم (مثلاً «Window_frame»)، أو اجعل المادة معتمة، أو انقر عليه بهدف «${G.mark}» لإلغاء التعليم.`],
            ["المباني المجاورة تحصل على نتائج.", "هي على طبقة تحليل، أو على طبقة المبنى نفسه.", `سمِّ الطبقة بكلمة من كلمات السياق، أو بدّلها إلى «${R.context}»، أو علّم العناصر بالنقر.`],
            ["ألوان OBJ مفقودة.", "لم يُفتح ملف mtl معه.", "حدّد ملف obj وملف mtl معاً عند الفتح."],
            ["«عناصر رينو بلا شبكة عرض».", "حُفظ ملف 3DM بدون شبكات العرض.", "ظلّل نافذة عرض في رينو، واحفظ دون «Save small»، وافتح من جديد."],
            ["الاستيراد بطيء.", "داخليات وأثاث وخدمات أو عناصر شديدة التفصيل.", "صدّر الغلاف فقط، واترك الخدمات، وبسّط التفاصيل. ويمكن الإلغاء بالزر في لوحة النموذج."],
          ] },
        ],
      },
    ],
  };
}

export const guideContent: Record<"en" | "ar", GuideContent> = { en: english(en), ar: arabic(ar) };
