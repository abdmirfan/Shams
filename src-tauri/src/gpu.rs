//! Graphics adapters and their video memory (Windows: DXGI). WebGL cannot
//! tell how much video memory a card has; the page compares this with what a
//! model needs on the GPU and warns before the driver resets the context.

#[derive(serde::Serialize)]
pub struct Adapter {
    name: String,
    /// Dedicated video memory, bytes (0 on integrated chips, which use shared memory).
    dedicated: u64,
    /// System memory the adapter may use, bytes.
    shared: u64,
}

/// The hardware adapters (software renderers left out). Empty off Windows.
/// `async`: run on a worker thread, not the main (UI) thread. The first call
/// loads dxgi.dll and the user-mode drivers, which can take over 100 ms on
/// hybrid laptops (review NS3); DXGI factories need no COM set-up, so any
/// thread will do.
#[tauri::command(async)]
pub fn gpu_adapters() -> Vec<Adapter> {
    adapters()
}

#[cfg(windows)]
fn adapters() -> Vec<Adapter> {
    use windows::Win32::Graphics::Dxgi::{CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE};
    let mut out = Vec::new();
    // SAFETY: plain DXGI enumeration; every interface is released when dropped.
    unsafe {
        let Ok(factory) = CreateDXGIFactory1::<IDXGIFactory1>() else { return out };
        let mut i = 0;
        while let Ok(a) = factory.EnumAdapters1(i) {
            i += 1;
            let Ok(d) = a.GetDesc1() else { continue };
            if d.Flags & (DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32) != 0 {
                continue;
            }
            let len = d.Description.iter().position(|&c| c == 0).unwrap_or(d.Description.len());
            out.push(Adapter { name: String::from_utf16_lossy(&d.Description[..len]), dedicated: d.DedicatedVideoMemory as u64, shared: d.SharedSystemMemory as u64 });
        }
    }
    out
}

#[cfg(not(windows))]
fn adapters() -> Vec<Adapter> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    /// Review NS3: a plain `#[tauri::command] fn` runs on the main thread; this one must not.
    #[test]
    fn gpu_adapters_runs_off_the_main_thread() {
        let src = include_str!("gpu.rs");
        let at = src.find("pub fn gpu_adapters").unwrap();
        assert!(src[..at].trim_end().ends_with("#[tauri::command(async)]"));
        // Off Windows there is nothing to enumerate; the call still answers.
        #[cfg(not(windows))]
        assert!(super::gpu_adapters().is_empty());
    }
}
