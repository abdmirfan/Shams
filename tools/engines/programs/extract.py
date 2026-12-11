"""
Writes src/energy/programs-data.ts: Noor's default room programs (loads and
schedules) taken from the U.S. DOE commercial prototype building models as
published in NREL openstudio-standards (BSD-3-Clause data):
  lib/openstudio-standards/standards/ashrae_90_1/ashrae_90_1_2019/data/ashrae_90_1_2019.spc_typ.json
  lib/openstudio-standards/standards/ashrae_90_1/data/ashrae_90_1.schedules.json
at tag v0.7.1 (commit b5acc56ea6f092f58c450b290554f30712e0750d).

Only data values are read (no code is used). Units become SI; US day types
become Noor's (Iraqi week: Sunday-Thursday working, Friday-Saturday weekend):
  workday <- Wkdy (else Default)
  weekend <- WEEKEND[program] ("Default" = the prototype's Sunday/holiday day,
             i.e. closed; "Sat" = the busier Saturday day, for shops that open
             at the Iraqi weekend); holiday <- Default
  summerDesign/winterDesign <- SmrDsn/WntrDsn when given
Rules with date ranges (school year) become month overrides: each month takes
the rule in force on its 1st (school schedules then agree: vacation July-September).

Usage: python3 -I extract.py <openstudio-standards checkout> <out.ts>
"""
import json, sys, datetime

ROOT, OUT = sys.argv[1], sys.argv[2]
STD = ROOT + "/lib/openstudio-standards/standards/ashrae_90_1"
TAG = "v0.7.1 (b5acc56)"

PROGRAMS = [
  # id, (building_type, space_type), weekend day, names
  ("apartment", ("MidriseApartment", "Apartment"), "Default", "Apartment (dwelling)", "شقة سكنية"),
  ("office", ("Office", "OpenOffice"), "Default", "Open-plan office", "مكتب مفتوح"),
  ("classroom", ("SecondarySchool", "Classroom"), "Default", "Classroom (secondary school)", "صف دراسي (مدرسة ثانوية)"),
  ("retail", ("Retail", "Retail"), "Sat", "Shop (retail sales)", "محل تجاري (مبيعات)"),
]

FT2 = 0.09290304          # m² per ft²
CFM = 0.00047194745       # m³/s per cfm

rows = json.load(open(STD + "/ashrae_90_1_2019/data/ashrae_90_1_2019.spc_typ.json"))["space_types"]
scheds = json.load(open(STD + "/data/ashrae_90_1.schedules.json"))["schedules"]

def rule_day(r):
  return [d for d in r["day_types"].split("|")]

def profile(r):
  v = r["values"]
  if r["type"] == "Constant": return [v[0]] * 24
  if r["type"] != "Hourly" or len(v) != 24: raise SystemExit(f"{r['name']}: unexpected {r['type']} {len(v)}")
  return v

def rnd(x): return float(f"{x:.6g}")

def convert(name, weekend_day, kind):
  rules = [r for r in scheds if r["name"] == name]
  if not rules: raise SystemExit("missing schedule " + name)
  def at(month):
    d = datetime.date(2014, month, 1)
    out = {}
    for r in rules:
      a = datetime.date.fromisoformat(r["start_date"][:10]); b = datetime.date.fromisoformat(r["end_date"][:10])
      if a <= d <= b:
        for t in rule_day(r): out.setdefault(t, profile(r))
    return out
  def days(by):
    default = by.get("Default") or by.get("Wknd")
    work = by.get("Wkdy") or default
    if weekend_day == "Sat": wk = by.get("Sat") or by.get("Wknd") or default
    else: wk = by.get("Wknd") or default
    if work is None or wk is None: raise SystemExit(f"{name}: no workday/weekend rule in {list(by)}")
    d = {"workday": [rnd(x) for x in work], "weekend": [rnd(x) for x in wk]}
    if default is not None and default != wk: d["holiday"] = [rnd(x) for x in default]
    return d, by
  base, by = days(at(1))
  if "SmrDsn" in by: base["summerDesign"] = [rnd(x) for x in by["SmrDsn"]]
  if "WntrDsn" in by: base["winterDesign"] = [rnd(x) for x in by["WntrDsn"]]
  months = {}
  for m in range(2, 13):
    dm, _ = days(at(m))
    if dm["workday"] != base["workday"] or dm["weekend"] != base["weekend"]:
      months[m] = {"workday": dm["workday"], "weekend": dm["weekend"]}
  out = {"days": base, "source": f"{name} ({', '.join(sorted({t for r in rules for t in rule_day(r)}))})"}
  if months: out["months"] = months
  return out

programs, schedules = [], []
for pid, key, weekend_day, en, ar in PROGRAMS:
  r = next(x for x in rows if (x["building_type"], x["space_type"]) == key and x["template"] == "90.1-2019")
  def sched(suffix, field, typ, label_en, label_ar):
    s = convert(r[field], weekend_day, typ)
    sid = f"{pid}-{suffix}"
    schedules.append({"id": sid, "names": {"en": f"{en}: {label_en}", "ar": f"{ar}: {label_ar}"}, "type": typ, **{k: v for k, v in s.items() if k != "source"}, "_source": s["source"]})
    return sid
  occ = sched("occupancy", "occupancy_schedule", "fraction", "occupancy", "الإشغال")
  act = sched("activity", "occupancy_activity_schedule", "activity", "activity", "النشاط")
  lit = sched("lighting", "lighting_schedule", "fraction", "lighting", "الإنارة")
  eqp = sched("equipment", "electric_equipment_schedule", "fraction", "equipment", "الأجهزة")
  inf = sched("infiltration", "infiltration_schedule", "fraction", "infiltration", "التسرب")
  htg = sched("heating", "heating_setpoint_schedule", "temperature", "heating set point", "درجة التدفئة")
  clg = sched("cooling", "cooling_setpoint_schedule", "temperature", "cooling set point", "درجة التبريد")
  vent = {"perPerson": rnd((r["ventilation_per_person"] or 0) * CFM), "perArea": rnd((r["ventilation_per_area"] or 0) * CFM / FT2)}
  if r["ventilation_air_changes"]: vent["ach"] = r["ventilation_air_changes"]
  programs.append({
    "id": pid, "names": {"en": en, "ar": ar},
    "people": {"perArea": rnd(r["occupancy_per_area"] / 1000 / FT2), "scheduleId": occ, "activityScheduleId": act},
    "lighting": {"wPerArea": rnd(r["lighting_per_area"] / FT2), "scheduleId": lit, "radiantFraction": r["lighting_fraction_radiant"], "visibleFraction": r["lighting_fraction_visible"]},
    "equipment": {"wPerArea": rnd(r["electric_equipment_per_area"] / FT2), "scheduleId": eqp, "radiantFraction": r["electric_equipment_fraction_radiant"]},
    "infiltration": {"perExteriorArea": rnd(r["infiltration_per_exterior_area"] * CFM / FT2), "scheduleId": inf},
    "ventilation": vent,
    "setpoint": {"heatingScheduleId": htg, "coolingScheduleId": clg},
    "source": f"U.S. DOE prototype building {key[0]} / {key[1]} (ASHRAE 90.1-2019 version), values from NREL openstudio-standards {TAG}",
  })

notes = "\n".join(f"//   {s['id']}: {s.pop('_source')}" for s in schedules)
with open(OUT, "w") as f:
  f.write("// GENERATED by tools/engines/programs/extract.py from NREL openstudio-standards " + TAG + "\n")
  f.write("// (BSD-3-Clause data: U.S. DOE commercial prototype buildings, ASHRAE 90.1-2019 version). Do not edit by hand.\n")
  f.write("// Schedule sources (prototype schedule name and its day types):\n" + notes + "\n")
  f.write('import type { Program, Schedule } from "./model";\n\n')
  f.write("export const DEFAULT_PROGRAMS: Program[] = " + json.dumps(programs, ensure_ascii=False, indent=1) + ";\n\n")
  f.write("export const DEFAULT_SCHEDULES: Schedule[] = " + json.dumps(schedules, ensure_ascii=False) + ";\n")
