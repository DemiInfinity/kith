//! A call's small decisions, kept apart from the screen so they're tested: the words under Pip,
//! the mic button's label, which face Pip makes, where the mini call snaps, and how Pip's reply is
//! cut up for the Mac voice. Ported from client/src/lib/call.ts and macVoice.ts.

use crate::types::Mood;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Phase {
    #[default]
    Idle,
    Listening,
    /// Her turn is at the speech-to-text.
    Hearing,
    Thinking,
    Speaking,
    /// Pip said goodbye and hung up.
    Ended,
}

impl Phase {
    pub fn as_str(self) -> &'static str {
        match self {
            Phase::Idle => "idle",
            Phase::Listening => "listening",
            Phase::Hearing => "hearing",
            Phase::Thinking => "thinking",
            Phase::Speaking => "speaking",
            Phase::Ended => "ended",
        }
    }
}

/// How she talks in a call: Kith notices when she starts and stops (`HandsFree`), or she taps the mic.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Mode {
    HandsFree,
    /// Tap to talk until she picks hands-free.
    #[default]
    Tap,
}

impl Mode {
    pub fn as_str(self) -> &'static str {
        match self {
            Mode::HandsFree => "handsfree",
            Mode::Tap => "tap",
        }
    }
    /// Her saved choice (anything else is tap to talk).
    pub fn from_saved(s: &str) -> Mode {
        if s == "handsfree" { Mode::HandsFree } else { Mode::Tap }
    }
}

/// Hands-free's ear: `Start` needs a tap first, `Ready` learns the room, `Open` is waiting for her.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Ear {
    #[default]
    Off,
    Start,
    Ready,
    Open,
}

/// The words under Pip in a call (and in the mini call), announced as they change.
pub fn status(phase: Phase, mode: Mode, muted: bool, ear: Ear, name: &str) -> String {
    match phase {
        Phase::Ended => format!("{name} hung up"),
        Phase::Speaking if mode == Mode::HandsFree => format!("{name} is talking… tap the mic to cut in"),
        Phase::Speaking => format!("{name} is talking…"),
        Phase::Thinking => format!("{name} is thinking…"),
        Phase::Hearing => "Got it…".into(),
        Phase::Listening => "Listening…".into(),
        Phase::Idle if muted => "You’re muted".into(),
        Phase::Idle if mode == Mode::Tap => "Tap the mic to talk".into(),
        Phase::Idle if ear == Ear::Ready => "Getting ready to listen…".into(),
        Phase::Idle if ear == Ear::Open => "Go ahead, I’m listening".into(),
        Phase::Idle => "Tap the mic to start".into(),
    }
}

/// The big mic button's label (Talk.tsx micLabel).
pub fn mic_label(phase: Phase, mode: Mode, ear: Ear) -> &'static str {
    let hands = mode == Mode::HandsFree;
    match phase {
        Phase::Listening if hands => "Send now",
        Phase::Listening => "Stop and send",
        Phase::Speaking => "Cut in and talk",
        _ if hands && matches!(ear, Ear::Open | Ear::Ready) => "Talk now",
        _ if hands => "Start listening",
        _ => "Talk",
    }
}

/// The mic can't be tapped while her turn is on its way, or after Pip hung up.
pub fn mic_disabled(phase: Phase) -> bool {
    matches!(phase, Phase::Hearing | Phase::Thinking | Phase::Ended)
}

/// The 2D face's mood in a call: thinking while it waits, its own mood otherwise.
pub fn face_mood(phase: Phase, mood: Mood) -> &'static str {
    match phase {
        Phase::Hearing | Phase::Thinking => "thinking",
        _ => mood.as_str(),
    }
}

/// The call's clock, "m:ss".
pub fn clock(secs: u64) -> String {
    format!("{}:{:02}", secs / 60, secs % 60)
}

/// The voice bars (Talk.tsx Wave): seven heights, from Pip's mouth while it talks or her level while she does.
pub fn wave(phase: Phase, mouth: f32, level: f32) -> [f32; 7] {
    let v = match phase {
        Phase::Speaking => mouth,
        Phase::Listening => (level * 8.0).min(1.0),
        _ => 0.0,
    };
    std::array::from_fn(|i| 10.0 + (v * (16 + ((i * 7) % 18)) as f32).round())
}

/// The mini call's corners.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Corner {
    Tl,
    #[default]
    Tr,
    Bl,
    Br,
}

impl Corner {
    pub fn as_str(self) -> &'static str {
        match self {
            Corner::Tl => "tl",
            Corner::Tr => "tr",
            Corner::Bl => "bl",
            Corner::Br => "br",
        }
    }
    pub fn from_saved(s: &str) -> Corner {
        match s {
            "tl" => Corner::Tl,
            "bl" => Corner::Bl,
            "br" => Corner::Br,
            _ => Corner::Tr,
        }
    }
}

/// Where the mini call snaps when she lets go of it: the corner nearest its middle.
pub fn nearest_corner(cx: f32, cy: f32, width: f32, height: f32) -> Corner {
    match (cy < height / 2.0, cx < width / 2.0) {
        (true, true) => Corner::Tl,
        (true, false) => Corner::Tr,
        (false, true) => Corner::Bl,
        (false, false) => Corner::Br,
    }
}

/// The hang-up and error words (callSession.ts).
pub const MIC_NOT_ALLOWED: &str = "I can’t hear you: the microphone isn’t allowed. You can type instead.";
pub const NO_VOICE: &str = "My voice isn’t working right now, so I’ve written it instead.";
pub const VOICES_NOT_SET_UP: &str = "Voices aren’t set up at home yet. You can type instead.";

/// "I didn't catch that." with the hint for how she talks.
pub fn didnt_catch(mode: Mode) -> String {
    let hint = if mode == Mode::Tap { " Tap the mic and try again?" } else { " Say it again?" };
    format!("I didn’t catch that.{hint}")
}

/// A failed turn's words: the voice service missing at home gets its own kind words.
pub fn turn_error(message: &str) -> String {
    if message.contains("Voice service") { VOICES_NOT_SET_UP.into() } else { message.to_string() }
}

/// How long the written-instead reply "talks" for (callSession.ts startFakeMouth).
pub fn fake_talk_ms(reply: &str) -> u64 {
    (600 + reply.chars().count() as u64 * 45).min(6000)
}

/// The written-instead mouth, a step every 140 ms.
pub const FAKE_MOUTH: [f32; 6] = [0.2, 0.7, 0.45, 0.0, 0.9, 0.35];

// ── Pip's voice on this Mac (macVoice.ts) ──

/// The six British voices she can pick (Kokoro), Emma first.
pub const MAC_VOICES: &[(&str, &str)] =
    &[("bf_emma", "Emma"), ("bf_isabella", "Isabella"), ("bf_lily", "Lily"), ("bf_alice", "Alice"), ("bm_fable", "Fable"), ("bm_george", "George")];
pub const DEFAULT_MAC_VOICE: &str = "bf_emma";

/// Her saved voice, if it's one of the six; Emma otherwise.
pub fn mac_voice(saved: &str) -> &'static str {
    MAC_VOICES.iter().find(|v| v.0 == saved).map_or(DEFAULT_MAC_VOICE, |v| v.0)
}

/// Where the Mac voice is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum VoicePhase {
    /// Not fetched yet (nothing happens until it's wanted).
    Absent,
    Downloading,
    Loading,
    Ready,
    /// This Mac can't keep up: the home voice it is.
    Slow,
    /// The fetch or the model failed; asking again tries again.
    Failed,
    /// An Intel Mac, or Kith Parent.
    #[default]
    Unsupported,
}

#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub struct VoiceStatus {
    pub phase: VoicePhase,
    /// 0 to 1, while downloading.
    pub progress: f32,
    /// Seconds taken per second of speech, once measured.
    pub rtf: Option<f32>,
}

impl VoiceStatus {
    /// The Mac voice is here or on its way (not on an Intel Mac, and not when this Mac can't keep up).
    pub fn offered(&self) -> bool {
        !matches!(self.phase, VoicePhase::Unsupported | VoicePhase::Slow)
    }
}

/// What the call and the voice picker say while it's coming. Empty when there's nothing to say.
pub fn voice_progress_text(s: &VoiceStatus, name: &str) -> String {
    match s.phase {
        VoicePhase::Downloading => format!("Getting {name}’s new voice ready… {}%", (s.progress * 100.0).floor() as i32),
        VoicePhase::Loading => format!("Getting {name}’s new voice ready…"),
        _ => String::new(),
    }
}

/// The line under the call (Talk.tsx footnote).
pub fn footnote(s: &VoiceStatus, name: &str) -> String {
    let coming = voice_progress_text(s, name);
    let lead = if coming.is_empty() { String::new() } else { format!("{coming} ") };
    let made = if s.phase == VoicePhase::Ready { format!("{name}’s voice is made on this Mac. ") } else { "Voices run at home. ".into() };
    format!("{lead}{made}Recordings aren’t kept.")
}

/// Slower than this (seconds to make a second of speech), and she'd hear gaps: use the home voice.
pub const TOO_SLOW: f32 = 0.9;

/// The running average after one more sentence, and whether it's now too slow to use. A single
/// slow sentence (the Mac busy for a moment) doesn't switch it off; a steady run of them does.
pub fn after_sentence(avg: Option<f32>, timed: u32, rtf: f32) -> (f32, bool) {
    let next = match avg {
        Some(a) => a * 0.7 + rtf * 0.3,
        None => rtf,
    };
    (next, timed >= 3 && next > TOO_SLOW)
}

fn pictographic(c: char) -> bool {
    let u = c as u32;
    matches!(u,
        0x00A9 | 0x00AE | 0x203C | 0x2049 | 0x2122 | 0x2139 | 0x2194..=0x2199 | 0x21A9..=0x21AA
        | 0x231A..=0x231B | 0x2328 | 0x23CF | 0x23E9..=0x23F3 | 0x23F8..=0x23FA | 0x24C2
        | 0x25AA..=0x25AB | 0x25B6 | 0x25C0 | 0x25FB..=0x25FE | 0x2600..=0x27BF | 0x2934..=0x2935
        | 0x2B05..=0x2B07 | 0x2B1B..=0x2B1C | 0x2B50 | 0x2B55 | 0x3030 | 0x303D | 0x3297 | 0x3299
        | 0x1F000..=0x1FAFF)
        || u == 0x200D
        || u == 0xFE0F
}

/// Text for speaking: no emoji or markdown (the same as the home voice's speakable()).
pub fn speakable(text: &str) -> String {
    let s: String = text.chars().filter(|c| !pictographic(*c)).filter(|c| !"*_#`>~".contains(*c)).collect();
    // [label](link) → label
    let chars: Vec<char> = s.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '['
            && let Some(close) = chars[i + 1..].iter().position(|c| *c == ']').map(|p| p + i + 1)
            && close > i + 1
            && chars.get(close + 1) == Some(&'(')
            && let Some(end) = chars[close + 2..].iter().position(|c| *c == ')').map(|p| p + close + 2)
            && end > close + 2
        {
            out.extend(&chars[i + 1..close]);
            i = end + 1;
            continue;
        }
        out.push(chars[i]);
        i += 1;
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Pip's reply, in the pieces it's spoken in: sentences, with very short ones joined to the next
/// (fewer little pauses), and long ones split where there's a natural pause. The first piece is
/// kept short so the first words come quickly.
pub fn speech_chunks(text: &str, max: usize) -> Vec<String> {
    let clean: String = speakable(text).chars().take(1500).collect();
    if clean.is_empty() {
        return vec![];
    }
    // A sentence ends at . ! ? or … (and any closing quotes) followed by a space or the end, so "3.5" stays whole.
    let chars: Vec<char> = clean.chars().collect();
    let mut sentences = Vec::new();
    let (mut from, mut i) = (0, 0);
    while i < chars.len() {
        if ".!?…".contains(chars[i]) {
            let mut j = i;
            while j < chars.len() && ".!?…".contains(chars[j]) {
                j += 1;
            }
            while j < chars.len() && "\"”’)]".contains(chars[j]) {
                j += 1;
            }
            if j == chars.len() || chars[j].is_whitespace() {
                sentences.push(chars[from..j].iter().collect::<String>().trim().to_string());
                from = j;
                i = j;
                continue;
            }
            i = j;
            continue;
        }
        i += 1;
    }
    if from < chars.len() {
        sentences.push(chars[from..].iter().collect::<String>().trim().to_string());
    }
    sentences.retain(|s| !s.is_empty());
    let mut pieces: Vec<String> = Vec::new();
    for s in sentences {
        let mut rest: Vec<char> = s.chars().collect();
        while rest.len() > max {
            let head: String = rest[..max].iter().collect();
            let last = |pat: &str| head.rfind(pat).map(|b| head[..b].chars().count());
            let at = [", ", "; ", ": ", " – ", " — "].iter().filter_map(|p| last(p)).max();
            let space = last(" ").filter(|n| *n > 0);
            let cut = match at {
                Some(a) if a > max / 3 => a + 1,
                _ => space.unwrap_or(max),
            };
            pieces.push(rest[..cut].iter().collect::<String>().trim().to_string());
            rest = rest[cut..].iter().collect::<String>().trim().chars().collect();
        }
        if !rest.is_empty() {
            pieces.push(rest.into_iter().collect());
        }
    }
    // Join tiny pieces ("Oh!" "Yes.") to the next, except the first, which should be quick.
    let mut out: Vec<String> = Vec::new();
    for p in pieces {
        let n = out.len();
        match out.last_mut() {
            Some(last) if n > 1 && last.chars().count() < 30 && last.chars().count() + p.chars().count() < max => {
                last.push(' ');
                last.push_str(&p);
            }
            _ => out.push(p),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_words_under_pip_follow_the_web() {
        assert_eq!(status(Phase::Ended, Mode::Tap, false, Ear::Off, "Pip"), "Pip hung up");
        assert_eq!(status(Phase::Speaking, Mode::HandsFree, false, Ear::Open, "Pip"), "Pip is talking… tap the mic to cut in");
        assert_eq!(status(Phase::Speaking, Mode::Tap, false, Ear::Off, "Pip"), "Pip is talking…");
        assert_eq!(status(Phase::Hearing, Mode::Tap, false, Ear::Off, "Pip"), "Got it…");
        assert_eq!(status(Phase::Idle, Mode::HandsFree, true, Ear::Open, "Pip"), "You’re muted");
        assert_eq!(status(Phase::Idle, Mode::Tap, false, Ear::Off, "Pip"), "Tap the mic to talk");
        assert_eq!(status(Phase::Idle, Mode::HandsFree, false, Ear::Ready, "Pip"), "Getting ready to listen…");
        assert_eq!(status(Phase::Idle, Mode::HandsFree, false, Ear::Open, "Pip"), "Go ahead, I’m listening");
        assert_eq!(status(Phase::Idle, Mode::HandsFree, false, Ear::Start, "Pip"), "Tap the mic to start");
    }

    #[test]
    fn the_mic_says_what_a_tap_does() {
        assert_eq!(mic_label(Phase::Listening, Mode::HandsFree, Ear::Open), "Send now");
        assert_eq!(mic_label(Phase::Listening, Mode::Tap, Ear::Off), "Stop and send");
        assert_eq!(mic_label(Phase::Speaking, Mode::Tap, Ear::Off), "Cut in and talk");
        assert_eq!(mic_label(Phase::Idle, Mode::HandsFree, Ear::Ready), "Talk now");
        assert_eq!(mic_label(Phase::Idle, Mode::HandsFree, Ear::Start), "Start listening");
        assert_eq!(mic_label(Phase::Idle, Mode::Tap, Ear::Off), "Talk");
        assert!(mic_disabled(Phase::Thinking) && mic_disabled(Phase::Ended) && !mic_disabled(Phase::Speaking));
    }

    #[test]
    fn small_bits() {
        assert_eq!(clock(65), "1:05");
        assert_eq!(wave(Phase::Idle, 1.0, 1.0), [10.0; 7]);
        assert_eq!(wave(Phase::Speaking, 1.0, 0.0)[0], 26.0);
        assert_eq!(nearest_corner(10.0, 10.0, 100.0, 100.0), Corner::Tl);
        assert_eq!(nearest_corner(90.0, 90.0, 100.0, 100.0), Corner::Br);
        assert_eq!(Corner::from_saved("nope"), Corner::Tr);
        assert_eq!(Mode::from_saved(""), Mode::Tap);
        assert_eq!(didnt_catch(Mode::Tap), "I didn’t catch that. Tap the mic and try again?");
        assert_eq!(turn_error("Voice service unreachable"), VOICES_NOT_SET_UP);
        assert_eq!(fake_talk_ms(&"x".repeat(1000)), 6000);
        assert_eq!(face_mood(Phase::Hearing, Mood::Happy), "thinking");
    }

    #[test]
    fn the_mac_voice_as_the_web_says_it() {
        assert_eq!(MAC_VOICES.iter().map(|v| v.0).collect::<Vec<_>>(), ["bf_emma", "bf_isabella", "bf_lily", "bf_alice", "bm_fable", "bm_george"]);
        assert_eq!(mac_voice("nope"), "bf_emma");
        assert_eq!(mac_voice("bm_george"), "bm_george");
        let s = VoiceStatus { phase: VoicePhase::Downloading, progress: 0.4, rtf: None };
        assert_eq!(voice_progress_text(&s, "Pip"), "Getting Pip’s new voice ready… 40%");
        assert_eq!(footnote(&s, "Pip"), "Getting Pip’s new voice ready… 40% Voices run at home. Recordings aren’t kept.");
        let r = VoiceStatus { phase: VoicePhase::Ready, ..s };
        assert_eq!(footnote(&r, "Pip"), "Pip’s voice is made on this Mac. Recordings aren’t kept.");
        assert!(VoiceStatus { phase: VoicePhase::Absent, ..s }.offered());
        assert!(!VoiceStatus { phase: VoicePhase::Slow, ..s }.offered());
    }

    #[test]
    fn one_slow_sentence_doesnt_switch_it_off_but_a_run_does() {
        let (a, slow) = after_sentence(Some(0.3), 5, 2.0);
        assert!(!slow && a < TOO_SLOW);
        let mut avg = Some(0.3);
        let mut off = false;
        for i in 0..8 {
            let (a, s) = after_sentence(avg, 3 + i, 1.4);
            avg = Some(a);
            off |= s;
        }
        assert!(off);
        assert!(!after_sentence(None, 0, 5.0).1);
    }

    #[test]
    fn speaks_like_the_home_voice() {
        assert_eq!(speakable("**Well done!** 🎉 See [this](https://x.example) "), "Well done! See this");
        assert_eq!(speakable("a [b] (c)"), "a [b] (c)");
    }

    #[test]
    fn splits_a_reply_into_sentences() {
        assert_eq!(
            speech_chunks("Oh! That’s brilliant, honestly, really great work. Shall we try the next one? It’s 3.5 times harder…", 220),
            ["Oh!", "That’s brilliant, honestly, really great work.", "Shall we try the next one? It’s 3.5 times harder…"]
        );
        assert_eq!(speech_chunks("Hi! Yes. I love that idea so much, let’s do it.", 220), ["Hi!", "Yes. I love that idea so much, let’s do it."]);
        assert!(speech_chunks("   ", 220).is_empty());
    }

    #[test]
    fn splits_a_very_long_sentence_at_a_pause() {
        let long = format!("{}and then, {}end.", "word ".repeat(30), "more ".repeat(40));
        let parts = speech_chunks(&long, 220);
        assert!(parts.len() > 1);
        for p in &parts {
            assert!(p.chars().count() <= 220);
        }
        assert_eq!(parts.join(" ").split_whitespace().collect::<Vec<_>>().join(" "), long.split_whitespace().collect::<Vec<_>>().join(" "));
    }
}
