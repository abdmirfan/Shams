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

/// Makes one of Noor's own folders in the engine root private to this user
/// (review N6: the root can be on a shared drive or a lab PC, where other
/// accounts could otherwise change job inputs or plant files between the
/// checks and a run). Refused when the folder belongs to another account.
/// With `set` false only the owner is checked (the root itself, which may be
/// a folder the user chose and holds other files: its permissions stay).
///
/// Windows: owner must be this user or Administrators; the access list
/// becomes "this user, SYSTEM and Administrators: full control", protected
/// from inheritance (set once; skipped when already protected).
/// Unix: owner must be this user; mode 700.
#[cfg(windows)]
pub fn private_dir(dir: &std::path::Path, set: bool) -> Result<(), String> {
    use std::os::windows::ffi::{OsStrExt, OsStringExt};
    use std::ptr::null_mut;
    use windows_sys::Win32::Foundation::{CloseHandle, LocalFree, ERROR_SUCCESS, HANDLE};
    use windows_sys::Win32::Security::Authorization::*;
    use windows_sys::Win32::Security::*;
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
    let path: Vec<u16> = dir.as_os_str().encode_wide().chain(Some(0)).collect();
    let fail = |what: &str| format!("{}: {what} failed ({})", dir.display(), std::io::Error::last_os_error());
    unsafe {
        // This user's SID.
        let mut token: HANDLE = null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 { return Err(fail("OpenProcessToken")); }
        let mut len = 0u32;
        GetTokenInformation(token, TokenUser, null_mut(), 0, &mut len);
        let mut buf = vec![0u64; (len as usize).div_ceil(8).max(1)];
        let ok = GetTokenInformation(token, TokenUser, buf.as_mut_ptr().cast(), len, &mut len);
        CloseHandle(token);
        if ok == 0 { return Err(fail("GetTokenInformation")); }
        let user = (*(buf.as_ptr() as *const TOKEN_USER)).User.Sid;
        let mut admins = [0u64; (SECURITY_MAX_SID_SIZE as usize).div_ceil(8)];
        let mut size = SECURITY_MAX_SID_SIZE;
        if CreateWellKnownSid(WinBuiltinAdministratorsSid, null_mut(), admins.as_mut_ptr().cast(), &mut size) == 0 { return Err(fail("CreateWellKnownSid")); }
        // The folder's owner and whether its access list is already protected.
        let mut owner: PSID = null_mut();
        let mut sd: PSECURITY_DESCRIPTOR = null_mut();
        let r = GetNamedSecurityInfoW(path.as_ptr(), SE_FILE_OBJECT, OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION, &mut owner, null_mut(), null_mut(), null_mut(), &mut sd);
        if r != ERROR_SUCCESS { return Err(format!("{}: cannot read its permissions ({})", dir.display(), std::io::Error::from_raw_os_error(r as i32))); }
        let ours = EqualSid(owner, user) != 0 || EqualSid(owner, admins.as_mut_ptr().cast()) != 0;
        let (mut control, mut rev) = (0u16, 0u32);
        let protected = GetSecurityDescriptorControl(sd, &mut control, &mut rev) != 0 && control & SE_DACL_PROTECTED != 0;
        LocalFree(sd as _);
        if !ours { return Err(format!("{} belongs to another Windows user", dir.display())); }
        if !set || protected { return Ok(()); }
        let mut sid_text: windows_sys::core::PWSTR = null_mut();
        if ConvertSidToStringSidW(user, &mut sid_text) == 0 { return Err(fail("ConvertSidToStringSid")); }
        let n = (0..).take_while(|&i| *sid_text.add(i) != 0).count();
        let sid = std::ffi::OsString::from_wide(std::slice::from_raw_parts(sid_text, n)).to_string_lossy().into_owned();
        LocalFree(sid_text as _);
        let sddl: Vec<u16> = format!("D:P(A;OICI;FA;;;{sid})(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)").encode_utf16().chain(Some(0)).collect();
        let mut new_sd: PSECURITY_DESCRIPTOR = null_mut();
        if ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl.as_ptr(), SDDL_REVISION_1, &mut new_sd, null_mut()) == 0 { return Err(fail("ConvertStringSecurityDescriptor")); }
        let (mut present, mut defaulted) = (0, 0);
        let mut dacl: *mut ACL = null_mut();
        let got = GetSecurityDescriptorDacl(new_sd, &mut present, &mut dacl, &mut defaulted);
        let r = if got != 0 && present != 0 {
            SetNamedSecurityInfoW(path.as_ptr(), SE_FILE_OBJECT, DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION, null_mut(), null_mut(), dacl, null_mut())
        } else { u32::MAX };
        LocalFree(new_sd as _);
        if r != ERROR_SUCCESS { return Err(format!("{}: cannot make it private ({})", dir.display(), std::io::Error::from_raw_os_error(r as i32))); }
        Ok(())
    }
}

#[cfg(unix)]
pub fn private_dir(dir: &std::path::Path, set: bool) -> Result<(), String> {
    use std::os::unix::fs::{MetadataExt, PermissionsExt};
    // This user's id: the owner of a file just made here.
    let probe = dir.join(format!(".owner-{}", std::process::id()));
    std::fs::write(&probe, b"").map_err(|e| format!("cannot write in {}: {e}", dir.display()))?;
    let me = std::fs::metadata(&probe).map(|m| m.uid());
    let _ = std::fs::remove_file(&probe);
    let owner = std::fs::metadata(dir).map_err(|e| format!("{}: {e}", dir.display()))?.uid();
    if me.map_err(|e| e.to_string())? != owner { return Err(format!("{} belongs to another user", dir.display())); }
    if set { std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700)).map_err(|e| format!("{}: {e}", dir.display()))?; }
    Ok(())
}
