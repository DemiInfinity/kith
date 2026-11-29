//! The microphone and the speakers for calls (cpal, Core Audio underneath): the web's MicStream
//! and playWithMouth without a browser. Nothing is recorded to disk: her turn is held in memory by
//! the call (kith-core talk/session.rs) and sent only to the family's own speech to text.
//!
//! cpal's streams can't move between threads on the Mac, so each one lives on its own thread: the
//! microphone's until `MicStream` is dropped, a sound's until it has played (or is stopped).

use super::{AudioIo, MicStream};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// About 21 ms at 48 kHz: the size of the frames the web's pcm worklet hands over.
const FRAME: usize = 1024;

pub struct CpalAudio;

struct Mic {
    stop: mpsc::Sender<()>,
}
impl MicStream for Mic {}
impl Drop for Mic {
    fn drop(&mut self) {
        let _ = self.stop.send(());
    }
}

/// macOS's answer about the microphone (AVCaptureDevice), without asking: 0 not asked, 1
/// restricted, 2 denied, 3 allowed.
#[cfg(target_os = "macos")]
fn mic_permission() -> isize {
    use objc2::runtime::AnyClass;
    use objc2_foundation::NSString;
    #[link(name = "AVFoundation", kind = "framework")]
    unsafe extern "C" {}
    let Some(cls) = AnyClass::get(c"AVCaptureDevice") else { return 3 };
    let audio = NSString::from_str("soun"); // AVMediaTypeAudio
    unsafe { objc2::msg_send![cls, authorizationStatusForMediaType: &*audio] }
}

/// Asks her (macOS's own prompt, with the words in Info.plist), the first time only. True: allowed.
#[cfg(target_os = "macos")]
fn ask_mic() -> bool {
    use objc2::runtime::{AnyClass, Bool};
    use objc2_foundation::NSString;
    let Some(cls) = AnyClass::get(c"AVCaptureDevice") else { return false };
    let audio = NSString::from_str("soun");
    let (tx, rx) = mpsc::channel::<bool>();
    let tx = Mutex::new(tx);
    let block = block2::RcBlock::new(move |granted: Bool| {
        let _ = tx.lock().map(|t| t.send(granted.as_bool()));
    });
    unsafe {
        let _: () = objc2::msg_send![cls, requestAccessForMediaType: &*audio, completionHandler: &*block];
    }
    rx.recv_timeout(Duration::from_secs(120)).unwrap_or(false)
}

#[cfg(not(target_os = "macos"))]
fn mic_permission() -> isize {
    3
}

#[cfg(not(target_os = "macos"))]
fn ask_mic() -> bool {
    true
}

fn mono(data: &[f32], channels: usize) -> impl Iterator<Item = f32> + '_ {
    data.chunks(channels.max(1)).map(|c| c.iter().sum::<f32>() / c.len() as f32)
}

impl AudioIo for CpalAudio {
    fn mic_refused(&self) -> bool {
        matches!(mic_permission(), 1 | 2)
    }

    fn open_mic(&self, mut frame: Box<dyn FnMut(Vec<f32>) + Send>) -> Result<(Box<dyn MicStream>, u32), String> {
        match mic_permission() {
            1 | 2 => return Err("not allowed".into()),
            0 if !ask_mic() => return Err("not allowed".into()),
            _ => {}
        }
        let (ready_tx, ready_rx) = mpsc::channel::<Result<u32, String>>();
        let (stop_tx, stop_rx) = mpsc::channel::<()>();
        std::thread::Builder::new()
            .name("kith-mic".into())
            .spawn(move || {
                let host = cpal::default_host();
                let Some(dev) = host.default_input_device() else {
                    let _ = ready_tx.send(Err("There's no microphone.".into()));
                    return;
                };
                let cfg = match dev.default_input_config() {
                    Ok(c) => c,
                    Err(e) => {
                        let _ = ready_tx.send(Err(e.to_string()));
                        return;
                    }
                };
                let rate = cfg.sample_rate().0;
                let ch = cfg.channels() as usize;
                let mut buf: Vec<f32> = Vec::with_capacity(FRAME * 2);
                let mut push = move |it: &mut dyn Iterator<Item = f32>| {
                    buf.extend(it);
                    while buf.len() >= FRAME {
                        let rest = buf.split_off(FRAME);
                        frame(std::mem::replace(&mut buf, rest));
                    }
                };
                let err = |e| eprintln!("[kith] microphone: {e}");
                let stream = match cfg.sample_format() {
                    cpal::SampleFormat::F32 => dev.build_input_stream(&cfg.into(), move |d: &[f32], _: &_| push(&mut mono(d, ch)), err, None),
                    cpal::SampleFormat::I16 => dev.build_input_stream(
                        &cfg.into(),
                        move |d: &[i16], _: &_| {
                            let f: Vec<f32> = d.iter().map(|s| *s as f32 / 32768.0).collect();
                            push(&mut mono(&f, ch))
                        },
                        err,
                        None,
                    ),
                    other => {
                        let _ = ready_tx.send(Err(format!("The microphone gives {other:?} samples.")));
                        return;
                    }
                };
                let stream = match stream.and_then(|s| s.play().map(|_| s).map_err(|e| cpal::BuildStreamError::BackendSpecific { err: cpal::BackendSpecificError { description: e.to_string() } })) {
                    Ok(s) => s,
                    Err(e) => {
                        let _ = ready_tx.send(Err(e.to_string()));
                        return;
                    }
                };
                let _ = ready_tx.send(Ok(rate));
                let _ = stop_rx.recv(); // until the call closes the mic (or drops it)
                drop(stream);
            })
            .map_err(|e| e.to_string())?;
        let rate = ready_rx.recv_timeout(Duration::from_secs(20)).map_err(|_| "The microphone didn't start.".to_string())??;
        Ok((Box::new(Mic { stop: stop_tx }), rate))
    }

    fn play(&self, samples: &[f32], rate: u32, stop: &AtomicBool, at: &mut dyn FnMut(usize)) -> Result<(), String> {
        if samples.is_empty() {
            return Ok(());
        }
        let host = cpal::default_host();
        let dev = host.default_output_device().ok_or("There are no speakers.")?;
        let cfg = dev.default_output_config().map_err(|e| e.to_string())?;
        let out_rate = cfg.sample_rate().0;
        let ch = cfg.channels() as usize;
        // Resampled once for the speakers; positions reported in the original's samples.
        let data = Arc::new(kith_core::talk::audio::resample(samples, rate, out_rate));
        let pos = Arc::new(AtomicUsize::new(0));
        let done = Arc::new(AtomicBool::new(false));
        let failed: Arc<Mutex<Option<String>>> = Arc::default();
        let (d2, p2, f2) = (data.clone(), pos.clone(), done.clone());
        let mut fill = move |out: &mut [f32]| {
            let mut p = p2.load(Ordering::Relaxed);
            for frame in out.chunks_mut(ch.max(1)) {
                let v = d2.get(p).copied().unwrap_or(0.0);
                frame.fill(v);
                p += 1;
            }
            p2.store(p.min(d2.len()), Ordering::Relaxed);
            if p >= d2.len() {
                f2.store(true, Ordering::Relaxed);
            }
        };
        let f3 = failed.clone();
        let err = move |e: cpal::StreamError| {
            if let Ok(mut f) = f3.lock() {
                *f = Some(e.to_string());
            }
        };
        let stream = match cfg.sample_format() {
            cpal::SampleFormat::F32 => {
                dev.build_output_stream(&cfg.into(), move |d: &mut [f32], _: &_| fill(d), err, None)
            }
            cpal::SampleFormat::I16 => {
                let mut tmp = Vec::new();
                dev.build_output_stream(
                    &cfg.into(),
                    move |d: &mut [i16], _: &_| {
                        tmp.resize(d.len(), 0.0);
                        fill(&mut tmp);
                        for (o, s) in d.iter_mut().zip(&tmp) {
                            *o = (s.clamp(-1.0, 1.0) * 32767.0) as i16;
                        }
                    },
                    err,
                    None,
                )
            }
            other => return Err(format!("The speakers want {other:?} samples.")),
        }
        .map_err(|e| e.to_string())?;
        stream.play().map_err(|e| e.to_string())?;
        let ratio = rate as f64 / out_rate as f64;
        while !done.load(Ordering::Relaxed) && !stop.load(Ordering::Relaxed) {
            if let Some(e) = failed.lock().ok().and_then(|f| f.clone()) {
                return Err(e);
            }
            at((pos.load(Ordering::Relaxed) as f64 * ratio) as usize);
            std::thread::sleep(Duration::from_millis(16));
        }
        // The last buffer is still in the speakers for a moment.
        if !stop.load(Ordering::Relaxed) {
            std::thread::sleep(Duration::from_millis(60));
        }
        at(samples.len());
        drop(stream);
        Ok(())
    }
}
