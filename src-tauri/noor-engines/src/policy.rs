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

use std::path::{Component, Path, PathBuf};

pub struct EngineDef {
    /// Stable id used by the UI, in stamps and in pack folder names.
    pub id: &'static str,
    /// Display name for messages and the About/Methods pages.
    pub name: &'static str,
    /// Programs that may run.
    pub programs: &'static [&'static str],
    /// Where the programs are inside the pack ("" = pack root).
    pub bin_dir: &'static str,
    /// Checks one input text (file name, contents).
    pub check_text: fn(&str, &str) -> Result<(), String>,
    /// Extra environment for a run: (pack folder, job folder) -> variables.
    pub env: fn(&Path, &Path) -> Vec<(String, String)>,
    /// Environment variable that points at a development copy of the engine.
    pub dev_env: &'static str,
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
    check_text: radiance_text,
    env: radiance_env,
    dev_env: "NOOR_RADIANCE_DIR",
};

/// EnergyPlus (US DOE / NREL, BSD-3 style). The install folder is flat:
/// energyplus(.exe), Energy+.idd and the helper programs side by side.
pub const ENERGYPLUS: EngineDef = EngineDef {
    id: "energyplus",
    name: "EnergyPlus",
    programs: &["energyplus", "ExpandObjects", "ReadVarsESO", "convertESOMTR", "Slab", "Basement"],
    bin_dir: "",
    check_text: energyplus_text,
    env: no_env,
    dev_env: "NOOR_ENERGYPLUS_DIR",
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

/// A file name inside the job folder: no folders, no "..", no drive letters.
pub fn check_file_name(name: &str) -> Result<(), String> {
    let p = Path::new(name);
    let ok = !name.is_empty()
        && name.len() <= 128
        && !name.contains(['/', '\\', ':', '\0'])
        && p.components().count() == 1
        && matches!(p.components().next(), Some(Component::Normal(_)));
    if ok { Ok(()) } else { Err(format!("Not a plain file name: {name}")) }
}

/// Arguments are options, numbers and names of files in the job folder.
/// Paths that leave the job folder (absolute, drive-relative or with "..")
/// are refused, so a call can only read and write its own job files.
pub fn check_args(args: &[String]) -> Result<(), String> {
    if args.len() > 4096 { return Err("Too many arguments".into()); }
    for a in args {
        if a.len() > 4096 || a.contains('\0') { return Err("Argument too long".into()); }
        let looks_like_path = a.contains(['/', '\\']) || a.contains(':');
        if looks_like_path || a == ".." || a.starts_with("..") {
            return Err(format!("Arguments may not name paths outside the job folder: {a}"));
        }
        // A leading '!' runs a shell command in several Radiance programs.
        if a.starts_with('!') { return Err(format!("Shell commands are not allowed: {a}")); }
    }
    Ok(())
}

/// A job id becomes a folder name: letters, digits, '-' and '_' only.
pub fn check_job_id(id: &str) -> Result<(), String> {
    let ok = !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if ok { Ok(()) } else { Err(format!("Bad job id: {id}")) }
}

/// No line may start with '!', which oconv, xform, rtrace and rcontrib run as
/// a shell command when they read a scene. Noor writes its scenes out in full.
fn radiance_text(name: &str, text: &str) -> Result<(), String> {
    if text.lines().any(|l| l.trim_start().starts_with('!')) {
        return Err(format!("Shell commands are not allowed in {name}"));
    }
    Ok(())
}

fn radiance_env(pack: &Path, work: &Path) -> Vec<(String, String)> {
    let sep = if cfg!(windows) { ";" } else { ":" };
    vec![("RAYPATH".into(), format!("{}{sep}{}", work.display(), pack.join("lib").display()))]
}

/// EnergyPlus objects that load and run outside code: PythonPlugin (imports
/// Python modules) and ExternalInterface (co-simulation with other
/// programs). Checked on the object class names, with `!` comments removed.
const ENERGYPLUS_FORBIDDEN: &[&str] = &["pythonplugin:", "externalinterface"];

fn energyplus_text(name: &str, text: &str) -> Result<(), String> {
    let lower = name.to_ascii_lowercase();
    // Only model inputs are read as IDF; weather and schedule files are data.
    if !(lower.ends_with(".idf") || lower.ends_with(".imf") || lower.ends_with(".expidf")) { return Ok(()); }
    for (i, line) in text.lines().enumerate() {
        let code = line.split('!').next().unwrap_or("").trim().to_ascii_lowercase();
        // A class name is the first field of an object: the text before the first ',' or ';' of a line
        // that starts an object. Checking every field start is stricter and still never matches real data.
        for field in code.split([',', ';']) {
            let f = field.trim();
            if ENERGYPLUS_FORBIDDEN.iter().any(|bad| f.starts_with(bad)) {
                return Err(format!("{name} line {}: EnergyPlus object not allowed ({f})", i + 1));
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
        assert!(check_program(&ENERGYPLUS, "gendaymtx").is_err());
        assert!(check_file_name("sky.mtx").is_ok());
        for bad in ["", "..", "a/b", "a\\b", "C:x", "/etc/passwd"] { assert!(check_file_name(bad).is_err(), "{bad}"); }
        assert!(check_args(&["-m".into(), "2".into(), "-0.5".into(), "-A".into(), "weather.epw".into()]).is_ok());
        for bad in ["/etc/passwd", "..\\x", "../x", "C:\\Windows", "!rm -rf", "a/b"] {
            assert!(check_args(&[bad.to_string()]).is_err(), "{bad}");
        }
        assert!(check_job_id("rad-12_a").is_ok());
        assert!(check_job_id("../x").is_err());
        assert!(engine("radiance").is_ok() && engine("nope").is_err());
    }

    #[test]
    fn radiance_text_rules() {
        assert!((RADIANCE.check_text)("scene.rad", "void plastic m\n0\n0\n5 .5 .5 .5 0 0\n").is_ok());
        assert!((RADIANCE.check_text)("scene.rad", "void plastic m\n  !xform -t 1 0 0 x.rad\n").is_err());
    }

    #[test]
    fn energyplus_text_rules() {
        let ok = "Version,25.2;\nBuilding, House, 0, City, 0.04, 0.4, FullExterior, 25, 6; ! PythonPlugin: in a comment is fine\n";
        assert!((ENERGYPLUS.check_text)("in.idf", ok).is_ok());
        assert!((ENERGYPLUS.check_text)("in.idf", "PythonPlugin:Instance,\n  x, No, mod, Cls;\n").is_err());
        assert!((ENERGYPLUS.check_text)("in.idf", "Version,25.2;  ExternalInterface,\n PtolemyServer;").is_err());
        assert!((ENERGYPLUS.check_text)("in.idf", "  pythonplugin:searchpaths, x;").is_err());
        // Weather files are data, never parsed as IDF.
        assert!((ENERGYPLUS.check_text)("in.epw", "PythonPlugin:Instance").is_ok());
    }
}
