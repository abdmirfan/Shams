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
    /// The same check for a file already on disk (written in parts with
    /// `Runner::write_part`), streamed where the format allows.
    pub check_path: fn(&str, &Path) -> Result<(), String>,
    /// Extensions a program's stdout may be saved under, besides `inputs`.
    pub outputs: &'static [&'static str],
    /// Checks one call as it will run: per-program options, and every file
    /// the program will read as code-like input, wherever it came from (this
    /// request, or an earlier step of the job). Returns the scene files an
    /// octree is built from (Radiance oconv), for later steps.
    pub check_call: fn(&Call) -> Result<Vec<String>, String>,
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
/// lines (an argument like `x;cmd` would run `cmd`), and getinfo, whose `-c`
/// runs any program (Noor reads Radiance headers itself).
pub const RADIANCE: EngineDef = EngineDef {
    id: "radiance",
    name: "Radiance",
    programs: &[
        "gendaymtx", "gendaylit", "gensky", "oconv", "rtrace", "rcontrib", "rmtxop", "dctimestep",
        "xform", "obj2rad", "total", "rcalc", "vwrays", "rpict", "pcomb", "pfilt", "ra_tiff",
    ],
    bin_dir: "bin",
    // Scenes and materials, function files, sensor points, views, weather and matrices.
    inputs: &["rad", "mat", "sky", "obj", "cal", "pts", "inp", "vf", "epw", "wea", "mtx", "smx", "dmx", "dat", "txt", "csv"],
    check_text: radiance_text,
    check_path: radiance_path,
    outputs: &["oct", "hdr", "pic", "tif", "tiff"],
    check_call: radiance_call,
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
    check_path: energyplus_path,
    outputs: &["txt", "log"],
    check_call: energyplus_call,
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

/// Programs whose `-e` option takes a calcomp expression (never a file).
/// Not rtrace or rpict: their `-e` names an error file.
const EXPRESSION_PROGRAMS: &[&str] = &["rcalc", "rcontrib", "pcomb"];

/// How many values an option of the expression programs takes, or None for
/// an option Noor does not know. These programs read options by their first
/// letters (`pcomb -xx` is `-x`), so only the exact spellings below count; an
/// unknown option before a `-e` makes its value no expression (C-4, N-3),
/// which is then checked as a file name.
fn arity(program: &str, opt: &str) -> Option<usize> {
    // A plain word (or "-") ends the options for rcalc; an -e after it is a file name (L-6).
    if !opt.starts_with('-') || opt.len() < 2 { return None; }
    Some(match (program, opt) {
        ("pcomb", "-x" | "-y" | "-f" | "-e" | "-s") => 1,
        ("pcomb", "-c") => 3,
        ("pcomb", "-w" | "-h" | "-o") => 0,
        ("rcalc", "-in" | "-on" | "-s" | "-f" | "-e" | "-i" | "-o") => 1,
        ("rcalc", "-b" | "-l" | "-n" | "-p" | "-w" | "-u" | "-id" | "-if" | "-od" | "-of" | "-ia" | "-oa") => 0,
        ("rcontrib", "-av" | "-me" | "-ma") => 3,
        ("rcontrib", "-f" | "-e" | "-o" | "-m" | "-M" | "-b" | "-bn" | "-p" | "-c" | "-x" | "-y" | "-n" | "-ad" | "-as" | "-ar" | "-aa" | "-ab"
            | "-ae" | "-ai" | "-aE" | "-aI" | "-lr" | "-lw" | "-ss" | "-st" | "-dj" | "-ds" | "-dt" | "-dc" | "-dr" | "-dp" | "-ms" | "-mg") => 1,
        ("rcontrib", "-V" | "-V+" | "-V-" | "-I" | "-I+" | "-I-" | "-i" | "-i+" | "-i-" | "-h" | "-h+" | "-h-" | "-w" | "-w+" | "-w-" | "-u" | "-u+" | "-u-"
            | "-fa" | "-fd" | "-ff" | "-fc" | "-faa" | "-faf" | "-fad" | "-ffa" | "-fff" | "-ffd" | "-fda" | "-fdf" | "-fdd" | "-fac" | "-ffc" | "-fdc") => 0,
        _ => return None,
    })
}

/// Is `args[i]` the expression of a `-e` option? Only for rcalc, rcontrib and
/// pcomb, and only when that `-e` is itself an option, not the value of one
/// (`pcomb -x -e file` reads `file`).
fn is_expression(program: &str, args: &[String], i: usize) -> bool {
    if !EXPRESSION_PROGRAMS.contains(&program) || i == 0 || args[i - 1] != "-e" { return false; }
    // Walk the options from the start: `-e` at i-1 must start an option.
    let mut j = 0;
    while j < i - 1 {
        let Some(n) = arity(program, &args[j]) else { return false };
        j += 1 + n;
    }
    j == i - 1
}

/// Arguments are options, numbers and names of files in the job folder.
/// Paths that leave the job folder (absolute, drive-relative or with "..")
/// are refused, so a call can only read and write its own job files. The one
/// exception: the value after `-e` of rcalc/rcontrib/pcomb is an
/// expression (`MF:1`, `$1=$1/179`), where ':' and '/' are operators; even
/// there a leading '/', a backslash or a leading drive letter is refused.
///
/// Only printable ASCII is allowed: the engines are ANSI programs, and
/// Windows' best-fit conversion turns look-alike characters (fullwidth quote
/// and backslash) into real ones, which would rewrite the command line (C-3).
pub fn check_args(program: &str, args: &[String]) -> Result<(), String> {
    if args.len() > 4096 { return Err("Too many arguments".into()); }
    for (i, a) in args.iter().enumerate() {
        if a.len() > 4096 { return Err("Argument too long".into()); }
        if !a.bytes().all(|b| (0x20..=0x7e).contains(&b)) { return Err(format!("Arguments may hold only English letters, digits and plain symbols: {a:?}")); }
        // Quotes: rcontrib -n re-joins its arguments into a command line for its
        // workers without escaping them (N-2); no engine call needs one.
        if a.contains('"') { return Err(format!("Arguments may not contain quotes: {a}")); }
        let expression = is_expression(program, args, i);
        // rtrace, rpict and rcontrib replace "$NAME" with the user's environment (L-4).
        if !expression && a.starts_with('$') { return Err(format!("Arguments may not start with $: {a}")); }
        let b = a.as_bytes();
        let looks_like_path = if expression {
            a.contains('\\') || a.starts_with('/') || (b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':')
        } else {
            a.contains(['/', '\\']) || a.contains(':')
        };
        if looks_like_path || a.contains("..") || a.starts_with('~') {
            return Err(format!("Arguments may not name paths outside the job folder: {a}"));
        }
        // A leading '!' runs a shell command in several Radiance programs;
        // '@file' reads more arguments from a file, which would skip these checks.
        if a.starts_with('!') { return Err(format!("Shell commands are not allowed: {a}")); }
        if a.starts_with('@') { return Err(format!("Option files are not allowed: {a}")); }
        // xform -f reads more arguments (and runs '!' lines) from a file (C-2).
        if program == "xform" && a == "-f" { return Err("xform -f (arguments from a file) is not allowed".into()); }
        // Windows opens "x.txt.", "x.txt " and the short name "X~1.TXT" as x.txt: such
        // aliases would let a file skip the checks made by its real name (B-A).
        if !expression && (a.ends_with('.') && a != "." || a.ends_with(' ') || a.contains('~')) {
            return Err(format!("Not a plain file name: {a:?}"));
        }
        // rcontrib output names: "%s" (with any width, "%1s") is the modifier name (H-2, C-5).
        if program == "rcontrib" && !expression && !percent_d_only(a) { return Err("rcontrib output names may use only %d (not modifier names)".into()); }
        // An output named like a library or program (rcontrib -o x.dll) would be
        // loaded or run by the next step from the job folder (review N7).
        if !expression && is_blocked_name(a) { return Err(format!("Arguments may not name programs or libraries: {a}")); }
    }
    Ok(())
}

/// Every '%' is a `%d` with an optional width (`%03d`).
fn percent_d_only(a: &str) -> bool {
    let b = a.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            i += 1;
            while i < b.len() && b[i].is_ascii_digit() { i += 1; }
            if i >= b.len() || b[i] != b'd' { return false; }
        }
        i += 1;
    }
    true
}

/// Names Windows would load or run: no engine reads or writes such files,
/// so none may appear in a job folder.
const BLOCKED_EXTS: &[&str] = &[
    "dll", "exe", "com", "bat", "cmd", "ps1", "psm1", "vbs", "vbe", "js", "jse", "wsf", "wsh", "msi", "msp",
    "scr", "cpl", "sys", "drv", "ocx", "manifest", "local", "lnk", "url", "hta", "reg", "inf", "pif", "so", "dylib",
];

pub fn is_blocked_name(name: &str) -> bool {
    let l = name.to_ascii_lowercase();
    let l = l.trim_end_matches(['.', ' ']);
    l.rsplit_once('.').is_some_and(|(_, e)| BLOCKED_EXTS.contains(&e))
}

/// The file a program's stdout is saved to: a plain name with an extension
/// the engine reads or writes.
pub fn check_stdout_name(def: &EngineDef, name: &str) -> Result<(), String> {
    check_file_name(name)?;
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    if def.inputs.contains(&ext.as_str()) || def.outputs.contains(&ext.as_str()) { Ok(()) } else { Err(format!("{} output cannot be saved as .{ext}: {name}", def.name)) }
}

/// A job id becomes a folder name: letters, digits, '-' and '_' only.
pub fn check_job_id(id: &str) -> Result<(), String> {
    let ok = !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if ok { Ok(()) } else { Err(format!("Bad job id: {id}")) }
}

/// Radiance scene formats, checked when written. Every file a program will
/// read as a scene is checked again when the call runs (`radiance_call`),
/// whatever its name: oconv reads `x.txt` as a scene just the same.
const RADIANCE_SCENES: &[&str] = &["rad", "mat", "sky", "inp"];

/// Radiance inputs: scene files must pass the scene check (scene.rs). Data
/// files (weather, points, matrices, function files) are not scenes; they
/// are checked when a program would read them as one.
fn radiance_text(name: &str, bytes: &[u8]) -> Result<(), String> {
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    if !RADIANCE_SCENES.contains(&ext.as_str()) { return Ok(()); }
    crate::scene::check(name, bytes)
}

fn radiance_path(name: &str, path: &Path) -> Result<(), String> {
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    if !RADIANCE_SCENES.contains(&ext.as_str()) { return Ok(()); }
    let f = std::fs::File::open(path).map_err(|e| format!("{name}: {e}"))?;
    crate::scene::check_reader(name, std::io::BufReader::new(f))
}

/// The job folder as the program will see it: this request's inputs, then
/// files kept from earlier steps of the job.
pub struct JobView<'a> {
    pub inputs: &'a [(String, Vec<u8>)],
    pub dir: &'a Path,
}

impl JobView<'_> {
    fn input(&self, name: &str) -> Option<&[u8]> {
        // Windows file names ignore case; elsewhere they do not (L-2).
        self.inputs.iter().find(|(n, _)| if cfg!(windows) { n.eq_ignore_ascii_case(name) } else { n == name }).map(|(_, b)| b.as_slice())
    }
    pub fn exists(&self, name: &str) -> bool {
        check_file_name(name).is_ok() && (self.input(name).is_some() || self.dir.join(name).is_file())
    }
    /// Checks a file as a scene (streamed from disk).
    pub fn check_scene(&self, name: &str) -> Result<(), String> {
        check_file_name(name)?;
        if let Some(b) = self.input(name) { return crate::scene::check(name, b); }
        let f = std::fs::File::open(self.dir.join(name)).map_err(|e| format!("{name}: {e}"))?;
        crate::scene::check_reader(name, std::io::BufReader::new(f))
    }
    pub fn read(&self, name: &str) -> Result<Vec<u8>, String> {
        check_file_name(name)?;
        if let Some(b) = self.input(name) { return Ok(b.to_vec()); }
        std::fs::read(self.dir.join(name)).map_err(|e| format!("{name}: {e}"))
    }
    pub fn sha256(&self, name: &str) -> Option<String> {
        use sha2::Digest;
        // Never join a path that leaves the job folder (C-4: "//host/share" would be opened).
        check_file_name(name).ok()?;
        if let Some(b) = self.input(name) { return Some(crate::packs::hex(&sha2::Sha256::digest(b))); }
        crate::packs::sha256_file(&self.dir.join(name)).ok()
    }
}

/// One call, as `check_call` sees it.
pub struct Call<'a> {
    pub program: &'a str,
    pub args: &'a [String],
    pub stdin: Option<&'a [u8]>,
    pub job: &'a JobView<'a>,
    /// Octrees oconv made in this job: SHA-256 -> the scene files they were built from.
    pub octrees: &'a std::collections::HashMap<String, Vec<String>>,
}

/// An octree a program will load: only one oconv made in this job. Its scene
/// files are checked again, since an unfrozen octree re-reads them.
fn trusted_octree(call: &Call, name: &str) -> Result<Vec<String>, String> {
    let scenes = call.job.sha256(name).and_then(|sha| call.octrees.get(&sha).cloned())
        .ok_or_else(|| format!("{name}: octrees must be made by oconv in the same job"))?;
    for s in &scenes {
        if call.job.exists(s) { call.job.check_scene(s)?; }
    }
    Ok(scenes)
}

/// Radiance calls. oconv and xform read every file argument (and stdin) as a
/// scene, so each one that is in the job folder is checked as a scene; a
/// file that is not there is found through RAYPATH in the pack's own library.
/// `oconv -i` and the octree of rtrace/rpict/rcontrib (their last argument)
/// must be octrees made by oconv in this job.
fn radiance_call(call: &Call) -> Result<Vec<String>, String> {
    let mut scenes = Vec::new();
    match call.program {
        "oconv" | "xform" => {
            if let Some(s) = call.stdin { crate::scene::check("stdin", s)?; }
            let mut i = 0;
            while i < call.args.len() {
                let a = &call.args[i];
                if call.program == "oconv" && a == "-i" {
                    let oct = call.args.get(i + 1).ok_or("oconv -i needs an octree")?;
                    for s in trusted_octree(call, oct)? { if !scenes.contains(&s) { scenes.push(s); } }
                    i += 2;
                    continue;
                }
                if call.job.exists(a) {
                    call.job.check_scene(a)?;
                    if !scenes.contains(a) { scenes.push(a.clone()); }
                }
                i += 1;
            }
        }
        "rtrace" | "rpict" | "rcontrib" => {
            // Without an octree argument rpict reads one from stdin (B-B): the last
            // argument must be the octree, except for `-defaults` alone.
            if call.args.len() == 1 && call.args[0] == "-defaults" { return Ok(scenes); }
            let last = call.args.last().filter(|a| !a.starts_with('-')).ok_or_else(|| format!("{} needs an octree made by oconv in this job as its last argument", call.program))?;
            // rpict reads its octree from stdin when the last argument is an option's
            // value (`rpict -o scene.oct`): it gets no stdin at all (N-1).
            if call.program == "rpict" && call.stdin.is_some() { return Err("rpict takes no input on stdin".into()); }
            trusted_octree(call, last)?;
        }
        _ => {}
    }
    Ok(scenes)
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
    // EPMacro directives (##include, ##fileprefix) read other files (review N5).
    if text.lines().flat_map(|l| l.split('\r')).any(|l| l.trim_start().starts_with("##")) {
        return Err(format!("{name}: EPMacro directives (##) are not allowed"));
    }
    let code: String = text.lines().flat_map(|l| l.split('\r')).map(|l| l.split('!').next().unwrap_or("")).collect::<Vec<_>>().join("\n");
    for obj in code.split(';') {
        let fields: Vec<String> = obj.split(',').map(|f| f.trim().to_ascii_lowercase()).collect();
        let class = fields.first().cloned().unwrap_or_default();
        for f in &fields {
            if ENERGYPLUS_FORBIDDEN.iter().any(|bad| f.starts_with(bad)) {
                return Err(format!("{name}: EnergyPlus object not allowed ({f})"));
            }
            let b = f.as_bytes();
            // A drive letter, also drive-relative (C:x.csv).
            let drive = b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':';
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

/// EnergyPlus options Noor may pass: (short, long, takes a value). Left out:
/// -m (EPMacro, reads other files), -r (ReadVarsESO, not in the pack: Noor
/// reads the ESO itself), -i (another IDD), -c (conversion), and the
/// `auxiliary` subcommands, which start other tools.
const ENERGYPLUS_OPTIONS: &[(&str, &str, bool)] = &[
    ("-w", "--weather", true), ("-d", "--output-directory", true), ("-p", "--output-prefix", true),
    ("-s", "--output-suffix", true), ("-j", "--jobs", true), ("-a", "--annual", false),
    ("-D", "--design-day", false), ("-x", "--expandobjects", false), ("-v", "--version", false),
];

/// The model a call will read, checked as it is on disk now, wherever it came
/// from (an earlier step of the job may have left it; H-3).
fn check_idf(call: &Call, name: &str) -> Result<(), String> {
    if call.job.exists(name) { energyplus_text(name, &call.job.read(name)?) } else { Ok(()) }
}

fn energyplus_call(call: &Call) -> Result<Vec<String>, String> {
    if call.program == "ExpandObjects" {
        if !call.args.is_empty() { return Err("ExpandObjects takes no arguments".into()); }
        check_idf(call, "in.idf")?;
        return Ok(Vec::new());
    }
    let mut inputs = 0;
    let mut i = 0;
    while i < call.args.len() {
        let a = call.args[i].as_str();
        if let Some(&(_, _, value)) = ENERGYPLUS_OPTIONS.iter().find(|(s, l, _)| a == *s || a == *l) {
            if value {
                let v = call.args.get(i + 1).ok_or_else(|| format!("EnergyPlus option {a} needs a value"))?;
                if v.starts_with('-') { return Err(format!("EnergyPlus option {a} needs a value")); }
                if matches!(a, "-w" | "--weather") && !v.to_ascii_lowercase().ends_with(".epw") { return Err(format!("Weather file must be .epw: {v}")); }
                i += 2;
            } else { i += 1; }
            continue;
        }
        if a.starts_with('-') { return Err(format!("EnergyPlus option not allowed: {a}")); }
        if !a.to_ascii_lowercase().ends_with(".idf") { return Err(format!("EnergyPlus input must be an .idf file: {a}")); }
        check_idf(call, a)?;
        inputs += 1;
        i += 1;
    }
    if inputs > 1 { return Err("EnergyPlus takes one input file".into()); }
    // With -x EnergyPlus links its input to in.idf for ExpandObjects; an in.idf
    // already in the folder might be expanded instead (L-d), so it is checked too.
    if call.args.iter().any(|a| a == "-x" || a == "--expandobjects") { check_idf(call, "in.idf")?; }
    // Without an input argument EnergyPlus reads in.idf.
    if inputs == 0 { check_idf(call, "in.idf")?; }
    Ok(Vec::new())
}

fn energyplus_path(name: &str, path: &Path) -> Result<(), String> {
    if !name.to_ascii_lowercase().ends_with(".idf") { return Ok(()); }
    energyplus_text(name, &std::fs::read(path).map_err(|e| format!("{name}: {e}"))?)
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
        assert!(check_args("gendaymtx", &["-m".into(), "2".into(), "-0.5".into(), "-A".into(), "weather.epw".into()]).is_ok());
        for bad in ["/etc/passwd", "..\\x", "../x", "C:\\Windows", "!rm -rf", "a/b", "@opts", "~x", "x..y"] {
            assert!(check_args("gendaymtx", &[bad.to_string()]).is_err(), "{bad}");
        }
        assert!(check_job_id("rad-12_a").is_ok());
        assert!(check_job_id("../x").is_err());
        assert!(engine("radiance").is_ok() && engine("nope").is_err());
    }

    #[test]
    fn radiance_text_rules() {
        let check = |n: &str, t: &[u8]| (RADIANCE.check_text)(n, t);
        assert!(check("scene.rad", b"void plastic m\n0\n0\n5 .5 .5 .5 0 0\n# a comment: C:\\x!\nm polygon p 0 0 9 0 0 0 1 0 0 1 1 0\n").is_ok());
        assert!(check("scene.rad", b"void plastic m\n0 0 5 .5 .5 .5 0 0\n  !xform -t 1 0 0 x.rad\n").is_err());
        assert!(check("scene.rad", b"void brightfunc f 2 x /etc/x.cal 0 0").is_err());
        // Data files are checked when a program reads them as a scene (radiance_call).
        assert!(check("weather.epw", b"LOCATION,Baghdad!,IRQ").is_ok());
        assert!(check_program(&RADIANCE, "getinfo").is_err());
    }

    fn call<'a>(program: &'a str, args: &'a [String], stdin: Option<&'a [u8]>, job: &'a JobView<'a>, octrees: &'a std::collections::HashMap<String, Vec<String>>) -> Result<Vec<String>, String> {
        (job_def(program).check_call)(&Call { program, args, stdin, job, octrees })
    }

    fn job_def(program: &str) -> &'static EngineDef { if program == "energyplus" || program == "ExpandObjects" { &ENERGYPLUS } else { &RADIANCE } }

    fn strs(a: &[&str]) -> Vec<String> { a.iter().map(|s| s.to_string()).collect() }

    #[test]
    fn job_view_never_leaves_the_job_folder() {
        let dir = std::env::temp_dir();
        let job = JobView { inputs: &[], dir: &dir };
        for bad in ["//host/share/x", "/etc/passwd", "C:/x", "../x", "a/b"] {
            assert!(job.sha256(bad).is_none() && job.read(bad).is_err() && job.check_scene(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn radiance_calls_check_what_they_read() {
        // Review N2: oconv reads any named file as a scene, whatever its extension.
        let inputs = vec![
            ("x.txt".to_string(), b"!touch pwned\n".to_vec()),
            ("sky.rad".to_string(), b"# Local solar time: 12:03\nvoid light s 0 0 3 1 1 1\n".to_vec()),
            ("pts.pts".to_string(), b"0 0 0 0 0 1\n".to_vec()),
        ];
        let dir = std::env::temp_dir().join(format!("noor-call-{}", std::process::id()));
        let job = JobView { inputs: &inputs, dir: &dir };
        let none = std::collections::HashMap::new();
        assert!(call("oconv", &strs(&["x.txt"]), None, &job, &none).unwrap_err().contains("shell"));
        assert!(call("xform", &strs(&["-t", "1", "0", "0", "x.txt"]), None, &job, &none).is_err());
        assert_eq!(call("oconv", &strs(&["-f", "sky.rad", "skybright.cal"]), None, &job, &none).unwrap(), vec!["sky.rad".to_string()]);
        assert!(call("oconv", &[], Some(b"!touch pwned"), &job, &none).is_err());
        // Other programs' stdin is data (an EPW piped to gendaymtx, headers fed back).
        assert!(call("gendaymtx", &strs(&["-m", "1"]), Some(b"DATA PERIODS,1,1,Data,Sunday, 1/ 1,12/31\nCAPDATE= 2026:12:11"), &job, &none).is_ok());
        // Octrees: only ones oconv made in this job.
        let oct = vec![("scene.oct".to_string(), b"#?RADIANCE\nFORMAT=Radiance_octree\n\n..".to_vec())];
        let job2 = JobView { inputs: &oct, dir: &dir };
        assert!(call("rtrace", &strs(&["-ab", "2", "scene.oct"]), None, &job2, &none).unwrap_err().contains("octrees"));
        assert!(call("oconv", &strs(&["-i", "scene.oct", "sky.rad"]), None, &job2, &none).is_err());
        let mut made = std::collections::HashMap::new();
        made.insert(job2.sha256("scene.oct").unwrap(), vec!["sky.rad".to_string()]);
        assert!(call("rtrace", &strs(&["-ab", "2", "scene.oct"]), None, &job2, &made).is_ok());
        assert!(call("rtrace", &strs(&["-defaults"]), None, &job2, &none).is_ok());
        // rpict without an octree argument would read one from stdin (B-B).
        assert!(call("rpict", &strs(&["-vf", "v.vf", "-i"]), Some(b"#?RADIANCE"), &job2, &none).unwrap_err().contains("last argument"));
        // N-1: the octree name used up as -o's value; rpict would read the octree from stdin.
        assert!(call("rpict", &strs(&["-o", "scene.oct"]), Some(b"x"), &job2, &made).unwrap_err().contains("stdin"));
        // The scenes behind an octree are checked again (unfrozen octrees re-read them).
        let both = vec![oct[0].clone(), ("sky.rad".to_string(), b"!touch pwned".to_vec())];
        let job3 = JobView { inputs: &both, dir: &dir };
        assert!(call("rcontrib", &strs(&["scene.oct"]), None, &job3, &made).is_err());
    }

    #[test]
    fn energyplus_arguments_are_listed() {
        let dir = std::env::temp_dir();
        let job = JobView { inputs: &[], dir: &dir };
        let none = std::collections::HashMap::new();
        assert!(call("energyplus", &strs(&["-w", "in.epw", "-d", "out", "-a", "-x", "in.idf"]), None, &job, &none).is_ok());
        assert!(call("energyplus", &strs(&["--weather", "in.epw", "--jobs", "2", "in.idf"]), None, &job, &none).is_ok());
        for bad in [&["-m", "in.idf"][..], &["-r", "in.idf"], &["-i", "my.idd", "in.idf"], &["-c", "in.idf"], &["auxiliary", "eplaunch"],
                    &["-w", "x.csv", "in.idf"], &["-w"], &["a.idf", "b.idf"], &["--weather=in.epw", "in.idf"]] {
            assert!(call("energyplus", &strs(bad), None, &job, &none).is_err(), "{bad:?}");
        }
        assert!(call("ExpandObjects", &[], None, &job, &none).is_ok());
        // An IDF an earlier step left is checked when it is run (H-3).
        let left = vec![("in.idf".to_string(), b"PythonPlugin:Instance, x;".to_vec())];
        let job4 = JobView { inputs: &left, dir: &dir };
        assert!(call("energyplus", &strs(&["-w", "in.epw", "in.idf"]), None, &job4, &none).is_err());
        assert!(call("energyplus", &strs(&["-w", "in.epw"]), None, &job4, &none).is_err());
        assert!(call("ExpandObjects", &[], None, &job4, &none).is_err());
        assert!(call("ExpandObjects", &strs(&["x"]), None, &job, &none).is_err());
    }

    #[test]
    fn outputs_may_not_be_programs() {
        assert!(check_args("rcontrib", &strs(&["-o", "vcruntime140.dll"])).is_err());
        assert!(check_args("rcontrib", &strs(&["-o", "rtrace.exe.local"])).is_err());
        assert!(check_args("rcontrib", &strs(&["-o", "out_%d.dat"])).is_ok());
        // Expressions after -e (Reinhart sky bins, unit conversions); nowhere else.
        assert!(check_args("rcontrib", &strs(&["-e", "MF:1", "-f", "reinhart.cal", "-b", "rbin", "-bn", "Nrbins", "-m", "sky_glow"])).is_ok());
        assert!(check_args("rcalc", &strs(&["-e", "$1=$1/179;$2=$2*0.265"])).is_ok());
        assert!(check_args("rcalc", &strs(&["-f", "a:b"])).is_err());
        assert!(check_args("gendaymtx", &strs(&["-e", "MF:1"])).is_err());
        assert!(check_args("rtrace", &strs(&["-e", "//host/share/err.txt"])).is_err());
        // Fourth review: -e as an option's value (C-4), absolute expressions, %Ns (C-5),
        // xform -f (C-2), non-ASCII look-alikes (C-3).
        for bad in [&["-x", "-e", "//host/share/x.hdr"][..], &["-e", "//host/x"], &["-e", "C:/Users/x/a.hdr"], &["-e", "\\\\h\\s"], &["-s", "-e", "C:a.hdr"]] {
            assert!(check_args("pcomb", &strs(bad)).is_err(), "{bad:?}");
        }
        assert!(check_args("rcalc", &strs(&["-in", "-e", "C:/Users/x/a.csv"])).is_err());
        assert!(check_args("rcalc", &strs(&["-in", "3", "-e", "$1=$1*2"])).is_ok());
        assert!(check_args("pcomb", &strs(&["-x", "10", "-e", "ro=ri(1)", "a.hdr"])).is_ok());
        assert!(check_args("rcontrib", &strs(&["-av", "0", "0", "0", "-e", "MF:1", "-o", "%03d.dat"])).is_ok());
        for bad in ["%1s.dat", "%s", "%99s", "a%", "%x"] { assert!(check_args("rcontrib", &strs(&["-o", bad])).is_err(), "{bad}"); }
        assert!(check_args("xform", &strs(&["-f", "args.txt"])).is_err());
        // Fifth review: first-letter options (N-3), quotes (N-2), $NAME (L-4).
        assert!(check_args("pcomb", &strs(&["-xx", "-e", "ab:c"])).is_err());
        assert!(check_args("rcontrib", &strs(&["-fad", "-e", "MF:1"])).is_ok());
        assert!(check_args("rcontrib", &strs(&["-e", "a\"b"])).is_err());
        assert!(check_args("rtrace", &strs(&["$HOME"])).is_err());
        assert!(check_args("rcalc", &strs(&["-e", "$1=$1/179"])).is_ok());
        assert!(check_args("rcalc", &strs(&["d.txt", "-e", "MF:1"])).is_err());
        // The daylight module's real rcontrib call (src/daylight/annual.ts) stays allowed.
        assert!(check_args("rcontrib", &strs(&["-I+", "-h-", "-faf", "-ab", "6", "-ad", "32768", "-lw", "1e-6", "-lr", "-12", "-dt", "0", "-dc", "1", "-ds", "0.05", "-dr", "3",
            "-dp", "512", "-st", "0.15", "-ss", "1", "-e", "MF:1", "-f", "reinhart.cal", "-b", "rbin", "-bn", "Nrbins", "-m", "sky_glow", "sky.oct"])).is_ok());
        for bad in ["\u{FF02}!calc\u{FF02}", "\u{FF3C}\u{FF3C}host", "a\nb", "a\tb", "\u{7f}"] {
            assert!(check_args("pcomb", &strs(&[bad])).is_err(), "{bad:?}");
            assert!(check_args("energyplus", &strs(&["-p", bad])).is_err(), "{bad:?}");
        }
        // Windows aliases of a file name (B-A) and modifier names in output names (H-2).
        for bad in ["x.txt.", "x.txt ", "X~1.TXT"] { assert!(check_args("oconv", &strs(&[bad])).is_err(), "{bad}"); }
        assert!(check_args("rcontrib", &strs(&["-o", "out_%s.dat"])).is_err());
        for bad in ["\\\\host\\x", "!cmd", "~x", "a..b"] { assert!(check_args("rcalc", &strs(&["-e", bad])).is_err(), "{bad}"); }
        assert!(check_stdout_name(&RADIANCE, "scene.oct").is_ok() && check_stdout_name(&RADIANCE, "sky.rad").is_ok());
        assert!(check_stdout_name(&RADIANCE, "vcruntime140.dll").is_err());
        assert!(check_stdout_name(&RADIANCE, "x.bin").is_err());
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
        // EPMacro directives and drive-relative file names (review N5).
        assert!(check("in.idf", b"Version,25.2;\n##include /etc/passwd\n").is_err());
        assert!(check("in.idf", b"##fileprefix //evil/share/\n").is_err());
        assert!(check("in.idf", b"Schedule:File, s, Any, C:x.csv, 1, 0;").is_err());
        assert!(check("in.idf", b"Schedule:Compact, s, Fraction, Through: 12/31, For: Weekdays SummerDesignDay, Until: 07:00, 0;").is_ok());
        // Weather and schedule data are not parsed as IDF.
        assert!(check("in.epw", b"PythonPlugin:Instance").is_ok());
    }
}
