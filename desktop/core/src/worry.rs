//! When something typed outside chat sounds like a worry, the server tells the grown-up and answers
//! 422 with code "told-grown-up" instead of doing it. Every app shows that as Pip's kind words and
//! the helplines, not as a red error (packages/core/src/worry.ts).

use serde_json::Value;

#[derive(Clone, Debug, PartialEq, Default)]
pub struct ToldGrownUp {
    pub message: String,
    /// fyi, today or now
    pub level: String,
    pub child_notice: String,
    pub helplines: Vec<(String, String)>,
    pub open_chat: bool,
}

/// The told-grown-up answer in a failed response, or None if it isn't one.
pub fn parse_told_grown_up(status: u16, body: &Value) -> Option<ToldGrownUp> {
    if status != 422 || body.get("code").and_then(Value::as_str) != Some("told-grown-up") {
        return None;
    }
    let text = |k: &str| body.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let level = match body.get("level").and_then(Value::as_str) {
        Some(l @ ("now" | "today")) => l.to_string(),
        _ => "fyi".to_string(),
    };
    let helplines = body
        .get("helplines")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|h| Some((h.get("name")?.as_str()?.to_string(), h.get("number")?.as_str()?.to_string())))
                .collect()
        })
        .unwrap_or_default();
    let message = Some(text("message")).filter(|m| !m.is_empty()).unwrap_or_else(|| text("error"));
    Some(ToldGrownUp {
        message,
        level,
        child_notice: text("childNotice"),
        helplines,
        open_chat: body.get("openChat") != Some(&Value::Bool(false)),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_the_told_grown_up_answer() {
        let b = json!({"code":"told-grown-up","error":"I've let them know.","level":"now","helplines":[{"name":"Childline","number":"0800 1111"},{"bad":1}]});
        let t = parse_told_grown_up(422, &b).unwrap();
        assert_eq!(t.message, "I've let them know.");
        assert_eq!(t.level, "now");
        assert_eq!(t.helplines, vec![("Childline".into(), "0800 1111".into())]);
        assert!(t.open_chat);
        assert!(parse_told_grown_up(400, &b).is_none());
        assert!(parse_told_grown_up(422, &json!({"code":"other"})).is_none());
    }
}
