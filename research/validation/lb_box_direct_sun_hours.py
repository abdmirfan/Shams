"""Ladybug "LB Direct Sun Hours" reproduced outside Rhino, for a 10x10x10 m box on a
40x40 m ground plane in Baghdad. Also writes the identical geometry as an OBJ.

Run with the Ladybug Tools Python:
    C:\\Users\\user\\ladybug_tools\\python\\python.exe research\\validation\\lb_box_direct_sun_hours.py

Why not Grasshopper: Rhino 8 + Ladybug Grasshopper 1.10 are installed, but the only
running Rhino held someone's unsaved model, so it was left untouched. This script
follows the LB Direct Sun Hours 1.10.0 component step by step instead:
  * sun vectors: ladybug-core Sunpath for 33.3152 N / 44.3661 E / UTC+3 (no EPW),
    hoys from an AnalysisPeriod (21 Dec, timestep 4), sun-up only (as LB Sunpath);
  * study grid: every face split into 1 m x 1 m cells (what to_joined_gridded_mesh3d
    gives for these axis-aligned rectangles), test point = cell centroid moved
    _offset_dist_ = 0.1 m along the face normal (component default, geo_block_ True);
  * a vector counts if the face normal faces the sun (angle < 90 deg) and the ray
    from the point towards the sun hits no geometry (the box is the only possible
    blocker: the ground is never above a test point);
  * result per point = visible vectors / timestep (hours).
Geometry: ground z=0, x,y in [-20,20]; box x,y in [-5,5], z in [0,10]. x = east,
y = north. The ground cells under the box (inside the solid, always 0 h in LB) are
reported separately, so the ground mean is given with and without them.
"""
import csv
import os

from ladybug.location import Location
from ladybug.sunpath import Sunpath
from ladybug.analysisperiod import AnalysisPeriod

HERE = os.path.dirname(os.path.abspath(__file__))
LOC = Location('Baghdad', country='IRQ', latitude=33.3152, longitude=44.3661,
               time_zone=3, elevation=0)
SP = Sunpath.from_location(LOC)
OFFSET = 0.1
BOX = (-5.0, 5.0, -5.0, 5.0, 0.0, 10.0)
CASES = {
    'dec21_ts4': AnalysisPeriod(12, 21, 0, 12, 21, 23, timestep=4),
    'jun21_ts4': AnalysisPeriod(6, 21, 0, 6, 21, 23, timestep=4),
}


def sun_dirs(ap):
    out = []
    for hoy in ap.hoys:
        s = SP.calculate_sun_from_hoy(hoy)
        if s.altitude > 0:
            v = s.sun_vector.reverse()  # points towards the sun
            out.append((v.x, v.y, v.z))
    return out


def hits_box(p, d, b=BOX):
    """Slab test: does the ray p + t*d (t > 0) hit the box?"""
    tmin, tmax = 1e-9, float('inf')
    for i in range(3):
        lo, hi = b[2 * i], b[2 * i + 1]
        if abs(d[i]) < 1e-12:
            if p[i] < lo or p[i] > hi:
                return False
            continue
        t1, t2 = (lo - p[i]) / d[i], (hi - p[i]) / d[i]
        if t1 > t2:
            t1, t2 = t2, t1
        tmin, tmax = max(tmin, t1), min(tmax, t2)
        if tmin > tmax:
            return False
    return True


def grid(name, origin, u, v, nu, nv, normal):
    """Cell centroids (1 m cells) of a rectangle origin + a*u + b*v."""
    pts = []
    for i in range(nu):
        for j in range(nv):
            c = [origin[k] + (i + 0.5) * u[k] + (j + 0.5) * v[k] for k in range(3)]
            pts.append((name, c, normal))
    return pts


SURFACES = []
SURFACES += grid('ground', (-20, -20, 0), (1, 0, 0), (0, 1, 0), 40, 40, (0, 0, 1))
SURFACES += grid('roof', (-5, -5, 10), (1, 0, 0), (0, 1, 0), 10, 10, (0, 0, 1))
SURFACES += grid('south_wall', (-5, -5, 0), (1, 0, 0), (0, 0, 1), 10, 10, (0, -1, 0))
SURFACES += grid('north_wall', (-5, 5, 0), (1, 0, 0), (0, 0, 1), 10, 10, (0, 1, 0))
SURFACES += grid('east_wall', (5, -5, 0), (0, 1, 0), (0, 0, 1), 10, 10, (1, 0, 0))
SURFACES += grid('west_wall', (-5, -5, 0), (0, 1, 0), (0, 0, 1), 10, 10, (-1, 0, 0))


def under_box(c):
    return -5 < c[0] < 5 and -5 < c[1] < 5 and c[2] < 1e-6


summary = [['case', 'surface', 'cells', 'mean_h', 'min_h', 'max_h', 'sun_up_vectors',
            'timestep']]
for case, ap in CASES.items():
    dirs = sun_dirs(ap)
    per_point = []
    for name, c, n in SURFACES:
        p = [c[k] + OFFSET * n[k] for k in range(3)]
        count = 0
        for d in dirs:
            if n[0] * d[0] + n[1] * d[1] + n[2] * d[2] <= 0:
                continue  # sun behind the face (LB: angle >= 90 deg -> 0)
            if not hits_box(p, d):
                count += 1
        hours = count / float(ap.timestep)
        per_point.append((name, c, hours))

    with open(os.path.join(HERE, 'lb_box_points_%s.csv' % case), 'w', newline='') as f:
        w = csv.writer(f)
        w.writerow(['surface', 'x', 'y', 'z', 'hours', 'under_box'])
        for name, c, h in per_point:
            w.writerow([name, c[0], c[1], c[2], h, int(name == 'ground' and under_box(c))])

    groups = {}
    for name, c, h in per_point:
        groups.setdefault(name, []).append(h)
        if name == 'ground' and not under_box(c):
            groups.setdefault('ground_excl_under_box', []).append(h)
    order = ['ground', 'ground_excl_under_box', 'south_wall', 'north_wall', 'roof',
             'east_wall', 'west_wall']
    print('%s: %d sun-up vectors (timestep %d)' % (case, len(dirs), ap.timestep))
    for g in order:
        vals = groups[g]
        row = [case, g, len(vals), round(sum(vals) / len(vals), 3), min(vals), max(vals),
               len(dirs), ap.timestep]
        summary.append(row)
        print('  %-22s n=%4d mean=%6.3f min=%5.2f max=%5.2f' % (g, row[2], row[3], row[4], row[5]))

with open(os.path.join(HERE, 'lb_box_direct_sun_hours_summary.csv'), 'w', newline='') as f:
    csv.writer(f).writerows(summary)

# Identical geometry as OBJ, Shams convention: metres, Y-up, x = east, -z = north.
def obj_pt(x, y, z):
    return (x, z, -y)

quads = {
    'Ground': [[(-20, -20, 0), (20, -20, 0), (20, 20, 0), (-20, 20, 0)]],
    'Box': [
        [(-5, -5, 10), (5, -5, 10), (5, 5, 10), (-5, 5, 10)],   # roof
        [(-5, -5, 0), (-5, 5, 0), (5, 5, 0), (5, -5, 0)],       # bottom
        [(-5, -5, 0), (5, -5, 0), (5, -5, 10), (-5, -5, 10)],   # south
        [(5, 5, 0), (-5, 5, 0), (-5, 5, 10), (5, 5, 10)],       # north
        [(5, -5, 0), (5, 5, 0), (5, 5, 10), (5, -5, 10)],       # east
        [(-5, 5, 0), (-5, -5, 0), (-5, -5, 10), (-5, 5, 10)],   # west
    ],
}
lines = ['# Ladybug validation box: 10x10x10 m box on a 40x40 m ground, Baghdad.',
         '# Units: metres. Y-up (OBJ convention): x = east, y = up, -z = north.']
idx = 1
for grp, faces in quads.items():
    lines.append('o %s' % grp)
    for q in faces:
        for x, y, z in q:
            lines.append('v %g %g %g' % obj_pt(x, y, z))
        lines.append('f %d %d %d %d' % (idx, idx + 1, idx + 2, idx + 3))
        idx += 4
with open(os.path.join(HERE, 'lb_box_validation.obj'), 'w', newline='\n') as f:
    f.write('\n'.join(lines) + '\n')
print('wrote lb_box_validation.obj')
