//! Pip's voice made on this Mac (Kith, the child's app, on Apple silicon; never Kith Parent):
//! Kokoro-82M run with ONNX Runtime, ported from mac/src-tauri/src/voice.rs and kokoro.rs. The
//! download, its checks, the text pieces, the mouth shapes and the WAV are in kith-core
//! (talk/kokoro.rs, talk/call.rs); this is the state and the model run.
//!
//! - Nothing happens until it's wanted (a call, or the voice picker). The first time, the model is
//!   fetched from Hugging Face and checked (kith_core::talk::kokoro); if the Tauri Mac app already
//!   has it, that copy is used and it isn't fetched twice.
//! - Too slow to keep up (measured as it goes), and it stands aside for the home voice.
//! - After 15 quiet minutes the model is put away to free memory; it comes back from the files
//!   already here the next time it's wanted.

use super::Voice;
use kith_core::talk::call::{after_sentence, VoicePhase, VoiceStatus, DEFAULT_MAC_VOICE, MAC_VOICES, TOO_SLOW};
use kith_core::talk::kokoro;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// Not used for this long: the model (a few hundred MB) is put away until it's next wanted.
const IDLE: Duration = Duration::from_secs(15 * 60);

/// The model and the six voices' style vectors, once loaded.
#[cfg(target_arch = "aarch64")]
type Loaded = (engine::Engine, std::collections::HashMap<String, Vec<f32>>);

type Listener = Box<dyn Fn(VoiceStatus) + Send + Sync>;

struct Live {
    status: VoiceStatus,
    /// Sentences timed since loading.
    timed: u32,
    used: Option<Instant>,
}

pub struct MacVoice {
    live: Arc<Mutex<Live>>,
    folder: PathBuf,
    listeners: Arc<Mutex<Vec<Listener>>>,
    #[cfg(target_arch = "aarch64")]
    engine: Arc<Mutex<Option<Loaded>>>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// The Tauri Mac app's copy of the model, if it has one (so it isn't fetched twice).
fn others() -> Vec<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    vec![home.join("Library/Application Support/app.kith.mac").join(kokoro::FOLDER)]
}

impl MacVoice {
    /// `supported`: the child's app on Apple silicon.
    pub fn new(config_dir: PathBuf, supported: bool) -> MacVoice {
        let phase = if supported && cfg!(target_arch = "aarch64") { VoicePhase::Absent } else { VoicePhase::Unsupported };
        let v = MacVoice {
            live: Arc::new(Mutex::new(Live { status: VoiceStatus { phase, progress: 0.0, rtf: None }, timed: 0, used: None })),
            folder: config_dir.join(kokoro::FOLDER),
            listeners: Arc::default(),
            #[cfg(target_arch = "aarch64")]
            engine: Arc::default(),
        };
        v.watch_idle();
        v
    }

    fn set(live: &Mutex<Live>, listeners: &Mutex<Vec<Listener>>, f: impl FnOnce(&mut Live)) {
        let st = {
            let mut l = lock(live);
            f(&mut l);
            l.status
        };
        for f in lock(listeners).iter() {
            f(st);
        }
    }

    /// Puts the model away after a quiet while (it comes back when it's next wanted).
    fn watch_idle(&self) {
        #[cfg(target_arch = "aarch64")]
        {
            let (live, engine, listeners) = (self.live.clone(), self.engine.clone(), self.listeners.clone());
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_secs(60));
                let quiet = {
                    let l = lock(&live);
                    l.status.phase == VoicePhase::Ready && l.used.is_some_and(|u| u.elapsed() > IDLE)
                };
                if quiet {
                    *lock(&engine) = None;
                    MacVoice::set(&live, &listeners, |l| l.status.phase = VoicePhase::Absent);
                }
            });
        }
    }
}

impl Voice for MacVoice {
    fn status(&self) -> VoiceStatus {
        lock(&self.live).status
    }

    fn on_change(&self, f: Listener) {
        lock(&self.listeners).push(f);
    }

    fn prepare(&self) {
        {
            let mut l = lock(&self.live);
            // Already on its way, ready, or not for this Mac.
            if !matches!(l.status.phase, VoicePhase::Absent | VoicePhase::Failed) {
                return;
            }
            l.status.phase = VoicePhase::Loading;
        }
        #[cfg(target_arch = "aarch64")]
        {
            let (live, listeners, engine, ours) = (self.live.clone(), self.listeners.clone(), self.engine.clone(), self.folder.clone());
            std::thread::spawn(move || {
                let r = (|| -> Result<(), String> {
                    let dir = match kokoro::ready_folder(&ours, &others()) {
                        Some(d) => d,
                        None => {
                            MacVoice::set(&live, &listeners, |l| {
                                l.status.phase = VoicePhase::Downloading;
                                l.status.progress = 0.0;
                            });
                            kokoro::fetch_missing(&ours, |p| MacVoice::set(&live, &listeners, |l| l.status.progress = p))?;
                            ours.clone()
                        }
                    };
                    MacVoice::set(&live, &listeners, |l| {
                        l.status.phase = VoicePhase::Loading;
                        l.status.progress = 1.0;
                    });
                    let mut e = engine::Engine::load(&kokoro::local(&dir, &kokoro::MODEL))?;
                    let mut voices = std::collections::HashMap::new();
                    for (id, a) in kokoro::VOICES {
                        let bytes = std::fs::read(kokoro::local(&dir, a)).map_err(|e| e.to_string())?;
                        voices.insert(id.to_string(), kokoro::read_voice(&bytes)?);
                    }
                    // Warm up, then time a sentence: a Mac that can't keep up uses the home voice.
                    let v = &voices[DEFAULT_MAC_VOICE];
                    e.speak("Hello!", v, 1.0)?;
                    let t = Instant::now();
                    let (samples, _) = e.speak("It's really lovely to hear from you today.", v, 1.0)?;
                    let rtf = t.elapsed().as_secs_f32() / (samples.len().max(1) as f32 / kokoro::SAMPLE_RATE as f32);
                    let slow = rtf > TOO_SLOW;
                    if !slow {
                        *lock(&engine) = Some((e, voices));
                    }
                    MacVoice::set(&live, &listeners, |l| {
                        l.status.rtf = Some(rtf);
                        l.timed = 0;
                        l.used = Some(Instant::now());
                        l.status.phase = if slow { VoicePhase::Slow } else { VoicePhase::Ready };
                    });
                    Ok(())
                })();
                if let Err(e) = r {
                    eprintln!("[kith] Pip's voice isn't ready: {e}");
                    MacVoice::set(&live, &listeners, |l| l.status.phase = VoicePhase::Failed);
                }
            });
        }
    }

    #[cfg(target_arch = "aarch64")]
    fn speak(&self, text: &str, voice: &str) -> Result<Vec<u8>, String> {
        if lock(&self.live).status.phase != VoicePhase::Ready {
            return Err("not-ready".into());
        }
        let text: String = text.chars().take(1000).collect();
        let mut guard = lock(&self.engine);
        let (engine, voices) = guard.as_mut().ok_or("not-ready")?;
        let v = voices.get(voice).or_else(|| voices.get(DEFAULT_MAC_VOICE)).ok_or("not-ready")?;
        let t = Instant::now();
        let (samples, phonemes) = engine.speak(&text, v, 1.0)?;
        drop(guard);
        let secs = samples.len() as f32 / kokoro::SAMPLE_RATE as f32;
        if secs > 0.5 {
            let rtf = t.elapsed().as_secs_f32() / secs;
            MacVoice::set(&self.live, &self.listeners, |l| {
                let (avg, slow) = after_sentence(l.status.rtf, l.timed, rtf);
                l.status.rtf = Some(avg);
                l.timed += 1;
                l.used = Some(Instant::now());
                if slow {
                    l.status.phase = VoicePhase::Slow;
                }
            });
        }
        // The mouth shapes ride along in the WAV (a "kvis" chunk), keyed to the audio.
        Ok(kokoro::wav_with_visemes(&samples, &kokoro::viseme_timeline(&phonemes, &samples)))
    }
}

/// The six British voices, for the picker.
pub fn voices() -> &'static [(&'static str, &'static str)] {
    MAC_VOICES
}

#[cfg(target_arch = "aarch64")]
mod engine {
    use kith_core::talk::kokoro::{fit, style, tokens, STYLE};
    use ort::session::{builder::GraphOptimizationLevel, Session};
    use ort::value::Tensor;
    use std::path::Path;

    /// Words misaki doesn't know (made-up names, mostly): put together from the parts it does
    /// know, or spelt out if it's short and in capitals. Better a guess than a gap.
    struct Guess(misaki_rs::G2P);

    impl Guess {
        fn known(&self, piece: &str) -> Option<String> {
            let (ps, _) = self.0.g2p(piece).ok()?;
            let ps = ps.trim().to_string();
            (!ps.is_empty() && !ps.contains(&self.0.unk)).then_some(ps)
        }
    }

    impl misaki_rs::Fallback for Guess {
        fn phonemize(&self, word: &str) -> Result<String, misaki_rs::fallback::FallbackError> {
            let none = || misaki_rs::fallback::FallbackError::NoPhonemes { word: word.to_string() };
            let letters: Vec<char> = word.chars().filter(|c| c.is_alphabetic()).collect();
            if letters.is_empty() {
                return Err(none());
            }
            if letters.len() <= 5 && letters.iter().all(|c| c.is_uppercase()) {
                let spelt = letters.iter().map(|c| c.to_string()).collect::<Vec<_>>().join(" ");
                return self.known(&spelt).ok_or_else(none);
            }
            if let Some(ps) = self.known(&word.to_lowercase()) {
                return Ok(ps);
            }
            // Longest known pieces from the left (at least three letters), skipping a letter when nothing fits.
            let lower: Vec<char> = word.to_lowercase().chars().filter(|c| c.is_alphabetic()).collect();
            let mut parts = Vec::new();
            let mut i = 0;
            while i < lower.len() {
                let mut found = None;
                for j in (i + 3..=lower.len()).rev() {
                    let piece: String = lower[i..j].iter().collect();
                    if let Some(ps) = self.known(&piece) {
                        found = Some((j, ps));
                        break;
                    }
                }
                match found {
                    Some((j, ps)) => {
                        parts.push(ps.replace(' ', ""));
                        i = j;
                    }
                    None => i += 1,
                }
            }
            if parts.is_empty() { Err(none()) } else { Ok(parts.concat()) }
        }
    }

    /// British English, as Kokoro's British voices expect.
    pub fn phonemiser() -> misaki_rs::G2P {
        let guess = Guess(misaki_rs::G2P::new(misaki_rs::Language::EnglishGB));
        misaki_rs::G2P::with_fallback(misaki_rs::Language::EnglishGB, Some(Box::new(guess)))
    }

    pub fn phonemes(g2p: &misaki_rs::G2P, text: &str) -> String {
        match g2p.g2p(text) {
            Ok((ps, _)) => ps.replace(&g2p.unk, "").trim().to_string(),
            Err(_) => String::new(),
        }
    }

    pub struct Engine {
        session: Session,
        g2p: misaki_rs::G2P,
        names: [String; 4],
    }

    impl Engine {
        pub fn load(model: &Path) -> Result<Engine, String> {
            let env = ort::init().with_name("kith-voice").build().map_err(|e| e.to_string())?;
            let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).clamp(2, 8);
            let session = Session::builder(&env)
                .map_err(|e| e.to_string())?
                .with_optimization_level(GraphOptimizationLevel::Level3)
                .map_err(|e| e.to_string())?
                .with_intra_threads(threads)
                .map_err(|e| e.to_string())?
                .commit_from_file(model)
                .map_err(|e| e.to_string())?;
            let input = |want: &str, i: usize| {
                session.inputs().iter().map(|o| o.name().to_string()).find(|n| n.contains(want)).or_else(|| session.inputs().get(i).map(|o| o.name().to_string()))
            };
            let ids = input("input", 0).ok_or("The voice model has no inputs.")?;
            let style = input("style", 1).ok_or("The voice model has no style input.")?;
            let speed = input("speed", 2).ok_or("The voice model has no speed input.")?;
            let out = session.outputs().first().map(|o| o.name().to_string()).ok_or("The voice model has no output.")?;
            Ok(Engine { session, g2p: phonemiser(), names: [ids, style, speed, out] })
        }

        /// One chunk of text, spoken in `voice`, as 24 kHz samples, with the phonemes it was made from.
        pub fn speak(&mut self, text: &str, voice: &[f32], speed: f32) -> Result<(Vec<f32>, String), String> {
            let mut all = Vec::new();
            let phonemes = phonemes(&self.g2p, text);
            for part in fit(&phonemes) {
                let inner = tokens(&part);
                let n = inner.len();
                let mut ids = Vec::with_capacity(n + 2);
                ids.push(0i64);
                ids.extend(inner);
                ids.push(0);
                let len = ids.len() as i64;
                let ids = Tensor::from_array(([1i64, len], ids)).map_err(|e| e.to_string())?;
                let st = Tensor::from_array(([1i64, STYLE as i64], style(voice, n).to_vec())).map_err(|e| e.to_string())?;
                let sp = Tensor::from_array(([1i64], vec![speed])).map_err(|e| e.to_string())?;
                let [a, b, c, out] = &self.names;
                let outputs = self.session.run(ort::inputs![a.as_str() => ids, b.as_str() => st, c.as_str() => sp]).map_err(|e| e.to_string())?;
                let (_, wave) = outputs[out.as_str()].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
                all.extend_from_slice(wave);
            }
            Ok((all, phonemes))
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn british_phonemes_and_a_guess_for_made_up_words() {
            let g = phonemiser();
            let ps = phonemes(&g, "Hello there, how was school?");
            assert!(!ps.is_empty() && !ps.contains('❓'), "{ps}");
            assert!(!phonemes(&g, "Zorblewick").is_empty());
        }

        /// Speaks with the real downloaded voice (by hand: cargo test real_mac_voice -- --ignored).
        #[test]
        #[ignore]
        fn real_mac_voice() {
            let home = std::path::PathBuf::from(std::env::var("HOME").unwrap());
            let dir = kith_core::talk::kokoro::ready_folder(&home.join("Library/Application Support/app.kith.desktop/kokoro-v1.0"), &super::super::others()).expect("the model somewhere");
            let mut e = Engine::load(&kith_core::talk::kokoro::local(&dir, &kith_core::talk::kokoro::MODEL)).unwrap();
            let v = kith_core::talk::kokoro::read_voice(&std::fs::read(kith_core::talk::kokoro::local(&dir, &kith_core::talk::kokoro::VOICES[0].1)).unwrap()).unwrap();
            let (s, _) = e.speak("Fractions again? Easy. We'll have them sorted in no time.", &v, 1.0).unwrap();
            assert!(s.iter().fold(0f32, |m, x| m.max(x.abs())) > 0.01, "silent");
        }
    }
}
