//! Which engines exist, which of their programs Noor may start, and what a
//! request may contain. The whitelists live in code, not in the pack's own
//! files, so a changed or added file in a pack folder cannot widen them.
//!
//! The rules for every engine:
//! - only listed programs run;
//! - arguments are options, numbers and plain names of files in the job
//!   folder: no absolute paths, no drive letters, no "..";
//! - files written into the job folder have plain names;
//! - input text is checked per engine for features that would run other
//!   programs or code (Radiance `!command` lines, EnergyPlus PythonPlugin and
//!   ExternalInterface). Noor writes every engine input itself; user files
//!   are parsed and re-written, never passed through (technical-risks E9).

use std::path::{Path, PathBuf};

pub struct EngineDef {
    /// Stable id used by the UI, in stamps and in pack folder names.
    pub id: &'static str,
    /// Display name for messages and the About/Methods pages.
    pub name: &'static str,
    /// Programs that may run.
    pub programs: &'static [&'static str],
    /// Where the programs are inside the pack ("" = pack root).
    pub bin_dir: &'static str,
    /// File extensions (lower case, no dot) the page may write into a job
    /// folder. Everything else, executables and libraries above all, is refused
    /// (a DLL in the job folder would be loaded by the engine, review S3).
    pub inputs: &'static [&'static str],
    /// Checks one input file (name, contents as bytes; text formats are read
    /// byte-wise, so a file that is not UTF-8 is checked just the same).
    pub check_text: fn(&str, &[u8]) -> Result<(), String>,
    /// Extra environment for a run: (pack folder, job folder) -> variables.
    pub env: fn(&Path, &Path) -> Vec<(String, String)>,
    /// Environment variable that points at a development copy of the engine.
    pub dev_env: &'static str,
    /// The programs print their progress on stdout (EnergyPlus), so stdout
    /// lines are streamed as progress too.
    pub stdout_progress: bool,
}

/// Radiance (LBNL, Radiance Software License 2.0). Left out on purpose:
/// rfluxmtx and genskyvec, which paste their arguments into shell command
/// lines (an argument like `x;cmd` would run `cmd`).
pub const RADIANCE: EngineDef = EngineDef {
    id: "radiance",
    name: "Radiance",
    programs: &[
        "gendaymtx", "gendaylit", "gensky", "oconv", "rtrace", "rcontrib", "rmtxop", "dctimestep",
        "xform", "obj2rad", "getinfo", "total", "rcalc", "vwrays", "rpict", "pcomb", "pfilt", "ra_tiff",
    ],
    bin_dir: "bin",
    // Scenes and materials, function files, sensor points, views, weather and matrices.
    inputs: &["rad", "mat", "sky", "obj", "cal", "pts", "inp", "vf", "epw", "wea", "mtx", "smx", "dmx", "dat", "txt", "csv"],
    check_text: radiance_text,
    env: radiance_env,
    dev_env: "NOOR_RADIANCE_DIR",
    stdout_progress: false,
};

/// EnergyPlus (US DOE / NREL, BSD-3 style). The install folder is flat:
/// energyplus(.exe), Energy+.idd and ExpandObjects side by side. Only these
/// two run: Noor reads the SQLite output itself, so the post-processors
/// (ReadVarsESO etc., in PostProcess/ on Windows) are not needed.
pub const ENERGYPLUS: EngineDef = EngineDef {
    id: "energyplus",
    name: "EnergyPlus",
    programs: &["energyplus", "ExpandObjects"],
    bin_dir: "",
    // The model as IDF only (epJSON and EPMacro .imf are refused: Noor writes IDF),
    // weather, and Schedule:File data.
    inputs: &["idf", "epw", "csv"],
    check_text: energyplus_text,
    env: no_env,
    dev_env: "NOOR_ENERGYPLUS_DIR",
    stdout_progress: true,
};

pub const ENGINES: &[&EngineDef] = &[&RADIANCE, &ENERGYPLUS];

pub fn engine(id: &str) -> Result<&'static EngineDef, String> {
    ENGINES.iter().copied().find(|e| e.id == id).ok_or_else(|| format!("Unknown engine: {id}"))
}

pub fn exe_name(program: &str) -> String {
    if cfg!(windows) { format!("{program}.exe") } else { program.to_string() }
}

pub fn check_program(def: &EngineDef, program: &str) -> Result<(), String> {
    if def.programs.contains(&program) { Ok(()) } else { Err(format!("{} program not allowed: {program}", def.name)) }
}

/// Windows device names: a file called `NUL`, `con.txt` or `COM1.dat` is the
/// device, not a file, whatever its extension.
fn is_device_name(name: &str) -> bool {
    let base = name.split('.').next().unwrap_or("").to_ascii_uppercase();
    matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$")
        || ((base.starts_with("COM") || base.starts_with("LPT")) && base.len() == 4 && base.as_bytes()[3].is_ascii_digit())
}

/// A file name inside the job folder: ASCII letters, digits, '.', '_' and '-'
/// only (the engines open files through the ANSI code page), not starting or
/// ending with '.', not a Windows device name, at most 128 characters.
pub fn check_file_name(name: &str) -> Result<(), String> {
    let ok = !name.is_empty()
        && name.len() <= 128
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
        && !name.starts_with('.')
        && !name.ends_with('.')
        && !is_device_name(name);
    if ok { Ok(()) } else { Err(format!("Not a plain file name: {name}")) }
}

/// A file the page writes into a job folder: a plain name with an extension
/// this engine reads.
pub fn check_input_name(def: &EngineDef, name: &str) -> Result<(), String> {
    check_file_name(name)?;
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    if def.inputs.contains(&ext.as_str()) { Ok(()) } else { Err(format!("{} does not take .{ext} files: {name}", def.name)) }
}

/// Names compared as Windows compares them (case-insensitive): two inputs
/// that differ only in case would be one file on disk.
pub fn check_unique_names<'a>(names: impl IntoIterator<Item = &'a str>) -> Result<(), String> {
    let mut seen = std::collections::HashSet::new();
    for n in names {
        if !seen.insert(n.to_ascii_lowercase()) { return Err(format!("File given twice: {n}")); }
    }
    Ok(())
}

/// Arguments are options, numbers and names of files in the job folder.
/// Paths that leave the job folder (absolute, drive-relative or with "..")
/// are refused, so a call can only read and write its own job files.
pub fn check_args(args: &[String]) -> Result<(), String> {
    if args.len() > 4096 { return Err("Too many arguments".into()); }
    for a in args {
        if a.len() > 4096 || a.contains('\0') { return Err("Argument too long".into()); }
        let looks_like_path = a.contains(['/', '\\']) || a.contains(':');
        if looks_like_path || a.contains("..") || a.starts_with('~') {
            return Err(format!("Arguments may not name paths outside the job folder: {a}"));
        }
        // A leading '!' runs a shell command in several Radiance programs;
        // '@file' reads more arguments from a file, which would skip these checks.
        if a.starts_with('!') { return Err(format!("Shell commands are not allowed: {a}")); }
        if a.starts_with('@') { return Err(format!("Option files are not allowed: {a}")); }
    }
    Ok(())
}

/// A job id becomes a folder name: letters, digits, '-' and '_' only.
pub fn check_job_id(id: &str) -> Result<(), String> {
    let ok = !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if ok { Ok(()) } else { Err(format!("Bad job id: {id}")) }
}

/// Radiance scene formats: files `oconv`, `xform` and the ray tracers read as
/// scenes, where a `!` anywhere a new object may start runs a shell command.
const RADIANCE_SCENES: &[&str] = &["rad", "mat", "sky", "inp"];

/// Radiance inputs:
/// - no `!` anywhere in a scene file, comments included (readobj treats `!`
///   after any whitespace as a command; Noor writes its scenes out in full
///   and never needs one);
/// - no file paths in scene files: a token with '/', '\\' or ':' or starting
///   with '~' could make a primitive (colorpict, brightfunc, instance, mesh)
///   open a file outside the job folder, or a network share that would
///   receive the user's Windows password hash (review S2). Library files
///   such as skybright.cal are found by plain name through RAYPATH.
/// - data files (weather, points, matrices, function files) are never read
///   as scenes, so they are only size-checked by the caller.
fn radiance_text(name: &str, bytes: &[u8]) -> Result<(), String> {
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    if name != "stdin" && !RADIANCE_SCENES.contains(&ext.as_str()) { return Ok(()); }
    if bytes.contains(&b'!') { return Err(format!("Shell commands are not allowed in {name}")); }
    for tok in bytes.split(|b| b.is_ascii_whitespace() || *b == 0x0b || *b == 0x0c) {
        if tok.iter().any(|b| matches!(b, b'/' | b'\\' | b':')) || tok.first() == Some(&b'~') {
            return Err(format!("{name}: file paths are not allowed in scenes ({})", String::from_utf8_lossy(tok)));
        }
    }
    Ok(())
}

fn radiance_env(pack: &Path, work: &Path) -> Vec<(String, String)> {
    let sep = if cfg!(windows) { ";" } else { ":" };
    vec![("RAYPATH".into(), format!("{}{sep}{}", work.display(), pack.join("lib").display()))]
}

/// EnergyPlus objects that load and run outside code: PythonPlugin (imports
/// Python modules) and ExternalInterface (co-simulation with other programs).
const ENERGYPLUS_FORBIDDEN: &[&str] = &["pythonplugin:", "externalinterface"];

/// Objects with a field that names a file EnergyPlus opens.
const ENERGYPLUS_FILE_OBJECTS: &[&str] = &["schedule:file", "schedule:file:shading", "construction:windowdatafile", "table:independentvariable", "table:lookup"];

/// EnergyPlus model checks, object by object (comments removed):
/// - no PythonPlugin / ExternalInterface objects;
/// - no field anywhere that looks like a path out of the job folder: a '\\',
///   a leading '/' or '~', a drive letter, or "..";
/// - in objects that open files (Schedule:File, ...), file fields are plain
///   names: no '/' at all.
fn energyplus_text(name: &str, bytes: &[u8]) -> Result<(), String> {
    let lower = name.to_ascii_lowercase();
    if !lower.ends_with(".idf") { return Ok(()); }
    // Byte-wise, so a Windows-1252 IDF is checked too; the keywords are ASCII.
    let text = String::from_utf8_lossy(bytes);
    let code: String = text.lines().flat_map(|l| l.split('\r')).map(|l| l.split('!').next().unwrap_or("")).collect::<Vec<_>>().join("\n");
    for obj in code.split(';') {
        let fields: Vec<String> = obj.split(',').map(|f| f.trim().to_ascii_lowercase()).collect();
        let class = fields.first().cloned().unwrap_or_default();
        for f in &fields {
            if ENERGYPLUS_FORBIDDEN.iter().any(|bad| f.starts_with(bad)) {
                return Err(format!("{name}: EnergyPlus object not allowed ({f})"));
            }
            let b = f.as_bytes();
            let drive = b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b.len() == 2 || matches!(b[2], b'\\' | b'/'));
            if f.contains('\\') || f.starts_with('/') || f.starts_with('~') || f.contains("..") || drive {
                return Err(format!("{name}: {class} names a path outside the job folder ({f})"));
            }
            if ENERGYPLUS_FILE_OBJECTS.contains(&class.as_str()) && f.contains('/') {
                return Err(format!("{name}: {class} file names must be plain names ({f})"));
            }
        }
    }
    Ok(())
}

fn no_env(_: &Path, _: &Path) -> Vec<(String, String)> { Vec::new() }

/// The program's file inside a pack.
pub fn program_path(def: &EngineDef, pack: &Path, program: &str) -> PathBuf {
    let dir = if def.bin_dir.is_empty() { pack.to_path_buf() } else { pack.join(def.bin_dir) };
    dir.join(exe_name(program))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn whitelist_and_names() {
        assert!(check_program(&RADIANCE, "gendaymtx").is_ok());
        assert!(check_program(&RADIANCE, "cmd").is_err());
        assert!(check_program(&RADIANCE, "../gendaymtx").is_err());
        assert!(check_program(&RADIANCE, "rfluxmtx").is_err());
        assert!(check_program(&ENERGYPLUS, "energyplus").is_ok());
        assert!(check_program(&ENERGYPLUS, "ReadVarsESO").is_err());
        assert!(check_program(&ENERGYPLUS, "gendaymtx").is_err());
        assert!(check_file_name("sky.mtx").is_ok() && check_file_name("in_1-a.idf").is_ok());
        for bad in ["", "..", ".x", "a/b", "a\\b", "C:x", "/etc/passwd", "in.idf.", "in.idf ", "a b.txt", "سماء.rad",
                    "CON", "nul", "aux.txt", "COM1", "lpt9.dat", "conout$"] {
            assert!(check_file_name(bad).is_err(), "{bad}");
        }
        assert!(check_file_name("console.txt").is_ok() && check_file_name("com10.txt").is_ok());
        assert!(check_input_name(&RADIANCE, "scene.rad").is_ok());
        for bad in ["zlib1.dll", "x.exe", "run.bat", "opts", "a.manifest"] { assert!(check_input_name(&RADIANCE, bad).is_err(), "{bad}"); }
        assert!(check_input_name(&ENERGYPLUS, "in.idf").is_ok());
        for bad in ["in.epJSON", "in.json", "in.imf", "in.expidf"] { assert!(check_input_name(&ENERGYPLUS, bad).is_err(), "{bad}"); }
        assert!(check_unique_names(["A.txt", "b.txt"]).is_ok());
        assert!(check_unique_names(["A.txt", "a.txt"]).is_err());
        assert!(check_args(&["-m".into(), "2".into(), "-0.5".into(), "-A".into(), "weather.epw".into()]).is_ok());
        for bad in ["/etc/passwd", "..\\x", "../x", "C:\\Windows", "!rm -rf", "a/b", "@opts", "~x", "x..y"] {
            assert!(check_args(&[bad.to_string()]).is_err(), "{bad}");
        }
        assert!(check_job_id("rad-12_a").is_ok());
        assert!(check_job_id("../x").is_err());
        assert!(engine("radiance").is_ok() && engine("nope").is_err());
    }

    #[test]
    fn radiance_text_rules() {
        let check = |n: &str, t: &[u8]| (RADIANCE.check_text)(n, t);
        assert!(check("scene.rad", b"void plastic m\n0\n0\n5 .5 .5 .5 0 0\n# a comment\nm polygon p 0 0 9 0 0 0 1 0 0 1 1 0\n").is_ok());
        assert!(check("scene.rad", b"void plastic m\n  !xform -t 1 0 0 x.rad\n").is_err());
        // A command after an object on the same line, after a lone CR, in a comment, in non-UTF-8 text.
        assert!(check("scene.rad", b"void plastic m 0 0 5 .5 .5 .5 0 0 !touch pwned").is_err());
        assert!(check("scene.rad", b"void plastic m 0 0 5 .5 .5 .5 0 0\r!touch pwned").is_err());
        assert!(check("scene.rad", b"# \xff\n!touch pwned\n").is_err());
        assert!(check("stdin", b"!touch pwned").is_err());
        // Paths in scenes: absolute, UNC, relative up, home.
        for bad in [&b"void colorpict p 7 r g b \\\\host\\share\\x.hdr . u v 0 0"[..], b"void brightfunc f 2 x /etc/x.cal 0 0",
                    b"void instance i 1 C:x.oct 0 0", b"void mesh m 1 ~/m.rtm 0 0", b"void mesh m 1 ../m.rtm 0 0"] {
            assert!(check("scene.rad", bad).is_err(), "{}", String::from_utf8_lossy(bad));
        }
        // Library files by plain name are fine; data files are not scenes.
        assert!(check("sky.rad", b"void brightfunc skyfunc 2 skybr skybright.cal 0 7 1 0 0 0 0 0 1").is_ok());
        assert!(check("weather.epw", b"LOCATION,Baghdad!,IRQ").is_ok());
    }

    #[test]
    fn energyplus_text_rules() {
        let check = |n: &str, t: &[u8]| (ENERGYPLUS.check_text)(n, t);
        let ok = b"Version,25.2;\nBuilding, House, 0, City, 0.04, 0.4, FullExterior, 25, 6; ! PythonPlugin: in a comment is fine\n\
            Lights, L, Z, S, Watts/Area, , 8, , 0, 0.32, 0.25, 1;\nSchedule:File, avail, OnOff, sch-availability.csv, 1, 0, 8760, Comma;\n\
            Output:Meter, Electricity:Facility, Hourly;\n";
        assert!(check("in.idf", ok).is_ok(), "{:?}", check("in.idf", ok));
        assert!(check("in.idf", b"PythonPlugin:Instance,\n  x, No, mod, Cls;\n").is_err());
        assert!(check("in.idf", b"Version,25.2;  ExternalInterface,\n PtolemyServer;").is_err());
        assert!(check("in.idf", b"  pythonplugin:searchpaths, x;").is_err());
        assert!(check("in.idf", b"Version,25.2;\r  PythonPlugin:Instance, x;").is_err());
        assert!(check("in.idf", b"! \xff\nPythonPlugin:Instance, x;").is_err());
        for bad in [&b"Schedule:File, s, Any, C:\\x.csv, 1, 0;"[..], b"Schedule:File, s, Any, \\\\host\\share\\x.csv, 1;",
                    b"Schedule:File, s, Any, /etc/x.csv, 1;", b"Schedule:File, s, Any, sub/x.csv, 1;", b"Schedule:File, s, Any, ../x.csv, 1;",
                    b"Construction:WindowDataFile, w, \\\\host\\w.dat;", b"Table:IndependentVariable, t, Linear, Constant, 0, 1, , , d:/x.csv;"] {
            assert!(check("in.idf", bad).is_err(), "{}", String::from_utf8_lossy(bad));
        }
        // Weather and schedule data are not parsed as IDF.
        assert!(check("in.epw", b"PythonPlugin:Instance").is_ok());
    }
}
