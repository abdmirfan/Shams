// What the Rhino document looks like to Noor (docs/live-link.md section 8.1).
// Every method runs on Rhino's main thread.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.Linq;
using Noor.Link;
using Rhino;
using Rhino.DocObjects;
using Rhino.Geometry;

namespace Noor.Link.Rhino
{
    /// <summary>
    /// One Rhino object becomes one Noor object: its render meshes (Rhino's own tessellation, the
    /// same as in Shaded and Rendered views) joined into one part, on the object's layer, in metres.
    /// A block instance becomes one part too: every piece, nested blocks included, transformed into
    /// place, on the instance's layer, each piece with its own material.
    /// </summary>
    public sealed class RhinoSource : IModelSource
    {
        readonly RhinoDoc doc;
        /// <summary>Object types that can have a surface; curves, points, text and lights are left out.</summary>
        public const ObjectType Solid = ObjectType.Brep | ObjectType.Extrusion | ObjectType.Mesh | ObjectType.SubD | ObjectType.Surface | ObjectType.InstanceReference;
        const int MaxNesting = 16;

        public RhinoSource(RhinoDoc doc) { this.doc = doc; }

        public RhinoDoc Document => doc;

        /// <summary>Scale from model units to metres (custom units included: their own metres per unit).</summary>
        public double Scale => MetresPerUnit(doc);

        public static double MetresPerUnit(RhinoDoc d)
        {
            if (d.ModelUnitSystem == UnitSystem.CustomUnits && d.GetCustomUnitSystem(true, out _, out var perUnit) && perUnit > 0 && double.IsFinite(perUnit)) return perUnit;
            return RhinoMath.UnitScale(d.ModelUnitSystem, UnitSystem.Meters);
        }

        /// <summary>What decides the geometry's scale: a change means every object is sent again.</summary>
        public static string UnitsKey(RhinoDoc d) => UnitsName(d.ModelUnitSystem) + MetresPerUnit(d).ToString("R", CultureInfo.InvariantCulture);

        public static string UnitsName(UnitSystem u) => u switch
        {
            UnitSystem.Millimeters => "mm",
            UnitSystem.Centimeters => "cm",
            UnitSystem.Meters => "m",
            UnitSystem.Inches => "in",
            UnitSystem.Feet => "ft",
            _ => "m",
        };

        /// <summary>
        /// True north in model axes, from the document's Location (EarthAnchorPoint.ModelNorth), or
        /// null when the document says nothing (no location set and north is the default +Y).
        /// </summary>
        public double[]? TrueNorth()
        {
            var ea = doc.EarthAnchorPoint;
            var n = ea.ModelNorth;
            bool deflt = Math.Abs(n.X) < 1e-12 && Math.Abs(n.Y - 1) < 1e-12;
            if (!ea.EarthLocationIsSet() && deflt) return null;
            double len = Math.Sqrt(n.X * n.X + n.Y * n.Y);
            if (len < 1e-9) return null; // north straight up or down: nothing to say in plan
            return new[] { n.X / len, n.Y / len };
        }

        public DocInfo Info()
        {
            var v = RhinoApp.Version;
            return new DocInfo
            {
                Source = "rhino",
                App = string.Format(CultureInfo.InvariantCulture, "Rhino {0}.{1}", v.Major, v.Minor),
                Document = string.IsNullOrEmpty(doc.Name) ? "Untitled" : doc.Name,
                Units = UnitsName(doc.ModelUnitSystem),
                TrueNorth = TrueNorth(),
            };
        }

        public IEnumerable<string> AllOwners()
        {
            var settings = new ObjectEnumeratorSettings
            {
                NormalObjects = true,
                LockedObjects = true,
                HiddenObjects = false,
                ActiveObjects = true,
                ReferenceObjects = true,
                IncludeLights = false,
                IncludeGrips = false,
                IncludePhantoms = false,
                DeletedObjects = false,
                ObjectTypeFilter = Solid,
            };
            // Ids only, listed at once (fast); the agent reads them a slice at a time.
            var ids = doc.Objects.GetObjectList(settings).Select(o => o.Id).ToList();
            foreach (var id in ids) yield return id.ToString();
        }

        bool LayerVisible(int index)
        {
            if (index < 0 || index >= doc.Layers.Count) return true;
            var l = doc.Layers[index];
            return l != null && !l.IsDeleted && l.IsVisible;
        }

        string LayerName(int index)
        {
            if (index < 0 || index >= doc.Layers.Count) return "Default";
            var l = doc.Layers[index];
            return l == null || l.IsDeleted ? "Default" : l.FullPath;
        }

        public void Export(string owner, IExportSink sink)
        {
            if (!Guid.TryParse(owner, out var id)) return;
            var obj = doc.Objects.FindId(id);
            if (obj == null || obj.IsDeleted || !obj.Visible || !LayerVisible(obj.Attributes.LayerIndex)) return;
            if ((obj.ObjectType & Solid) == 0) return;

            var b = new PartBuilder();
            double s = Scale;
            var look = ResolveLook(obj.Attributes, null);
            if (obj is InstanceObject io)
                AddInstance(b, io.InstanceDefinition, io.InstanceXform, look, sink, s, 0);
            else
                AddMeshes(b, MeshesOf(obj), Transform.Identity, Material(look, sink), s);

            var part = b.Build(owner, obj.Attributes.Name ?? "", sink.Layer(LayerName(obj.Attributes.LayerIndex)));
            if (part != null) sink.Add(part);
        }

        /// <summary>A material (or, without one, the display colour) as the object shows it.</summary>
        readonly struct Look
        {
            public readonly int MaterialIndex; // -1: none, use Colour
            public readonly Color Colour;
            public Look(int m, Color c) { MaterialIndex = m; Colour = c; }
        }

        Look ResolveLook(ObjectAttributes a, Look? parent)
        {
            int m;
            switch (a.MaterialSource)
            {
                case ObjectMaterialSource.MaterialFromParent when parent.HasValue:
                    m = parent.Value.MaterialIndex;
                    break;
                case ObjectMaterialSource.MaterialFromLayer:
                    m = a.LayerIndex >= 0 && a.LayerIndex < doc.Layers.Count ? doc.Layers[a.LayerIndex].RenderMaterialIndex : -1;
                    break;
                default:
                    m = a.MaterialIndex;
                    break;
            }
            if (m >= doc.Materials.Count || (m >= 0 && doc.Materials[m].IsDeleted)) m = -1;
            Color c = a.ColorSource == ObjectColorSource.ColorFromParent && parent.HasValue ? parent.Value.Colour : a.DrawColor(doc);
            return new Look(m, c);
        }

        int Material(Look look, IExportSink sink)
        {
            if (look.MaterialIndex >= 0)
            {
                var mat = doc.Materials[look.MaterialIndex];
                return sink.Material("m:" + mat.Id.ToString("N"), () => Describe(mat));
            }
            var c = look.Colour;
            string hex = c.R.ToString("X2") + c.G.ToString("X2") + c.B.ToString("X2");
            return sink.Material("c:" + hex, () => Colour(hex)!);
        }

        static MaterialEntry Describe(global::Rhino.DocObjects.Material mat)
        {
            var rm = mat.RenderMaterial;
            string name = !string.IsNullOrWhiteSpace(rm?.Name) ? rm!.Name : mat.Name;
            var d = mat.DiffuseColor;
            return new MaterialEntry
            {
                Name = string.IsNullOrWhiteSpace(name) ? "Material" : name,
                Color = new[] { (int)d.R, d.G, d.B },
                Opacity = 1.0 - Math.Clamp(mat.Transparency, 0, 1),
            };
        }

        static MaterialEntry? Colour(string hex)
        {
            if (hex.Length != 6 || !int.TryParse(hex, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out var v)) return null;
            return new MaterialEntry { Name = "Colour #" + hex, Color = new[] { (v >> 16) & 255, (v >> 8) & 255, v & 255 }, Opacity = 1 };
        }

        /// <summary>A material edited in Rhino, by the key Export gave it ("m:" + its id, or "c:" + a colour).</summary>
        public MaterialEntry? DescribeMaterial(string key)
        {
            if (key.StartsWith("c:", StringComparison.Ordinal)) return Colour(key.Substring(2));
            if (!key.StartsWith("m:", StringComparison.Ordinal) || !Guid.TryParse(key.Substring(2), out var id)) return null;
            int i = doc.Materials.Find(id, true);
            var m = i >= 0 && i < doc.Materials.Count ? doc.Materials[i] : null;
            return m != null && !m.IsDeleted ? Describe(m) : null; // deleted: its objects now show another material
        }

        void AddInstance(PartBuilder b, InstanceDefinition? def, Transform xf, Look look, IExportSink sink, double s, int depth)
        {
            if (def == null || def.IsDeleted || depth > MaxNesting) return;
            foreach (var piece in def.GetObjects())
            {
                if (piece == null || piece.IsDeleted || (piece.ObjectType & Solid) == 0) continue;
                // A piece on a layer that is off is not drawn in Rhino either.
                if (!LayerVisible(piece.Attributes.LayerIndex)) continue;
                var pl = ResolveLook(piece.Attributes, look);
                if (piece is InstanceObject nested)
                    AddInstance(b, nested.InstanceDefinition, xf * nested.InstanceXform, pl, sink, s, depth + 1);
                else
                    AddMeshes(b, MeshesOf(piece), xf, Material(pl, sink), s);
            }
        }

        /// <summary>Rhino's cached render meshes, or a fresh tessellation with the document's render mesh settings.</summary>
        Mesh[] MeshesOf(RhinoObject o)
        {
            var cached = o.GetMeshes(MeshType.Render);
            if (cached != null && cached.Length > 0 && cached.All(m => m != null)) return cached;
            var mp = doc.GetMeshingParameters(doc.MeshingParameterStyle);
            switch (o.Geometry)
            {
                case Mesh m: return new[] { m };
                case Brep br: return Mesh.CreateFromBrep(br, mp) ?? Array.Empty<Mesh>();
                case Extrusion ex: return ex.ToBrep(true) is Brep eb ? Mesh.CreateFromBrep(eb, mp) ?? Array.Empty<Mesh>() : Array.Empty<Mesh>();
                case SubD sd: return Mesh.CreateFromSubD(sd, (int)SubDDisplayParameters.Density.DefaultDensity) is Mesh sm ? new[] { sm } : Array.Empty<Mesh>();
                case Surface sf: return Mesh.CreateFromSurface(sf, mp) is Mesh fm ? new[] { fm } : Array.Empty<Mesh>();
                default: return Array.Empty<Mesh>();
            }
        }

        /// <summary>
        /// Adds meshes in world metres. Rhino and Noor share their axes (x east, y north, z up), so only
        /// the unit scale and the block transform apply. A mirroring transform (negative determinant)
        /// would turn every face inside out, so its triangles are wound the other way.
        /// </summary>
        public static void AddMeshes(PartBuilder b, Mesh[] meshes, Transform xf, int material, double scale)
        {
            bool flip = xf.Determinant < 0;
            foreach (var m in meshes)
            {
                if (m == null || m.Faces.Count == 0) continue;
                int n = m.Vertices.Count;
                var map = new int[n];
                var pts = new Point3d[n];
                for (int i = 0; i < n; i++)
                {
                    var p = m.Vertices.Point3dAt(i);
                    p.Transform(xf);
                    pts[i] = p;
                    map[i] = b.AddVertex(p.X * scale, p.Y * scale, p.Z * scale);
                }
                for (int f = 0; f < m.Faces.Count; f++)
                {
                    var face = m.Faces[f];
                    int A = face.A, B = face.B, C = face.C, D = face.D;
                    if ((uint)A >= n || (uint)B >= n || (uint)C >= n || (uint)D >= n) continue;
                    if (face.IsQuad)
                    {
                        // Split along the shorter diagonal (better triangles for the sun maps).
                        if (pts[A].DistanceToSquared(pts[C]) <= pts[B].DistanceToSquared(pts[D]))
                        {
                            Tri(b, map[A], map[B], map[C], material, flip);
                            Tri(b, map[A], map[C], map[D], material, flip);
                        }
                        else
                        {
                            Tri(b, map[A], map[B], map[D], material, flip);
                            Tri(b, map[B], map[C], map[D], material, flip);
                        }
                    }
                    else Tri(b, map[A], map[B], map[C], material, flip);
                }
            }
        }

        static void Tri(PartBuilder b, int i, int j, int k, int material, bool flip)
        {
            if (flip) b.AddTriangle(i, k, j, material);
            else b.AddTriangle(i, j, k, material);
        }

        // ---- what a change touches (used by the event handlers) ----

        /// <summary>
        /// Owners on a layer or any of its sublayers (hidden ones too: showing a layer must send them),
        /// and block instances with a piece on one of those layers, nested blocks included.
        /// </summary>
        public List<string> OwnersOnLayerTrees(IReadOnlyCollection<int> layerIndices)
        {
            var found = new List<string>();
            var roots = layerIndices.Where(i => i >= 0 && i < doc.Layers.Count).Select(i => doc.Layers[i]).Where(l => l != null).ToList();
            if (roots.Count == 0) return found;
            var set = new HashSet<int>(roots.Select(l => l.Index));
            for (int i = 0; i < doc.Layers.Count; i++)
            {
                var l = doc.Layers[i];
                if (l != null && !l.IsDeleted && roots.Any(r => l.IsChildOf(r))) set.Add(i);
            }
            // Per definition: does any piece (nested included) sit on these layers? Worked out once per call.
            var uses = new Dictionary<int, bool>();
            var settings = new ObjectEnumeratorSettings { HiddenObjects = true, LockedObjects = true, NormalObjects = true, ReferenceObjects = true, ObjectTypeFilter = Solid };
            foreach (var o in doc.Objects.GetObjectList(settings))
            {
                if (set.Contains(o.Attributes.LayerIndex)) found.Add(o.Id.ToString());
                else if (o is InstanceObject io && UsesLayers(io.InstanceDefinition, set, uses, 0)) found.Add(o.Id.ToString());
            }
            return found;
        }

        static bool UsesLayers(InstanceDefinition? def, HashSet<int> layers, Dictionary<int, bool> memo, int depth)
        {
            if (def == null || def.IsDeleted || depth > MaxNesting) return false;
            if (memo.TryGetValue(def.Index, out var known)) return known;
            memo[def.Index] = false; // a definition that (wrongly) contains itself stops here
            bool hit = false;
            foreach (var piece in def.GetObjects())
            {
                if (piece == null || piece.IsDeleted) continue;
                if (layers.Contains(piece.Attributes.LayerIndex) || (piece is InstanceObject n && UsesLayers(n.InstanceDefinition, layers, memo, depth + 1)))
                {
                    hit = true;
                    break;
                }
            }
            memo[def.Index] = hit;
            return hit;
        }

        /// <summary>Top-level block instances that use a definition, directly or nested.</summary>
        public IEnumerable<string> OwnersUsingDefinition(int idefIndex)
        {
            var settings = new ObjectEnumeratorSettings { HiddenObjects = true, LockedObjects = true, NormalObjects = true, ReferenceObjects = true, ObjectTypeFilter = ObjectType.InstanceReference };
            foreach (var o in doc.Objects.GetObjectList(settings))
            {
                if (o is InstanceObject io && io.InstanceDefinition is InstanceDefinition d && (d.Index == idefIndex || d.UsesDefinition(idefIndex) > 0))
                    yield return o.Id.ToString();
            }
        }
    }
}
