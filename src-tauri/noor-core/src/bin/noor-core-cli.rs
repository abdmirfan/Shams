//! Test and benchmark front end of the native core (not shipped in the app).
//!
//!   noor-core-cli run <in.ncb> <out.ncb>     one ops.rs job (meta.op), for the TS oracle tests
//!   noor-core-cli import-path <model> <out.ncb> [cache-dir] [companion...]
//!                                            a model file on disk through the model cache (task 2);
//!                                            NOOR_CORE_OPEN_ANYWAY=1 imports as after "Open anyway"
//!   noor-core-cli estimate <model.obj|model.stl>
//!                                            the pre-import memory estimate of a file (MiB), and the budgets
//!   noor-core-cli project-write <out.noor> <entry>=<file>[@0] ...
//!                                            a .noor file from files (@N = deflate level, @0 stored), as the app saves one
//!   noor-core-cli project-read <in.noor> <cache-dir>
//!                                            unpacks a .noor as the app opens one; prints the entries as JSON
//!   noor-core-cli bench [city|hospital] [triangles] [cells]
//!                                            BVH build + ray timings on the test/perf models
//!
//! NOOR_CORE_THREADS sets the thread count (default: logical cores - 1).

use noor_core::bvh::{self, BuildOptions, Strategy, Triangles};
use noor_core::progress::Progress;
use noor_core::ray::{self, CellOptions, Occluder};
use std::time::Instant;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(|s| s.as_str()) {
        Some("run") if args.len() >= 4 => {
            let input = std::fs::read(&args[2]).unwrap_or_else(|e| die(&format!("read {}: {e}", args[2])));
            let progress = Progress::new();
            match noor_core::ops::run(&input, &progress) {
                Ok(out) => {
                    std::fs::write(&args[3], out).unwrap_or_else(|e| die(&format!("write {}: {e}", args[3])));
                    eprintln!("peakRssMB {:.0}", rss_mb());
                }
                Err(e) => {
                    if std::env::var("NOOR_CORE_RSS").is_ok() {
                        eprintln!("peakRssMB {:.0}", rss_mb());
                    }
                    die(&e)
                }
            }
        }
        Some("import-path") if args.len() >= 4 => {
            let model = std::path::PathBuf::from(&args[2]);
            let cache = args.get(4).map(std::path::PathBuf::from).unwrap_or_else(|| std::env::temp_dir().join("noor-core-cache"));
            let comps: Vec<(String, std::path::PathBuf)> = args.iter().skip(5).map(|p| {
                let pb = std::path::PathBuf::from(p);
                (pb.file_name().and_then(|f| f.to_str()).unwrap_or("").to_string(), pb)
            }).collect();
            let name = model.file_name().and_then(|f| f.to_str()).unwrap_or("model").to_string();
            let open_anyway = std::env::var("NOOR_CORE_OPEN_ANYWAY").is_ok_and(|v| v == "1");
            match noor_core::import::run_path_with(&model, &name, &comps, serde_json::json!({}), &cache, &Progress::new(), open_anyway) {
                Ok(out) => {
                    // Read back as the app's page does (core_blob_read: forward, in
                    // 8 MB pieces, each array freed once passed), so the file also
                    // checks that path; the result is never one buffer here either.
                    let mut out = out;
                    let trace = std::env::var("NOOR_CORE_MEMTRACE").is_ok();
                    if trace {
                        eprintln!("memtrace kept: live {} MiB, result {} MiB", noor_core::mem::live_bytes() >> 20, out.len() >> 20);
                        noor_core::mem::reset_peak();
                    }
                    let file = std::fs::File::create(&args[3]).unwrap_or_else(|e| die(&format!("write {}: {e}", args[3])));
                    let mut w = std::io::BufWriter::new(file);
                    let mut o = 0;
                    while o < out.len() {
                        out.release_before(o);
                        let piece = out.read(o, 8 << 20).unwrap_or_else(|e| die(&e));
                        std::io::Write::write_all(&mut w, &piece).unwrap_or_else(|e| die(&format!("write {}: {e}", args[3])));
                        o += piece.len();
                    }
                    std::io::Write::flush(&mut w).unwrap_or_else(|e| die(&format!("write {}: {e}", args[3])));
                    if trace {
                        eprintln!("memtrace read: peak {} MiB, live {} MiB", noor_core::mem::peak_bytes() >> 20, noor_core::mem::live_bytes() >> 20);
                    }
                    eprintln!("peakRssMB {:.0}", rss_mb());
                }
                Err(e) => {
                    eprintln!("peakRssMB {:.0}", rss_mb());
                    die(&e)
                }
            }
        }
        Some("estimate") if args.len() >= 3 => {
            let map = noor_core::modelfile::Mapped::open(std::path::Path::new(&args[2])).unwrap_or_else(|e| die(&e));
            let fmt = if args[2].to_lowercase().ends_with(".obj") { "obj" } else { "stl" };
            let t0 = Instant::now();
            let e = noor_core::import::estimate_with(fmt, map.bytes(), false, None).unwrap_or_else(|e| die(&e.to_json()));
            let b = noor_core::mem::import_budgets();
            println!(
                "{{\"triangles\":{},\"estimateMiB\":{},\"bytesPerTriangle\":{:.1},\"seconds\":{:.2},\"budgetMiB\":{},\"hardCapMiB\":{},\"availableMiB\":{}}}",
                e.triangles,
                e.bytes >> 20,
                e.bytes as f64 / e.triangles.max(1) as f64,
                t0.elapsed().as_secs_f64(),
                b.comfortable >> 20,
                b.hard >> 20,
                b.available >> 20
            );
        }
        Some("project-write") if args.len() >= 3 => {
            let mut entries = Vec::new();
            // "--reuse=<old.noor>": copy unchanged model entries from it compressed; "--verify" checks them first.
            let mut reuse = None;
            let mut verify = false;
            for a in &args[3..] {
                if let Some(old) = a.strip_prefix("--reuse=") {
                    reuse = Some(old.to_string());
                    continue;
                }
                if a == "--verify" {
                    verify = true;
                    continue;
                }
                let (name, rest) = a.split_once('=').unwrap_or_else(|| die("entry=file expected"));
                // "@N" picks the deflate level (0 stores); 6 otherwise.
                let (file, level) = match rest.rsplit_once('@').and_then(|(f, l)| l.parse::<u32>().ok().map(|l| (f, l))) {
                    Some((f, l)) => (f, l),
                    None => (rest, 6),
                };
                entries.push(noor_core::projectfile::Entry { path: name.to_string(), level, source: noor_core::projectfile::Source::File(file.into()) });
            }
            let f = std::fs::File::create(&args[2]).unwrap_or_else(|e| die(&format!("write {}: {e}", args[2])));
            let reuse = reuse.and_then(|old| noor_core::projectfile::Reuse::open(std::io::BufReader::new(std::fs::File::open(old).ok()?), verify));
            noor_core::projectfile::write(std::io::BufWriter::new(f), &entries, reuse, &Progress::new()).unwrap_or_else(|e| die(&e.to_string()));
        }
        Some("project-read") if args.len() >= 4 => {
            let f = std::fs::File::open(&args[2]).unwrap_or_else(|e| die(&format!("read {}: {e}", args[2])));
            let got = noor_core::projectfile::read(std::io::BufReader::new(f), std::path::Path::new(&args[3]), &Progress::new()).unwrap_or_else(|e| die(&e.to_string()));
            let list: Vec<serde_json::Value> = got
                .into_iter()
                .map(|(name, g)| match g {
                    noor_core::projectfile::Got::Bytes(b) => serde_json::json!({ "path": name, "bytes": b }),
                    noor_core::projectfile::Got::Cached(c) => serde_json::json!({ "path": name, "cached": c.path, "sha256": c.sha256, "size": c.size }),
                })
                .collect();
            println!("{}", serde_json::Value::Array(list));
        }
        Some("bench") => bench(args.get(2).map(|s| s.as_str()).unwrap_or("city"), args.get(3).and_then(|s| s.parse().ok()), args.get(4).and_then(|s| s.parse().ok())),
        _ => die("usage: noor-core-cli run <in.ncb> <out.ncb> | bench [city|hospital] [triangles] [cells]"),
    }
}

fn die(msg: &str) -> ! {
    eprintln!("noor-core-cli: {msg}");
    std::process::exit(1)
}

/// Peak resident memory of this process in MB: VmHWM on Linux, the peak working set on Windows
/// (K32GetProcessMemoryInfo, exported by kernel32 since Windows 7); 0 where neither is known.
fn rss_mb() -> f64 {
    #[cfg(windows)]
    {
        #[repr(C)]
        struct ProcessMemoryCounters {
            cb: u32,
            page_fault_count: u32,
            peak_working_set_size: usize,
            working_set_size: usize,
            quota_peak_paged_pool_usage: usize,
            quota_paged_pool_usage: usize,
            quota_peak_non_paged_pool_usage: usize,
            quota_non_paged_pool_usage: usize,
            pagefile_usage: usize,
            peak_pagefile_usage: usize,
        }
        #[link(name = "kernel32")]
        extern "system" {
            fn GetCurrentProcess() -> *mut std::ffi::c_void;
            fn K32GetProcessMemoryInfo(process: *mut std::ffi::c_void, counters: *mut ProcessMemoryCounters, cb: u32) -> i32;
        }
        let cb = std::mem::size_of::<ProcessMemoryCounters>() as u32;
        let mut c = ProcessMemoryCounters { cb, page_fault_count: 0, peak_working_set_size: 0, working_set_size: 0, quota_peak_paged_pool_usage: 0, quota_paged_pool_usage: 0, quota_peak_non_paged_pool_usage: 0, quota_non_paged_pool_usage: 0, pagefile_usage: 0, peak_pagefile_usage: 0 };
        // SAFETY: the pseudo handle of the current process needs no closing; `c` is a
        // PROCESS_MEMORY_COUNTERS of the size passed in `cb`.
        let ok = unsafe { K32GetProcessMemoryInfo(GetCurrentProcess(), &mut c, cb) };
        if ok != 0 {
            return c.peak_working_set_size as f64 / (1u64 << 20) as f64;
        }
        0.0
    }
    #[cfg(not(windows))]
    {
        std::fs::read_to_string("/proc/self/status")
            .ok()
            .and_then(|s| s.lines().find(|l| l.starts_with("VmHWM:")).and_then(|l| l.split_whitespace().nth(1)).and_then(|v| v.parse::<f64>().ok()))
            .map(|kb| kb / 1024.0)
            .unwrap_or(0.0)
    }
}

/// Sun vectors of 21 Dec / 21 Jun at Baghdad, 15-minute steps, from a
/// simple solar formula: only for timing (the oracle tests use sunvectors.ts).
fn bench_sun(n: usize) -> (Vec<f32>, Vec<f32>) {
    let mut v = Vec::new();
    for i in 0..n {
        let az = std::f64::consts::PI * (0.15 + 0.7 * i as f64 / n.max(1) as f64);
        let alt = 0.15 + 0.6 * (std::f64::consts::PI * i as f64 / n.max(1) as f64).sin();
        v.extend_from_slice(&[(alt.cos() * az.cos()) as f32, (alt.cos() * az.sin()) as f32, alt.sin() as f32]);
    }
    (v, vec![0.25; n])
}

fn bench(model: &str, tris: Option<usize>, cells: Option<usize>) {
    let threads = noor_core::pool().current_num_threads();
    let t0 = Instant::now();
    let soup = match model {
        "hospital" => noor_core::gen::hospital(tris.unwrap_or(5_000_000), 2),
        _ => noor_core::gen::block_city(tris.unwrap_or(500_000), 1),
    };
    let t = Triangles { pos: &soup.position, index: Some(&soup.index) };
    println!("{{\"model\":\"{model}\",\"triangles\":{},\"threads\":{threads},\"generateS\":{:.3}}}", t.count(), t0.elapsed().as_secs_f64());
    for (name, strategy, parallel) in [("SAH 1 thread", Strategy::Sah, false), ("SAH", Strategy::Sah, true), ("CENTER 1 thread", Strategy::Center, false), ("CENTER", Strategy::Center, true)] {
        let t0 = Instant::now();
        let b = noor_core::pool().install(|| bvh::build(&t, BuildOptions { strategy, target_leaf_size: 8, parallel, ..Default::default() }));
        println!("{{\"stage\":\"BVH {name}\",\"seconds\":{:.3},\"nodes\":{}}}", t0.elapsed().as_secs_f64(), b.node_count());
    }
    let (bvh, occ) = noor_core::pool().install(|| Occluder::build_context(&t, None));
    drop(bvh);
    // Ground grid over the model's plan, ~`cells` cells (default 100k).
    let (mut lo, mut hi) = ([f32::INFINITY; 3], [f32::NEG_INFINITY; 3]);
    for p in soup.position.chunks_exact(3) {
        for k in 0..3 {
            lo[k] = lo[k].min(p[k]);
            hi[k] = hi[k].max(p[k]);
        }
    }
    let want = cells.unwrap_or(100_000) as f64;
    let area = (hi[0] - lo[0]) as f64 * (hi[1] - lo[1]) as f64;
    let cell = (area / want).sqrt();
    let (nx, ny) = (((hi[0] - lo[0]) as f64 / cell).ceil() as usize, ((hi[1] - lo[1]) as f64 / cell).ceil() as usize);
    let mut points = Vec::with_capacity(nx * ny * 3);
    for j in 0..ny {
        for i in 0..nx {
            points.extend_from_slice(&[(lo[0] as f64 + (i as f64 + 0.5) * cell) as f32, (lo[1] as f64 + (j as f64 + 0.5) * cell) as f32, lo[2]]);
        }
    }
    let normals: Vec<f32> = (0..nx * ny).flat_map(|_| [0.0f32, 0.0, 1.0]).collect();
    for (label, n) in [("39 sun vectors", 39usize), ("57 sun vectors", 57), ("4435 sun vectors (year), 10k cells", 4435)] {
        let (sun, w) = bench_sun(n);
        let cells_n = if n > 1000 { 10_000.min(nx * ny) } else { nx * ny };
        for (tl, pool_threads) in [("1 thread", 1usize), ("all threads", threads)] {
            let p = rayon::ThreadPoolBuilder::new().num_threads(pool_threads).build().unwrap();
            let mut rays = 0u64;
            let t0 = Instant::now();
            let prog = Progress::new();
            let _ = p.install(|| ray::sun_hours(&occ, &points[..3 * cells_n], &normals[..3 * cells_n], &sun, &w, CellOptions { offset: 0.01, two_sided: false, max_abs: 0.0 }, &prog, &mut rays));
            let s = t0.elapsed().as_secs_f64();
            println!("{{\"stage\":\"sun hours {label}, {tl}\",\"cells\":{cells_n},\"rays\":{rays},\"seconds\":{s:.3},\"mraysPerS\":{:.2}}}", rays as f64 / s / 1e6);
        }
    }
    println!("{{\"stage\":\"peak RSS\",\"MB\":{:.0}}}", rss_mb());
}
