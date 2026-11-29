//! Sound for calls without a sound card: her turn as 16 kHz PCM for speech to text, Pip's WAVs
//! read into samples, how open Pip's mouth is at a moment of the sound, and the soft "call ended"
//! notes. Ported from client/src/lib/audio.ts and sounds.ts. Nothing here records or keeps audio.

/// A turn's frames as 16 kHz, 16-bit mono PCM (little-endian) for speech to text.
pub fn join_pcm(chunks: &[Vec<f32>], rate: u32) -> Vec<u8> {
    let all: Vec<f32> = chunks.iter().flatten().copied().collect();
    to_pcm16(&all, rate, 16_000)
}

/// Resamples by averaging the samples that fall into each output sample (a simple low-pass).
pub fn to_pcm16(input: &[f32], from_rate: u32, to_rate: u32) -> Vec<u8> {
    let ratio = from_rate as f64 / to_rate as f64;
    let len = (input.len() as f64 / ratio).floor() as usize;
    let mut out = Vec::with_capacity(len * 2);
    for i in 0..len {
        let start = (i as f64 * ratio).floor() as usize;
        let end = (((i + 1) as f64 * ratio).floor() as usize).min(input.len());
        let sum: f32 = input[start.min(end)..end].iter().sum();
        let v = (sum / (end.saturating_sub(start)).max(1) as f32).clamp(-1.0, 1.0);
        let s = if v < 0.0 { (v * 32768.0) as i16 } else { (v * 32767.0) as i16 };
        out.extend_from_slice(&s.to_le_bytes());
    }
    out
}

/// A plain 16-bit PCM WAV, read into mono samples (channels averaged).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Wav {
    pub rate: u32,
    pub samples: Vec<f32>,
    /// The Mac voice's mouth shapes ("ms:shape;…", its "kvis" chunk), when it sent them.
    pub visemes: Option<String>,
}

impl Wav {
    pub fn secs(&self) -> f32 {
        if self.rate == 0 { 0.0 } else { self.samples.len() as f32 / self.rate as f32 }
    }
}

/// Reads a WAV (Pip's voices: the Mac's own and the home server's). None for anything else.
pub fn parse_wav(bytes: &[u8]) -> Option<Wav> {
    let u16_at = |o: usize| bytes.get(o..o + 2).map(|b| u16::from_le_bytes([b[0], b[1]]));
    let u32_at = |o: usize| bytes.get(o..o + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]));
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return None;
    }
    let (mut off, mut rate, mut channels, mut bits) = (12usize, 0u32, 0u16, 0u16);
    let mut wav: Option<Wav> = None;
    let mut visemes = None;
    while off + 8 <= bytes.len() {
        let id = &bytes[off..off + 4];
        let size = u32_at(off + 4)? as usize;
        let body = off + 8;
        match id {
            b"fmt " => {
                if u16_at(body)? != 1 {
                    return None; // PCM only
                }
                channels = u16_at(body + 2)?;
                rate = u32_at(body + 4)?;
                bits = u16_at(body + 14)?;
            }
            b"data" if wav.is_none() => {
                if bits != 16 || channels < 1 || rate == 0 {
                    return None;
                }
                let end = if size == 0 { bytes.len() } else { (body + size).min(bytes.len()) };
                let ch = channels as usize;
                let frames = (end - body) / (2 * ch);
                if frames == 0 {
                    return None;
                }
                let samples = (0..frames)
                    .map(|i| {
                        let sum: f32 = (0..ch).map(|c| i16::from_le_bytes([bytes[body + (i * ch + c) * 2], bytes[body + (i * ch + c) * 2 + 1]]) as f32 / 32768.0).sum();
                        sum / ch as f32
                    })
                    .collect();
                wav = Some(Wav { rate, samples, visemes: None });
            }
            b"kvis" => {
                let end = (body + size).min(bytes.len());
                visemes = std::str::from_utf8(&bytes[body..end]).ok().map(|s| s.trim_end_matches('\0').to_string());
            }
            _ => {}
        }
        off = body + size + (size % 2);
    }
    let mut w = wav?;
    w.visemes = visemes.filter(|s| !s.is_empty());
    Some(w)
}

/// The mouth shape at `ms` into the audio, from a "ms:shape;…" timeline.
pub fn viseme_at(timeline: &str, ms: f32) -> &str {
    let mut shape = "rest";
    for part in timeline.split(';') {
        let Some((t, v)) = part.split_once(':') else { continue };
        let Ok(t) = t.parse::<f32>() else { continue };
        if t > ms {
            break;
        }
        shape = v;
    }
    shape
}

/// How open Pip's mouth is while its voice plays, frame by frame (audio.ts playWithMouth): the
/// loudness of the ~20 ms just played, smoothed, and shut when it's quiet.
#[derive(Default)]
pub struct Mouth {
    smooth: f32,
}

impl Mouth {
    /// The mouth at sample `pos` of `samples`.
    pub fn at(&mut self, samples: &[f32], pos: usize, rate: u32) -> f32 {
        let win = (rate as usize / 48).max(1); // ~21 ms, like the web's 1024-sample analyser at 48 kHz
        let end = pos.min(samples.len());
        let start = end.saturating_sub(win);
        let rms = if end > start { (samples[start..end].iter().map(|x| x * x).sum::<f32>() / (end - start) as f32).sqrt() } else { 0.0 };
        let target = (rms * 5.5).min(1.0);
        self.smooth = self.smooth * 0.55 + target * 0.45;
        if self.smooth < 0.05 { 0.0 } else { self.smooth }
    }
}

/// The loudness of a frame of her microphone (RMS).
pub fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    (samples.iter().map(|x| x * x).sum::<f32>() / samples.len() as f32).sqrt()
}

/// One soft note: a sine with a gentle start and a long fade, so it never clicks.
fn note(out: &mut [f32], rate: u32, freq: f32, at: f32, length: f32, volume: f32) {
    let start = (at * rate as f32) as usize;
    let n = ((length + 0.02) * rate as f32) as usize;
    for i in 0..n {
        let Some(slot) = out.get_mut(start + i) else { break };
        let t = i as f32 / rate as f32;
        // exponential ramps: 0.0001 → volume over 20 ms, then → 0.0001 at `length`
        let g = if t < 0.02 {
            0.0001 * (volume / 0.0001).powf(t / 0.02)
        } else if t < length {
            volume * (0.0001 / volume).powf((t - 0.02) / (length - 0.02))
        } else {
            0.0
        };
        *slot += (t * freq * std::f32::consts::TAU).sin() * g;
    }
}

/// "Call ended": two gentle falling notes (G5 then D5), about half a second, at a modest volume.
pub fn hang_up_sound(rate: u32) -> Vec<f32> {
    let mut out = vec![0.0; (0.56 * rate as f32) as usize];
    note(&mut out, rate, 784.0, 0.01, 0.24, 0.12);
    note(&mut out, rate, 587.33, 0.21, 0.32, 0.12);
    out
}

/// Plain samples resampled (linearly) to another rate, for the speakers.
pub fn resample(input: &[f32], from: u32, to: u32) -> Vec<f32> {
    if from == to || from == 0 || to == 0 {
        return input.to_vec();
    }
    let ratio = from as f64 / to as f64;
    let len = (input.len() as f64 / ratio) as usize;
    (0..len)
        .map(|i| {
            let x = i as f64 * ratio;
            let a = x.floor() as usize;
            let f = (x - a as f64) as f32;
            let s0 = input.get(a).copied().unwrap_or(0.0);
            let s1 = input.get(a + 1).copied().unwrap_or(s0);
            s0 + (s1 - s0) * f
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wav16(rate: u32, channels: u16, frames: &[i16], extra: &[u8]) -> Vec<u8> {
        let data = (frames.len() * 2) as u32;
        let mut out = Vec::new();
        out.extend_from_slice(b"RIFF");
        out.extend_from_slice(&(36 + data + extra.len() as u32).to_le_bytes());
        out.extend_from_slice(b"WAVEfmt ");
        out.extend_from_slice(&16u32.to_le_bytes());
        out.extend_from_slice(&1u16.to_le_bytes());
        out.extend_from_slice(&channels.to_le_bytes());
        out.extend_from_slice(&rate.to_le_bytes());
        out.extend_from_slice(&(rate * 2 * channels as u32).to_le_bytes());
        out.extend_from_slice(&(2 * channels).to_le_bytes());
        out.extend_from_slice(&16u16.to_le_bytes());
        out.extend_from_slice(b"data");
        out.extend_from_slice(&data.to_le_bytes());
        for f in frames {
            out.extend_from_slice(&f.to_le_bytes());
        }
        out.extend_from_slice(extra);
        out
    }

    #[test]
    fn her_turn_becomes_16khz_pcm() {
        let one_sec = vec![0.5f32; 48_000];
        let pcm = join_pcm(&[one_sec[..24_000].to_vec(), one_sec[24_000..].to_vec()], 48_000);
        assert_eq!(pcm.len(), 16_000 * 2);
        assert_eq!(i16::from_le_bytes([pcm[0], pcm[1]]), (0.5 * 32767.0) as i16);
        assert_eq!(i16::from_le_bytes(to_pcm16(&[-2.0], 16_000, 16_000).try_into().unwrap()), -32768);
    }

    #[test]
    fn reads_pips_wavs_and_their_mouth_shapes() {
        let w = parse_wav(&wav16(24_000, 1, &[0, 16384, -16384], b"")).unwrap();
        assert_eq!(w.rate, 24_000);
        assert_eq!(w.samples, vec![0.0, 0.5, -0.5]);
        assert_eq!(w.visemes, None);
        // Stereo is averaged; a "kvis" chunk after the audio is the Mac voice's timeline.
        let kvis = [b"kvis".as_slice(), &11u32.to_le_bytes(), b"0:A;10:rest", &[0]].concat();
        let w = parse_wav(&wav16(16_000, 2, &[16384, 0, 0, 0], &kvis)).unwrap();
        assert_eq!(w.samples, vec![0.25, 0.0]);
        assert_eq!(w.visemes.as_deref(), Some("0:A;10:rest"));
        assert!(parse_wav(b"not a wav at all, not at all, not at all, nope").is_none());
    }

    #[test]
    fn mouth_shapes_follow_the_timeline() {
        assert_eq!(viseme_at("0:MBP;120:A;300:rest", 50.0), "MBP");
        assert_eq!(viseme_at("0:MBP;120:A;300:rest", 200.0), "A");
        assert_eq!(viseme_at("0:MBP;120:A;300:rest", 999.0), "rest");
        assert_eq!(viseme_at("", 10.0), "rest");
    }

    #[test]
    fn the_mouth_opens_with_the_sound_and_shuts_in_quiet() {
        let mut m = Mouth::default();
        let loud = vec![0.3f32; 4800];
        let mut open = 0.0;
        for p in (500..4800).step_by(480) {
            open = m.at(&loud, p, 48_000);
        }
        assert!(open > 0.8);
        let quiet = vec![0.0f32; 4800];
        for p in (500..4800).step_by(480) {
            open = m.at(&quiet, p, 48_000);
        }
        assert_eq!(open, 0.0);
    }

    #[test]
    fn the_hang_up_is_two_soft_notes() {
        let s = hang_up_sound(48_000);
        assert_eq!(s.len(), (0.56 * 48_000.0) as usize);
        let peak = s.iter().fold(0f32, |m, x| m.max(x.abs()));
        assert!(peak > 0.05 && peak <= 0.25, "{peak}");
        // it starts and ends quietly (no click)
        assert!(s[0].abs() < 0.001 && s[s.len() - 1].abs() < 0.01);
        assert_eq!(resample(&[0.0, 1.0], 1, 2), vec![0.0, 0.5, 1.0, 1.0]);
    }
}
