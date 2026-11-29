//! Noticing when she starts and stops talking, from the microphone's loudness alone (no speech
//! recognition here, nothing kept). A port of client/src/lib/vad.ts, kept the same so a call
//! behaves the same in the app as in the browser. Pure: it's given each small frame of audio with
//! its time, and says when a turn starts and ends, so it's tested without a microphone.
//!
//! - The first second of listening learns how loud the room is (the noise floor); after that the
//!   floor follows the room slowly while she isn't talking.
//! - Speech starts when it's clearly louder than the floor for a moment (attack). The ~300 ms just
//!   before that is kept too (pre-roll), so the first word isn't clipped.
//! - The turn ends after ~900 ms of quiet, or at the longest turn the server takes.
//! - While the gate is shut (Pip is talking, she's muted, or Kith is busy with her last turn) every
//!   frame is ignored and nothing is kept: Kith never listens to itself through the speakers.
//! - Tap to talk uses the same thing: `force_start` begins a turn straight away, and it ends after
//!   some speech and a quiet pause.

/// The server takes two minutes of audio at most (/api/voice/stt); stop a little before.
pub const MAX_TURN_MS: f64 = 115_000.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct VadOptions {
    /// How long the first listen learns the room's noise.
    pub calibrate_ms: f64,
    /// Audio kept from just before speech was noticed.
    pub pre_roll_ms: f64,
    /// Quiet that ends a turn.
    pub silence_ms: f64,
    /// The longest turn.
    pub max_turn_ms: f64,
    /// How long it has to be loud before it counts as speech (a click or a cough doesn't).
    pub attack_ms: f64,
    /// A turn with less speech than this is dropped (a bump or a door), not sent.
    pub min_speech_ms: f64,
    /// Speech is this many times louder than the floor…
    pub start_factor: f32,
    /// …and never quieter than this (RMS, 0 to 1).
    pub min_start: f32,
    /// Still talking while above this many times the floor (lower than the start, so a soft word doesn't end it).
    pub end_factor: f32,
    pub min_end: f32,
    /// After the gate opens again, a moment to let the room settle (the end of Pip's voice, an echo).
    pub resume_hold_ms: f64,
    /// A turn started by a tap that hears nothing for this long is dropped.
    pub forced_wait_ms: f64,
}

pub const HANDS_FREE: VadOptions = VadOptions {
    calibrate_ms: 1000.0,
    pre_roll_ms: 300.0,
    silence_ms: 900.0,
    max_turn_ms: MAX_TURN_MS,
    attack_ms: 120.0,
    min_speech_ms: 250.0,
    start_factor: 3.0,
    min_start: 0.02,
    end_factor: 1.8,
    min_end: 0.012,
    resume_hold_ms: 250.0,
    forced_wait_ms: 10_000.0,
};

/// Tap to talk: it waits for some speech, then ~1.2 s of quiet sends it.
pub const TAP_TO_TALK: VadOptions = VadOptions { silence_ms: 1200.0, forced_wait_ms: f64::INFINITY, ..HANDS_FREE };

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum VadState {
    Calibrating,
    Waiting,
    Speech,
    Gated,
}

/// `Start`: a turn began. `End`: it finished (send it). `Max`: it hit the longest turn (send it).
/// `Drop`: too short, thrown away.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum VadEvent {
    Start,
    End,
    Max,
    Drop,
}

struct Chunk {
    t: f64,
    samples: Option<Vec<f32>>,
}

pub struct Vad {
    pub opts: VadOptions,
    st: VadState,
    floor: f32,
    calibrated: bool,
    cal: Vec<f32>,
    env: f32,
    last_t: f64,
    cal_from: f64,
    hold_until: f64,
    loud_since: f64,
    quiet_since: f64,
    turn_from: f64,
    first_loud: f64,
    last_loud: f64,
    forced: bool,
    heard: bool,
    pre: std::collections::VecDeque<Chunk>,
    turn: Vec<Chunk>,
}

fn clamp_floor(v: f32) -> f32 {
    v.clamp(0.001, 0.05)
}

impl Vad {
    pub fn new(opts: VadOptions) -> Vad {
        Vad {
            opts,
            st: VadState::Gated,
            floor: 0.01,
            calibrated: false,
            cal: Vec::new(),
            env: 0.0,
            last_t: 0.0,
            cal_from: 0.0,
            hold_until: 0.0,
            loud_since: 0.0,
            quiet_since: 0.0,
            turn_from: 0.0,
            first_loud: 0.0,
            last_loud: 0.0,
            forced: false,
            heard: false,
            pre: Default::default(),
            turn: Vec::new(),
        }
    }

    pub fn state(&self) -> VadState {
        self.st
    }
    pub fn noise_floor(&self) -> f32 {
        self.floor
    }
    pub fn start_level(&self) -> f32 {
        self.opts.min_start.max(self.floor * self.opts.start_factor)
    }
    pub fn end_level(&self) -> f32 {
        self.opts.min_end.max(self.floor * self.opts.end_factor)
    }
    /// Capturing a turn right now.
    pub fn in_turn(&self) -> bool {
        self.st == VadState::Speech
    }

    /// Shut (true) while Pip talks, she's muted, or Kith is busy: everything is ignored and anything
    /// being collected is thrown away. Open (false) to listen again.
    pub fn set_gate(&mut self, shut: bool, now: f64) {
        if shut {
            self.st = VadState::Gated;
            self.reset();
            return;
        }
        if self.st != VadState::Gated {
            return;
        }
        self.reset();
        if !self.calibrated {
            self.st = VadState::Calibrating;
            self.cal_from = now;
            self.cal.clear();
        } else {
            self.st = VadState::Waiting;
            self.hold_until = now + self.opts.resume_hold_ms;
        }
    }

    /// Tap to talk (or a tap in hands-free): a turn starts now, whatever the level.
    pub fn force_start(&mut self, now: f64) {
        self.reset();
        self.st = VadState::Speech;
        self.forced = true;
        self.turn_from = now;
    }

    /// One frame of microphone audio: its loudness (RMS) and when it was heard (ms).
    pub fn frame(&mut self, raw: f32, now: f64, samples: Option<Vec<f32>>) -> Option<VadEvent> {
        // The level rises at once but falls away smoothly (~60 ms), so the tiny gaps inside a word
        // don't count as quiet.
        let dt = if self.last_t != 0.0 { (now - self.last_t).max(0.0) } else { 0.0 };
        self.last_t = now;
        self.env = raw.max(self.env * (-dt / 60.0).exp() as f32);
        let rms = self.env;
        match self.st {
            VadState::Gated => None,
            VadState::Calibrating => {
                self.cal.push(raw);
                self.keep_pre(Chunk { t: now, samples });
                if now - self.cal_from >= self.opts.calibrate_ms {
                    // A low percentile, not the average: if she starts talking straight away, her
                    // voice doesn't teach it that the room is loud.
                    let mut sorted = std::mem::take(&mut self.cal);
                    sorted.sort_by(|a, b| a.total_cmp(b));
                    let pick = if sorted.is_empty() { self.floor } else { sorted[(sorted.len() as f32 * 0.3) as usize] };
                    self.floor = clamp_floor(pick);
                    self.calibrated = true;
                    self.st = VadState::Waiting;
                }
                None
            }
            VadState::Waiting => {
                self.keep_pre(Chunk { t: now, samples });
                if now < self.hold_until {
                    return None;
                }
                if rms >= self.start_level() {
                    if self.loud_since == 0.0 {
                        self.loud_since = now;
                    }
                    if now - self.loud_since >= self.opts.attack_ms {
                        // Speech: the turn starts with the pre-roll (and the attack) already in it.
                        self.st = VadState::Speech;
                        self.turn = self.pre.drain(..).collect();
                        self.turn_from = self.turn.first().map_or(now, |c| c.t);
                        self.first_loud = self.loud_since;
                        self.last_loud = now;
                        self.heard = true;
                        self.loud_since = 0.0;
                        self.quiet_since = 0.0;
                        return Some(VadEvent::Start);
                    }
                } else {
                    if rms < self.end_level() {
                        self.loud_since = 0.0;
                    }
                    // The room changes (a fan, a window): follow it slowly while she isn't talking.
                    if self.loud_since == 0.0 {
                        self.floor = clamp_floor(self.floor + (raw - self.floor) * (dt / 2000.0).min(1.0) as f32);
                    }
                }
                None
            }
            VadState::Speech => {
                self.turn.push(Chunk { t: now, samples });
                let level = if self.heard { self.end_level() } else { self.start_level() };
                if rms >= level {
                    if !self.heard {
                        self.first_loud = now;
                    }
                    self.heard = true;
                    self.last_loud = now;
                    self.quiet_since = 0.0;
                } else if self.heard {
                    if self.quiet_since == 0.0 {
                        self.quiet_since = now;
                    }
                    if now - self.quiet_since >= self.opts.silence_ms {
                        return Some(self.finish(VadEvent::End));
                    }
                }
                if !self.heard && now - self.turn_from >= self.opts.forced_wait_ms {
                    return Some(self.finish(VadEvent::Drop));
                }
                if now - self.turn_from >= self.opts.max_turn_ms {
                    return Some(self.finish(VadEvent::Max));
                }
                None
            }
        }
    }

    /// The turn so far (pre-roll included), and back to waiting. Use after End/Max, or a tap to send.
    pub fn take(&mut self) -> Vec<Vec<f32>> {
        let out = std::mem::take(&mut self.turn).into_iter().filter_map(|c| c.samples).collect();
        if self.st == VadState::Speech {
            self.st = if self.calibrated { VadState::Waiting } else { VadState::Gated };
            self.reset();
        }
        out
    }

    fn finish(&mut self, ev: VadEvent) -> VadEvent {
        let spoke = self.last_loud - self.first_loud;
        // Before the room has been learnt (a turn started by a tap), it waits for the gate to open again.
        self.st = if self.calibrated { VadState::Waiting } else { VadState::Gated };
        self.loud_since = 0.0;
        self.quiet_since = 0.0;
        if ev == VadEvent::Drop || (ev == VadEvent::End && !self.forced && spoke < self.opts.min_speech_ms) {
            self.turn.clear();
            self.forced = false;
            return VadEvent::Drop;
        }
        self.forced = false;
        // The turn stays in `turn` until take().
        ev
    }

    fn keep_pre(&mut self, c: Chunk) {
        let from = c.t - self.opts.pre_roll_ms - self.opts.attack_ms;
        self.pre.push_back(c);
        while self.pre.front().is_some_and(|c| c.t < from) {
            self.pre.pop_front();
        }
    }

    fn reset(&mut self) {
        self.pre.clear();
        self.turn.clear();
        self.loud_since = 0.0;
        self.quiet_since = 0.0;
        self.first_loud = 0.0;
        self.last_loud = 0.0;
        self.forced = false;
        self.heard = false;
        self.env = 0.0;
    }
}

#[cfg(test)]
mod tests {
    //! The web's client/test/vad.test.ts, case for case.
    use super::*;

    const STEP: f64 = 10.0;
    const QUIET: f32 = 0.004;
    const VOICE: f32 = 0.08;

    struct Run {
        t: f64,
        events: Vec<(f64, VadEvent)>,
    }

    fn feed(v: &mut Vad, run: &mut Run, rms: f32, ms: f64) {
        let mut i = 0.0;
        while i < ms {
            if let Some(ev) = v.frame(rms, run.t, Some(vec![run.t as f32])) {
                run.events.push((run.t, ev));
            }
            run.t += STEP;
            i += STEP;
        }
    }

    fn evs(run: &Run) -> Vec<VadEvent> {
        run.events.iter().map(|e| e.1).collect()
    }

    fn ready(opts: VadOptions) -> (Vad, Run) {
        let mut v = Vad::new(opts);
        let mut run = Run { t: 1000.0, events: vec![] };
        v.set_gate(false, run.t);
        assert_eq!(v.state(), VadState::Calibrating);
        feed(&mut v, &mut run, QUIET, 1010.0);
        assert_eq!(v.state(), VadState::Waiting);
        feed(&mut v, &mut run, QUIET, 300.0);
        run.events.clear();
        (v, run)
    }

    #[test]
    fn learns_the_room_in_the_first_second() {
        let mut v = Vad::new(HANDS_FREE);
        let mut run = Run { t: 0.0, events: vec![] };
        v.set_gate(false, 0.0);
        feed(&mut v, &mut run, 0.01, 900.0);
        assert_eq!(v.state(), VadState::Calibrating);
        feed(&mut v, &mut run, 0.01, 200.0);
        assert_eq!(v.state(), VadState::Waiting);
        assert!((v.noise_floor() - 0.01).abs() < 0.0005);
        assert!(run.events.is_empty());
        assert!((v.start_level() - 0.03).abs() < 0.0005);
    }

    #[test]
    fn doesnt_learn_the_room_is_loud_if_she_talks_straight_away() {
        let mut v = Vad::new(HANDS_FREE);
        let mut run = Run { t: 0.0, events: vec![] };
        v.set_gate(false, 0.0);
        feed(&mut v, &mut run, QUIET, 700.0);
        feed(&mut v, &mut run, VOICE, 310.0);
        assert_eq!(v.state(), VadState::Waiting);
        assert!(v.noise_floor() < 0.01);
    }

    #[test]
    fn starts_on_speech_not_on_quiet_sounds_or_a_click() {
        let (mut v, mut run) = ready(HANDS_FREE);
        feed(&mut v, &mut run, 0.012, 1000.0);
        feed(&mut v, &mut run, VOICE, 30.0);
        feed(&mut v, &mut run, QUIET, 400.0);
        assert!(run.events.is_empty());
        feed(&mut v, &mut run, VOICE, 200.0);
        assert_eq!(evs(&run), [VadEvent::Start]);
        assert!(v.in_turn());
    }

    #[test]
    fn keeps_the_pre_roll() {
        let (mut v, mut run) = ready(HANDS_FREE);
        let speech_at = run.t;
        feed(&mut v, &mut run, VOICE, 1000.0);
        feed(&mut v, &mut run, QUIET, 1500.0);
        let ends: Vec<_> = run.events.iter().filter(|e| e.1 == VadEvent::End).collect();
        assert_eq!(ends.len(), 1);
        let kept: Vec<f64> = v.take().iter().map(|s| s[0] as f64).collect();
        assert!(kept[0] <= speech_at - 280.0);
        assert!(kept[0] >= speech_at - 310.0);
        assert_eq!(*kept.last().unwrap(), ends[0].0);
    }

    #[test]
    fn ends_after_900ms_of_quiet_not_a_short_pause() {
        let (mut v, mut run) = ready(HANDS_FREE);
        feed(&mut v, &mut run, VOICE, 500.0);
        feed(&mut v, &mut run, QUIET, 600.0);
        feed(&mut v, &mut run, VOICE, 500.0);
        assert_eq!(evs(&run), [VadEvent::Start]);
        let quiet_from = run.t;
        feed(&mut v, &mut run, QUIET, 1500.0);
        let end = run.events.iter().find(|e| e.1 == VadEvent::End).unwrap();
        assert!(end.0 - quiet_from >= 900.0);
        assert!(end.0 - quiet_from < 1150.0);
        assert_eq!(v.state(), VadState::Waiting);
    }

    #[test]
    fn drops_a_bump() {
        let (mut v, mut run) = ready(HANDS_FREE);
        feed(&mut v, &mut run, VOICE, 140.0);
        feed(&mut v, &mut run, QUIET, 1200.0);
        assert_eq!(evs(&run), [VadEvent::Start, VadEvent::Drop]);
        assert!(v.take().is_empty());
        assert_eq!(v.state(), VadState::Waiting);
    }

    #[test]
    fn caps_a_turn() {
        let (mut v, mut run) = ready(VadOptions { max_turn_ms: 3000.0, ..HANDS_FREE });
        feed(&mut v, &mut run, VOICE, 3500.0);
        assert_eq!(&evs(&run)[..2], [VadEvent::Start, VadEvent::Max]);
        assert!(run.events[1].0 - run.events[0].0 <= 3000.0);
        const { assert!(MAX_TURN_MS < 120_000.0) };
    }

    #[test]
    fn never_listens_while_the_gate_is_shut() {
        let (mut v, mut run) = ready(HANDS_FREE);
        feed(&mut v, &mut run, VOICE, 300.0);
        assert!(v.in_turn());
        v.set_gate(true, run.t);
        assert_eq!(v.state(), VadState::Gated);
        feed(&mut v, &mut run, VOICE, 3000.0);
        feed(&mut v, &mut run, QUIET, 2000.0);
        assert_eq!(evs(&run), [VadEvent::Start]);
        assert!(v.take().is_empty());
    }

    #[test]
    fn listens_again_after_settling() {
        let (mut v, mut run) = ready(HANDS_FREE);
        v.set_gate(true, run.t);
        feed(&mut v, &mut run, VOICE, 1000.0);
        v.set_gate(false, run.t);
        assert_eq!(v.state(), VadState::Waiting);
        feed(&mut v, &mut run, VOICE, 200.0);
        feed(&mut v, &mut run, QUIET, 200.0);
        assert!(run.events.is_empty());
        feed(&mut v, &mut run, VOICE, 300.0);
        assert_eq!(evs(&run), [VadEvent::Start]);
    }

    #[test]
    fn opening_an_open_gate_changes_nothing() {
        let (mut v, mut run) = ready(HANDS_FREE);
        feed(&mut v, &mut run, VOICE, 300.0);
        v.set_gate(false, run.t);
        assert!(v.in_turn());
    }

    #[test]
    fn tap_to_talk_waits_then_ends_after_quiet() {
        let mut v = Vad::new(TAP_TO_TALK);
        let mut run = Run { t: 0.0, events: vec![] };
        v.force_start(0.0);
        assert!(v.in_turn());
        feed(&mut v, &mut run, QUIET, 3000.0);
        assert!(run.events.is_empty());
        feed(&mut v, &mut run, VOICE, 600.0);
        let quiet_from = run.t;
        feed(&mut v, &mut run, QUIET, 2000.0);
        let end = run.events.iter().find(|e| e.1 == VadEvent::End).unwrap();
        assert!(end.0 - quiet_from >= 1200.0);
        assert!(!v.take().is_empty());
    }

    #[test]
    fn tap_to_talk_is_capped() {
        let mut v = Vad::new(VadOptions { max_turn_ms: 2000.0, ..TAP_TO_TALK });
        let mut run = Run { t: 0.0, events: vec![] };
        v.force_start(0.0);
        feed(&mut v, &mut run, QUIET, 2500.0);
        assert_eq!(evs(&run), [VadEvent::Max]);
    }

    #[test]
    fn a_tap_in_hands_free_that_hears_nothing_gives_up() {
        let mut v = Vad::new(VadOptions { forced_wait_ms: 5000.0, ..HANDS_FREE });
        let mut run = Run { t: 0.0, events: vec![] };
        v.force_start(0.0);
        feed(&mut v, &mut run, QUIET, 6000.0);
        assert_eq!(evs(&run), [VadEvent::Drop]);
        assert!(v.take().is_empty());
        assert_eq!(v.state(), VadState::Gated);
        v.set_gate(false, run.t);
        assert_eq!(v.state(), VadState::Calibrating);
        assert!(TAP_TO_TALK.forced_wait_ms.is_infinite());
    }
}
