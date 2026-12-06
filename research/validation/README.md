# Sun-hours validation against Ladybug (2026-12-06)

Test: a 10 × 10 × 10 m box on a 40 × 40 m ground plane, Baghdad 33.3152 N / 44.3661 E / UTC+3
(location only, no EPW), 21 Dec and 21 Jun at timestep 4, 1 m grid.

## How the Ladybug numbers were made
Rhino 8 and Ladybug Grasshopper 1.10 are installed on the laptop, but the running Rhino held an
unsaved model from other work, so it was not touched. `lb_box_direct_sun_hours.py` follows the
**LB Direct Sun Hours 1.10.0** component step by step with ladybug-core (Ladybug Tools Python):
LB Sunpath vectors from an AnalysisPeriod (sun-up only), 1 m grid cells, test points offset
0.1 m along the normal (component default), a vector counts if the face faces the sun and the
ray to the sun is unobstructed, hours = count / timestep. A Grasshopper run of the real
component on `lb_box_validation.obj` is still worth doing once Rhino is free.

## Files
| File | What |
|---|---|
| `lb_sun_vectors.py`, `lb_vectors_*.csv`, `lb_vectors_summary.csv` | LB Sunpath vectors: 21 Dec ts4 (39), 21 Jun ts1 (15), year ts1 (4,433) |
| `lb_box_direct_sun_hours.py`, `lb_box_points_*.csv`, `lb_box_direct_sun_hours_summary.csv` | Ladybug method, per point and per surface |
| `lb_box_validation.obj` | The same geometry for Shams (metres, Y-up, -Z north) |
| `shams_box_compare.test.ts`, `shams_box_summary.csv` | Shams engine (same calls as the app) on the same geometry |

## Result (21 Dec, ts 4; mean hours)
| Surface | Ladybug | Shams |
|---|---|---|
| Ground (all cells) | 7.626 | 7.632 |
| Ground (not under the box) | 8.135 | 8.122 |
| South wall | 9.75 | 9.75 |
| North wall | 0.00 | 0.00 |
| Roof | 9.75 | 9.75 |
| East / West wall | 5.00 / 4.75 | 5.00 / 4.75 |

21 Jun matches the same way (roof 14.25, S 6.50, N 7.75, E 7.25, W 7.00; ground 12.211 vs 12.220).
Sun-up vector counts match (39 and 57). The ground differs only in the 3rd digit, from the grid:
Ladybug uses 1 m squares, Shams subdivides each triangle (cells of about 0.25 m² next to walls).
In the installed app the box OBJ gives an area-weighted average of 6.9 h over 9,198 cells; that
average includes the box's bottom face (0 h), which is why it is lower than the ground mean.
