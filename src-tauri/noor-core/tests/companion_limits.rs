//! Review NB1: companions (an OBJ's .mtl and other files opened with a model)
//! were capped one by one (256 MB) but not in total, so an 8 MB project file
//! with 32 compressed companions made the core write 8 GiB into the model
//! cache and read it all onto the heap. Now the total is capped, and a list
//! over it is refused from the sizes alone, before anything is unpacked,
//! copied or read.
//!
//! Its own test binary with one test, so no other test allocates while the
//! heap's high-water mark is measured.

use noor_core::import::{self, MAX_COMPANION_TOTAL};
use noor_core::mem;
use noor_core::progress::Progress;
use noor_core::projectfile::{self, ProjectError};
use std::io::{Cursor, Write};
use std::path::Path;

const OBJ: &[u8] = b"mtllib m.mtl\no a\nv 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl red\nf 1 2 3\n";

fn files_in(d: &Path) -> usize {
    std::fs::read_dir(d).map(|r| r.count()).unwrap_or(0)
}

/// A project file: project.json, a 3-triangle OBJ and `n` companions of `size` bytes (zeros, so
/// the file itself stays small, as an attacker's would).
fn hostile_project(n: usize, size: usize) -> Vec<u8> {
    let mut buf = Cursor::new(Vec::new());
    {
        let mut z = zip::ZipWriter::new(&mut buf);
        let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        z.start_file("project.json", opts).unwrap();
        z.write_all(b"{}").unwrap();
        z.start_file("model/m.obj", opts).unwrap();
        z.write_all(OBJ).unwrap();
        let zeros = vec![0u8; 1 << 20];
        for i in 0..n {
            z.start_file(format!("companions/t{i}.png"), opts).unwrap();
            for _ in 0..size >> 20 {
                z.write_all(&zeros).unwrap();
            }
        }
        z.finish().unwrap();
    }
    buf.into_inner()
}

#[test]
fn companions_over_the_total_are_refused_before_anything_is_unpacked_or_read() {
    let d = std::env::temp_dir().join(format!("noor-companion-limits-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let cache = d.join("cache");

    // 1. A project file, scaled down: 8 x 4 MB of companions against a 16 MB total.
    let bomb = hostile_project(8, 4 << 20);
    assert!(bomb.len() < 1 << 20, "the hostile file is small: {} bytes", bomb.len());
    mem::track_peak(true);
    let base = mem::live_bytes();
    let got = projectfile::read_within(Cursor::new(&bomb), &cache, &Progress::new(), 16 << 20);
    let peak = mem::peak_bytes().saturating_sub(base);
    assert!(matches!(got, Err(ProjectError::Refused(_))), "{got:?}");
    assert_eq!(files_in(&cache), 0, "nothing unpacked into the cache");
    assert!(peak < 10 << 20, "heap peak {} MB", peak >> 20);
    // The same file within the total opens: the model and its 8 companions.
    let got = projectfile::read_within(Cursor::new(&bomb), &cache, &Progress::new(), 32 << 20).unwrap();
    assert_eq!(got.len(), 1 + 1 + 8);
    std::fs::remove_dir_all(&cache).unwrap();

    // 2. An import from disk with the real limits: companions over MAX_COMPANION_TOTAL in all (sparse
    //    files: no disk used) are refused before the model or any companion is copied or read.
    let model = d.join("m.obj");
    std::fs::write(&model, OBJ).unwrap();
    let mut comps = Vec::new();
    for i in 0..3 {
        let p = d.join(format!("t{i}.png"));
        std::fs::File::create(&p).unwrap().set_len(MAX_COMPANION_TOTAL / 2).unwrap();
        comps.push((format!("t{i}.png"), p));
    }
    mem::reset_peak();
    let base = mem::live_bytes();
    let err = import::run_path(&model, "m.obj", &comps, serde_json::json!({}), &cache, &Progress::new()).err().expect("refused");
    let peak = mem::peak_bytes().saturating_sub(base);
    assert!(err.contains("companionsTooBig"), "{err}");
    assert_eq!(files_in(&cache), 0, "nothing copied into the cache");
    assert!(peak < 10 << 20, "heap peak {} MB", peak >> 20);
    // More companions than MAX_COMPANIONS: refused too, however small.
    let many: Vec<(String, std::path::PathBuf)> = (0..import::MAX_COMPANIONS + 1).map(|i| (format!("x{i}.png"), model.clone())).collect();
    assert!(import::run_path(&model, "m.obj", &many, serde_json::json!({}), &cache, &Progress::new()).err().unwrap().contains("companionsTooBig"));
    // The core's own list check (a page-side list cannot get round it either).
    assert!(import::cache_files(&[model.clone(), comps[0].1.clone(), comps[1].1.clone(), comps[2].1.clone()], &cache, &Progress::new()).err().unwrap().contains("companionsTooBig"));
    assert_eq!(files_in(&cache), 0);

    // 3. Within the limits the import works and its .mtl is used, read through a map of its cache copy.
    let mtl = d.join("m.mtl");
    std::fs::write(&mtl, b"newmtl red\nKd 1 0 0\n").unwrap();
    let out = import::run_path(&model, "m.obj", &[("m.mtl".into(), mtl)], serde_json::json!({}), &cache, &Progress::new()).unwrap();
    let meta = noor_core::wire::Reader::parse(&out.try_into_bytes().unwrap()).unwrap().meta;
    assert_eq!(meta["cache"]["companions"].as_array().map(|a| a.len()), Some(1));
    assert_eq!(meta["report"]["companionFiles"], serde_json::json!(["m.mtl"]));
    mem::track_peak(false);
    let _ = std::fs::remove_dir_all(&d);
}
