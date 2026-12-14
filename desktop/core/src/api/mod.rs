//! The server's routes, one file per feature area, so each area can be built without touching the
//! others. Every function takes the shared `Client` (http.rs: bearer auth, X-Kith, timeouts, GET
//! retries, friendly errors) and returns typed shapes.
//!
//! `ROUTES` in each file lists the routes the web client uses for that area (from client/src), so
//! nothing is forgotten when an area is built: a route listed there but without a function yet is
//! still to do (docs/desktop.md › Parity checklist).

pub mod art;
pub mod browser;
pub mod chat;
pub mod create;
pub mod desk;
pub mod google;
pub mod help;
pub mod home;
pub mod languages;
pub mod mac;
pub mod oc;
pub mod parent;
pub mod profile;
pub mod remarks;
pub mod settings;
pub mod stories;
pub mod study;
pub mod voice;

/// Percent-encodes a value for a query string or a path part.
pub fn enc(s: &str) -> String {
    url::form_urlencoded::byte_serialize(s.as_bytes()).collect()
}

/// Every route the web client uses, by area (for the parity checklist and tests).
pub fn all_routes() -> Vec<(&'static str, &'static [&'static str])> {
    vec![
        ("home", home::ROUTES),
        ("chat", chat::ROUTES),
        ("voice", voice::ROUTES),
        ("desk", desk::ROUTES),
        ("study", study::ROUTES),
        ("languages", languages::ROUTES),
        ("stories", stories::ROUTES),
        ("create", create::ROUTES),
        ("art", art::ROUTES),
        ("oc", oc::ROUTES),
        ("profile", profile::ROUTES),
        ("remarks", remarks::ROUTES),
        ("settings", settings::ROUTES),
        ("help", help::ROUTES),
        ("google", google::ROUTES),
        ("mac", mac::ROUTES),
        ("parent", parent::ROUTES),
    ]
}

#[cfg(test)]
mod tests {
    #[test]
    fn every_route_is_listed_once() {
        let mut seen = std::collections::HashSet::new();
        for (_, routes) in super::all_routes() {
            for r in routes {
                assert!(r.starts_with("GET /api/") || r.starts_with("POST /api/") || r.starts_with("PATCH /api/") || r.starts_with("PUT /api/") || r.starts_with("DELETE /api/"), "{r}");
                assert!(seen.insert(*r), "listed twice: {r}");
            }
        }
        assert!(seen.len() > 120);
    }
}
