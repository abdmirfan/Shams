// What the Revit model looks like to Noor (docs/live-link.md section 8.2).
// Every method runs in a Revit API context (an external event or a command).
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using Autodesk.Revit.DB;
using Noor.Link;

namespace Noor.Link.Revit
{
    /// <summary>
    /// One Revit element becomes one Noor object: its fine-detail 3D geometry (solids triangulated
    /// face by face, family geometry placed by GetInstanceGeometry, meshes as they are), on a layer
    /// named after its category, in metres, in the project's internal coordinates (x, y, z up).
    /// </summary>
    public sealed class RevitSource : IModelSource
    {
        /// <summary>Revit's internal length unit is the foot.</summary>
        public const double FeetToMetres = 0.3048;

        /// <summary>Categories sent to Noor, and the role Noor gives them.</summary>
        public static readonly Dictionary<BuiltInCategory, string> Categories = new Dictionary<BuiltInCategory, string>
        {
            [BuiltInCategory.OST_Walls] = "analysis",
            [BuiltInCategory.OST_Roofs] = "analysis",
            [BuiltInCategory.OST_Floors] = "analysis",
            [BuiltInCategory.OST_Ceilings] = "analysis",
            [BuiltInCategory.OST_Windows] = "analysis",
            [BuiltInCategory.OST_Doors] = "analysis",
            [BuiltInCategory.OST_CurtainWallPanels] = "analysis",
            [BuiltInCategory.OST_CurtainWallMullions] = "analysis",
            [BuiltInCategory.OST_Columns] = "analysis",
            [BuiltInCategory.OST_StructuralColumns] = "analysis",
            [BuiltInCategory.OST_StructuralFraming] = "analysis",
            [BuiltInCategory.OST_Stairs] = "analysis",
            [BuiltInCategory.OST_StairsRailing] = "analysis",
            [BuiltInCategory.OST_GenericModel] = "analysis",
            [BuiltInCategory.OST_Mass] = "analysis",
            [BuiltInCategory.OST_RoofSoffit] = "analysis",
            [BuiltInCategory.OST_Fascia] = "analysis",
            [BuiltInCategory.OST_Gutter] = "analysis",
            [BuiltInCategory.OST_Cornices] = "analysis",
            [BuiltInCategory.OST_EdgeSlab] = "analysis",
            [BuiltInCategory.OST_Topography] = "context",
            [BuiltInCategory.OST_Toposolid] = "context",
            [BuiltInCategory.OST_BuildingPad] = "context",
            [BuiltInCategory.OST_Site] = "context",
            [BuiltInCategory.OST_Planting] = "context",
            [BuiltInCategory.OST_Entourage] = "context",
            [BuiltInCategory.OST_Parking] = "context",
        };

        static readonly Regex GlassName = new Regex("glass|glaz|vitr|زجاج", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

        readonly Document doc;
        readonly string app;
        readonly Options options = new Options { DetailLevel = ViewDetailLevel.Fine, ComputeReferences = false, IncludeNonVisibleObjects = false };
        /// <summary>ElementId → UniqueId of everything seen, so a deleted element (gone from the document) can still be named.</summary>
        readonly Dictionary<long, string> uniqueIds = new Dictionary<long, string>();

        public RevitSource(Document doc, string app)
        {
            this.doc = doc;
            this.app = app;
        }

        public Document Document => doc;

        public DocInfo Info() => new DocInfo
        {
            Source = "revit",
            App = app,
            Document = string.IsNullOrEmpty(doc.Title) ? "Untitled" : doc.Title,
            Units = UnitsName(),
            TrueNorth = TrueNorth(),
        };

        string UnitsName()
        {
            var u = doc.GetUnits().GetFormatOptions(SpecTypeId.Length).GetUnitTypeId();
            if (u == UnitTypeId.Millimeters) return "mm";
            if (u == UnitTypeId.Centimeters) return "cm";
            if (u == UnitTypeId.Meters || u == UnitTypeId.MetersCentimeters) return "m";
            if (u == UnitTypeId.Inches || u == UnitTypeId.FractionalInches) return "in";
            if (u == UnitTypeId.Feet || u == UnitTypeId.FeetFractionalInches) return "ft";
            return "m";
        }

        /// <summary>
        /// True north in the internal (model) axes. The shared coordinate system's +Y is true north,
        /// and the active location's total transform takes shared coordinates to internal ones, so
        /// true north in model axes is that transform applied to the shared +Y.
        /// (docs/live-link.md section 8.2 has the check to run on a real project.)
        /// </summary>
        public double[]? TrueNorth()
        {
            var loc = doc.ActiveProjectLocation;
            if (loc == null) return null;
            var v = loc.GetTotalTransform().OfVector(XYZ.BasisY);
            double len = Math.Sqrt(v.X * v.X + v.Y * v.Y);
            if (len < 1e-9) return null;
            return new[] { v.X / len, v.Y / len };
        }

        /// <summary>
        /// Element ids are collected at once (fast); each element is looked at only when the agent
        /// reaches it, a slice at a time, so a large model never holds Revit in one step (review S8).
        /// </summary>
        public IEnumerable<string> AllOwners()
        {
            var filter = new ElementMulticategoryFilter(Categories.Keys.ToList());
            var ids = new FilteredElementCollector(doc).WherePasses(filter).WhereElementIsNotElementType().ToElementIds().ToList();
            foreach (var id in ids)
            {
                var e = doc.GetElement(id);
                if (e == null || !InPrimaryOption(e)) continue;
                uniqueIds[id.Value] = e.UniqueId;
                yield return e.UniqueId;
            }
        }

        /// <summary>Elements of a type (a wall type, a family type) that Noor takes: they change when the type does.</summary>
        public List<string> InstancesOf(ElementType t)
        {
            var found = new List<string>();
            if (t.Category == null) return found;
            foreach (var e in new FilteredElementCollector(doc).OfCategoryId(t.Category.Id).WhereElementIsNotElementType())
            {
                var tid = e.GetTypeId();
                if (tid != null && tid.Value == t.Id.Value && Wanted(e, out _)) found.Add(e.UniqueId);
            }
            return found;
        }

        static bool InPrimaryOption(Element e) => e.DesignOption == null || e.DesignOption.IsPrimary;

        /// <summary>The element's category if it is one Noor takes.</summary>
        public static bool Wanted(Element e, out BuiltInCategory cat)
        {
            cat = BuiltInCategory.INVALID;
            var c = e.Category;
            if (c == null || e is ElementType) return false;
            cat = (BuiltInCategory)c.Id.Value;
            return Categories.ContainsKey(cat);
        }

        /// <summary>UniqueId of an element by id: from the document, or remembered when it was exported (deleted elements).</summary>
        public string? UniqueIdOf(ElementId id)
        {
            var e = doc.GetElement(id);
            if (e != null)
            {
                uniqueIds[id.Value] = e.UniqueId;
                return e.UniqueId;
            }
            return uniqueIds.TryGetValue(id.Value, out var u) ? u : null;
        }

        public void Export(string owner, IExportSink sink)
        {
            var e = doc.GetElement(owner);
            if (e == null || !e.IsValidObject || !Wanted(e, out var cat) || !InPrimaryOption(e)) return;
            uniqueIds[e.Id.Value] = e.UniqueId;
            var ge = e.get_Geometry(options);
            if (ge == null) return;

            var faces = new List<FaceMesh>();
            Collect(ge, faces, 0);
            if (faces.Count == 0) return;

            // Glass: windows and curtain panels send their transparent (or glass-named) faces as glass.
            // A window with no such face (no materials in the family) is sent as glass as a whole;
            // a curtain panel only when its type is a glazed one.
            bool isWindow = cat == BuiltInCategory.OST_Windows;
            bool isPanel = cat == BuiltInCategory.OST_CurtainWallPanels;
            bool canBeGlass = isWindow || isPanel || cat == BuiltInCategory.OST_Doors;
            bool anyGlass = canBeGlass && faces.Any(f => LooksGlass(f.Material));
            bool forceGlass = !anyGlass && (isWindow || (isPanel && GlassName.IsMatch(TypeName(e))));

            var b = new PartBuilder();
            foreach (var f in faces)
            {
                bool glass = forceGlass || (canBeGlass && LooksGlass(f.Material));
                int mat = Material(f.Material, e, glass, sink);
                AddMesh(b, f, mat);
            }
            var c = e.Category!;
            var part = b.Build(owner, Name(e), sink.Layer(string.IsNullOrWhiteSpace(c.Name) ? cat.ToString() : c.Name, Categories[cat]));
            if (part != null) sink.Add(part);
        }

        string TypeName(Element e) => doc.GetElement(e.GetTypeId())?.Name ?? e.Name ?? "";

        string Name(Element e)
        {
            string t = TypeName(e);
            string n = e.Name ?? "";
            string s = n.Length > 0 && t.Length > 0 && n != t ? n + ": " + t : (n.Length > 0 ? n : t);
            return s.Length > 400 ? s.Substring(0, 400) : s;
        }

        // ---- geometry ----

        /// <summary>A triangulated face (or a mesh) with its material and, when known, its outward normal.</summary>
        sealed class FaceMesh
        {
            public Mesh Mesh = null!;
            public Material? Material;
            public XYZ? PlaneNormal;
        }

        void Collect(GeometryElement ge, List<FaceMesh> into, int depth)
        {
            if (depth > 16) return;
            foreach (var go in ge)
            {
                switch (go)
                {
                    case Solid s when s.Faces.Size > 0:
                        foreach (Face f in s.Faces)
                        {
                            Mesh? m;
                            try { m = f.Triangulate(); }
                            catch (Autodesk.Revit.Exceptions.ApplicationException) { m = null; }
                            if (m == null || m.NumTriangles == 0) continue;
                            into.Add(new FaceMesh { Mesh = m, Material = doc.GetElement(f.MaterialElementId) as Material, PlaneNormal = (f as PlanarFace)?.FaceNormal });
                        }
                        break;
                    case Mesh mesh when mesh.NumTriangles > 0:
                        into.Add(new FaceMesh { Mesh = mesh, Material = doc.GetElement(mesh.MaterialElementId) as Material });
                        break;
                    case GeometryInstance gi:
                        // Family geometry, already placed in project coordinates (nested families too).
                        var inner = gi.GetInstanceGeometry();
                        if (inner != null) Collect(inner, into, depth + 1);
                        break;
                    case GeometryElement nested:
                        Collect(nested, into, depth + 1);
                        break;
                }
            }
        }

        /// <summary>
        /// Adds one face in metres. Each triangle is wound counter-clockwise seen from outside: it
        /// is compared with the face's outward normal (the plane normal, or the mesh's normals) and
        /// turned round when it points inward, so mirrored families come out right as well.
        /// </summary>
        static void AddMesh(PartBuilder b, FaceMesh f, int material)
        {
            var m = f.Mesh;
            var verts = m.Vertices;
            var map = new int[verts.Count];
            for (int i = 0; i < verts.Count; i++)
            {
                var p = verts[i];
                map[i] = b.AddVertex(p.X * FeetToMetres, p.Y * FeetToMetres, p.Z * FeetToMetres);
            }
            int normals = m.NumberOfNormals;
            for (int t = 0; t < m.NumTriangles; t++)
            {
                var tri = m.get_Triangle(t);
                int i0 = (int)tri.get_Index(0), i1 = (int)tri.get_Index(1), i2 = (int)tri.get_Index(2);
                if (i0 >= verts.Count || i1 >= verts.Count || i2 >= verts.Count) continue;
                XYZ p0 = verts[i0], p1 = verts[i1], p2 = verts[i2];
                var n = (p1 - p0).CrossProduct(p2 - p0);
                XYZ? reference = f.PlaneNormal;
                if (reference == null && normals > 0)
                {
                    switch (m.DistributionOfNormals)
                    {
                        case DistributionOfNormals.OnePerFace: reference = m.GetNormal(0); break;
                        case DistributionOfNormals.OnEachFacet: if (t < normals) reference = m.GetNormal(t); break;
                        case DistributionOfNormals.AtEachPoint:
                            if (i0 < normals && i1 < normals && i2 < normals) reference = m.GetNormal(i0) + m.GetNormal(i1) + m.GetNormal(i2);
                            break;
                    }
                }
                if (reference != null && n.DotProduct(reference) < 0) b.AddTriangle(map[i0], map[i2], map[i1], material);
                else b.AddTriangle(map[i0], map[i1], map[i2], material);
            }
        }

        // ---- materials ----

        /// <summary>Noor's own rule (src/import/glass.ts): opacity below 0.9, or a name that says glass.</summary>
        static bool LooksGlass(Material? m) => m != null && (m.Transparency > 10 || GlassName.IsMatch(m.Name ?? ""));

        int Material(Material? m, Element e, bool glass, IExportSink sink)
        {
            m ??= e.Category?.Material;
            if (m == null)
            {
                return glass
                    ? sink.Material("default|glass", () => new MaterialEntry { Name = "Glass", Color = new[] { 170, 200, 215 }, Opacity = 0.3, Glass = true })
                    : sink.Material("default", () => new MaterialEntry { Name = "Default", Color = new[] { 200, 200, 196 }, Opacity = 1, Glass = false });
            }
            var mm = m;
            // The same Revit material forced to glass in a window is another Noor material.
            bool forced = glass && !LooksGlass(mm);
            string key = "r:" + mm.UniqueId + (forced ? "|glass" : "");
            glassOf[key] = LooksGlass(mm);
            return sink.Material(key, () => Describe(mm, forced));
        }

        /// <summary>Whether each material key's Revit material looked like glass when it was exported.</summary>
        readonly Dictionary<string, bool> glassOf = new Dictionary<string, bool>(StringComparer.Ordinal);

        static MaterialEntry Describe(Material mm, bool forced)
        {
            var c = mm.Color;
            var rgb = c != null && c.IsValid ? new[] { (int)c.Red, (int)c.Green, (int)c.Blue } : new[] { 200, 200, 196 };
            double opacity = 1.0 - Math.Clamp(mm.Transparency, 0, 100) / 100.0;
            if (forced) opacity = Math.Min(opacity, 0.3);
            return new MaterialEntry
            {
                Name = forced ? mm.Name + " (glass)" : mm.Name,
                Color = rgb,
                Opacity = opacity,
                // Always explicit: the plugin has decided, so a category name such as
                // "Windows" does not turn window frames into glass in Noor.
                Glass = forced || LooksGlass(mm),
            };
        }

        /// <summary>
        /// A material edited in Revit, by the key Export gave it. Null (send everything again) when it
        /// is gone or now looks like glass where it did not (or the other way round): which faces of a
        /// window are glass depends on that.
        /// </summary>
        public MaterialEntry? DescribeMaterial(string key)
        {
            if (key == "default") return new MaterialEntry { Name = "Default", Color = new[] { 200, 200, 196 }, Opacity = 1, Glass = false };
            if (key == "default|glass") return new MaterialEntry { Name = "Glass", Color = new[] { 170, 200, 215 }, Opacity = 0.3, Glass = true };
            if (!key.StartsWith("r:", StringComparison.Ordinal)) return null;
            bool forced = key.EndsWith("|glass", StringComparison.Ordinal);
            string uid = forced ? key.Substring(2, key.Length - 8) : key.Substring(2);
            if (!(doc.GetElement(uid) is Material mm)) return null;
            if (!glassOf.TryGetValue(key, out var was) || was != LooksGlass(mm)) return null;
            return Describe(mm, forced);
        }
    }
}
