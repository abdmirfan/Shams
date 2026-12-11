//! Operating-system pieces: killing a whole process tree, keeping the
//! computer awake during a run, and the amount of RAM.
//!
//! Windows: every engine run is put in its own Job Object with
//! KILL_ON_JOB_CLOSE. Cancel terminates the job, which ends the program and
//! everything it started (OpenStudio's Ruby starts EnergyPlus; killing only
//! the first process would leave EnergyPlus running). If Noor itself crashes
//! or is closed, Windows closes the job handle and the programs die with it
//! instead of running on as orphans (technical-risks E7). Children a program
//! starts belong to its job automatically. The one gap: a program is assigned
//! right after it starts, so a child started in those first microseconds would
//! escape; none of the bundled engines does that.
//!
//! Unix (development and tests): each run is its own process group, and
//! cancel kills the group.

use std::process::Child;

pub struct Tree {
    #[cfg(windows)]
    job: windows_sys::Win32::Foundation::HANDLE,
    #[cfg(unix)]
    pgid: u32,
}

// The job handle is used from the waiting thread only, but moved between threads with the run.
unsafe impl Send for Tree {}

impl Tree {
    /// Puts a freshly started child (and its future children) under control.
    #[cfg(windows)]
    pub fn adopt(child: &Child) -> Result<Tree, String> {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::JobObjects::*;
        unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() { return Err("CreateJobObject failed".into()); }
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let ok = SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const core::ffi::c_void,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            if ok == 0 { CloseHandle(job); return Err("SetInformationJobObject failed".into()); }
            if AssignProcessToJobObject(job, child.as_raw_handle() as _) == 0 {
                CloseHandle(job);
                return Err("AssignProcessToJobObject failed".into());
            }
            Ok(Tree { job })
        }
    }

    #[cfg(unix)]
    pub fn adopt(child: &Child) -> Result<Tree, String> {
        // The child was started as the leader of its own group (process::run).
        Ok(Tree { pgid: child.id() })
    }

    /// Ends the program and everything it started.
    pub fn kill(&self, child: &mut Child) {
        #[cfg(windows)]
        unsafe {
            windows_sys::Win32::System::JobObjects::TerminateJobObject(self.job, 1);
        }
        #[cfg(unix)]
        {
            let _ = std::process::Command::new("kill")
                .args(["-KILL", "--", &format!("-{}", self.pgid)])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status();
        }
        let _ = child.kill();
    }

    /// After a normal exit: ends anything the program left running behind it.
    pub fn finish(&self) {
        #[cfg(unix)]
        {
            let _ = std::process::Command::new("kill")
                .args(["-KILL", "--", &format!("-{}", self.pgid)])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status();
        }
        // Windows: closing the handle in Drop kills what is left (KILL_ON_JOB_CLOSE).
    }
}

#[cfg(windows)]
impl Drop for Tree {
    fn drop(&mut self) {
        unsafe { windows_sys::Win32::Foundation::CloseHandle(self.job); }
    }
}

/// Keeps the computer from sleeping while it lives (Windows), so a long run
/// is not lost to the sleep timer. The display may still turn off. Must be
/// dropped on the thread that made it (the state is per thread).
pub struct KeepAwake(());

impl KeepAwake {
    pub fn new() -> KeepAwake {
        #[cfg(windows)]
        unsafe {
            use windows_sys::Win32::System::Power::*;
            SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED);
        }
        KeepAwake(())
    }
}

impl Default for KeepAwake {
    fn default() -> Self { Self::new() }
}

impl Drop for KeepAwake {
    fn drop(&mut self) {
        #[cfg(windows)]
        unsafe {
            use windows_sys::Win32::System::Power::*;
            SetThreadExecutionState(ES_CONTINUOUS);
        }
    }
}

/// Physical RAM in MB (16 GB if it cannot be read).
pub fn total_ram_mb() -> u64 {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::SystemInformation::*;
        let mut m: MEMORYSTATUSEX = std::mem::zeroed();
        m.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
        if GlobalMemoryStatusEx(&mut m) != 0 { return m.ullTotalPhys / (1024 * 1024); }
    }
    #[cfg(target_os = "linux")]
    if let Ok(s) = std::fs::read_to_string("/proc/meminfo") {
        for l in s.lines() {
            if let Some(rest) = l.strip_prefix("MemTotal:") {
                if let Some(kb) = rest.split_whitespace().next().and_then(|v| v.parse::<u64>().ok()) { return kb / 1024; }
            }
        }
    }
    16 * 1024
}

pub fn cpu_count() -> u32 {
    std::thread::available_parallelism().map(|n| n.get() as u32).unwrap_or(4)
}
