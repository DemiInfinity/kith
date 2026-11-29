//! Little comments while she creates (server/src/routes-pip.ts, docs/remarks.md): asking whether
//! the companion has something to say about a batch of events. The hub is kith-core remarks.rs.

use crate::http::{Body, Client, Result};
use crate::remarks::{Remark, RemarkBatch};

pub const ROUTES: &[&str] = &["POST /api/pip/remark", "GET /api/pip/remark/status"];

/// POST /api/pip/remark: usually 204 (nothing to say), else the remark.
pub fn ask(c: &Client, b: &RemarkBatch) -> Result<Option<Remark>> {
    let body = serde_json::to_value(b).unwrap_or_default();
    let r = c.send("POST", "/api/pip/remark", Body::Json(body))?;
    if r.status == 204 || r.bytes.is_empty() {
        return Ok(None);
    }
    Ok(serde_json::from_slice::<Remark>(&r.bytes).ok().filter(|r| !r.text.is_empty()))
}

/// GET /api/pip/remark/status (child or parent).
#[derive(Clone, Debug, Default, PartialEq, serde::Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct RemarkStatus {
    pub level: String,
    pub today: i64,
    pub per_day: i64,
    pub gap_minutes: Option<f64>,
}

pub fn status(c: &Client) -> Result<RemarkStatus> {
    c.get("/api/pip/remark/status")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::http::Token;
    use crate::types::AppHint;
    use crate::remarks::RemarkEvent;
    use crate::testing::{Canned, TestServer};

    #[test]
    fn nothing_to_say_is_none_and_a_remark_comes_back() {
        let srv = TestServer::start(vec![Canned::status(204), Canned::json(200, r#"{"id":"k3Jd9sA0pQ1x","text":"Ooh, a new tail.","mood":"happy","gesture":null}"#)]);
        let c = Client::new(&srv.url(), AppHint::Child, Token::default());
        let b = RemarkBatch { screen: "oc".into(), events: vec![RemarkEvent { kind: "oc.look".into(), part: Some("tail".into()), character_id: Some(12), ..Default::default() }] };
        assert_eq!(ask(&c, &b).unwrap(), None);
        assert_eq!(ask(&c, &b).unwrap().unwrap().text, "Ooh, a new tail.");
        let r = srv.requests();
        assert!(r[0].starts_with("POST /api/pip/remark "));
        assert!(r[0].contains(r#"{"events":[{"characterId":12,"kind":"oc.look","part":"tail"}],"screen":"oc"}"#) || r[0].contains(r#""screen":"oc""#));
        assert!(r[0].to_lowercase().contains("x-kith: 1"));
    }
}
