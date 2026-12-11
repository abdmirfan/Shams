//! Noor's engine runner. The simulation engines (Radiance, EnergyPlus, and
//! later OpenStudio, OpenFOAM, URBANopt, OpenDSS, OpenModelica) are separate
//! programs, bundled unmodified in pinned engine packs; Noor writes their
//! inputs, runs them here and reads their outputs.
//!
//! - `root`: the ASCII-only engine root (jobs, cache, packs);
//! - `policy`: which programs and inputs each engine accepts;
//! - `packs`: pack folders, manifests, checksums, versions;
//! - `scheduler`: one CPU/RAM budget for all runs;
//! - `process`: one program run with cancel (whole process tree) and progress;
//! - `cache`: identical runs return stored outputs;
//! - `runner`: the job API the Tauri commands call;
//! - `eso`: EnergyPlus hourly output to one compact binary file;
//! - `sys`: Job Objects, keep-awake, RAM size.

pub mod cache;
pub mod eso;
pub mod packs;
pub mod policy;
pub mod process;
pub mod root;
pub mod runner;
pub mod scene;
pub mod scheduler;
pub mod sys;

pub use runner::{EngineInfo, Event, InFile, JobRequest, JobResult, OnEvent, OutFile, Runner, Stamp};
pub use scheduler::{Budget, Demand, Scheduler, Usage};
