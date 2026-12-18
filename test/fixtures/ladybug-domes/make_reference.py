import json
import ladybug_radiance.skymatrix as smod
smod.GENDAYMTX_EXE='/tmp/lbwork/fakegdm'
from ladybug.wea import Wea
from ladybug_radiance.skymatrix import SkyMatrix
from ladybug_radiance.visualize.skydome import SkyDome
from ladybug_radiance.visualize.raddome import RadiationDome
from ladybug_radiance.visualize.radrose import RadiationRose
wea=Wea.from_epw_file('/home/user/shams/data/epw/2026.2/IRQ_Baghdad_ERA5-Shams_2026.2.epw')
sm=SkyMatrix(wea, folder='/tmp/lbwork/sky') if 'folder' in SkyMatrix.__init__.__code__.co_varnames else SkyMatrix(wea)
sd=SkyDome(sm)
sdi=SkyDome(sm, plot_irradiance=True)
rd=RadiationDome(sm)
rdi=RadiationDome(sm, plot_irradiance=True)
rr=RadiationRose(sm)
def r(v): return [round(x,4) for x in v]
out={'source':'ladybug-radiance 0.2.11 on gendaymtx 6.1a -m 1 fixture, Baghdad ERA5-Shams 2026.2 full year, north 0, ground 0.2, defaults',
 'skyDome':{'total':r(sd.total_values),'direct':r(sd.direct_values),'diffuse':r(sd.diffuse_values),'totalIrr':r(sdi.total_values),
   'vectors':[[round(c,6) for c in (v.x,v.y,v.z)] for v in sd.patch_vectors]},
 'radDome':{'azimuthCount':rd.azimuth_count,'altitudeCount':rd.altitude_count,'total':r(rd.total_values),'direct':r(rd.direct_values),'diffuse':r(rd.diffuse_values),'totalIrr':r(rdi.total_values),
   'vectors':[[round(c,6) for c in (v.x,v.y,v.z)] for v in rd.direction_vectors]},
 'radRose':{'directionCount':rr.direction_count,'tiltAngle':rr.tilt_angle,'total':r(rr.total_values),'direct':r(rr.direct_values),'diffuse':r(rr.diffuse_values),
   'vectors':[[round(c,6) for c in (v.x,v.y,v.z)] for v in rr.direction_vectors]},
}
json.dump(out,open('/tmp/lbwork/ladybug_domes_baghdad_m1.json','w'))
print(len(sd.total_values), max(sd.total_values), len(rd.total_values), max(rd.total_values), rd.direction_vectors[0], rd.direction_vectors[-1], len(rr.total_values), max(rr.total_values))
print('dir/nonnull', [n for n in dir(rd) if not n.startswith('_')])
