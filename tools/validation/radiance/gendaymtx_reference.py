"""
Reference cumulative skies for test/sky.test.ts: runs Radiance gendaymtx (-m N -O1 -A, once with
-d for the sun and once with -s for the sky, float output) on an EPW and writes the CSV layout of
test/fixtures/radiance/gendaymtx_baghdad_*.csv (patch altitude and solid angle taken from the
template CSV of the same density). Radiance is used only as an oracle, never shipped with this.

gendaymtx from the pyradiance 1.3.1 wheel reproduces the committed 2026.2 fixtures (built from
LBNL source) within 0.04 % per patch (m1) and 0.002 % (m2).

Run:  python tools/validation/radiance/gendaymtx_reference.py <gendaymtx> data/epw/2026.2d/IRQ_Baghdad_ERA5-Shams_2026.2d.epw 1 \
        test/fixtures/radiance/gendaymtx_baghdad_2026.2_m1.csv test/fixtures/radiance/gendaymtx_baghdad_2026.2d_m1.csv
"""
import subprocess, sys, struct, os
gdm, epw, m, template, out = sys.argv[1:6]
def run(flag):
    r = subprocess.run([gdm, "-m", m, "-O1", "-A", flag, "-of", epw], capture_output=True, check=True)
    data = r.stdout
    i = data.index(b"\n\n") + 2
    head = data[:i].decode(errors="replace")
    vals = struct.unpack(f"<{(len(data)-i)//4}f", data[i:])
    rows = [vals[k:k+3] for k in range(0, len(vals), 3)]
    return head, [0.265*a + 0.670*b + 0.065*c for a, b, c in rows]
hd, direct = run("-d")
hs, diffuse = run("-s")
tmpl = [l for l in open(template).read().splitlines() if l and l[0].isdigit()]
assert len(tmpl) == len(direct) == len(diffuse), (len(tmpl), len(direct))
with open(out, "w") as f:
    f.write(f"# gendaymtx (RADIANCE, pyradiance 1.3.1 wheel) -m {m} -O1 -A -d / -s on {os.path.basename(epw)}\n")
    f.write("# average radiance (W/sr/m2, 0.265R+0.670G+0.065B) over 8760 steps, and cumulative patch irradiance kWh/m2 = avg * solid angle * 8760 / 1000. Row 0 = ground (gendaymtx convention), last = zenith.\n")
    f.write("row,altitude_deg,solid_angle_sr,direct_avg_radiance,diffuse_avg_radiance,direct_kwh_m2,diffuse_kwh_m2\n")
    for k, l in enumerate(tmpl):
        c = l.split(","); sa = float(c[2])
        d, s = direct[k], diffuse[k]
        f.write(f"{k},{c[1]},{c[2]},{d:.8g},{s:.8g},{d*sa*8760/1000:.8g},{s*sa*8760/1000:.8g}\n")
