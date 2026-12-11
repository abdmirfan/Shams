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
//! Reading: the model entry and companions are inflated straight into the
//! model cache (hashed on the way, as an opened file is); project.json and the
//! thumbnail come back as bytes; other entries are skipped unread. Limits guard
//! against damaged or hostile files, all checked before anything is inflated:
//! entry count, entry sizes (also checked against the bytes actually inflated),
//! the total of the small entries and of the companions, names; a failed read
//! leaves no cache files.
//!
//! Writing: model and companion entries carry a comment naming their content
//! (SHA-256) and deflate level; saving the same model again copies the
//! compressed entry from the file being replaced (an autosave every few
//! minutes of a 2 GB model would otherwise deflate it again each time).

use crate::modelfile::{cache_from_reader, Cached, CopyError};
use crate::progress::Progress;
use std::io::{Read, Seek, Write};
use std::path::{Path, PathBuf};
use zip::CompressionMethod;

/// Largest model entry (as the largest model import, import::MAX_MAPPED_FILE_BYTES).
pub const MAX_MODEL_ENTRY: u64 = crate::import::MAX_MAPPED_FILE_BYTES;
/// Largest companion entry (as import::MAX_COMPANION_BYTES).
pub const MAX_COMPANION_ENTRY: u64 = crate::import::MAX_COMPANION_BYTES;
/// Largest other entry (project.json, thumbnail, anything a later version adds).
pub const MAX_SMALL_ENTRY: u64 = 64 << 20;
/// Largest thumbnail.png read (Noor writes 512 x 320, a few hundred kB). A
/// larger one is skipped unread, not refused: the project opens without its
/// preview, and no 64 MB image reaches the page or recent.json (review NS1).
pub const MAX_THUMBNAIL: u64 = 1 << 20;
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
    /// The model-cache copy a save names is gone (pruned, deleted) or no
    /// longer matches its hash, and the file being replaced cannot supply it.
    WorkingCopy { damaged: bool },
    Io(String),
}

impl std::fmt::Display for ProjectError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ProjectError::Cancelled => write!(f, "cancelled"),
            ProjectError::NotZip(e) => write!(f, "not a project file: {e}"),
            ProjectError::Refused(e) => write!(f, "refused: {e}"),
            ProjectError::DiskFull { needed } => write!(f, "not enough disk space ({needed} bytes needed)"),
            ProjectError::WorkingCopy { damaged: false } => write!(f, "the model's working copy is gone: open the model again"),
            ProjectError::WorkingCopy { damaged: true } => write!(f, "the model's working copy is damaged: open the model again"),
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

/// The per-entry comment that names a model or companion entry's content and
/// deflate level: a later save of the same bytes at the same level copies the
/// compressed entry from the previous file instead of deflating it again.
fn content_tag(sha256: &str, level: u32) -> String {
    format!("noor-sha256:{sha256} level:{level}")
}

fn hex(d: &[u8]) -> String {
    d.iter().map(|b| format!("{b:02x}")).collect()
}

/// SHA-256 a cache file is named by (None for files outside the cache naming).
fn cache_sha(p: &Path) -> Option<String> {
    let name = p.file_name()?.to_str()?;
    crate::modelfile::is_cache_name(name).then(|| name.split('.').next().unwrap_or("").to_string())
}

/// Today's date and time (UTC) for the entries (zip's default is 1980-01-01).
fn now_dos() -> Option<zip::DateTime> {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).ok()?.as_secs() as i64;
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // Civil date from days since 1970-01-01 (H. Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    zip::DateTime::from_date_and_time(y as u16, m as u8, d as u8, (rem / 3600) as u8, (rem % 3600 / 60) as u8, (rem % 60) as u8).ok()
}

/// A previous version of the project file being replaced: model and companion
/// entries with the same content and level are copied from it compressed.
/// `verify`: inflate the old entry first, checking its CRC and its SHA-256
/// against the tag (review NS2: the tag and the CRC are the file's own word,
/// so a crafted file could otherwise have its content saved as the user's
/// model), so neither damage on disk nor a forged entry is ever carried over
/// (a user's Save). Autosaves skip that: they reuse Noor's own previous
/// autosave.
pub struct Reuse<R: Read + Seek> {
    pub zip: zip::ZipArchive<R>,
    pub verify: bool,
}

impl<R: Read + Seek> Reuse<R> {
    pub fn open(file: R, verify: bool) -> Option<Self> {
        zip::ZipArchive::new(file).ok().map(|zip| Reuse { zip, verify })
    }
    fn find(&mut self, tag: &str) -> Option<usize> {
        (0..self.zip.len().min(MAX_ENTRIES)).find(|&i| self.zip.by_index_raw(i).map(|e| e.comment() == tag && e.compression() == CompressionMethod::Deflated).unwrap_or(false))
    }
}

/// Writes the entries as a zip to `out` (a temporary file: savefile.rs
/// renames it over the project only once this succeeded). Model-cache files
/// are checked against the hash they are named by while they are copied.
pub fn write<R: Read + Seek>(out: impl Write + Seek, entries: &[Entry], mut reuse: Option<Reuse<R>>, progress: &Progress) -> Result<(), ProjectError> {
    let mut sizes = Vec::with_capacity(entries.len());
    for e in entries {
        if !entry_name_ok(&e.path) {
            return Err(ProjectError::Refused(format!("entry name {:?}", e.path)));
        }
        // A missing working copy is only an error if the old file cannot supply the entry (below).
        sizes.push(match &e.source {
            Source::Bytes(b) => Some(b.len() as u64),
            Source::File(p) => std::fs::metadata(p).ok().map(|m| m.len()),
        });
    }
    let total: u64 = sizes.iter().map(|s| s.unwrap_or(0)).sum();
    progress.stage("write", total);
    let mut z = zip::ZipWriter::new(out);
    let mut done = 0u64;
    let mut buf = vec![0u8; 1 << 20];
    let when = now_dos();
    for (e, &known) in entries.iter().zip(&sizes) {
        let size = known.unwrap_or(0);
        if progress.cancelled() {
            return Err(ProjectError::Cancelled);
        }
        let mut opts = zip::write::FullFileOptions::default()
            .compression_method(if e.level == 0 { CompressionMethod::Stored } else { CompressionMethod::Deflated })
            .compression_level(if e.level == 0 { None } else { Some(e.level.min(9) as i64) })
            .large_file(size >= ZIP64_FROM)
            .unix_permissions(0o644);
        if let Some(t) = when {
            opts = opts.last_modified_time(t);
        }
        match &e.source {
            Source::Bytes(b) => {
                z.start_file(e.path.as_str(), opts).map_err(|e| ProjectError::Io(e.to_string()))?;
                z.write_all(b).map_err(io_err)?;
                done += b.len() as u64;
            }
            Source::File(p) => {
                let sha = cache_sha(p);
                let tag = sha.as_deref().filter(|_| e.level > 0).map(|s| content_tag(s, e.level.min(9)));
                // Same bytes at the same level in the file being replaced: copy them compressed.
                if let (Some(tag), Some(r), Some(want)) = (&tag, reuse.as_mut(), &sha) {
                    if let Some(i) = r.find(tag) {
                        let ok = !r.verify || {
                            let mut f = r.zip.by_index(i).map_err(|e| ProjectError::Io(e.to_string()))?;
                            let mut left = f.size();
                            let mut good = known.is_none_or(|k| k == left);
                            // Hashed as it is inflated (in pieces: never the whole entry in memory).
                            let mut h = <sha2::Sha256 as sha2::Digest>::new();
                            while good && left > 0 {
                                if progress.cancelled() {
                                    return Err(ProjectError::Cancelled);
                                }
                                match f.read(&mut buf) {
                                    Ok(0) => good = false,
                                    Ok(n) => {
                                        let n = n.min(left as usize);
                                        sha2::Digest::update(&mut h, &buf[..n]);
                                        left -= n as u64;
                                    }
                                    Err(_) => good = false, // damaged (CRC or deflate): deflate it again below
                                }
                            }
                            good = good && f.read(&mut buf).map(|n| n == 0).unwrap_or(false);
                            // Another content under the tag (a crafted file): deflated again from the working copy.
                            good && hex(&sha2::Digest::finalize(h)) == *want
                        };
                        if ok {
                            let f = r.zip.by_index_raw(i).map_err(|e| ProjectError::Io(e.to_string()))?;
                            let size = f.size();
                            z.raw_copy_file_rename(f, e.path.as_str()).map_err(|e| match e {
                                zip::result::ZipError::Io(io) => io_err(io),
                                other => ProjectError::Io(other.to_string()),
                            })?;
                            done += size;
                            progress.set_done(done);
                            continue;
                        }
                    }
                }
                if known.is_none() {
                    return Err(ProjectError::WorkingCopy { damaged: false });
                }
                if let Some(t) = &tag {
                    opts = opts.clone().with_file_comment(t.as_str());
                }
                z.start_file(e.path.as_str(), opts).map_err(|e| ProjectError::Io(e.to_string()))?;
                let mut f = std::fs::File::open(p).map_err(|e| match e.kind() {
                    std::io::ErrorKind::NotFound => ProjectError::WorkingCopy { damaged: false },
                    _ => ProjectError::Io(format!("model copy: {e}")),
                })?;
                let mut h = sha.as_ref().map(|_| <sha2::Sha256 as sha2::Digest>::new());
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
                        return Err(ProjectError::WorkingCopy { damaged: true });
                    }
                    left -= n as u64;
                    if let Some(h) = h.as_mut() {
                        sha2::Digest::update(h, &buf[..n]);
                    }
                    z.write_all(&buf[..n]).map_err(io_err)?;
                    done += n as u64;
                    progress.set_done(done);
                }
                if left != 0 {
                    return Err(ProjectError::WorkingCopy { damaged: true });
                }
                // The working copy is named by its hash: a copy damaged on disk is never saved.
                if let (Some(h), Some(want)) = (h, &sha) {
                    if hex(&sha2::Digest::finalize(h)) != *want {
                        return Err(ProjectError::WorkingCopy { damaged: true });
                    }
                }
            }
        }
        progress.set_done(done);
    }
    drop(reuse); // closes the old file before the caller renames over it
    if progress.cancelled() {
        return Err(ProjectError::Cancelled);
    }
    let mut out = z.finish().map_err(|e| ProjectError::Io(e.to_string()))?;
    out.flush().map_err(io_err)?;
    Ok(())
}

/// `write` without a previous file to copy from.
pub fn write_new(out: impl Write + Seek, entries: &[Entry], progress: &Progress) -> Result<(), ProjectError> {
    write::<std::fs::File>(out, entries, None, progress)
}

/// Most companion entries read (an .obj's .mtl and the like; later ones are
/// skipped) and most bytes of them together (more is refused), as for an
/// import (review NB1).
pub use crate::import::{MAX_COMPANIONS, MAX_COMPANION_TOTAL};
/// Most bytes of project.json and thumbnail.png together.
pub const MAX_SMALL_TOTAL: u64 = 64 << 20;

/// Entries the app reads; anything else in a project file is skipped unread.
fn wanted_small(name: &str) -> bool {
    name == "project.json" || name == "thumbnail.png"
}

/// Reads a project file: the first model entry and up to MAX_COMPANIONS
/// companions (MAX_COMPANION_TOTAL bytes in all) go into `cache_dir`;
/// project.json and thumbnail.png (up to MAX_THUMBNAIL) come back as bytes;
/// other entries are skipped without being inflated. Every name, size and
/// limit is checked before anything is inflated, and on any error the cache
/// files this read created are removed. In the zip's order.
pub fn read(file: impl Read + Seek, cache_dir: &Path, progress: &Progress) -> Result<Vec<(String, Got)>, ProjectError> {
    read_within(file, cache_dir, progress, MAX_COMPANION_TOTAL)
}

/// `read` with another companion total (tests: a scaled-down hostile file).
#[doc(hidden)]
pub fn read_within(file: impl Read + Seek, cache_dir: &Path, progress: &Progress, companion_total: u64) -> Result<Vec<(String, Got)>, ProjectError> {
    let mut z = zip::ZipArchive::new(file).map_err(|e| ProjectError::NotZip(e.to_string()))?;
    if z.len() > MAX_ENTRIES {
        return Err(ProjectError::Refused(format!("{} entries", z.len())));
    }
    // 1. Plan from the central directory: names, duplicates, limits.
    let mut seen = std::collections::HashSet::new();
    let mut plan: Vec<(usize, String, u64)> = Vec::new();
    let (mut model, mut companions, mut companion_bytes, mut small) = (false, 0usize, 0u64, 0u64);
    for i in 0..z.len() {
        let e = z.by_index_raw(i).map_err(|e| ProjectError::NotZip(e.to_string()))?;
        if e.is_dir() {
            continue;
        }
        let name = e.name().map_err(|err| ProjectError::NotZip(err.to_string()))?.to_string();
        if !entry_name_ok(&name) {
            return Err(ProjectError::Refused(format!("entry name {name:?}")));
        }
        if !seen.insert(name.clone()) {
            return Err(ProjectError::Refused(format!("entry {name:?} twice")));
        }
        let size = e.size();
        let take = if is_model(&name) {
            if size > MAX_MODEL_ENTRY {
                return Err(ProjectError::Refused(format!("{name}: {size} bytes")));
            }
            !std::mem::replace(&mut model, true) // the first model only (the app uses one)
        } else if is_companion(&name) {
            if size > MAX_COMPANION_ENTRY {
                return Err(ProjectError::Refused(format!("{name}: {size} bytes")));
            }
            companions += 1;
            companions <= MAX_COMPANIONS && {
                companion_bytes += size;
                if companion_bytes > companion_total {
                    return Err(ProjectError::Refused(format!("companions: more than {companion_total} bytes in all")));
                }
                true
            }
        } else if name == "thumbnail.png" && size > MAX_THUMBNAIL {
            false // an outsized preview is left out, the project still opens
        } else if wanted_small(&name) {
            small += size;
            if size > MAX_SMALL_ENTRY || small > MAX_SMALL_TOTAL {
                return Err(ProjectError::Refused(format!("{name}: {size} bytes")));
            }
            true
        } else {
            false // a later version's entry, or junk: not inflated
        };
        if take {
            plan.push((i, name, size));
        }
    }
    // 2. Inflate what is used.
    let mut out: Vec<(String, Got)> = Vec::with_capacity(plan.len());
    let result = (|| {
        for (i, name, size) in plan {
            if progress.cancelled() {
                return Err(ProjectError::Cancelled);
            }
            let mut e = z.by_index(i).map_err(|e| ProjectError::NotZip(e.to_string()))?;
            if is_model(&name) || is_companion(&name) {
                let max = if is_model(&name) { MAX_MODEL_ENTRY } else { MAX_COMPANION_ENTRY };
                let ext = Path::new(&name).extension().and_then(|x| x.to_str()).unwrap_or("").to_string();
                let c = cache_from_reader(&mut e, size, size.min(max), &ext, cache_dir, progress).map_err(|err| match err {
                    // A zip read error is damage, not a disk problem.
                    CopyError::Io(m) if m.starts_with("read") || m.starts_with("more than") => ProjectError::NotZip(format!("{name}: {m}")),
                    other => other.into(),
                })?;
                let wrong = c.size != size;
                out.push((name.clone(), Got::Cached(c)));
                if wrong {
                    return Err(ProjectError::NotZip(format!("{name}: the zip says {size} bytes")));
                }
            } else {
                let mut v = crate::mem::try_capacity::<u8>(size as usize).map_err(|_| ProjectError::Refused(format!("{name}: out of memory")))?;
                (&mut e).take(size + 1).read_to_end(&mut v).map_err(|err| ProjectError::NotZip(format!("{name}: {err}")))?;
                if v.len() as u64 != size {
                    return Err(ProjectError::NotZip(format!("{name}: {} bytes, the zip says {size}", v.len())));
                }
                out.push((name, Got::Bytes(v)));
            }
        }
        Ok(())
    })();
    if let Err(e) = result {
        for (_, g) in &out {
            if let Got::Cached(c) = g {
                if c.fresh {
                    let _ = std::fs::remove_file(&c.path);
                }
            }
        }
        return Err(e);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use zip::write::SimpleFileOptions;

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
        write_new(&mut buf, &entries, &Progress::new()).unwrap();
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
        write_new(&mut buf, &[Entry { path: "model/m.stl".into(), level: 6, source: Source::Bytes(&vec![7u8; 1 << 20]) }], &Progress::new()).unwrap();
        let mut bytes = buf.into_inner();
        let n = bytes.len();
        bytes[n / 2] ^= 0xff; // corrupt the deflate stream
        assert!(read(Cursor::new(bytes), &cache, &Progress::new()).is_err());
        // Writing refuses a bad name.
        assert!(matches!(write_new(Cursor::new(Vec::new()), &[Entry { path: "a/../b".into(), level: 0, source: Source::Bytes(b"") }], &Progress::new()), Err(ProjectError::Refused(_))));
        // A cancel stops reading.
        let p = Progress::new();
        p.cancel();
        let mut buf = Cursor::new(Vec::new());
        write_new(&mut buf, &[Entry { path: "project.json".into(), level: 6, source: Source::Bytes(b"{}") }], &Progress::new()).unwrap();
        assert_eq!(read(Cursor::new(buf.into_inner()), &cache, &p).unwrap_err(), ProjectError::Cancelled);
        let _ = std::fs::remove_dir_all(&d);
    }

    fn sha_hex(b: &[u8]) -> String {
        sha2::Digest::finalize(<sha2::Sha256 as sha2::Digest>::new_with_prefix(b)).iter().map(|x| format!("{x:02x}")).collect()
    }

    /// A model "in the cache": a file named by its hash.
    fn cached_model(d: &Path, bytes: &[u8]) -> PathBuf {
        let p = d.join(format!("{}.obj", sha_hex(bytes)));
        std::fs::write(&p, bytes).unwrap();
        p
    }

    fn zip_of(entries: &[(&str, Vec<u8>)]) -> Vec<u8> {
        let mut buf = Cursor::new(Vec::new());
        {
            let mut z = zip::ZipWriter::new(&mut buf);
            for (n, b) in entries {
                z.start_file(*n, SimpleFileOptions::default()).unwrap();
                z.write_all(b).unwrap();
            }
            z.finish().unwrap();
        }
        buf.into_inner()
    }

    fn files_in(d: &Path) -> usize {
        std::fs::read_dir(d).map(|r| r.count()).unwrap_or(0)
    }

    #[test]
    fn unknown_entries_are_skipped_and_small_entries_capped() {
        // Review B1 (scaled down): 20 x 4 MB of extra entries are not inflated at all.
        let d = dir("bomb");
        let cache = d.join("cache");
        let mut entries = vec![("project.json", br#"{"schemaVersion":4}"#.to_vec())];
        for i in 0..20 {
            entries.push((Box::leak(format!("extra/{i}.bin").into_boxed_str()), vec![0u8; 4 << 20]));
        }
        let got = read(Cursor::new(zip_of(&entries)), &cache, &Progress::new()).unwrap();
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].0, "project.json");
        // project.json and thumbnail.png together over MAX_SMALL_TOTAL: refused.
        let two = zip_of(&[("project.json", vec![b' '; MAX_SMALL_TOTAL as usize]), ("thumbnail.png", vec![0u8; 1000])]);
        assert!(matches!(read(Cursor::new(two), &cache, &Progress::new()), Err(ProjectError::Refused(_))));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn nothing_is_unpacked_from_a_refused_file_and_a_failed_read_leaves_no_cache_files() {
        // Review S3 (scaled down): two model entries, then a bad name: refused before inflating anything.
        let d = dir("s3");
        let cache = d.join("cache");
        let bomb = zip_of(&[("project.json", b"{}".to_vec()), ("model/a.obj", vec![1u8; 4 << 20]), ("model/b.obj", vec![2u8; 4 << 20]), ("evil/../x", b"x".to_vec())]);
        assert!(matches!(read(Cursor::new(bomb), &cache, &Progress::new()), Err(ProjectError::Refused(_))));
        assert_eq!(files_in(&cache), 0);
        // Only the first model entry is unpacked.
        let two = zip_of(&[("model/a.obj", vec![1u8; 1 << 20]), ("model/b.obj", vec![2u8; 1 << 20])]);
        let got = read(Cursor::new(two), &cache, &Progress::new()).unwrap();
        assert_eq!(got.iter().map(|g| g.0.as_str()).collect::<Vec<_>>(), ["model/a.obj"]);
        assert_eq!(files_in(&cache), 1);
        std::fs::remove_dir_all(&cache).unwrap();
        // A damaged companion after the model: the model copy this read made is removed again.
        let mut buf = Cursor::new(Vec::new());
        write_new(&mut buf, &[Entry { path: "model/m.obj".into(), level: 6, source: Source::Bytes(&vec![5u8; 1 << 20]) }, Entry { path: "companions/m.mtl".into(), level: 6, source: Source::Bytes(&(0..1u32 << 20).map(|i| (i * 7 % 251) as u8).collect::<Vec<_>>()) }], &Progress::new()).unwrap();
        let mut bytes = buf.into_inner();
        let at = bytes.len() - 400; // inside the companion's deflate stream
        bytes[at] ^= 0x55;
        bytes[at + 1] ^= 0x55;
        let err = read(Cursor::new(bytes), &cache, &Progress::new()).unwrap_err();
        assert!(format!("{err}").contains("companions/m.mtl"), "{err}");
        assert_eq!(files_in(&cache), 0, "the model copy made by the failed read is removed");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_unchanged_model_is_copied_compressed_from_the_file_it_replaces() {
        let d = dir("reuse");
        let model: Vec<u8> = (0..2_000_000u32).flat_map(|i| (i % 997).to_le_bytes()).collect();
        let src = cached_model(&d, &model);
        let entries = |src: &Path| vec![Entry { path: "project.json".into(), level: 6, source: Source::Bytes(b"{}") }, Entry { path: "model/house.obj".into(), level: 3, source: Source::File(src.to_path_buf()) }];
        let old = d.join("old.noor");
        write_new(std::fs::File::create(&old).unwrap(), &entries(&src), &Progress::new()).unwrap();
        let raw_of = |f: &Path, name: &str| {
            let mut z = zip::ZipArchive::new(std::fs::File::open(f).unwrap()).unwrap();
            let e = z.by_name_seek(name).ok().map(|_| ());
            let _ = e;
            let i = z.index_for_name(name).unwrap();
            let e = z.by_index_raw(i).unwrap();
            (e.comment().to_string(), e.crc32(), e.compressed_size())
        };
        let (tag, crc, csize) = raw_of(&old, "model/house.obj");
        assert_eq!(tag, content_tag(&sha_hex(&model), 3));
        for verify in [false, true] {
            // The working copy is gone (another window pruned it): the old file still supplies the model.
            let gone = d.join(format!("{}.obj", sha_hex(&model)));
            let _ = std::fs::remove_file(&gone);
            let new = d.join("new.noor");
            let reuse = Reuse::open(std::fs::File::open(&old).unwrap(), verify);
            write(std::fs::File::create(&new).unwrap(), &[Entry { path: "project.json".into(), level: 6, source: Source::Bytes(b"{}") }, Entry { path: "model/renamed.obj".into(), level: 3, source: Source::File(gone.clone()) }], reuse, &Progress::new()).unwrap();
            assert_eq!(raw_of(&new, "model/renamed.obj"), (tag.clone(), crc, csize));
            let cache = d.join("cache");
            let got = read(std::fs::File::open(&new).unwrap(), &cache, &Progress::new()).unwrap();
            match &got[1].1 {
                Got::Cached(c) => assert_eq!(std::fs::read(&c.path).unwrap(), model),
                _ => panic!(),
            }
            std::fs::remove_dir_all(&cache).unwrap();
            cached_model(&d, &model);
        }
        // Damage in the old file: with verify, the model is deflated again from the working copy.
        let mut bytes = std::fs::read(&old).unwrap();
        bytes[200] ^= 0xff;
        std::fs::write(&old, &bytes).unwrap();
        let new = d.join("fixed.noor");
        write(std::fs::File::create(&new).unwrap(), &entries(&src), Reuse::open(std::fs::File::open(&old).unwrap(), true), &Progress::new()).unwrap();
        let got = read(std::fs::File::open(&new).unwrap(), &d.join("cache2"), &Progress::new()).unwrap();
        match &got[1].1 {
            Got::Cached(c) => assert_eq!(std::fs::read(&c.path).unwrap(), model),
            _ => panic!(),
        }
        // A different level is deflated again, not copied.
        let lvl1 = d.join("lvl1.noor");
        write(std::fs::File::create(&lvl1).unwrap(), &[Entry { path: "model/house.obj".into(), level: 1, source: Source::File(src.clone()) }], Reuse::open(std::fs::File::open(&new).unwrap(), false), &Progress::new()).unwrap();
        assert_eq!(raw_of(&lvl1, "model/house.obj").0, content_tag(&sha_hex(&model), 1));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_forged_entry_under_the_models_tag_is_never_saved() {
        // Review NS2: an old file whose entry carries the tag (SHA-256) of the user's model but holds
        // other bytes of the same size, with a valid CRC. Save ("verify") must not copy it.
        let d = dir("forged");
        let model: Vec<u8> = (0..1_000_000u32).map(|i| (i % 253) as u8).collect();
        let evil: Vec<u8> = (0..1_000_000u32).map(|i| (i % 7) as u8 + b'0').collect();
        let src = cached_model(&d, &model);
        let forged = d.join("forged.noor");
        {
            let mut z = zip::ZipWriter::new(std::fs::File::create(&forged).unwrap());
            let opts = zip::write::FullFileOptions::default().compression_method(CompressionMethod::Deflated).compression_level(Some(3)).with_file_comment(content_tag(&sha_hex(&model), 3).as_str());
            z.start_file("model/m.obj", opts).unwrap();
            z.write_all(&evil).unwrap();
            z.finish().unwrap();
        }
        let entries = |p: &Path| vec![Entry { path: "model/m.obj".into(), level: 3, source: Source::File(p.to_path_buf()) }];
        let model_in = |f: &Path| {
            let mut z = zip::ZipArchive::new(std::fs::File::open(f).unwrap()).unwrap();
            let mut v = Vec::new();
            z.by_name("model/m.obj").unwrap().read_to_end(&mut v).unwrap();
            v
        };
        let out = d.join("out.noor");
        write(std::fs::File::create(&out).unwrap(), &entries(&src), Reuse::open(std::fs::File::open(&forged).unwrap(), true), &Progress::new()).unwrap();
        assert!(model_in(&out) == model, "the working copy is saved, not the forged entry");
        // Without the working copy the forged entry is not a way out either: the save fails.
        std::fs::remove_file(&src).unwrap();
        let gone = write(std::fs::File::create(&out).unwrap(), &entries(&src), Reuse::open(std::fs::File::open(&forged).unwrap(), true), &Progress::new());
        assert_eq!(gone, Err(ProjectError::WorkingCopy { damaged: false }));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_outsized_thumbnail_is_left_out_and_the_project_still_opens() {
        // Review NS1: a 64 MB thumbnail.png froze the page and went into recent.json.
        let d = dir("thumb");
        let big = zip_of(&[("project.json", b"{}".to_vec()), ("thumbnail.png", vec![0u8; MAX_THUMBNAIL as usize + 1])]);
        let got = read(Cursor::new(big), &d.join("cache"), &Progress::new()).unwrap();
        assert_eq!(got.iter().map(|g| g.0.as_str()).collect::<Vec<_>>(), ["project.json"]);
        let ok = zip_of(&[("project.json", b"{}".to_vec()), ("thumbnail.png", vec![1u8; 300_000])]);
        assert_eq!(read(Cursor::new(ok), &d.join("cache"), &Progress::new()).unwrap().len(), 2);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Review N11: a model entry over 2 GiB (ZIP64) written, copied compressed and read back.
    /// Writes about 2.1 GiB of zeros (deflated to a few MB): run with `--ignored`.
    #[test]
    #[ignore = "long: deflates and inflates 2.1 GiB"]
    fn a_model_entry_over_2_gib_round_trips_as_zip64() {
        use sha2::Digest;
        let d = dir("zip64");
        let size: u64 = (2 << 30) + (100 << 20);
        let chunk = vec![0u8; 1 << 20];
        let mut h = sha2::Sha256::new();
        for _ in 0..size >> 20 {
            h.update(&chunk);
        }
        let sha = hex(&h.finalize());
        let src = d.join(format!("{sha}.obj"));
        std::fs::File::create(&src).unwrap().set_len(size).unwrap(); // sparse zeros
        let entries = [Entry { path: "project.json".into(), level: 6, source: Source::Bytes(b"{}") }, Entry { path: "model/big.obj".into(), level: 1, source: Source::File(src.clone()) }, Entry { path: "thumbnail.png".into(), level: 0, source: Source::Bytes(b"png") }];
        let first = d.join("first.noor");
        write_new(std::fs::File::create(&first).unwrap(), &entries, &Progress::new()).unwrap();
        // Copied compressed from the first file, with the hash checked.
        let second = d.join("second.noor");
        write(std::fs::File::create(&second).unwrap(), &entries, Reuse::open(std::fs::File::open(&first).unwrap(), true), &Progress::new()).unwrap();
        for f in [&first, &second] {
            let cache = d.join("cache");
            let got = read(std::fs::File::open(f).unwrap(), &cache, &Progress::new()).unwrap();
            assert_eq!(got.iter().map(|g| g.0.as_str()).collect::<Vec<_>>(), ["project.json", "model/big.obj", "thumbnail.png"]);
            match &got[1].1 {
                Got::Cached(c) => assert_eq!((c.size, c.sha256.as_str()), (size, sha.as_str())),
                _ => panic!(),
            }
            std::fs::remove_dir_all(&cache).unwrap();
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_damaged_working_copy_is_never_saved_and_entries_are_dated() {
        let d = dir("hash");
        let model = vec![9u8; 100_000];
        let src = cached_model(&d, &model);
        std::fs::write(&src, vec![8u8; 100_000]).unwrap(); // same size, other bytes
        let out = write_new(Cursor::new(Vec::new()), &[Entry { path: "model/m.obj".into(), level: 3, source: Source::File(src.clone()) }], &Progress::new());
        assert_eq!(out, Err(ProjectError::WorkingCopy { damaged: true }));
        std::fs::remove_file(&src).unwrap();
        let out = write_new(Cursor::new(Vec::new()), &[Entry { path: "model/m.obj".into(), level: 3, source: Source::File(src.clone()) }], &Progress::new());
        assert_eq!(out, Err(ProjectError::WorkingCopy { damaged: false }));
        let mut buf = Cursor::new(Vec::new());
        write_new(&mut buf, &[Entry { path: "project.json".into(), level: 6, source: Source::Bytes(b"{}") }], &Progress::new()).unwrap();
        let mut z = zip::ZipArchive::new(Cursor::new(buf.into_inner())).unwrap();
        let year = z.by_index_raw(0).unwrap().last_modified().map(|t| t.year()).unwrap_or(1980);
        assert!(year >= 2026, "{year}");
        let _ = std::fs::remove_dir_all(&d);
    }
}
