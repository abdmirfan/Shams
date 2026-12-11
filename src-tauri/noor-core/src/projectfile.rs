//! .noor project files (a zip) written and read here, so a large embedded
//! model goes between its model-cache copy and the project file on disk
//! without passing through the page (2 GB work, step 5).
//!
//! The layout is the one src/project/format.ts writes with fflate:
//!   project.json        settings (deflated)
//!   thumbnail.png       stored
//!   model/<name>        the original model bytes (deflated)
//!   companions/<name>   files opened with the model, e.g. the .mtl (deflated)
//! Files written here open in the TS reader and the reverse; entries above
//! 2 GiB get ZIP64 fields (the TS reader is not used for those).
//!
//! Reading: model and companion entries are inflated straight into the model
//! cache (hashed on the way, as an opened file is); every other entry comes
//! back as bytes. Limits guard against damaged or hostile files: entry count,
//! entry sizes (checked against the bytes actually inflated, not only the
//! sizes the zip declares), names.

use crate::modelfile::{cache_from_reader, Cached, CopyError};
use crate::progress::Progress;
use std::io::{Read, Seek, Write};
use std::path::{Path, PathBuf};
use zip::write::SimpleFileOptions;
use zip::CompressionMethod;

/// Largest model entry (as the largest model import, import::MAX_MAPPED_FILE_BYTES).
pub const MAX_MODEL_ENTRY: u64 = crate::import::MAX_MAPPED_FILE_BYTES;
/// Largest companion entry (as import::MAX_COMPANION_BYTES).
pub const MAX_COMPANION_ENTRY: u64 = crate::import::MAX_COMPANION_BYTES;
/// Largest other entry (project.json, thumbnail, anything a later version adds).
pub const MAX_SMALL_ENTRY: u64 = 64 << 20;
/// Most entries a project file may have.
pub const MAX_ENTRIES: usize = 1000;
/// Entries this large get ZIP64 fields.
const ZIP64_FROM: u64 = 2 << 30;

/// What one entry holds when written.
pub enum Source<'a> {
    Bytes(&'a [u8]),
    File(PathBuf),
}

pub struct Entry<'a> {
    pub path: String,
    /// 0 stores, anything else deflates at that level (fflate's 6 in practice).
    pub level: u32,
    pub source: Source<'a>,
}

/// An entry as read.
#[derive(Debug)]
pub enum Got {
    Bytes(Vec<u8>),
    Cached(Cached),
}

#[derive(Debug, PartialEq)]
pub enum ProjectError {
    Cancelled,
    /// Not a zip, or damaged.
    NotZip(String),
    /// An entry breaks a limit or has a bad name.
    Refused(String),
    DiskFull { needed: u64 },
    Io(String),
}

impl std::fmt::Display for ProjectError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ProjectError::Cancelled => write!(f, "cancelled"),
            ProjectError::NotZip(e) => write!(f, "not a project file: {e}"),
            ProjectError::Refused(e) => write!(f, "refused: {e}"),
            ProjectError::DiskFull { needed } => write!(f, "not enough disk space ({needed} bytes needed)"),
            ProjectError::Io(e) => write!(f, "{e}"),
        }
    }
}

impl From<CopyError> for ProjectError {
    fn from(e: CopyError) -> Self {
        match e {
            CopyError::Cancelled => ProjectError::Cancelled,
            CopyError::DiskFull { needed } => ProjectError::DiskFull { needed },
            CopyError::Io(e) => ProjectError::Io(e),
        }
    }
}

/// An entry name a project may hold: relative, forward slashes, no "." or
/// ".." parts, no control characters, at most 255 bytes.
pub fn entry_name_ok(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 255
        && !name.starts_with('/')
        && !name.contains('\\')
        && !name.chars().any(|c| c.is_control())
        && name.split('/').all(|p| !p.is_empty() && p != "." && p != "..")
}

fn is_model(name: &str) -> bool {
    name.starts_with("model/")
}
fn is_companion(name: &str) -> bool {
    name.starts_with("companions/")
}

fn io_err(e: std::io::Error) -> ProjectError {
    if e.kind() == std::io::ErrorKind::Interrupted {
        ProjectError::Cancelled
    } else if e.kind() == std::io::ErrorKind::StorageFull {
        ProjectError::DiskFull { needed: 0 }
    } else {
        ProjectError::Io(e.to_string())
    }
}

/// Writes the entries as a zip to `out` (a temporary file: savefile.rs
/// renames it over the project only once this succeeded).
pub fn write(out: impl Write + Seek, entries: &[Entry], progress: &Progress) -> Result<(), ProjectError> {
    let mut sizes = Vec::with_capacity(entries.len());
    for e in entries {
        if !entry_name_ok(&e.path) {
            return Err(ProjectError::Refused(format!("entry name {:?}", e.path)));
        }
        sizes.push(match &e.source {
            Source::Bytes(b) => b.len() as u64,
            Source::File(p) => std::fs::metadata(p).map_err(|e| ProjectError::Io(format!("model copy: {e}")))?.len(),
        });
    }
    let total: u64 = sizes.iter().sum();
    progress.stage("write", total);
    let mut z = zip::ZipWriter::new(out);
    let mut done = 0u64;
    let mut buf = vec![0u8; 1 << 20];
    for (e, &size) in entries.iter().zip(&sizes) {
        let opts = SimpleFileOptions::default()
            .compression_method(if e.level == 0 { CompressionMethod::Stored } else { CompressionMethod::Deflated })
            .compression_level(if e.level == 0 { None } else { Some(e.level.min(9) as i64) })
            .large_file(size >= ZIP64_FROM)
            .unix_permissions(0o644);
        z.start_file(e.path.as_str(), opts).map_err(|e| ProjectError::Io(e.to_string()))?;
        match &e.source {
            Source::Bytes(b) => {
                z.write_all(b).map_err(io_err)?;
                done += b.len() as u64;
            }
            Source::File(p) => {
                let mut f = std::fs::File::open(p).map_err(|e| ProjectError::Io(format!("model copy: {e}")))?;
                let mut left = size;
                loop {
                    if progress.cancelled() {
                        return Err(ProjectError::Cancelled);
                    }
                    let n = f.read(&mut buf).map_err(|e| ProjectError::Io(format!("model copy: {e}")))?;
                    if n == 0 {
                        break;
                    }
                    // The cache copy never changes; a file that grew would make the entry lie.
                    if n as u64 > left {
                        return Err(ProjectError::Io("the model copy changed while saving".into()));
                    }
                    left -= n as u64;
                    z.write_all(&buf[..n]).map_err(io_err)?;
                    done += n as u64;
                    progress.set_done(done);
                }
                if left != 0 {
                    return Err(ProjectError::Io("the model copy changed while saving".into()));
                }
            }
        }
        progress.set_done(done);
    }
    let mut out = z.finish().map_err(|e| ProjectError::Io(e.to_string()))?;
    out.flush().map_err(io_err)?;
    Ok(())
}

/// Reads a project file: model and companion entries go into `cache_dir`,
/// the rest come back as bytes. In the zip's order.
pub fn read(file: impl Read + Seek, cache_dir: &Path, progress: &Progress) -> Result<Vec<(String, Got)>, ProjectError> {
    let mut z = zip::ZipArchive::new(file).map_err(|e| ProjectError::NotZip(e.to_string()))?;
    if z.len() > MAX_ENTRIES {
        return Err(ProjectError::Refused(format!("{} entries", z.len())));
    }
    let mut out = Vec::new();
    for i in 0..z.len() {
        if progress.cancelled() {
            return Err(ProjectError::Cancelled);
        }
        let mut e = z.by_index(i).map_err(|e| ProjectError::NotZip(e.to_string()))?;
        if e.is_dir() {
            continue;
        }
        let name = e.name().map_err(|err| ProjectError::NotZip(err.to_string()))?.to_string();
        if !entry_name_ok(&name) {
            return Err(ProjectError::Refused(format!("entry name {name:?}")));
        }
        if out.iter().any(|(n, _): &(String, Got)| *n == name) {
            return Err(ProjectError::Refused(format!("entry {name:?} twice")));
        }
        let size = e.size();
        if is_model(&name) || is_companion(&name) {
            let max = if is_model(&name) { MAX_MODEL_ENTRY } else { MAX_COMPANION_ENTRY };
            if size > max {
                return Err(ProjectError::Refused(format!("{name}: {size} bytes")));
            }
            let ext = Path::new(&name).extension().and_then(|x| x.to_str()).unwrap_or("").to_string();
            let c = cache_from_reader(&mut e, size, size.min(max), &ext, cache_dir, progress).map_err(|err| match err {
                // A zip read error is damage, not a disk problem.
                CopyError::Io(m) if m.starts_with("read") || m.starts_with("more than") => ProjectError::NotZip(format!("{name}: {m}")),
                other => other.into(),
            })?;
            if c.size != size {
                return Err(ProjectError::NotZip(format!("{name}: {} bytes, the zip says {size}", c.size)));
            }
            out.push((name, Got::Cached(c)));
        } else {
            if size > MAX_SMALL_ENTRY {
                return Err(ProjectError::Refused(format!("{name}: {size} bytes")));
            }
            let mut v = Vec::with_capacity(size as usize);
            (&mut e).take(size + 1).read_to_end(&mut v).map_err(|err| ProjectError::NotZip(format!("{name}: {err}")))?;
            if v.len() as u64 != size {
                return Err(ProjectError::NotZip(format!("{name}: {} bytes, the zip says {size}", v.len())));
            }
            out.push((name, Got::Bytes(v)));
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("noor-projectfile-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn names() {
        for ok in ["project.json", "model/house.obj", "companions/a b.mtl", "model/بيت.obj"] {
            assert!(entry_name_ok(ok), "{ok}");
        }
        for bad in ["", "/etc/x", "model/../x", "a\\b", "model/./x", "a//b", "x\u{0}", "model/", &"a".repeat(256)] {
            assert!(!entry_name_ok(bad), "{bad:?}");
        }
    }

    #[test]
    fn writes_and_reads_back_through_the_cache() {
        let d = dir("rt");
        let model: Vec<u8> = (0..3_000_000u32).flat_map(|i| (i % 251).to_le_bytes()).collect();
        let src = d.join("src.obj");
        std::fs::write(&src, &model).unwrap();
        let json = br#"{"schemaVersion":4}"#;
        let png = [137u8, 80, 78, 71, 1, 2, 3];
        let entries = [
            Entry { path: "project.json".into(), level: 6, source: Source::Bytes(json) },
            Entry { path: "model/بيت.obj".into(), level: 6, source: Source::File(src.clone()) },
            Entry { path: "companions/x.mtl".into(), level: 6, source: Source::Bytes(b"newmtl a\n") },
            Entry { path: "thumbnail.png".into(), level: 0, source: Source::Bytes(&png) },
        ];
        let mut buf = Cursor::new(Vec::new());
        write(&mut buf, &entries, &Progress::new()).unwrap();
        let bytes = buf.into_inner();
        assert!(bytes.len() < model.len() / 4, "the model is deflated");
        let cache = d.join("cache");
        let got = read(Cursor::new(&bytes), &cache, &Progress::new()).unwrap();
        let names: Vec<&str> = got.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(names, ["project.json", "model/بيت.obj", "companions/x.mtl", "thumbnail.png"]);
        match &got[0].1 {
            Got::Bytes(b) => assert_eq!(b, json),
            _ => panic!(),
        }
        match &got[1].1 {
            Got::Cached(c) => {
                assert_eq!(std::fs::read(&c.path).unwrap(), model);
                assert!(c.path.file_name().unwrap().to_str().unwrap().ends_with(".obj"));
                assert_eq!(c.size, model.len() as u64);
            }
            _ => panic!(),
        }
        match &got[3].1 {
            Got::Bytes(b) => assert_eq!(b, &png),
            _ => panic!(),
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn damaged_and_hostile_files_are_refused() {
        let d = dir("bad");
        let cache = d.join("cache");
        assert!(matches!(read(Cursor::new(b"not a zip".to_vec()), &cache, &Progress::new()), Err(ProjectError::NotZip(_))));
        // A name with ".." in it.
        let mut buf = Cursor::new(Vec::new());
        {
            let mut z = zip::ZipWriter::new(&mut buf);
            z.start_file("../evil", SimpleFileOptions::default()).unwrap();
            z.write_all(b"x").unwrap();
            z.finish().unwrap();
        }
        assert!(matches!(read(Cursor::new(buf.into_inner()), &cache, &Progress::new()), Err(ProjectError::Refused(_))));
        // A truncated file.
        let mut buf = Cursor::new(Vec::new());
        write(&mut buf, &[Entry { path: "model/m.stl".into(), level: 6, source: Source::Bytes(&vec![7u8; 1 << 20]) }], &Progress::new()).unwrap();
        let mut bytes = buf.into_inner();
        let n = bytes.len();
        bytes[n / 2] ^= 0xff; // corrupt the deflate stream
        assert!(read(Cursor::new(bytes), &cache, &Progress::new()).is_err());
        // Writing refuses a bad name.
        assert!(matches!(write(Cursor::new(Vec::new()), &[Entry { path: "a/../b".into(), level: 0, source: Source::Bytes(b"") }], &Progress::new()), Err(ProjectError::Refused(_))));
        // A cancel stops reading.
        let p = Progress::new();
        p.cancel();
        let mut buf = Cursor::new(Vec::new());
        write(&mut buf, &[Entry { path: "project.json".into(), level: 6, source: Source::Bytes(b"{}") }], &Progress::new()).unwrap();
        assert_eq!(read(Cursor::new(buf.into_inner()), &cache, &p).unwrap_err(), ProjectError::Cancelled);
        let _ = std::fs::remove_dir_all(&d);
    }
}
