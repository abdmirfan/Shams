# Example models: three Baghdad houses

Three test models of modern Iraqi (Baghdad) houses for trying out Shams: sun path, shadows, sun hours, radiation and daylight. Each model comes as a Rhino `.3dm` file and an `.obj` file (with a `.mtl` for layer colours), plus a screenshot in `screenshots/`.

## Conventions (all three models)

- **Units:** metres.
- **Axes in the .3dm:** Z up, north along +Y, east along +X. The plot's south-west corner is at the origin.
- **Axes in the .obj:** Y up (the usual OBJ convention, which is what Shams expects for OBJ): OBJ x = east, OBJ y = up, OBJ −z = north.
- **Levels:** ground at z = 0, raised ground floor (plinth) at about +0.45 m, first floor about +3.8 m, roof about +7.0 m, roof parapet 1.1 to 1.3 m above the roof, and a stair head with water tanks on the roof, as on most Baghdad houses.
- **Geometry:** every object is a closed solid (boxes, cylinders, or closed low-poly meshes for trees) with outward normals. The `.3dm` is saved in Rhino 7 format with render meshes included, so rhino3dm and Shams can read it. Each model is roughly 3,000 to 4,000 triangles.
- **Glazing** is a 20 mm glass slab sitting 5 mm in front of the wall face, so it never shares a face with the wall.

## Layers

| Layer (.3dm) | OBJ object | Contents |
|---|---|---|
| `Building` | `Building` | The analysis building: one closed solid per house, plus roof water tanks |
| `Glazing` | `Glazing` | Windows, glazed doors |
| `Shading` | `Shading` | Overhangs, hoods, fins, balconies, canopies, pergolas, screens |
| `Context::Neighbours` | `Context_Neighbours` | Neighbouring houses as simple blocks (4 to 11 m tall) |
| `Context::Boundary walls` | `Context_Boundarywalls` | Plot walls (1.8 to 3.0 m) with gate openings |
| `Context::Ground` | `Context_Ground` | Ground slab, top at z = 0 |
| `Trees` | `Trees` | Date palms, conocarpus street trees, citrus and eucalyptus |

## 01 Detached villa (`01_baghdad_detached_villa`)

![Detached villa](screenshots/01_baghdad_detached_villa.png)

- Plot 15 × 20 m (300 m²), street (10 m) to the **south**.
- Two-storey villa, 10 × 12 m footprint, 5 m front setback with a car porch canopy over the driveway.
- The first floor cantilevers 1.2 m over the entrance and the south living-room window, with a deep projecting roof frame and vertical fins on the south bedrooms.
- East and west windows have hoods on the ground floor and fins on the first floor.
- Context: detached neighbours on all sides, front walls, conocarpus street trees, palms in the front and back gardens.
- Good for: shading by a cantilever and a car porch, south vs east/west façades, garden sun hours.

## 02 Row house with internal courtyard (`02_baghdad_courtyard_row_house`)

![Courtyard row house](screenshots/02_baghdad_courtyard_row_house.png)

- Plot 10 × 22 m (220 m²), street (12 m) to the **north**, party walls east and west (the building fills the plot width).
- 17 m deep two-storey house around a 4 × 4.5 m courtyard open to the sky, with glazed doors on all four courtyard walls.
- A first-floor gallery overhang (tarma) on the north and south sides of the courtyard, and timber slats over the courtyard at roof level.
- Tall 1.3 m roof parapet, street balcony on the north façade, hoods on the south (rear yard) windows.
- Context: the terrace continues both ways (one neighbour is three storeys), a back-to-back terrace to the south, houses across the street.
- Good for: courtyard daylight and sun hours, deep narrow plots, self-shading in a dense terrace.

## 03 Contemporary house with shanasheel bay (`03_baghdad_contemporary_shanasheel`)

![Contemporary house](screenshots/03_baghdad_contemporary_shanasheel.png)

- Plot 20 × 12 m (240 m²), street (12 m) to the **west**, built against the north boundary with a 2 m side yard to the south.
- First floor set back 1.8 m from the south to make a deep loggia, under a projecting roof slab with side walls and a balcony parapet.
- A shanasheel-inspired bay cantilevers 0.9 m over the street setback on the first floor, with a timber slat screen (about 30 slats) in front of its glazing.
- East balcony with a solid screen and roof, street-side window frames, a roof pergola with slats, and a car shade in the front setback.
- Context: an attached neighbour to the north, neighbours to the south and east, houses across the street.
- Good for: radiation on screens and fine shading elements, a west-facing street façade, deep balconies.

## Rebuilding or changing the models

The models were built in Rhino 8 with RhinoCommon scripts through the Rhino MCP. To change one, open the `.3dm` in Rhino, edit it, and save normally (not *Save Small*) so the render meshes are stored.
