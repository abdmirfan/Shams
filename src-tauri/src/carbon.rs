//! ÖKOBAUDAT access for the carbon panel (src/architect/carbon). The webview cannot call the
//! ÖKOBAUDAT API itself (no CORS headers, and the CSP allows no outside hosts), so the app fetches
//! for it. The page never sends a URL: it names a search or a dataset, and this file builds the URL
//! on the one host and path it allows. The answer is the JSON text, at most 16 MiB.
//!
//! TLS is the operating system's (Windows: SChannel and its certificate store).

use serde::{Deserialize, Serialize};
use std::time::Duration;

const BASE: &str = "https://www.oekobaudat.de/OEKOBAU.DAT/resource/processes";
const MAX_BODY: u64 = 16 << 20;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CarbonRequest {
    /// processes?search=true&name=..&format=JSON&pageSize=..&startIndex=..
    #[serde(rename_all = "camelCase")]
    Search { name: String, page_size: u32, start_index: u32 },
    /// processes/<uuid>?format=JSON&view=extended[&version=..]
    Dataset { uuid: String, version: Option<String> },
}

#[derive(Serialize)]
pub struct CarbonResponse {
    status: u16,
    body: String,
}

fn is_uuid(s: &str) -> bool {
    s.len() == 36
        && s.chars().enumerate().all(|(i, c)| if matches!(i, 8 | 13 | 18 | 23) { c == '-' } else { c.is_ascii_hexdigit() })
}

fn is_version(s: &str) -> bool {
    !s.is_empty() && s.len() <= 16 && s.chars().all(|c| c.is_ascii_digit() || c == '.')
}

/// Percent-encodes a query value (RFC 3986 unreserved characters stay).
fn enc(s: &str) -> String {
    let mut o = String::with_capacity(s.len() * 3);
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') { o.push(b as char) } else { o.push_str(&format!("%{b:02X}")) }
    }
    o
}

/// The URL for a request, or why it is refused.
pub fn url_for(req: &CarbonRequest) -> Result<String, String> {
    match req {
        CarbonRequest::Search { name, page_size, start_index } => {
            let name = name.trim();
            if name.is_empty() || name.chars().count() > 100 || name.chars().any(|c| c.is_control()) { return Err("search term must be 1-100 characters".into()); }
            if *page_size == 0 || *page_size > 100 { return Err("page size must be 1-100".into()); }
            if *start_index > 1_000_000 { return Err("start index too large".into()); }
            Ok(format!("{BASE}?search=true&name={}&format=JSON&pageSize={page_size}&startIndex={start_index}", enc(name)))
        }
        CarbonRequest::Dataset { uuid, version } => {
            if !is_uuid(uuid) { return Err("not a dataset UUID".into()); }
            let v = match version {
                Some(v) if !is_version(v) => return Err("not a dataset version".into()),
                Some(v) => format!("&version={v}"),
                None => String::new(),
            };
            Ok(format!("{BASE}/{uuid}?format=JSON&view=extended{v}"))
        }
    }
}

fn fetch(url: &str) -> Result<CarbonResponse, String> {
    use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .tls_config(TlsConfig::builder().provider(TlsProvider::NativeTls).root_certs(RootCerts::PlatformVerifier).build())
        .timeout_global(Some(Duration::from_secs(60)))
        .http_status_as_error(false)
        .max_redirects(0)
        .user_agent(concat!("Noor/", env!("CARGO_PKG_VERSION")))
        .build()
        .into();
    let mut r = agent.get(url).header("Accept", "application/json").call().map_err(|e| format!("ÖKOBAUDAT could not be reached: {e}"))?;
    let status = r.status().as_u16();
    let body = r.body_mut().with_config().limit(MAX_BODY).read_to_string().map_err(|e| format!("ÖKOBAUDAT answer could not be read: {e}"))?;
    Ok(CarbonResponse { status, body })
}

#[tauri::command]
pub async fn carbon_fetch(req: CarbonRequest) -> Result<CarbonResponse, String> {
    let url = url_for(&req)?;
    tauri::async_runtime::spawn_blocking(move || fetch(&url)).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn builds_only_allowed_urls() {
        let s = url_for(&CarbonRequest::Search { name: "Beton C25/30 & Stahl".into(), page_size: 5, start_index: 0 }).unwrap();
        assert_eq!(s, "https://www.oekobaudat.de/OEKOBAU.DAT/resource/processes?search=true&name=Beton%20C25%2F30%20%26%20Stahl&format=JSON&pageSize=5&startIndex=0");
        let d = url_for(&CarbonRequest::Dataset { uuid: "0e6e1e4b-3b6a-4c4c-9a8e-1f2e3d4c5b6a".into(), version: Some("20.24.070".into()) }).unwrap();
        assert!(d.ends_with("/processes/0e6e1e4b-3b6a-4c4c-9a8e-1f2e3d4c5b6a?format=JSON&view=extended&version=20.24.070"));
        assert!(url_for(&CarbonRequest::Dataset { uuid: "../../x".into(), version: None }).is_err());
        assert!(url_for(&CarbonRequest::Dataset { uuid: "0e6e1e4b-3b6a-4c4c-9a8e-1f2e3d4c5b6a".into(), version: Some("1&x=y".into()) }).is_err());
        assert!(url_for(&CarbonRequest::Search { name: "".into(), page_size: 5, start_index: 0 }).is_err());
        assert!(url_for(&CarbonRequest::Search { name: "a".into(), page_size: 1000, start_index: 0 }).is_err());
    }
}
