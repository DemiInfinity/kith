//! Calls with Pip (client/src/screens/Talk.tsx, lib/callSession.ts, callMac.ts, macVoice.ts).
//!
//! The call itself is kith-core's `talk::session::Session` (tested there), held here behind a mutex
//! so the microphone's thread can feed it frames. This file carries out what it asks for:
//!
//! - the microphone (services::AudioIo; macOS asks her the first time), opened only when she taps
//!   the mic or picks hands-free, and closed whenever the call doesn't need it;
//! - her turn: speech to text at home (POST /api/voice/stt), then the chat (a "talk" turn), then
//!   Pip's reply spoken: by the voice made on this Mac (Kokoro) a sentence at a time when it's
//!   ready, otherwise by the home voice (POST /api/voice/tts). The mouth follows the sound. No voice
//!   at all: the reply is written instead and "talked" for a moment;
//! - the call carries on while she looks around (the mini call over the page, talk.slint), and in
//!   its own small always-on-top window while Kith isn't the app in front (call-mini.slint);
//! - "Grown-up?" is one tap away during a call; opening it means Pip won't hang up.
//!
//! Also: hearing a voice before picking it (Edit Pip, Meet), the Mac voice's six British voices.

use crate::runtime::Ctx;
use crate::services::MicStream;
use crate::{AppWindow, CallMiniWindow, MacVoicePick, PersonalityStore, ShellStore, TalkStore};
use kith_core::http::ApiError;
use kith_core::talk::audio::{self, Mouth};
use kith_core::talk::call::{self, Corner, Mode, Phase, VoicePhase, VoiceStatus};
use kith_core::talk::session::{Effect, Session};
use kith_core::types::{AppHint, Me};
use slint::{ComponentHandle, Model, ModelRc, VecModel};
use std::cell::RefCell;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard};
use std::time::{Duration, Instant};

static CALL: LazyLock<Mutex<Session>> = LazyLock::new(|| Mutex::new(Session::default()));
static MIC: Mutex<Option<Box<dyn MicStream>>> = Mutex::new(None);
/// Stops Pip's voice (the call's, or a preview's).
static STOP: LazyLock<Mutex<Arc<AtomicBool>>> = LazyLock::new(Mutex::default);
static START: LazyLock<Instant> = LazyLock::new(Instant::now);
/// A redraw of her level or Pip's mouth is already on its way to the UI thread.
static LEVEL_QUEUED: AtomicBool = AtomicBool::new(false);
static PREVIEW_STOP: LazyLock<Mutex<Arc<AtomicBool>>> = LazyLock::new(Mutex::default);

thread_local! {
    static CLOCK: slint::Timer = slint::Timer::default();
    static WATCH: slint::Timer = slint::Timer::default();
    static MINI: RefCell<Option<CallMiniWindow>> = const { RefCell::new(None) };
    /// The page she was on before the call (Shrink goes back there).
    static BACK: RefCell<String> = RefCell::new("chat".into());
    static NAME: RefCell<String> = RefCell::new("Pip".into());
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn now() -> f64 {
    START.elapsed().as_secs_f64() * 1000.0
}

fn name() -> String {
    NAME.with(|n| n.borrow().clone())
}

/// Connects this area's store callbacks (once, at start-up).
pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    crate::features::mac::ensure_prefs(ctx);
    let p = crate::features::mac::prefs();
    *lock(&CALL) = Session::new(Mode::from_saved(&p.call_mode));
    let t = ui.global::<TalkStore>();
    t.set_corner(Corner::from_saved(&p.corner).as_str().into());
    t.set_mac_pick(call::mac_voice(&p.mac_voice).into());
    let picks = |r: &[(&str, &str)]| ModelRc::new(VecModel::from(r.iter().map(|(id, n)| MacVoicePick { id: (*id).into(), name: (*n).into() }).collect::<Vec<_>>()));
    t.set_mac_voices_a(picks(&call::MAC_VOICES[..3]));
    t.set_mac_voices_b(picks(&call::MAC_VOICES[3..]));

    let act = |ctx: &Ctx, f: fn(&mut Session, f64) -> Vec<Effect>| {
        let c = ctx.clone();
        move || {
            let fx = f(&mut lock(&CALL), now());
            if let Some(ui) = c.ui.upgrade() {
                run(&ui, &c, fx);
            }
        }
    };
    t.on_open(act(ctx, |s, n| {
        s.set_elsewhere(false);
        s.open(n)
    }));
    t.on_mic_tap(act(ctx, |s, n| s.mic_tap(n)));
    t.on_toggle_mute(act(ctx, |s, n| s.toggle_mute(n)));
    t.on_call_again(act(ctx, |s, n| s.call_again(n)));
    t.on_ask_help(act(ctx, |s, _| s.ask_help()));
    let c = ctx.clone();
    t.on_end_call(move || {
        if let Some(ui) = c.ui.upgrade() {
            end(&ui, &c, true);
        }
    });
    let c = ctx.clone();
    t.on_set_mode(move |m| {
        let fx = lock(&CALL).set_mode(Mode::from_saved(&m), now());
        if let Some(ui) = c.ui.upgrade() {
            run(&ui, &c, fx);
        }
    });
    let c = ctx.clone();
    t.on_leave(move || {
        if let Some(ui) = c.ui.upgrade() {
            let back = BACK.with(|b| b.borrow().clone());
            ui.global::<ShellStore>().invoke_navigate(back.into());
        }
    });
    let w = ui.as_weak();
    t.on_snapped(move |x, y, width, height| {
        let c = call::nearest_corner(x, y, width, height);
        crate::features::mac::save_prefs(|p| p.corner = c.as_str().into());
        if let Some(ui) = w.upgrade() {
            ui.global::<TalkStore>().set_corner(c.as_str().into());
        }
    });

    // Voice previews (Edit Pip, Meet).
    let c = ctx.clone();
    t.on_preview(move |v| preview_home(&c, v.to_string()));
    let c = ctx.clone();
    t.on_preview_mac(move |v| preview_mac(&c, v.to_string()));

    // The Mac voice says how it's coming.
    let c = ctx.clone();
    ctx.services.voice.on_change(Box::new(move |s| {
        c.on_ui(move |ui, _| show_voice(ui, s));
    }));
    show_voice(ui, ctx.services.voice.status());

    // Where she is (Shrink goes back there), and the mini window while Kith isn't in front.
    let c = ctx.clone();
    WATCH.with(|t| {
        t.start(slint::TimerMode::Repeated, Duration::from_millis(400), move || {
            if let Some(ui) = c.ui.upgrade() {
                watch(&ui, &c);
            }
        })
    });
    render(ui);
}

/// Someone signed in: who Pip is, and (Kith on this Mac) the Mac voice's offer.
pub fn signed_in(ui: &AppWindow, ctx: &Ctx, me: &Me) {
    NAME.with(|n| *n.borrow_mut() = if me.profile.name.is_empty() { "Pip".into() } else { me.profile.name.clone() });
    let t = ui.global::<TalkStore>();
    t.set_loaded(true);
    // The Mac voice is offered in Kith (the child's) only; it's fetched the first time it's wanted.
    if ctx.app == AppHint::Child && me.role == AppHint::Child {
        show_voice(ui, ctx.services.voice.status());
    } else {
        t.set_mac_offered(false);
    }
    render(ui);
}

/// Kith is quitting: end the call quietly.
pub fn app_going(ui: &AppWindow, ctx: &Ctx) {
    let fx = lock(&CALL).end(false, now());
    run(ui, ctx, fx);
}

/// Music started or stopped: Pip's status and the mini call.
pub fn music_changed(ui: &AppWindow) {
    crate::features::shell::show_doing(ui);
    render(ui);
}

fn show_voice(ui: &AppWindow, s: VoiceStatus) {
    let t = ui.global::<TalkStore>();
    let child = ui.global::<ShellStore>().get_role() == "child";
    t.set_mac_offered(child && s.offered() && s.phase != VoicePhase::Unsupported);
    t.set_voice_progress(call::voice_progress_text(&s, &name()).into());
    let none = VoiceStatus::default();
    t.set_footnote(call::footnote(if child { &s } else { &none }, &name()).into());
}

fn end(ui: &AppWindow, ctx: &Ctx, sound: bool) {
    let fx = lock(&CALL).end(sound, now());
    run(ui, ctx, fx);
    let s = ui.global::<ShellStore>();
    if s.get_section() == "talk" {
        s.invoke_navigate("chat".into());
    }
}

/// Carries out what the call asked for, then redraws.
fn run(ui: &AppWindow, ctx: &Ctx, fx: Vec<Effect>) {
    for e in fx {
        match e {
            Effect::OpenMic => open_mic(ctx),
            Effect::CloseMic => {
                lock(&MIC).take();
            }
            Effect::Send { pcm, call } => turn(ctx, pcm, call),
            Effect::StopVoice => lock(&STOP).store(true, Ordering::Relaxed),
            Effect::HangUpSound => {
                let c = ctx.clone();
                std::thread::spawn(move || {
                    let _ = c.services.audio.play(&audio::hang_up_sound(48_000), 48_000, &AtomicBool::new(false), &mut |_| {});
                });
            }
            Effect::PrepareMacVoice => {
                if ctx.app == AppHint::Child {
                    ctx.services.voice.prepare();
                }
            }
            Effect::OpenHelp => crate::features::help::open(ui, ""),
            Effect::SaveMode(m) => crate::features::mac::save_prefs(|p| p.call_mode = m.as_str().into()),
            // Handled where the turn is spoken.
            Effect::FakeTalk { .. } => {}
        }
    }
    let active = lock(&CALL).snap().active && lock(&CALL).snap().phase != Phase::Ended;
    CLOCK.with(|t| {
        if active && !t.running() {
            let c = ctx.clone();
            t.start(slint::TimerMode::Repeated, Duration::from_secs(1), move || {
                lock(&CALL).tick();
                if let Some(ui) = c.ui.upgrade() {
                    render(&ui);
                }
            });
        } else if !active {
            t.stop();
        }
    });
    render(ui);
}

/// Draws the call into TalkStore (and the mini window).
fn render(ui: &AppWindow) {
    let n = name();
    let (s, status, mouth, level) = {
        let mut c = lock(&CALL);
        c.take_dirty();
        (c.snap().clone(), c.status(&n), c.mouth, c.level)
    };
    let t = ui.global::<TalkStore>();
    t.set_active(s.active);
    t.set_phase(s.phase.as_str().into());
    t.set_mode(s.mode.as_str().into());
    t.set_muted(s.muted);
    t.set_ear(match s.ear {
        call::Ear::Off => "off",
        call::Ear::Start => "start",
        call::Ear::Ready => "ready",
        call::Ear::Open => "open",
    }
    .into());
    t.set_status(status.as_str().into());
    t.set_mic_label(call::mic_label(s.phase, s.mode, s.ear).into());
    t.set_mic_disabled(call::mic_disabled(s.phase));
    t.set_clock(call::clock(s.secs).into());
    t.set_heard(s.heard.as_str().into());
    t.set_said(s.said.as_str().into());
    t.set_err(s.err.as_str().into());
    let mood = call::face_mood(s.phase, s.mood);
    t.set_mood(mood.into());
    t.set_mouth(mouth);
    t.set_level(level);
    MINI.with(|m| {
        if let Some(w) = m.borrow().as_ref() {
            w.set_name(n.as_str().into());
            w.set_look(ui.global::<ShellStore>().get_look());
            w.set_mood(mood.into());
            w.set_mouth(mouth);
            w.set_status(status.as_str().into());
            w.set_muted(s.muted);
            w.set_ended(s.phase == Phase::Ended);
            w.set_live(s.phase == Phase::Listening);
            w.set_music(ui.global::<TalkStore>().get_music());
        }
    });
}

/// Only her level or Pip's mouth changed: one redraw at a time is queued from other threads.
fn queue_render(ctx: &Ctx) {
    if LEVEL_QUEUED.swap(true, Ordering::Relaxed) {
        return;
    }
    ctx.on_ui(|ui, _| {
        LEVEL_QUEUED.store(false, Ordering::Relaxed);
        render(ui);
    });
}

fn open_mic(ctx: &Ctx) {
    let c = ctx.clone();
    std::thread::spawn(move || {
        let fc = c.clone();
        let frame = Box::new(move |samples: Vec<f32>| {
            let (fx, glow, dirty) = {
                let mut s = lock(&CALL);
                let (fx, glow) = s.frame(samples, now());
                let dirty = s.take_dirty();
                (fx, glow, dirty)
            };
            if !fx.is_empty() || dirty {
                fc.on_ui(move |ui, ctx| run(ui, ctx, fx));
            } else if glow {
                queue_render(&fc);
            }
        });
        let r = c.services.audio.open_mic(frame);
        c.on_ui(move |ui, ctx| {
            let (ok, rate) = match r {
                Ok((stream, rate)) => {
                    *lock(&MIC) = Some(stream);
                    (true, rate)
                }
                Err(_) => (false, 0),
            };
            let fx = lock(&CALL).mic_opened(ok, rate, now());
            if !ok || fx.contains(&Effect::CloseMic) {
                lock(&MIC).take();
            }
            run(ui, ctx, fx);
        });
    });
}

/// Her turn: speech to text, the chat, then Pip's voice. Runs on a worker thread.
fn turn(ctx: &Ctx, pcm: Vec<u8>, call_no: u64) {
    let c = ctx.clone();
    std::thread::spawn(move || {
        let Some(client) = c.session.client() else { return };
        let failed = |e: ApiError| {
            c.on_ui(move |ui, ctx| {
                if e.signed_out() {
                    crate::features::shell::session_ended(ui, ctx);
                    return;
                }
                if let Some(told) = &e.told {
                    // "Told your grown-up": the Grown-up? sheet with Pip's words, never a red error.
                    crate::features::help::open_told(ui, told);
                    lock(&CALL).failed(call_no, "", now());
                } else {
                    lock(&CALL).failed(call_no, &e.message, now());
                }
                run(ui, ctx, vec![]);
            });
        };
        let text = match kith_core::api::voice::stt(&client, &pcm) {
            Ok(t) => t,
            Err(e) => return failed(e),
        };
        if !lock(&CALL).heard(call_no, &text, now()) {
            c.on_ui(|ui, ctx| run(ui, ctx, vec![]));
            return;
        }
        c.on_ui(|ui, ctx| {
            crate::features::shell::set_mood(ui, kith_core::types::Mood::Thinking);
            run(ui, ctx, vec![]);
        });
        let help = lock(&CALL).help_opened();
        let t = match kith_core::api::voice::turn(&client, &text, help, crate::features::mac::music_for_turn()) {
            Ok(t) => t,
            Err(e) => return failed(e),
        };
        // The reply is saved on the server either way; it's shown in the chat too.
        let shown = t.clone();
        c.on_ui(move |ui, _| {
            crate::features::shell::set_mood(ui, shown.mood);
            crate::features::chat::call_turn(ui, shown);
        });
        let stop = Arc::new(AtomicBool::new(false));
        *lock(&STOP) = stop.clone();
        let (play, fx) = lock(&CALL).replied(call_no, &t.reply.text, t.mood, t.open_help, now());
        let Some(play) = play else { return };
        c.on_ui(move |ui, ctx| run(ui, ctx, fx));
        let mouth = |v: f32| {
            if lock(&CALL).set_mouth(call_no, v) {
                queue_render(&c);
            }
        };
        let spoke = speak(&c, &client, &t.reply.text, Some(t.reply.id), None, &stop, &mouth);
        if lock(&CALL).call() != call_no {
            return;
        }
        if !spoke && !stop.load(Ordering::Relaxed) {
            // No voice: show the reply and "talk" it for a moment so it still feels like a call.
            let fx = lock(&CALL).no_voice(call_no, &t.reply.text, now());
            c.on_ui(move |ui, ctx| run(ui, ctx, vec![]));
            if let Some(Effect::FakeTalk { ms, .. }) = fx.first() {
                let until = Instant::now() + Duration::from_millis(*ms);
                let mut i = 0;
                while Instant::now() < until && !stop.load(Ordering::Relaxed) && lock(&CALL).call() == call_no {
                    mouth(call::FAKE_MOUTH[i % call::FAKE_MOUTH.len()]);
                    i += 1;
                    std::thread::sleep(Duration::from_millis(140));
                }
            }
        } else if spoke {
            lock(&CALL).audio_ran();
        }
        let end_call = t.end_call;
        c.on_ui(move |ui, ctx| {
            let fx = lock(&CALL).voice_done(call_no, play, end_call, now());
            run(ui, ctx, fx);
        });
    });
}

/// Speaks `text`: the Mac voice a sentence at a time when it's ready, else the home voice (the
/// reply by its id, or a voice's sample line). True if it was spoken (or stopped part-way).
fn speak(ctx: &Ctx, client: &kith_core::http::Client, text: &str, message: Option<i64>, preview: Option<&str>, stop: &AtomicBool, mouth: &dyn Fn(f32)) -> bool {
    let mac_voice = crate::features::mac::prefs().mac_voice;
    let voice = ctx.services.voice.as_ref();
    let mut home = ctx.app != AppHint::Child;
    if !home {
        let st = voice.status().phase;
        // Put away after a quiet while: it comes back for the next reply.
        if st == VoicePhase::Absent {
            voice.prepare();
        }
        home = st != VoicePhase::Ready;
    }
    if !home {
        let pieces = call::speech_chunks(text, 220);
        for (i, piece) in pieces.iter().enumerate() {
            if stop.load(Ordering::Relaxed) {
                return true;
            }
            let wav = voice.speak(piece, call::mac_voice(&mac_voice)).ok().and_then(|b| audio::parse_wav(&b));
            match wav {
                Some(w) => {
                    if !play_with_mouth(ctx, &w, stop, mouth) {
                        return i > 0;
                    }
                }
                // The first piece failed: nothing's been said, so the home voice says it all. Later: stop there.
                None if i == 0 => {
                    home = true;
                    break;
                }
                None => return true,
            }
        }
        if !home {
            return true;
        }
    }
    let wav = match (message, preview) {
        (Some(id), _) => kith_core::api::voice::tts(client, id),
        (None, Some(v)) => kith_core::api::voice::tts_preview(client, v),
        _ => return false,
    };
    match wav.ok().and_then(|b| audio::parse_wav(&b)) {
        Some(w) => play_with_mouth(ctx, &w, stop, mouth),
        None => false,
    }
}

/// Plays a WAV with the mouth following its loudness (audio.ts playWithMouth).
fn play_with_mouth(ctx: &Ctx, w: &audio::Wav, stop: &AtomicBool, mouth: &dyn Fn(f32)) -> bool {
    let mut m = Mouth::default();
    let mut last = Instant::now() - Duration::from_secs(1);
    let ok = ctx
        .services
        .audio
        .play(&w.samples, w.rate, stop, &mut |pos| {
            if last.elapsed() >= Duration::from_millis(33) {
                last = Instant::now();
                mouth(m.at(&w.samples, pos, w.rate));
            }
        })
        .is_ok();
    mouth(0.0);
    ok
}

// ── Hearing a voice before picking it ──

fn preview_home(ctx: &Ctx, voice: String) {
    run_preview(ctx, voice.clone(), move |c, client, stop, mouth| {
        speak_home_preview(c, client, &voice, stop, mouth);
    });
}

fn speak_home_preview(ctx: &Ctx, client: &kith_core::http::Client, voice: &str, stop: &AtomicBool, mouth: &dyn Fn(f32)) {
    // Voices not set up yet: picking still works.
    if let Some(w) = kith_core::api::voice::tts_preview(client, voice).ok().and_then(|b| audio::parse_wav(&b)) {
        play_with_mouth(ctx, &w, stop, mouth);
    }
}

fn preview_mac(ctx: &Ctx, id: String) {
    crate::features::mac::save_prefs(|p| p.mac_voice = id.clone());
    let sample = ctx.ui.upgrade().map(|ui| ui.global::<PersonalityStore>().get_sample().to_string()).unwrap_or_default();
    let home_voice = ctx.ui.upgrade().map(|ui| ui.global::<PersonalityStore>().get_voices().iter().find(|v| v.on).map(|v| v.name.to_string()).unwrap_or_default()).unwrap_or_default();
    if let Some(ui) = ctx.ui.upgrade() {
        ui.global::<TalkStore>().set_mac_pick(id.as_str().into());
    }
    run_preview(ctx, id.clone(), move |c, client, stop, mouth| {
        // Wait for the voice if it's still loading (about a minute the first time), then speak.
        let voice = c.services.voice.as_ref();
        voice.prepare();
        let until = Instant::now() + Duration::from_secs(120);
        while matches!(voice.status().phase, VoicePhase::Absent | VoicePhase::Downloading | VoicePhase::Loading) && Instant::now() < until && !stop.load(Ordering::Relaxed) {
            std::thread::sleep(Duration::from_millis(250));
        }
        let ready = voice.status().phase == VoicePhase::Ready;
        let spoken = ready && {
            let pieces = call::speech_chunks(&sample, 220);
            let mut ok = !pieces.is_empty();
            for p in pieces {
                match voice.speak(&p, &id).ok().and_then(|b| audio::parse_wav(&b)) {
                    Some(w) => {
                        play_with_mouth(c, &w, stop, mouth);
                    }
                    None => {
                        ok = false;
                        break;
                    }
                }
            }
            ok
        };
        if !spoken && !home_voice.is_empty() {
            speak_home_preview(c, client, &home_voice, stop, mouth);
        }
    });
}

/// One preview at a time: the one before stops; the voice's name shows as playing meanwhile.
fn run_preview(ctx: &Ctx, voice: String, job: impl FnOnce(&Ctx, &kith_core::http::Client, &AtomicBool, &dyn Fn(f32)) + Send + 'static) {
    let stop = Arc::new(AtomicBool::new(false));
    let before = std::mem::replace(&mut *lock(&PREVIEW_STOP), stop.clone());
    before.store(true, Ordering::Relaxed);
    if let Some(ui) = ctx.ui.upgrade() {
        ui.global::<TalkStore>().set_playing(voice.as_str().into());
    }
    let c = ctx.clone();
    std::thread::spawn(move || {
        let Some(client) = c.session.client() else { return };
        let c2 = c.clone();
        let mouth = move |v: f32| {
            c2.on_ui(move |ui, _| ui.global::<TalkStore>().set_preview_mouth(v));
        };
        job(&c, &client, &stop, &mouth);
        if !stop.load(Ordering::Relaxed) {
            c.on_ui(move |ui, _| {
                let t = ui.global::<TalkStore>();
                if t.get_playing() == voice.as_str() {
                    t.set_playing("".into());
                }
                t.set_preview_mouth(0.0);
            });
        }
    });
}

// ── Where she is, and the mini window ──

fn watch(ui: &AppWindow, ctx: &Ctx) {
    use slint::winit_030::WinitWindowAccessor;
    let section = ui.global::<ShellStore>().get_section().to_string();
    if section != "talk" {
        BACK.with(|b| *b.borrow_mut() = section.clone());
    }
    let running = {
        let c = lock(&CALL);
        c.snap().active && c.snap().phase != Phase::Ended
    };
    // Pip said goodbye while she was elsewhere: the mini call says so, then closes by itself.
    // (The web waits 10 seconds; the clock here is this watch.)
    ended_elsewhere(ui, ctx, &section);
    let child = ctx.app == AppHint::Child;
    let main_front = ui.window().is_visible() && !ui.window().is_minimized() && ui.window().with_winit_window(|w| w.has_focus()).unwrap_or(true);
    let mini_focused = MINI.with(|m| m.borrow().as_ref().and_then(|w| w.window().with_winit_window(|w| w.has_focus())).unwrap_or(false));
    let want = child && running && !main_front;
    let shown = MINI.with(|m| m.borrow().as_ref().is_some_and(|w| w.window().is_visible()));
    if want && !shown {
        show_mini(ui, ctx);
    } else if !want && shown && !mini_focused {
        MINI.with(|m| {
            if let Some(w) = m.borrow().as_ref() {
                let _ = w.hide();
            }
        });
        lock(&CALL).set_elsewhere(false);
    }
}

static ENDED_AT: Mutex<Option<Instant>> = Mutex::new(None);

fn ended_elsewhere(ui: &AppWindow, ctx: &Ctx, section: &str) {
    let ended = lock(&CALL).snap().phase == Phase::Ended && lock(&CALL).snap().active;
    let mut at = lock(&ENDED_AT);
    if !ended || section == "talk" {
        *at = None;
        return;
    }
    let since = *at.get_or_insert_with(Instant::now);
    if since.elapsed() >= Duration::from_secs(10) {
        *at = None;
        drop(at);
        let fx = lock(&CALL).end(false, now());
        run(ui, ctx, fx);
    }
}

fn show_mini(ui: &AppWindow, ctx: &Ctx) {
    use slint::winit_030::WinitWindowAccessor;
    let made = MINI.with(|m| m.borrow().is_some());
    if !made {
        let Ok(w) = CallMiniWindow::new() else { return };
        let c = ctx.clone();
        w.on_open_main(move || {
            if let Some(ui) = c.ui.upgrade() {
                crate::features::mac::show_main(&ui);
            }
        });
        let c = ctx.clone();
        w.on_mute(move || {
            let fx = lock(&CALL).toggle_mute(now());
            if let Some(ui) = c.ui.upgrade() {
                run(&ui, &c, fx);
            }
        });
        let c = ctx.clone();
        w.on_end(move || {
            if let Some(ui) = c.ui.upgrade() {
                end(&ui, &c, true);
            }
            MINI.with(|m| {
                if let Some(w) = m.borrow().as_ref() {
                    let _ = w.hide();
                }
            });
        });
        let weak = w.as_weak();
        w.on_drag_by(move |_, _| {
            if let Some(w) = weak.upgrade() {
                w.window().with_winit_window(|w| {
                    let _ = w.drag_window();
                });
            }
        });
        MINI.with(|m| *m.borrow_mut() = Some(w));
    }
    MINI.with(|m| {
        let b = m.borrow();
        let Some(w) = b.as_ref() else { return };
        // Bottom right of the screen Kith is on, clear of the Dock.
        let place = ui.window().with_winit_window(|mw| {
            mw.current_monitor().map(|mon| {
                let s = mon.scale_factor();
                let size = mon.size().to_logical::<f64>(s);
                let pos = mon.position().to_logical::<f64>(s);
                slint::LogicalPosition::new((pos.x + size.width - 220.0 - 20.0) as f32, (pos.y + size.height - 360.0 - 100.0) as f32)
            })
        });
        if let Some(Some(p)) = place {
            w.window().set_position(p);
        }
        let _ = w.show();
        w.window().with_winit_window(|win| {
            all_spaces(win);
        });
    });
    // Only one Pip moves at a time.
    lock(&CALL).set_elsewhere(true);
    render(ui);
}

/// Debug builds: a call in a given state for screenshots (devdrive.rs `talk=`), with no
/// microphone or voice: "words" (both sides' words and the written-instead note), "ended" (Pip
/// hung up), "nomic" (the microphone isn't allowed).
#[cfg(debug_assertions)]
pub fn dev_show(ui: &AppWindow, what: &str) {
    let n = now();
    {
        let mut s = lock(&CALL);
        s.open(n);
        let c = s.call();
        match what {
            "ended" => {
                let (p, _) = s.replied(c, "Bye for now! Talk soon.", kith_core::types::Mood::Happy, false, n);
                s.voice_done(c, p.unwrap_or(0), true, n);
            }
            "nomic" => {
                s.mic_tap(n);
                s.mic_opened(false, 0, n);
            }
            _ => {
                s.heard(c, "Can you help me with my fractions homework?", n);
                s.replied(c, "Of course! Fractions are just parts of a whole. What’s the first question?", kith_core::types::Mood::Happy, false, n);
                s.no_voice(c, "", n);
            }
        }
    }
    render(ui);
}

/// On whichever space she's on (NSWindowCollectionBehaviorCanJoinAllSpaces), as mini.rs has it.
fn all_spaces(win: &slint::winit_030::winit::window::Window) {
    #[cfg(target_os = "macos")]
    {
        use slint::winit_030::winit::raw_window_handle::{HasWindowHandle, RawWindowHandle};
        let Ok(h) = win.window_handle() else { return };
        if let RawWindowHandle::AppKit(a) = h.as_raw() {
            let view = a.ns_view.as_ptr() as *mut objc2::runtime::AnyObject;
            unsafe {
                let nswin: *mut objc2::runtime::AnyObject = objc2::msg_send![view, window];
                if !nswin.is_null() {
                    let _: () = objc2::msg_send![nswin, setCollectionBehavior: 1usize];
                }
            }
        }
    }
}
