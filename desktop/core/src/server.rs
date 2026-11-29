//! The server address the app is pointed at (packages/core/src/server.ts): https anywhere, plain
//! http only on this computer or the home network (a home server without a certificate), never
//! http across the internet. Then a check that the address really is a Kith server.

use crate::http::agent;
use crate::types::SignInInfo;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::time::Duration;

/// Whether a host is this computer or the home network (where plain http is allowed).
///
/// IP addresses are parsed as IPs, so look-alikes such as `10.example.com` don't count.
pub fn is_home_host(host: &str) -> bool {
    let h = host.trim_start_matches('[').trim_end_matches(']').to_ascii_lowercase();
    if h == "localhost" || h.ends_with(".localhost") || h.ends_with(".local") {
        return true;
    }
    if let Ok(ip) = h.parse::<IpAddr>() {
        return match ip {
            IpAddr::V4(v4) => home_v4(v4),
            IpAddr::V6(v6) => home_v6(v6),
        };
    }
    // A bare name on the home network, e.g. "kith" (no dots, so it can't be an internet host).
    !h.is_empty() && !h.contains('.') && !h.contains(':')
}

fn home_v4(ip: Ipv4Addr) -> bool {
    ip.is_loopback() || ip.is_private() || ip.is_link_local()
}

fn home_v6(ip: Ipv6Addr) -> bool {
    if ip.is_loopback() {
        return true;
    }
    if let Some(v4) = ip.to_ipv4_mapped() {
        return home_v4(v4);
    }
    let first = ip.segments()[0];
    (first & 0xfe00) == 0xfc00 /* unique local fc00::/7 */ || (first & 0xffc0) == 0xfe80 /* link-local */
}

/// Tidies what someone typed into an origin ("ai.example.com" → "https://ai.example.com").
pub fn normalize_server(input: &str) -> Result<String, &'static str> {
    let raw = input.trim();
    if raw.is_empty() {
        return Err("Type your Kith server’s address.");
    }
    let with_scheme = if raw.contains("://") { raw.to_string() } else { format!("https://{raw}") };
    let (scheme, rest) = with_scheme.split_once("://").ok_or("That doesn’t look like an address.")?;
    let scheme = scheme.to_ascii_lowercase();
    if scheme != "https" && scheme != "http" {
        return Err("The address should start with https://.");
    }
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.contains('@') {
        return Err("Leave the name and password out of the address.");
    }
    let (host, port) = split_host_port(authority).ok_or("That doesn’t look like an address.")?;
    let host = host.to_ascii_lowercase();
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    let valid_name = !bare.is_empty()
        && !bare.starts_with('.')
        && !bare.ends_with('.')
        && !bare.contains("..")
        && bare.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || (host.starts_with('[') && c == ':'));
    if !valid_name {
        return Err("That doesn’t look like an address.");
    }
    if host.starts_with('[') && bare.parse::<Ipv6Addr>().is_err() {
        return Err("That doesn’t look like an address.");
    }
    if scheme == "http" && !is_home_host(&host) {
        return Err("Use https:// for a server outside your home network.");
    }
    let port = match port {
        Some(p) if !((scheme == "https" && p == 443) || (scheme == "http" && p == 80)) => format!(":{p}"),
        _ => String::new(),
    };
    Ok(format!("{scheme}://{host}{port}"))
}

fn split_host_port(a: &str) -> Option<(&str, Option<u16>)> {
    if a.starts_with('[') {
        let end = a.find(']')?;
        let (h, rest) = a.split_at(end + 1);
        return match rest.strip_prefix(':') {
            Some(p) => Some((h, Some(p.parse().ok()?))),
            None if rest.is_empty() => Some((h, None)),
            None => None,
        };
    }
    match a.split_once(':') {
        Some((h, p)) => Some((h, Some(p.parse().ok()?))),
        None => Some((a, None)),
    }
}

/// Asks the server how it signs people in, which also shows it really is a Kith server.
pub fn check_server(url: &str) -> Result<SignInInfo, String> {
    let a = agent();
    let mut r = a
        .get(&format!("{url}/api/public/signin"))
        .config()
        .timeout_global(Some(Duration::from_secs(10)))
        .build()
        .call()
        .map_err(|_| "Can’t reach that address. Check it, and that you’re on the internet.".to_string())?;
    let not_kith = || "That address answers, but it isn’t a Kith server.".to_string();
    if r.status().as_u16() != 200 {
        return Err(not_kith());
    }
    let body = r.body_mut().with_config().limit(64 * 1024).read_to_string().map_err(|_| not_kith())?;
    serde_json::from_str::<SignInInfo>(&body).map_err(|_| not_kith())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{Canned, TestServer};

    #[test]
    fn https_anywhere_http_only_at_home() {
        assert_eq!(normalize_server("ai.example.com").unwrap(), "https://ai.example.com");
        assert_eq!(normalize_server(" https://AI.example.com:443/chat ").unwrap(), "https://ai.example.com");
        assert_eq!(normalize_server("http://localhost:8787").unwrap(), "http://localhost:8787");
        assert_eq!(normalize_server("http://192.168.1.20").unwrap(), "http://192.168.1.20");
        assert_eq!(normalize_server("http://kith.local:80").unwrap(), "http://kith.local");
        assert_eq!(normalize_server("http://kith:8787").unwrap(), "http://kith:8787");
        assert_eq!(normalize_server("http://[::1]:8787").unwrap(), "http://[::1]:8787");
        assert_eq!(normalize_server("http://[fd00::5]").unwrap(), "http://[fd00::5]");
        assert!(normalize_server("http://ai.example.com").is_err());
        assert!(normalize_server("http://10.example.com").is_err());
        assert!(normalize_server("http://8.8.8.8").is_err());
        assert!(normalize_server("http://172.32.0.1").is_err());
        assert!(normalize_server("ftp://x.com").is_err());
        assert!(normalize_server("https://me:pw@x.com").is_err());
        assert!(normalize_server("https://x..com").is_err());
        assert!(normalize_server("https://x.com:99999").is_err());
        assert!(normalize_server("https://ex ample.com").is_err());
        assert!(normalize_server("").is_err());
    }

    #[test]
    fn home_hosts() {
        for h in ["localhost", "a.localhost", "127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.0.9", "169.254.1.1", "[::1]", "fe80::1", "fc00::1"] {
            assert!(is_home_host(h), "{h}");
        }
        for h in ["example.com", "8.8.8.8", "2001:db8::1", "172.15.0.1"] {
            assert!(!is_home_host(h), "{h}");
        }
    }

    #[test]
    fn checks_it_is_a_kith_server() {
        let s = TestServer::start(vec![Canned::json(200, r#"{"oidc":false,"label":"","dev":true}"#), Canned::json(200, r#"{"hello":1}"#), Canned::status(404)]);
        assert!(check_server(&s.url()).unwrap().dev);
        assert!(check_server(&s.url()).unwrap_err().contains("isn’t a Kith server"));
        assert!(check_server(&s.url()).is_err());
    }
}
