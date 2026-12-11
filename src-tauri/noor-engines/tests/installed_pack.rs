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
