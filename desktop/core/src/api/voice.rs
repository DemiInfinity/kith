//! Voice: calls with Pip (speech to text, the home voice). The Mac voice (Kokoro) is app-side.

pub const ROUTES: &[&str] = &["POST /api/voice/stt", "POST /api/voice/tts"];
