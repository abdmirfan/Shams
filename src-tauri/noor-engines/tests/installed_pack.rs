//! Checks a real installed engine pack (env-gated): the manifest that
//! tools/radiance/fetch.mjs (or an engine pack tool) wrote must verify with
//! the runner's own code, and the pack holds nothing unlisted.
//!
//!   NOOR_RADIANCE_DIR=src-tauri/radiance cargo test -p noor-engines --test installed_pack
//!   NOOR_ENERGYPLUS_DIR=D:\Shams\toolchain\EnergyPlus-25.2.0 cargo test -p noor-engines --test installed_pack

use noor_engines::{packs, policy};

#[test]
fn installed_packs_verify() {
    let mut checked = 0;
    for def in policy::ENGINES {
        let Some(dir) = std::env::var_os(def.dev_env) else { continue };
        let pack = packs::open(def, std::path::Path::new(&dir)).expect("pack opens");
        packs::verify(def, &pack).expect("pack verifies");
        println!("{}: version {}, sha256 {}, {} programs", def.id, pack.version, pack.sha256, pack.programs.len());
        checked += 1;
    }
    if checked == 0 { println!("no engine dev variables set: nothing checked"); }
}

/// Runs a real EnergyPlus job through the runner (env-gated):
///   NOOR_ENERGYPLUS_DIR=<pack> NOOR_EP_JOB_DIR=<folder with in.idf, *.csv, weather.epw> \
///     cargo test -p noor-engines --test installed_pack -- --nocapture
/// The job's inputs pass the runner's EnergyPlus input checks, the run ends
/// with exit 0, and noor-series.bin is written from its output.
#[test]
fn energyplus_job_runs() {
    use noor_engines::{InFile, JobRequest, Runner, Scheduler, Budget};
    use std::sync::Arc;
    let (Some(_), Some(job)) = (std::env::var_os("NOOR_ENERGYPLUS_DIR"), std::env::var_os("NOOR_EP_JOB_DIR")) else {
        println!("NOOR_ENERGYPLUS_DIR / NOOR_EP_JOB_DIR not set: nothing run");
        return;
    };
    let job = std::path::PathBuf::from(job);
    let root = std::env::temp_dir().join(format!("noor-ep-job-{}", std::process::id()));
    noor_engines::root::probe(&root, true).unwrap();
    let runner = Runner::new(root.clone(), Default::default(), Scheduler::new(Budget { threads: 2, mem_mb: 4096 }), [1; 32]);
    let mut files = Vec::new();
    for e in std::fs::read_dir(&job).unwrap().flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        let lower = name.to_ascii_lowercase();
        if !(lower == "in.idf" || lower == "weather.epw" || (lower.starts_with("sch-") && lower.ends_with(".csv"))) { continue; }
        files.push(InFile { name, text: Some(std::fs::read_to_string(e.path()).unwrap()), base64: None });
    }
    let req = JobRequest {
        engine: "energyplus".into(), job_id: "ep-job".into(), program: "energyplus".into(),
        args: ["-w", "weather.epw", "in.idf"].iter().map(|s| s.to_string()).collect(),
        files, read: vec!["eplusout.err".into()], read_binary: vec!["noor-series.bin".into()], post: Some("eso".into()), keep: true, ..Default::default()
    };
    let lines = Arc::new(std::sync::Mutex::new(0usize));
    let l2 = lines.clone();
    let res = runner.run(req, Arc::new(move |_| *l2.lock().unwrap() += 1)).expect("EnergyPlus run");
    let err = res.files[0].text.as_deref().unwrap();
    println!("{} s, stamp {:?}, {} progress events", res.seconds, res.stamp, lines.lock().unwrap());
    println!("{}", err.lines().last().unwrap_or(""));
    assert!(err.contains("EnergyPlus Completed Successfully"));
    assert!(*lines.lock().unwrap() > 0, "EnergyPlus progress (stdout) was not streamed");
    let series = noor_engines::runner::b64_decode(res.files[1].base64.as_deref().unwrap()).unwrap();
    assert_eq!(&series[..8], b"NOORSER1");
    println!("noor-series.bin: {} bytes", series.len());
    runner.cleanup("ep-job").unwrap();
    let _ = std::fs::remove_dir_all(&root);
}
