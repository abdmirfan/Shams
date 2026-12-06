"""Generate Ladybug (ladybug-core) sun vectors for Baghdad, as LB Sunpath does.

Run with the Ladybug Tools Python:
    C:\\Users\\user\\ladybug_tools\\python\\python.exe research\\validation\\lb_sun_vectors.py

Location: Baghdad 33.3152 N / 44.3661 E / UTC+3, elevation 0, no daylight saving.
Cases (LB Analysis Period -> hoys -> LB Sunpath, sun-up only, like the component):
  dec21_ts4   21 Dec 00:00-23:xx, timestep 4
  jun21_ts1   21 Jun, timestep 1
  year_ts1    whole year, timestep 1
Writes lb_vectors_<case>.csv (month, day, hour, altitude, azimuth, vx, vy, vz)
and lb_vectors_summary.csv. Vectors point FROM the sun TO the ground (LB convention:
sun.sun_vector); the reversed vector points at the sun.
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

CASES = {
    'dec21_ts4': AnalysisPeriod(12, 21, 0, 12, 21, 23, timestep=4),
    'jun21_ts1': AnalysisPeriod(6, 21, 0, 6, 21, 23, timestep=1),
    'year_ts1': AnalysisPeriod(timestep=1),
}


def hhmm(dt):
    return '%02d:%02d' % (dt.hour, dt.minute)


summary = []
for name, ap in CASES.items():
    rows = []
    for hoy in ap.hoys:
        sun = SP.calculate_sun_from_hoy(hoy)
        if sun.altitude <= 0:  # LB Sunpath only returns suns above the horizon
            continue
        v = sun.sun_vector
        dt = sun.datetime
        rows.append((dt.month, dt.day, round(dt.hour + dt.minute / 60.0, 4),
                     round(sun.altitude, 4), round(sun.azimuth, 4),
                     round(v.x, 6), round(v.y, 6), round(v.z, 6), hhmm(dt)))
    with open(os.path.join(HERE, 'lb_vectors_%s.csv' % name), 'w', newline='') as f:
        w = csv.writer(f)
        w.writerow(['month', 'day', 'hour', 'altitude_deg', 'azimuth_deg',
                    'vx', 'vy', 'vz', 'time'])
        w.writerows(rows)
    hours = len(rows) / float(ap.timestep)
    first, last = (rows[0][8], rows[-1][8]) if rows else ('', '')
    summary.append([name, ap.timestep, len(ap.hoys), len(rows), hours, first, last])
    print('%-10s ts=%d hoys=%d vectors=%d (=%.2f h) first=%s last=%s'
          % (name, ap.timestep, len(ap.hoys), len(rows), hours, first, last))

with open(os.path.join(HERE, 'lb_vectors_summary.csv'), 'w', newline='') as f:
    w = csv.writer(f)
    w.writerow(['case', 'timestep', 'hoys_in_period', 'sun_up_vectors',
                'sun_up_hours', 'first_sun_up', 'last_sun_up'])
    w.writerows(summary)
