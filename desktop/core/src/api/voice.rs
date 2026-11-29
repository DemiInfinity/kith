//! Voice: calls with Pip (speech to text, the home voice, a call's turn). The Mac voice (Kokoro) is
//! app-side (app/src/services/kokoro.rs).

use crate::http::{Body, Client, Result};
use crate::types::Turn;
use serde::Deserialize;
use serde_json::{json, Value};

pub const ROUTES: &[&str] = &["POST /api/voice/stt", "POST /api/voice/tts"];

/// Her turn (16 kHz, 16-bit mono PCM) → its words, from the family's own speech to text. The
/// audio is only in memory, and only for this request.
pub fn stt(c: &Client, pcm: &[u8]) -> Result<String> {
    #[derive(Deserialize)]
    struct R {
        #[serde(default)]
        text: String,
    }
    Ok(c.post_raw::<R>("/api/voice/stt", pcm, "application/octet-stream")?.text)
}

/// Pip's reply, spoken by the home voice, as a WAV. Only the companion's own messages can be spoken.
pub fn tts(c: &Client, message_id: i64) -> Result<Vec<u8>> {
    Ok(c.send("POST", "/api/voice/tts", Body::Json(json!({ "messageId": message_id })))?.bytes)
}

/// A voice's sample line (the voice picker), as a WAV.
pub fn tts_preview(c: &Client, voice: &str) -> Result<Vec<u8>> {
    Ok(c.send("POST", "/api/voice/tts", Body::Json(json!({ "preview": voice })))?.bytes)
}

/// The chat body for a call's turn: mode "talk", whether Grown-up? was opened in this call (then
/// Pip won't hang up), and music only while it plays (that turn's prompt only).
pub fn turn_body(text: &str, help_opened: bool, music: Option<Value>) -> Value {
    let mut b = json!({ "text": text, "mode": "talk", "call": { "helpOpened": help_opened } });
    if let Some(m) = music {
        b["music"] = m;
    }
    b
}

/// A call's turn (POST /api/chat): saved on the server like any chat turn.
pub fn turn(c: &Client, text: &str, help_opened: bool, music: Option<Value>) -> Result<Turn> {
    c.post("/api/chat", turn_body(text, help_opened, music))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{Canned, TestServer};
    use crate::types::AppHint;
    use crate::Token;

    fn client(s: &TestServer) -> Client {
        let t = Token::default();
        t.set(Some("tok".into()));
        Client::new(&s.url(), AppHint::Child, t)
    }

    #[test]
    fn a_calls_turn_says_its_a_call() {
        assert_eq!(turn_body("hi", false, None), json!({ "text": "hi", "mode": "talk", "call": { "helpOpened": false } }));
        assert_eq!(turn_body("hi", true, Some(json!({ "playing": true })))["music"], json!({ "playing": true }));
    }

    #[test]
    fn speech_to_text_and_the_home_voice() {
        let s = TestServer::start(vec![Canned::json(200, r#"{"text":"hello pip"}"#)]);
        assert_eq!(stt(&client(&s), &[0, 0, 1, 0]).unwrap(), "hello pip");
        let s = TestServer::start(vec![Canned::json(503, r#"{"error":"Voice service unreachable"}"#)]);
        assert_eq!(tts(&client(&s), 3).unwrap_err().message, "Voice service unreachable");
        let reqs = s.requests();
        assert!(reqs[0].contains("POST /api/voice/tts"), "{reqs:?}");
    }
}
