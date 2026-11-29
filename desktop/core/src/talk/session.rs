//! A call, as a plain state machine: client/src/lib/callSession.ts without the sound card. The app
//! (app/src/features/talk.rs) holds one behind a mutex, feeds it the microphone's frames and the
//! answers from the server, and carries out the `Effect`s it asks for (open the mic, send her
//! turn, stop Pip's voice…). Kept the same as the web so a call behaves the same.
//!
//! Privacy is as on the web: her turn is held in memory and sent only to the family's own speech
//! to text; hands-free never listens while Pip is talking or thinking, or while she's muted (those
//! frames are ignored, not kept).
//!
//! `call` is the call's generation: hanging up (or calling again) moves it on, and anything that
//! comes back for an older one is ignored (the web's AbortController).

use super::audio;
use super::call::{self as calls, Ear, Mode, Phase};
use super::vad::{Vad, VadEvent, VadState, HANDS_FREE, TAP_TO_TALK};
use crate::types::Mood;

/// What the call screen and the mini call show.
#[derive(Clone, Debug, PartialEq)]
pub struct Snap {
    /// A call is on: from opening the call until End (or Pip hanging up and her leaving).
    pub active: bool,
    pub phase: Phase,
    pub mood: Mood,
    pub heard: String,
    pub said: String,
    pub err: String,
    pub secs: u64,
    pub no_voice: bool,
    pub mode: Mode,
    pub muted: bool,
    pub ear: Ear,
    /// The mini call window is showing the call.
    pub elsewhere: bool,
}

impl Default for Snap {
    fn default() -> Snap {
        Snap {
            active: false,
            phase: Phase::Idle,
            mood: Mood::Happy,
            heard: String::new(),
            said: String::new(),
            err: String::new(),
            secs: 0,
            no_voice: false,
            mode: Mode::Tap,
            muted: false,
            ear: Ear::Off,
            elsewhere: false,
        }
    }
}

/// What the app should do next.
#[derive(Clone, Debug, PartialEq)]
pub enum Effect {
    /// Open the microphone (it stays open across hands-free turns) and say how it went with `mic_opened`.
    OpenMic,
    CloseMic,
    /// Her turn (16 kHz PCM): speech to text, then the chat, then Pip's voice.
    Send { pcm: Vec<u8>, call: u64 },
    /// Stop Pip's voice now (she cut in, or the call ended).
    StopVoice,
    /// The soft "call ended" notes.
    HangUpSound,
    /// Get the Mac voice ready (fetched the first time).
    PrepareMacVoice,
    /// "Grown-up?" (the help sheet).
    OpenHelp,
    /// Remember how she talks, on this Mac.
    SaveMode(Mode),
    /// The written-instead reply: move the mouth for this long, then call `voice_done`.
    FakeTalk { ms: u64, call: u64 },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Mic {
    Closed,
    Starting(Mode),
    Open(Mode),
}

pub struct Session {
    snap: Snap,
    /// Pip's mouth and her mic level: these change many times a second.
    pub mouth: f32,
    pub level: f32,
    low_energy: bool,
    call: u64,
    /// Bumped each time Pip's voice is stopped by her (the web's stopPlay controller).
    play: u64,
    help_opened: bool,
    mic: Mic,
    rate: u32,
    vad: Vad,
    /// The mic was opened by a tap in hands-free that wants a turn straight away.
    start_now: bool,
    /// The call's audio ran at some point (a call that never connected hangs up silently).
    audio_on: bool,
    last_level_at: f64,
    /// Something the screen shows changed since `take_dirty`.
    dirty: bool,
}

impl Default for Session {
    fn default() -> Session {
        Session::new(Mode::Tap)
    }
}

impl Session {
    pub fn new(mode: Mode) -> Session {
        Session {
            snap: Snap { mode, ..Snap::default() },
            mouth: 0.0,
            level: 0.0,
            low_energy: false,
            call: 0,
            play: 0,
            help_opened: false,
            mic: Mic::Closed,
            rate: 48_000,
            vad: Vad::new(HANDS_FREE),
            start_now: false,
            audio_on: false,
            last_level_at: 0.0,
            dirty: true,
        }
    }

    pub fn snap(&self) -> &Snap {
        &self.snap
    }
    pub fn call(&self) -> u64 {
        self.call
    }
    pub fn play_token(&self) -> u64 {
        self.play
    }
    pub fn help_opened(&self) -> bool {
        self.help_opened
    }
    /// True once since the last call when what the screen shows has changed.
    pub fn take_dirty(&mut self) -> bool {
        std::mem::take(&mut self.dirty)
    }
    pub fn set_low_energy(&mut self, low: bool) {
        self.low_energy = low;
    }

    fn mood_now(&self) -> Mood {
        if self.low_energy { Mood::Sleepy } else { Mood::Happy }
    }

    fn set(&mut self, now: f64, f: impl FnOnce(&mut Snap)) {
        let before = (self.snap.phase, self.snap.muted, self.snap.mode, self.snap.active);
        f(&mut self.snap);
        self.dirty = true;
        if before != (self.snap.phase, self.snap.muted, self.snap.mode, self.snap.active) {
            self.sync_gate(now);
        }
    }

    fn mic_open(&self, kind: Mode) -> bool {
        self.mic == Mic::Open(kind)
    }

    /// The status line under Pip.
    pub fn status(&self, name: &str) -> String {
        calls::status(self.snap.phase, self.snap.mode, self.snap.muted, self.snap.ear, name)
    }

    pub fn set_elsewhere(&mut self, v: bool) {
        if v != self.snap.elsewhere {
            self.snap.elsewhere = v;
            self.dirty = true;
        }
    }

    // ── The call ──

    /// Opening the call screen: starts a call if there isn't one. Hands-free starts listening
    /// straight away (the app doesn't need a tap to switch sound on, unlike a browser).
    pub fn open(&mut self, now: f64) -> Vec<Effect> {
        if self.snap.active {
            return vec![];
        }
        self.call += 1;
        self.help_opened = false;
        self.vad = Vad::new(HANDS_FREE);
        let mood = self.mood_now();
        self.set(now, |s| {
            *s = Snap { active: true, mood, mode: s.mode, elsewhere: s.elsewhere, ..Snap::default() };
        });
        let mut fx = vec![Effect::PrepareMacVoice];
        if self.snap.mode == Mode::HandsFree {
            fx.extend(self.start_hands_free(false, now));
        }
        fx
    }

    /// End: stops everything at once, with the soft "call ended" sound (`sound` false when the app itself goes).
    pub fn end(&mut self, sound: bool, now: f64) -> Vec<Effect> {
        if !self.snap.active {
            return vec![];
        }
        let fx = self.hang_up(sound, now);
        self.set(now, |s| {
            s.active = false;
            s.phase = Phase::Idle;
            s.ear = Ear::Off;
            s.muted = false;
            s.heard.clear();
            s.said.clear();
            s.err.clear();
            s.no_voice = false;
        });
        fx
    }

    /// Pip said goodbye: the call ends here, gently, with a way to call again.
    fn pip_hung_up(&mut self, now: f64) -> Vec<Effect> {
        let fx = self.hang_up(true, now);
        let mood = self.mood_now();
        self.set(now, |s| {
            s.phase = Phase::Ended;
            s.ear = Ear::Off;
            s.err.clear();
            s.mood = mood;
        });
        fx
    }

    pub fn call_again(&mut self, now: f64) -> Vec<Effect> {
        self.call += 1;
        self.help_opened = false;
        self.vad = Vad::new(HANDS_FREE);
        self.set(now, |s| {
            s.phase = Phase::Idle;
            s.secs = 0;
            s.heard.clear();
            s.said.clear();
            s.err.clear();
            s.ear = Ear::Off;
            s.muted = false;
        });
        if self.snap.mode == Mode::HandsFree { self.start_hands_free(false, now) } else { vec![] }
    }

    /// "Grown-up?" during a call: then Pip won't hang up (the server checks too).
    pub fn ask_help(&mut self) -> Vec<Effect> {
        self.help_opened = true;
        vec![Effect::OpenHelp]
    }

    /// The call's clock (once a second while a call is on and Pip hasn't hung up).
    pub fn tick(&mut self) {
        if self.snap.active && self.snap.phase != Phase::Ended {
            self.snap.secs += 1;
            self.dirty = true;
        }
    }

    /// The big mic button.
    pub fn mic_tap(&mut self, now: f64) -> Vec<Effect> {
        let s = &self.snap;
        if !s.active || matches!(s.phase, Phase::Ended | Phase::Hearing | Phase::Thinking) {
            return vec![];
        }
        let mut fx = vec![];
        if s.muted {
            self.set(now, |s| s.muted = false);
        }
        if self.snap.phase == Phase::Listening {
            fx.extend(self.send(now));
            return fx;
        }
        // Tapping while Pip talks stops its voice (and then it doesn't hang up: she's still talking).
        if self.snap.phase == Phase::Speaking {
            self.play += 1;
            fx.push(Effect::StopVoice);
        }
        if self.snap.mode == Mode::Tap {
            fx.extend(self.listen_tap(now));
            return fx;
        }
        // Hands-free: a tap starts her turn now (and opens the mic the first time).
        fx.extend(self.start_hands_free(true, now));
        fx
    }

    pub fn toggle_mute(&mut self, now: f64) -> Vec<Effect> {
        let muted = !self.snap.muted;
        if muted && self.snap.phase == Phase::Listening {
            // Muted mid-turn: what she'd said so far is thrown away, not sent.
            self.vad.take();
            self.set(now, |s| {
                s.muted = true;
                s.phase = Phase::Idle;
            });
        } else {
            self.set(now, |s| s.muted = muted);
        }
        if muted {
            self.close_mic(now)
        } else if self.snap.mode == Mode::HandsFree && self.audio_on {
            self.start_hands_free(false, now)
        } else {
            vec![]
        }
    }

    /// The Hands-free / Tap to talk switch.
    pub fn set_mode(&mut self, mode: Mode, now: f64) -> Vec<Effect> {
        if mode == self.snap.mode {
            return vec![];
        }
        let mut fx = vec![Effect::SaveMode(mode)];
        let was_listening = self.snap.phase == Phase::Listening;
        if was_listening {
            self.vad.take();
        }
        fx.extend(self.close_mic(now));
        self.set(now, |s| {
            s.mode = mode;
            s.ear = Ear::Off;
            if was_listening {
                s.phase = Phase::Idle;
            }
        });
        if mode == Mode::HandsFree && self.snap.active && self.snap.phase != Phase::Ended && !self.snap.muted {
            fx.extend(self.start_hands_free(false, now));
        }
        fx
    }

    // ── The microphone ──

    /// The app opened the microphone (or couldn't: not allowed, or no microphone). `rate` is its sample rate.
    pub fn mic_opened(&mut self, ok: bool, rate: u32, now: f64) -> Vec<Effect> {
        let Mic::Starting(kind) = self.mic else { return if ok { vec![Effect::CloseMic] } else { vec![] } };
        if !ok {
            self.mic = Mic::Closed;
            self.start_now = false;
            if self.snap.active {
                self.set(now, |s| {
                    s.err = calls::MIC_NOT_ALLOWED.into();
                    s.phase = Phase::Idle;
                    s.ear = Ear::Off;
                });
            }
            return vec![];
        }
        self.mic = Mic::Open(kind);
        self.rate = rate.max(1);
        self.audio_on = true;
        match kind {
            Mode::Tap => {
                if self.snap.mode == Mode::Tap {
                    self.begin_turn(now);
                }
            }
            Mode::HandsFree => {
                if self.snap.mode != Mode::HandsFree || self.snap.muted {
                    return vec![];
                }
                self.sync_gate(now);
                if std::mem::take(&mut self.start_now) && matches!(self.snap.phase, Phase::Idle | Phase::Speaking) {
                    self.begin_turn(now);
                }
            }
        }
        vec![]
    }

    fn open_mic(&mut self, kind: Mode) -> Vec<Effect> {
        if self.mic_open(kind) || self.mic == Mic::Starting(kind) {
            return vec![];
        }
        self.vad = Vad::new(if kind == Mode::HandsFree { HANDS_FREE } else { TAP_TO_TALK });
        self.mic = Mic::Starting(kind);
        vec![Effect::OpenMic]
    }

    fn close_mic(&mut self, now: f64) -> Vec<Effect> {
        let was = self.mic != Mic::Closed;
        self.mic = Mic::Closed;
        self.start_now = false;
        self.vad.set_gate(true, now);
        self.level = 0.0;
        if !matches!(self.snap.ear, Ear::Off | Ear::Start) {
            let ear = if self.snap.mode == Mode::HandsFree { Ear::Start } else { Ear::Off };
            self.set(now, |s| s.ear = ear);
        }
        if was { vec![Effect::CloseMic] } else { vec![] }
    }

    fn start_hands_free(&mut self, now_turn: bool, now: f64) -> Vec<Effect> {
        if self.snap.muted || self.snap.mode != Mode::HandsFree {
            return vec![];
        }
        let mut fx = vec![];
        if !self.mic_open(Mode::HandsFree) {
            if self.mic != Mic::Starting(Mode::HandsFree) && self.mic != Mic::Closed {
                fx.extend(self.close_mic(now));
            }
            self.set(now, |s| s.ear = Ear::Ready);
            self.start_now |= now_turn;
            fx.extend(self.open_mic(Mode::HandsFree));
            return fx;
        }
        self.sync_gate(now);
        if now_turn && matches!(self.snap.phase, Phase::Idle | Phase::Speaking) {
            self.begin_turn(now);
        }
        fx
    }

    /// Tap to talk: the mic opens for this turn.
    fn listen_tap(&mut self, now: f64) -> Vec<Effect> {
        self.set(now, |s| s.err.clear());
        let mut fx = self.close_mic(now);
        fx.extend(self.open_mic(Mode::Tap));
        fx
    }

    fn begin_turn(&mut self, now: f64) {
        self.vad.force_start(now);
        let mood = self.mood_now();
        self.set(now, |s| {
            s.phase = Phase::Listening;
            s.mood = mood;
            s.err.clear();
        });
    }

    /// Hands-free listens only while she's on the call, not muted, and nothing else is going on.
    fn sync_gate(&mut self, now: f64) {
        let s = &self.snap;
        if s.mode != Mode::HandsFree || !self.mic_open(Mode::HandsFree) || s.phase == Phase::Listening {
            return;
        }
        let listen = s.active && !s.muted && s.phase == Phase::Idle;
        self.vad.set_gate(!listen, now);
        let ear = if listen {
            if self.vad.state() == VadState::Calibrating { Ear::Ready } else { Ear::Open }
        } else if s.ear == Ear::Start {
            Ear::Start
        } else {
            Ear::Open
        };
        if ear != self.snap.ear {
            self.snap.ear = ear;
            self.dirty = true;
        }
    }

    /// One frame from the microphone (its samples, at the mic's rate), heard at `now` (ms).
    /// Returns what to do, and whether her level changed enough to redraw the glow.
    pub fn frame(&mut self, samples: Vec<f32>, now: f64) -> (Vec<Effect>, bool) {
        if self.mic == Mic::Closed || matches!(self.mic, Mic::Starting(_)) {
            return (vec![], false);
        }
        let rms = audio::rms(&samples);
        let ev = self.vad.frame(rms, now, Some(samples));
        let capturing = self.vad.in_turn() || self.snap.phase == Phase::Listening;
        // Her tile glows with her voice (at most ~30 times a second: it's only a glow).
        let mut glow = false;
        if now - self.last_level_at > 33.0 || ev.is_some() {
            self.last_level_at = now;
            let level = if capturing || self.vad.state() == VadState::Waiting { rms } else { 0.0 };
            glow = level != self.level;
            self.level = level;
        }
        if self.snap.ear == Ear::Ready && self.vad.state() == VadState::Waiting {
            self.snap.ear = Ear::Open;
            self.dirty = true;
        }
        let fx = match ev {
            Some(VadEvent::Start) => {
                let mood = self.mood_now();
                self.set(now, |s| {
                    s.phase = Phase::Listening;
                    s.mood = mood;
                    s.err.clear();
                });
                vec![]
            }
            Some(VadEvent::End | VadEvent::Max) => self.send(now),
            Some(VadEvent::Drop) => {
                self.vad.take();
                self.level = 0.0;
                self.set(now, |s| s.phase = Phase::Idle);
                vec![]
            }
            None => vec![],
        };
        (fx, glow)
    }

    // ── Her turn and Pip's reply ──

    /// Her turn, sent as on the web: speech to text at home, then the chat, then Pip's voice.
    fn send(&mut self, now: f64) -> Vec<Effect> {
        let chunks = self.vad.take();
        let mut fx = vec![];
        if self.snap.mode == Mode::Tap {
            fx.extend(self.close_mic(now));
        }
        self.level = 0.0;
        self.set(now, |s| {
            s.phase = Phase::Hearing;
            s.mood = Mood::Thinking;
        });
        let pcm = audio::join_pcm(&chunks, self.rate);
        if pcm.len() < 3200 {
            self.didnt_catch(now);
            return fx;
        }
        fx.push(Effect::Send { pcm, call: self.call });
        fx
    }

    fn didnt_catch(&mut self, now: f64) {
        let mood = self.mood_now();
        let err = calls::didnt_catch(self.snap.mode);
        self.set(now, |s| {
            s.phase = Phase::Idle;
            s.mood = mood;
            s.err = err;
        });
    }

    /// Speech to text came back. False if the call has moved on (stop there).
    pub fn heard(&mut self, call: u64, text: &str, now: f64) -> bool {
        if call != self.call {
            return false;
        }
        if text.trim().is_empty() {
            self.didnt_catch(now);
            return false;
        }
        self.set(now, |s| {
            s.heard = text.to_string();
            s.said.clear();
            s.phase = Phase::Thinking;
        });
        true
    }

    /// Pip's reply came back: show it and start speaking. False if the call has moved on.
    /// Returns the play token to hand back to `voice_done`.
    pub fn replied(&mut self, call: u64, reply: &str, mood: Mood, open_help: bool, now: f64) -> (Option<u64>, Vec<Effect>) {
        if call != self.call {
            return (None, vec![]);
        }
        self.set(now, |s| {
            s.said = reply.to_string();
            s.mood = mood;
        });
        let fx = if open_help { self.ask_help() } else { vec![] };
        self.set(now, |s| s.phase = Phase::Speaking);
        (Some(self.play), fx)
    }

    /// No voice (neither the Mac's nor the home's): show the reply and "talk" it for a moment.
    pub fn no_voice(&mut self, call: u64, reply: &str, now: f64) -> Vec<Effect> {
        if call != self.call {
            return vec![];
        }
        self.set(now, |s| {
            s.err = calls::NO_VOICE.into();
            s.no_voice = true;
        });
        vec![Effect::FakeTalk { ms: calls::fake_talk_ms(reply), call }]
    }

    /// Pip's voice has finished (or was stopped). `end_call`: Pip said goodbye.
    pub fn voice_done(&mut self, call: u64, play: u64, end_call: bool, now: f64) -> Vec<Effect> {
        if call != self.call {
            return vec![];
        }
        self.mouth = 0.0;
        if self.snap.no_voice {
            self.set(now, |s| s.no_voice = false);
        }
        let cut_in = play != self.play;
        if end_call && !cut_in && !self.help_opened {
            return self.pip_hung_up(now);
        }
        if cut_in {
            return vec![]; // she started talking again: mic_tap has the call now
        }
        // Pip's voice has finished: hands-free listens again from here.
        self.set(now, |s| s.phase = Phase::Idle);
        vec![]
    }

    /// The turn failed (speech to text, the chat): its words, kindly.
    pub fn failed(&mut self, call: u64, message: &str, now: f64) {
        if call != self.call {
            return;
        }
        let err = calls::turn_error(message);
        self.set(now, |s| {
            s.err = err;
            s.phase = Phase::Idle;
            s.mood = Mood::Happy;
        });
    }

    /// Pip's mouth, while its voice plays (only for the call that's on).
    pub fn set_mouth(&mut self, call: u64, v: f32) -> bool {
        if call != self.call || v == self.mouth {
            return false;
        }
        self.mouth = v;
        true
    }

    fn hang_up(&mut self, sound: bool, now: f64) -> Vec<Effect> {
        self.call += 1;
        self.play += 1;
        let mut fx = vec![Effect::StopVoice];
        fx.extend(self.close_mic(now));
        self.vad = Vad::new(HANDS_FREE);
        self.mouth = 0.0;
        if sound && std::mem::take(&mut self.audio_on) {
            fx.push(Effect::HangUpSound);
        }
        fx
    }

    /// Pip's voice played: the call's audio is running (so hanging up makes its sound).
    pub fn audio_ran(&mut self) {
        self.audio_on = true;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(rate: u32, ms: u32, amp: f32) -> Vec<f32> {
        (0..rate * ms / 1000).map(|i| (i as f32 * 0.07).sin() * amp).collect()
    }

    /// Feeds `ms` of audio in 20 ms frames from `t`; returns the effects and the time after.
    fn feed(s: &mut Session, t: &mut f64, ms: u32, amp: f32) -> Vec<Effect> {
        let mut fx = vec![];
        for _ in 0..ms / 20 {
            *t += 20.0;
            fx.extend(s.frame(tone(16_000, 20, amp), *t).0);
        }
        fx
    }

    #[test]
    fn tap_to_talk_opens_the_mic_on_a_tap_and_sends_after_a_pause() {
        let mut s = Session::new(Mode::Tap);
        let fx = s.open(0.0);
        assert_eq!(fx, vec![Effect::PrepareMacVoice]);
        assert_eq!(s.status("Pip"), "Tap the mic to talk");
        // Nothing is heard before the tap: the mic isn't even open.
        assert_eq!(s.frame(tone(16_000, 20, 0.5), 10.0).0, vec![]);
        assert_eq!(s.mic_tap(100.0), vec![Effect::OpenMic]);
        assert_eq!(s.snap().phase, Phase::Idle);
        s.mic_opened(true, 16_000, 120.0);
        assert_eq!(s.snap().phase, Phase::Listening);
        assert_eq!(s.status("Pip"), "Listening…");
        let mut t = 120.0;
        assert!(feed(&mut s, &mut t, 800, 0.3).is_empty());
        let fx = feed(&mut s, &mut t, 1400, 0.0);
        assert!(matches!(fx.as_slice(), [Effect::CloseMic, Effect::Send { call: 1, .. }]), "{fx:?}");
        assert_eq!(s.snap().phase, Phase::Hearing);
        assert_eq!(s.snap().mood, Mood::Thinking);
    }

    #[test]
    fn a_tap_while_listening_sends_and_too_little_is_didnt_catch() {
        let mut s = Session::new(Mode::Tap);
        s.open(0.0);
        s.mic_tap(0.0);
        s.mic_opened(true, 16_000, 0.0);
        let mut t = 0.0;
        feed(&mut s, &mut t, 40, 0.3);
        let fx = s.mic_tap(t);
        assert_eq!(fx, vec![Effect::CloseMic]);
        assert_eq!(s.snap().err, "I didn’t catch that. Tap the mic and try again?");
        assert_eq!(s.snap().phase, Phase::Idle);
    }

    #[test]
    fn the_mic_not_allowed_says_so() {
        let mut s = Session::new(Mode::Tap);
        s.open(0.0);
        s.mic_tap(0.0);
        s.mic_opened(false, 0, 0.0);
        assert_eq!(s.snap().err, calls::MIC_NOT_ALLOWED);
        assert_eq!(s.snap().phase, Phase::Idle);
    }

    #[test]
    fn hands_free_learns_the_room_then_hears_her_and_never_listens_while_pip_talks() {
        let mut s = Session::new(Mode::HandsFree);
        let fx = s.open(0.0);
        assert_eq!(fx, vec![Effect::PrepareMacVoice, Effect::OpenMic]);
        assert_eq!(s.snap().ear, Ear::Ready);
        s.mic_opened(true, 16_000, 0.0);
        assert_eq!(s.status("Pip"), "Getting ready to listen…");
        let mut t = 0.0;
        feed(&mut s, &mut t, 1100, 0.005);
        assert_eq!(s.snap().ear, Ear::Open);
        assert_eq!(s.status("Pip"), "Go ahead, I’m listening");
        feed(&mut s, &mut t, 600, 0.3);
        assert_eq!(s.snap().phase, Phase::Listening);
        let fx = feed(&mut s, &mut t, 1200, 0.005);
        let call = match fx.as_slice() {
            [Effect::Send { call, pcm }] => {
                assert!(pcm.len() > 3200);
                *call
            }
            other => panic!("{other:?}"),
        };
        // The mic stays open in hands-free.
        assert!(s.heard(call, "hello pip", t));
        assert_eq!(s.snap().phase, Phase::Thinking);
        let (play, _) = s.replied(call, "Hi!", Mood::Happy, false, t);
        assert_eq!(s.snap().phase, Phase::Speaking);
        assert_eq!(s.status("Pip"), "Pip is talking… tap the mic to cut in");
        // Loud audio while Pip talks (its own voice through the speakers) is ignored.
        assert!(feed(&mut s, &mut t, 1500, 0.5).is_empty());
        assert_eq!(s.snap().phase, Phase::Speaking);
        s.voice_done(call, play.unwrap(), false, t);
        assert_eq!(s.snap().phase, Phase::Idle);
        assert_eq!(s.snap().ear, Ear::Open);
    }

    #[test]
    fn cutting_in_stops_pips_voice_and_pip_doesnt_hang_up() {
        let mut s = Session::new(Mode::HandsFree);
        s.open(0.0);
        s.mic_opened(true, 16_000, 0.0);
        let g = s.call();
        let (play, _) = s.replied(g, "Bye for now!", Mood::Happy, false, 0.0);
        let fx = s.mic_tap(10.0);
        assert_eq!(fx, vec![Effect::StopVoice]);
        assert_eq!(s.snap().phase, Phase::Listening);
        s.voice_done(g, play.unwrap(), true, 20.0);
        assert_eq!(s.snap().phase, Phase::Listening);
    }

    #[test]
    fn pip_hangs_up_after_goodbye_but_not_after_grown_up() {
        let mut s = Session::new(Mode::Tap);
        s.open(0.0);
        let g = s.call();
        s.audio_ran();
        let (p, _) = s.replied(g, "Bye!", Mood::Happy, false, 0.0);
        let fx = s.voice_done(g, p.unwrap(), true, 0.0);
        assert!(fx.contains(&Effect::HangUpSound));
        assert_eq!(s.snap().phase, Phase::Ended);
        assert_eq!(s.status("Pip"), "Pip hung up");
        // The clock stops; calling again starts afresh.
        s.tick();
        let secs = s.snap().secs;
        s.call_again(0.0);
        assert_eq!((s.snap().phase, s.snap().secs), (Phase::Idle, 0));
        assert!(secs == 0);

        let g = s.call();
        assert_eq!(s.ask_help(), vec![Effect::OpenHelp]);
        let (p, _) = s.replied(g, "Bye!", Mood::Happy, false, 0.0);
        s.voice_done(g, p.unwrap(), true, 0.0);
        assert_eq!(s.snap().phase, Phase::Idle, "Grown-up? was opened: Pip stays on the call");
    }

    #[test]
    fn a_reply_that_asks_for_help_opens_grown_up() {
        let mut s = Session::new(Mode::Tap);
        s.open(0.0);
        let g = s.call();
        let (_, fx) = s.replied(g, "Let's get your grown-up.", Mood::Concerned, true, 0.0);
        assert_eq!(fx, vec![Effect::OpenHelp]);
        assert!(s.help_opened());
    }

    #[test]
    fn muting_mid_turn_throws_it_away_and_ending_ignores_late_answers() {
        let mut s = Session::new(Mode::HandsFree);
        s.open(0.0);
        s.mic_opened(true, 16_000, 0.0);
        s.mic_tap(0.0);
        assert_eq!(s.snap().phase, Phase::Listening);
        let fx = s.toggle_mute(10.0);
        assert_eq!(fx, vec![Effect::CloseMic]);
        assert_eq!((s.snap().phase, s.snap().muted), (Phase::Idle, true));
        assert_eq!(s.status("Pip"), "You’re muted");
        // Unmuting opens the mic again (hands-free).
        assert_eq!(s.toggle_mute(20.0), vec![Effect::OpenMic]);
        let g = s.call();
        let fx = s.end(true, 30.0);
        assert!(fx.contains(&Effect::StopVoice) && fx.contains(&Effect::HangUpSound), "{fx:?}");
        assert!(!s.snap().active);
        assert!(!s.heard(g, "late", 40.0));
        s.failed(g, "late", 40.0);
        assert_eq!(s.snap().err, "");
    }

    #[test]
    fn switching_mode_saves_it_and_opens_the_mic_for_hands_free() {
        let mut s = Session::new(Mode::Tap);
        s.open(0.0);
        let fx = s.set_mode(Mode::HandsFree, 0.0);
        assert_eq!(fx, vec![Effect::SaveMode(Mode::HandsFree), Effect::OpenMic]);
        s.mic_opened(true, 48_000, 0.0);
        assert_eq!(s.snap().ear, Ear::Ready);
        let fx = s.set_mode(Mode::Tap, 0.0);
        assert_eq!(fx, vec![Effect::SaveMode(Mode::Tap), Effect::CloseMic]);
        assert_eq!(s.snap().ear, Ear::Off);
    }

    #[test]
    fn no_voice_writes_it_instead_and_voice_errors_read_kindly() {
        let mut s = Session::new(Mode::Tap);
        s.open(0.0);
        let g = s.call();
        s.replied(g, "Hello there", Mood::Happy, false, 0.0);
        assert_eq!(s.no_voice(g, "Hello there", 0.0), vec![Effect::FakeTalk { ms: 600 + 11 * 45, call: g }]);
        assert_eq!(s.snap().err, calls::NO_VOICE);
        s.failed(g, "Voice service unreachable", 0.0);
        assert_eq!(s.snap().err, calls::VOICES_NOT_SET_UP);
    }
}
