//! EnergyPlus output reader: the hourly series of `eplusout.eso` (report
//! variables) and `eplusout.mtr` (meters), turned into one compact binary
//! file the page reads with a single typed-array view (`noor-series.bin`).
//!
//! ESO format (EnergyPlus Output Details and Examples, "eplusout.eso"): a data
//! dictionary of `id,count,key,name [units] !frequency` lines up to
//! `End of Data Dictionary`, then per environment a `1,<title>,lat,...` line,
//! time-stamp lines (`2,day,month,dom,dst,hour,start,end,daytype`) and value
//! lines `id,value`. Only hourly items are read, and only the last
//! environment (the run period: design days come first when they are
//! simulated). Streaming, line by line: memory is one f32 per value kept.
//!
//! `noor-series.bin`: "NOORSER1", u32 LE header length, UTF-8 JSON header
//! `{environment, hours, series: [{key, name, units, source}]}`, padding to a
//! multiple of 4, then each series' `hours` f32 LE values in header order.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::Path;

#[derive(Debug, Clone, PartialEq)]
pub struct Series {
    /// Zone, surface or system name ("" for meters and site variables keyed "Environment").
    pub key: String,
    pub name: String,
    pub units: String,
    /// "eso" or "mtr".
    pub source: &'static str,
    pub values: Vec<f32>,
}

/// Parses `id,count,key,name [units] !Hourly` (variables) or `id,count,name [units] !Hourly` (meters).
fn parse_dict(line: &str) -> Option<(u32, String, String, String, String)> {
    let (body, freq) = line.split_once('!').unwrap_or((line, ""));
    let freq = freq.split_whitespace().next().unwrap_or("").to_string();
    let mut parts = body.splitn(3, ',');
    let id: u32 = parts.next()?.trim().parse().ok()?;
    let _count = parts.next()?;
    let rest = parts.next()?.trim();
    let (key, name_units) = match rest.split_once(',') {
        Some((k, nu)) => (k.trim().to_string(), nu.trim()),
        None => (String::new(), rest),
    };
    let (name, units) = match name_units.rfind('[') {
        Some(i) => (name_units[..i].trim().to_string(), name_units[i + 1..].trim_end_matches(']').trim().to_string()),
        None => (name_units.to_string(), String::new()),
    };
    Some((id, key, name, units, freq))
}

/// Most values (series x hours) read back: 1 GB as f32.
pub const MAX_VALUES: usize = 1 << 28;

/// Hourly series of one ESO/MTR file: (last environment title, series).
pub fn read_hourly(path: &Path, source: &'static str) -> Result<(String, Vec<Series>), String> {
    let f = std::fs::File::open(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let mut lines = BufReader::with_capacity(1 << 20, f).lines();
    let mut index: HashMap<u32, usize> = HashMap::new();
    let mut series: Vec<Series> = Vec::new();
    for line in lines.by_ref() {
        let line = line.map_err(|e| format!("{}: {e}", path.display()))?;
        if line.starts_with("End of Data Dictionary") { break; }
        let Some((id, key, name, units, freq)) = parse_dict(&line) else { continue };
        if id <= 6 || !freq.eq_ignore_ascii_case("hourly") || index.contains_key(&id) { continue; }
        index.insert(id, series.len());
        series.push(Series { key, name, units, source, values: Vec::new() });
    }
    let mut env = String::new();
    let mut hours = 0usize;
    for line in lines {
        let line = line.map_err(|e| format!("{}: {e}", path.display()))?;
        if line.starts_with("End of Data") { break; }
        let Some((id, rest)) = line.split_once(',') else { continue };
        match id {
            "1" => {
                // A new environment: start over, so the last one (the run period) is kept.
                env = rest.split(',').next().unwrap_or("").trim().to_string();
                hours = 0;
                for s in &mut series { s.values.clear(); }
            }
            "2" => {
                hours += 1;
                // Memory is series x hours: refuse before it can exhaust the machine (L-c).
                if series.len().saturating_mul(hours) > MAX_VALUES { return Err(format!("{}: too many results ({} series x {hours} hours)", path.display(), series.len())); }
            }
            _ => {
                let Ok(id) = id.parse::<u32>() else { continue };
                let Some(&i) = index.get(&id) else { continue };
                let v: f64 = rest.split(',').next().unwrap_or("").trim().parse().map_err(|_| format!("{}: bad value line {line}", path.display()))?;
                let s = &mut series[i];
                // A value belongs to the current hour; a missing hour is NaN.
                while s.values.len() + 1 < hours { s.values.push(f32::NAN); }
                if s.values.len() < hours { s.values.push(v as f32); }
            }
        }
    }
    for s in &mut series { s.values.resize(hours, f32::NAN); }
    Ok((env, series))
}

/// Reads `eplusout.eso` and `eplusout.mtr` (if present) in `dir` and writes
/// `noor-series.bin` there. Returns its size in bytes.
pub fn write_series(dir: &Path) -> Result<u64, String> {
    let (env, mut all) = read_hourly(&dir.join("eplusout.eso"), "eso")?;
    let hours = all.first().map(|s| s.values.len()).unwrap_or(0);
    let mtr = dir.join("eplusout.mtr");
    if mtr.is_file() {
        let (_, meters) = read_hourly(&mtr, "mtr")?;
        for m in meters {
            if m.values.len() != hours && hours != 0 { return Err(format!("{}: {} hours of meters, {hours} of variables", mtr.display(), m.values.len())); }
            all.push(m);
        }
    }
    let hours = all.first().map(|s| s.values.len()).unwrap_or(0);
    if all.len().saturating_mul(hours) > MAX_VALUES { return Err(format!("too many results ({} series x {hours} hours)", all.len())); }
    let header = serde_json::json!({
        "environment": env,
        "hours": hours,
        "series": all.iter().map(|s| serde_json::json!({ "key": s.key, "name": s.name, "units": s.units, "source": s.source })).collect::<Vec<_>>(),
    });
    let mut h = serde_json::to_vec(&header).map_err(|e| e.to_string())?;
    while (8 + 4 + h.len()) % 4 != 0 { h.push(b' '); }
    let out = dir.join("noor-series.bin");
    let mut w = std::io::BufWriter::new(std::fs::File::create(&out).map_err(|e| format!("{}: {e}", out.display()))?);
    let io = |e: std::io::Error| format!("{}: {e}", out.display());
    w.write_all(b"NOORSER1").map_err(io)?;
    w.write_all(&(h.len() as u32).to_le_bytes()).map_err(io)?;
    w.write_all(&h).map_err(io)?;
    for s in &all {
        for v in &s.values { w.write_all(&v.to_le_bytes()).map_err(io)?; }
    }
    w.flush().map_err(io)?;
    drop(w);
    std::fs::metadata(&out).map(|m| m.len()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    const ESO: &str = "Program Version,EnergyPlus, Version 25.2.0-cf7368216c, YMD=2026.12.11 00:31
1,5,Environment Title[],Latitude[deg],Longitude[deg],Time Zone[],Elevation[m]
2,8,Day of Simulation[],Month[],Day of Month[],DST Indicator[1=yes 0=no],Hour[],StartMinute[],EndMinute[],DayType
3,5,Cumulative Day of Simulation[],Month[],Day of Month[],DST Indicator[1=yes 0=no],DayType  ! When Daily Report Variables Requested
7,1,Environment,Site Outdoor Air Drybulb Temperature [C] !Hourly
267,1,ROOM-A,Zone Mean Air Temperature [C] !Hourly
300,1,ROOM-A,Zone Mean Air Temperature [C] !Daily [Value,Min,Hour,Minute,Max,Hour,Minute]
End of Data Dictionary
1,COOLING DESIGN DAY,  33.32,  44.37,   3.00,  34.00
2,1, 7,21, 0, 1, 0.00,60.00,SummerDesignDay
7,40.0
267,30.0
1,YEAR,  33.32,  44.37,   3.00,  34.00
2,1, 1, 1, 0, 1, 0.00,60.00,Sunday
7,9.5
267,21.25
2,1, 1, 1, 0, 2, 0.00,60.00,Sunday
7,9.0
2,1, 1, 1, 0, 3, 0.00,60.00,Sunday
7,8.5
267,20.75
300,20.0,19.0,3,60,21.25,1,60
End of Data
";

    #[test]
    fn reads_the_last_environment_hourly() {
        let dir = std::env::temp_dir().join(format!("noor-eso-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("eplusout.eso"), ESO).unwrap();
        let (env, s) = read_hourly(&dir.join("eplusout.eso"), "eso").unwrap();
        assert_eq!(env, "YEAR");
        assert_eq!(s.len(), 2);
        assert_eq!((s[1].key.as_str(), s[1].name.as_str(), s[1].units.as_str()), ("ROOM-A", "Zone Mean Air Temperature", "C"));
        assert_eq!(s[0].values, vec![9.5, 9.0, 8.5]);
        // Hour 2 had no zone value: NaN, not shifted.
        assert_eq!(s[1].values[0], 21.25);
        assert!(s[1].values[1].is_nan());
        assert_eq!(s[1].values[2], 20.75);
        std::fs::write(dir.join("eplusout.mtr"), "Program Version,EnergyPlus\n10,1,Electricity:Facility [J] !Hourly\nEnd of Data Dictionary\n1,YEAR, 0,0,0,0\n2,1,1,1,0,1,0,60,Sunday\n10,100.5\n2,1,1,1,0,2,0,60,Sunday\n10,0\n2,1,1,1,0,3,0,60,Sunday\n10,7\nEnd of Data\n").unwrap();
        let n = write_series(&dir).unwrap();
        let b = std::fs::read(dir.join("noor-series.bin")).unwrap();
        assert_eq!(b.len() as u64, n);
        assert_eq!(&b[..8], b"NOORSER1");
        let hl = u32::from_le_bytes(b[8..12].try_into().unwrap()) as usize;
        let header: serde_json::Value = serde_json::from_slice(&b[12..12 + hl]).unwrap();
        assert_eq!(header["hours"], 3);
        assert_eq!(header["series"][2]["name"], "Electricity:Facility");
        assert_eq!((12 + hl) % 4, 0);
        let data = &b[12 + hl..];
        assert_eq!(data.len(), 3 * 3 * 4);
        assert_eq!(f32::from_le_bytes(data[24..28].try_into().unwrap()), 100.5);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// NOOR_ESO_DIR=<folder with a real eplusout.eso/.mtr> cargo test -p noor-engines eso -- --nocapture
    #[test]
    fn real_output_if_given() {
        let Some(dir) = std::env::var_os("NOOR_ESO_DIR") else { return };
        let dir = std::path::PathBuf::from(dir);
        let (env, s) = read_hourly(&dir.join("eplusout.eso"), "eso").unwrap();
        println!("{env}: {} hourly series of {} hours", s.len(), s[0].values.len());
        assert_eq!(s[0].values.len(), 8760);
        assert!(s.iter().all(|x| x.values.iter().all(|v| v.is_finite())));
        let n = write_series(&dir).unwrap();
        println!("noor-series.bin: {n} bytes");
    }
}
