//! Pip's voice on this Mac: the parts of Kokoro-82M that aren't the model run itself, ported
//! unchanged from mac/src-tauri/src/voice.rs and kokoro.rs (the app runs the model with ONNX
//! Runtime on Apple silicon: app/src/services/kokoro.rs).
//!
//! - The model isn't in the app. The first time it's wanted it's fetched from its public home on
//!   Hugging Face (onnx-community/Kokoro-82M-v1.0-ONNX, at a fixed revision), and every file is
//!   checked against the SHA-256 written here. Only huggingface.co is asked, and the only
//!   redirects followed are to Hugging Face's own download servers (*.hf.co). Nothing else is
//!   sent: no cookie, no name, no text.
//! - Text → phonemes → the model's tokens; the style vector for a chunk; the mouth shapes for the
//!   audio; 24 kHz samples → a WAV with the shapes in a "kvis" chunk.
//!
//! The model and voices are Apache-2.0 (hexgrad/Kokoro-82M); see THIRD-PARTY-NOTICES.md.

use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// The model's revision on Hugging Face: files at a commit can't change underneath us.
pub const REPO: &str = "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231";
pub const FOLDER: &str = "kokoro-v1.0";

pub struct Asset {
    pub path: &'static str,
    pub size: u64,
    pub sha256: &'static str,
}

pub const MODEL: Asset = Asset { path: "onnx/model.onnx", size: 325_532_232, sha256: "8fbea51ea711f2af382e88c833d9e288c6dc82ce5e98421ea61c058ce21a34cb" };

/// The British voices she can pick: id, file (the names are in call.rs MAC_VOICES).
pub const VOICES: &[(&str, Asset)] = &[
    ("bf_emma", Asset { path: "voices/bf_emma.bin", size: 522_240, sha256: "669fe0647f9dd04fcab92f1439a40eeb4c8b4ab1f82e4996fe3d918ce4a63b73" }),
    ("bf_isabella", Asset { path: "voices/bf_isabella.bin", size: 522_240, sha256: "3754352c4aaa46d17f27654ab7518d65b62ad6163a0f55a5f4330c2da2c4e94f" }),
    ("bf_lily", Asset { path: "voices/bf_lily.bin", size: 522_240, sha256: "5e0ee32ebe64a467124976b14e69590746f1c4ce41a12b587a50c862edfea335" }),
    ("bf_alice", Asset { path: "voices/bf_alice.bin", size: 522_240, sha256: "08afa6ba24da61ea5e8efa139e5aadc938d83f0a6da5a900adaf763ac1da5573" }),
    ("bm_fable", Asset { path: "voices/bm_fable.bin", size: 522_240, sha256: "f889083196807b4adb15e9204252165f503b8d33d3982e681c52443c49d798f1" }),
    ("bm_george", Asset { path: "voices/bm_george.bin", size: 522_240, sha256: "c4b235a4c1f2cd3b939fed08b899ce9385638b763f7b73a59616c4fc9bd6c9bc" }),
];

pub fn all_assets() -> Vec<&'static Asset> {
    VOICES.iter().map(|(_, a)| a).chain(std::iter::once(&MODEL)).collect()
}

/// Only Hugging Face: huggingface.co itself, and its own download servers it redirects to.
pub fn allowed(url: &str) -> bool {
    let Ok(u) = url::Url::parse(url) else { return false };
    if u.scheme() != "https" || u.port().is_some() || !u.username().is_empty() {
        return false;
    }
    match u.host() {
        Some(url::Host::Domain(h)) => {
            let h = h.to_ascii_lowercase();
            h == "huggingface.co" || (h.ends_with(".hf.co") && h.len() > ".hf.co".len())
        }
        _ => false,
    }
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn local(dir: &Path, a: &Asset) -> PathBuf {
    dir.join(a.path)
}

/// A file already here and checked (a `.ok` beside it says so), or here and right when checked now.
pub fn present(path: &Path, a: &Asset) -> bool {
    let ok = path.with_extension("ok");
    let size = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    if size != a.size {
        return false;
    }
    if std::fs::read_to_string(&ok).is_ok_and(|s| s.trim() == a.sha256) {
        return true;
    }
    let Ok(mut f) = std::fs::File::open(path) else { return false };
    let mut h = Sha256::new();
    if std::io::copy(&mut f, &mut h).is_err() || hex(&h.finalize()) != a.sha256 {
        return false;
    }
    // A folder we can't write to (another app's copy) is still fine: it checked out just now.
    let _ = std::fs::write(ok, a.sha256);
    true
}

/// The folder that has every file, checked: ours first, then any other given (the Tauri Mac app's
/// copy, so it isn't fetched twice).
pub fn ready_folder(ours: &Path, others: &[PathBuf]) -> Option<PathBuf> {
    std::iter::once(ours.to_path_buf()).chain(others.iter().cloned()).find(|d| all_assets().iter().all(|a| present(&local(d, a), a)))
}

pub fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .max_redirects(0)
        .http_status_as_error(false)
        .https_only(true)
        .timeout_connect(Some(Duration::from_secs(20)))
        .timeout_recv_response(Some(Duration::from_secs(30)))
        .timeout_recv_body(Some(Duration::from_secs(60 * 60)))
        .user_agent("Kith")
        .build()
        .into()
}

/// Fetches one file into place, checking its size and SHA-256. Carries on from a part already
/// fetched. `seen` is called with the bytes of this file so far.
pub fn fetch(agent: &ureq::Agent, base: &str, a: &Asset, dest: &Path, mut seen: impl FnMut(u64)) -> Result<(), String> {
    if let Some(dir) = dest.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let part = dest.with_extension("part");
    let mut h = Sha256::new();
    let mut have = std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    if have >= a.size {
        let _ = std::fs::remove_file(&part);
        have = 0;
    }
    if have > 0 {
        let mut f = std::fs::File::open(&part).map_err(|e| e.to_string())?;
        std::io::copy(&mut (&mut f).take(have), &mut h).map_err(|e| e.to_string())?;
    }
    let mut url = format!("{base}/{}", a.path);
    let mut res = None;
    for _ in 0..5 {
        if !allowed(&url) {
            return Err("The voice download went somewhere it shouldn't.".into());
        }
        let mut req = agent.get(&url);
        if have > 0 {
            req = req.header("Range", &format!("bytes={have}-"));
        }
        let r = req.call().map_err(|e| e.to_string())?;
        if r.status().is_redirection() {
            let next = r.headers().get("location").and_then(|v| v.to_str().ok()).ok_or("A redirect with nowhere to go.")?;
            url = url::Url::parse(&url).and_then(|b| b.join(next)).map_err(|e| e.to_string())?.to_string();
            continue;
        }
        res = Some(r);
        break;
    }
    let res = res.ok_or("Too many redirects.")?;
    let mut out = match res.status().as_u16() {
        206 if have > 0 => std::fs::OpenOptions::new().append(true).open(&part).map_err(|e| e.to_string())?,
        200 => {
            // Starting again (the server didn't carry on from where we were).
            h = Sha256::new();
            have = 0;
            std::fs::File::create(&part).map_err(|e| e.to_string())?
        }
        s => return Err(format!("The voice download said {s}.")),
    };
    let mut body = res.into_body().into_reader();
    let mut buf = vec![0u8; 1 << 16];
    let mut last = Instant::now();
    loop {
        let n = body.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        have += n as u64;
        if have > a.size {
            let _ = std::fs::remove_file(&part);
            return Err("The voice file was bigger than it should be.".into());
        }
        h.update(&buf[..n]);
        out.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        if last.elapsed() > Duration::from_millis(250) {
            last = Instant::now();
            seen(have);
        }
    }
    out.sync_all().map_err(|e| e.to_string())?;
    drop(out);
    if have != a.size || hex(&h.finalize()) != a.sha256 {
        let _ = std::fs::remove_file(&part);
        return Err("The voice file didn't check out.".into());
    }
    std::fs::rename(&part, dest).map_err(|e| e.to_string())?;
    std::fs::write(dest.with_extension("ok"), a.sha256).map_err(|e| e.to_string())?;
    seen(a.size);
    Ok(())
}

/// Fetches whatever's missing into `dir`, reporting progress (0 to 1) as it goes.
pub fn fetch_missing(dir: &Path, mut progress: impl FnMut(f32)) -> Result<(), String> {
    let missing: Vec<&Asset> = all_assets().into_iter().filter(|a| !present(&local(dir, a), a)).collect();
    if missing.is_empty() {
        return Ok(());
    }
    let total: u64 = missing.iter().map(|a| a.size).sum();
    let agent = agent();
    let mut done = 0u64;
    progress(0.0);
    for a in missing {
        let base = done;
        fetch(&agent, REPO, a, &local(dir, a), |n| progress((((base + n) as f64) / total as f64).min(1.0) as f32))?;
        done += a.size;
    }
    Ok(())
}

// ── The model's inputs and outputs (kokoro.rs) ──

pub const SAMPLE_RATE: u32 = 24_000;
pub const STYLE: usize = 256;
const STYLES: usize = 510;
/// The model takes at most 512 tokens, two of them the padding at each end.
pub const MAX_TOKENS: usize = 500;

/// Kokoro's phoneme vocabulary (its tokenizer.json): each symbol and its token.
const VOCAB: &[(char, i64)] = &[
    ('\u{0024}', 0), ('\u{003b}', 1), ('\u{003a}', 2), ('\u{002c}', 3), ('\u{002e}', 4), ('\u{0021}', 5), ('\u{003f}', 6), ('\u{2014}', 9), ('\u{2026}', 10),
    ('\u{0022}', 11), ('\u{0028}', 12), ('\u{0029}', 13), ('\u{201c}', 14), ('\u{201d}', 15), ('\u{0020}', 16), ('\u{0303}', 17), ('\u{02a3}', 18), ('\u{02a5}', 19),
    ('\u{02a6}', 20), ('\u{02a8}', 21), ('\u{1d5d}', 22), ('\u{ab67}', 23), ('\u{0041}', 24), ('\u{0049}', 25), ('\u{004f}', 31), ('\u{0051}', 33), ('\u{0053}', 35),
    ('\u{0054}', 36), ('\u{0057}', 39), ('\u{0059}', 41), ('\u{1d4a}', 42), ('\u{0061}', 43), ('\u{0062}', 44), ('\u{0063}', 45), ('\u{0064}', 46), ('\u{0065}', 47),
    ('\u{0066}', 48), ('\u{0068}', 50), ('\u{0069}', 51), ('\u{006a}', 52), ('\u{006b}', 53), ('\u{006c}', 54), ('\u{006d}', 55), ('\u{006e}', 56), ('\u{006f}', 57),
    ('\u{0070}', 58), ('\u{0071}', 59), ('\u{0072}', 60), ('\u{0073}', 61), ('\u{0074}', 62), ('\u{0075}', 63), ('\u{0076}', 64), ('\u{0077}', 65), ('\u{0078}', 66),
    ('\u{0079}', 67), ('\u{007a}', 68), ('\u{0251}', 69), ('\u{0250}', 70), ('\u{0252}', 71), ('\u{00e6}', 72), ('\u{03b2}', 75), ('\u{0254}', 76), ('\u{0255}', 77),
    ('\u{00e7}', 78), ('\u{0256}', 80), ('\u{00f0}', 81), ('\u{02a4}', 82), ('\u{0259}', 83), ('\u{025a}', 85), ('\u{025b}', 86), ('\u{025c}', 87), ('\u{025f}', 90),
    ('\u{0261}', 92), ('\u{0265}', 99), ('\u{0268}', 101), ('\u{026a}', 102), ('\u{029d}', 103), ('\u{026f}', 110), ('\u{0270}', 111), ('\u{014b}', 112), ('\u{0273}', 113),
    ('\u{0272}', 114), ('\u{0274}', 115), ('\u{00f8}', 116), ('\u{0278}', 118), ('\u{03b8}', 119), ('\u{0153}', 120), ('\u{0279}', 123), ('\u{027e}', 125), ('\u{027b}', 126),
    ('\u{0281}', 128), ('\u{027d}', 129), ('\u{0282}', 130), ('\u{0283}', 131), ('\u{0288}', 132), ('\u{02a7}', 133), ('\u{028a}', 135), ('\u{028b}', 136), ('\u{028c}', 138),
    ('\u{0263}', 139), ('\u{0264}', 140), ('\u{03c7}', 142), ('\u{028e}', 143), ('\u{0292}', 147), ('\u{0294}', 148), ('\u{02c8}', 156), ('\u{02cc}', 157), ('\u{02d0}', 158),
    ('\u{02b0}', 162), ('\u{02b2}', 164), ('\u{2193}', 169), ('\u{2192}', 171), ('\u{2197}', 172), ('\u{2198}', 173), ('\u{1d7b}', 177),
];

/// Phonemes → the model's tokens (symbols it doesn't know are left out, as its tokenizer does).
pub fn tokens(phonemes: &str) -> Vec<i64> {
    phonemes.chars().filter_map(|c| VOCAB.iter().find(|(v, _)| *v == c).map(|(_, id)| *id)).collect()
}

/// Splits a long run of phonemes where it can pause (punctuation, then spaces) so each piece fits
/// the model.
pub fn fit(phonemes: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = phonemes.trim().to_string();
    while tokens(&rest).len() > MAX_TOKENS {
        let chars: Vec<char> = rest.chars().collect();
        let mut n = 0;
        let (mut punct, mut space) = (None, None);
        for (i, c) in chars.iter().enumerate() {
            if VOCAB.iter().any(|(v, _)| v == c) {
                n += 1;
            }
            if n > MAX_TOKENS {
                break;
            }
            if matches!(c, '.' | '!' | '?' | ',' | ';' | ':' | '—' | '…') {
                punct = Some(i + 1);
            } else if *c == ' ' {
                space = Some(i);
            }
        }
        let cut = punct.or(space).unwrap_or(MAX_TOKENS.min(chars.len()));
        let (a, b) = chars.split_at(cut.max(1));
        out.push(a.iter().collect::<String>().trim().to_string());
        rest = b.iter().collect::<String>().trim().to_string();
    }
    if !rest.is_empty() {
        out.push(rest);
    }
    out.retain(|p| !tokens(p).is_empty());
    out
}

/// A voice file: 510 style vectors of 256 float32s, little-endian.
pub fn read_voice(bytes: &[u8]) -> Result<Vec<f32>, String> {
    if bytes.len() != STYLES * STYLE * 4 {
        return Err("That voice file isn't the right size.".into());
    }
    Ok(bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect())
}

/// The style for a chunk of `n` tokens.
pub fn style(voice: &[f32], n: usize) -> &[f32] {
    let i = n.min(STYLES - 1);
    &voice[i * STYLE..(i + 1) * STYLE]
}

/// A phoneme's mouth shape (A, E, I, O, U, MBP, FV) and how long it tends to last compared with
/// the others. None for marks that aren't sounds (stress, spaces, punctuation).
pub fn viseme_of(c: char) -> Option<(&'static str, f32)> {
    Some(match c {
        'a' | 'ɑ' | 'ɐ' | 'æ' | 'ʌ' => ("A", 1.0),
        'I' | 'W' => ("A", 1.4),
        'e' | 'ɛ' | 'ɜ' | 'ə' | 'ɚ' | 'ᵊ' => ("E", 0.9),
        'A' => ("E", 1.4),
        'i' | 'ɪ' | 'ᵻ' | 'j' => ("I", 0.9),
        'o' | 'ɔ' | 'ɒ' => ("O", 1.0),
        'O' | 'Q' | 'Y' => ("O", 1.4),
        'u' | 'ʊ' | 'w' | 'ɯ' => ("U", 0.9),
        'm' | 'b' | 'p' => ("MBP", 0.6),
        'f' | 'v' => ("FV", 0.6),
        's' | 'z' | 'θ' | 'ð' => ("I", 0.55),
        'ʃ' | 'ʒ' | 'ʧ' | 'ʤ' | 'ɹ' | 'r' => ("U", 0.55),
        't' | 'd' | 'n' | 'l' | 'ɾ' | 'k' | 'ɡ' | 'g' | 'ŋ' | 'h' | 'ʔ' | 'T' => ("E", 0.45),
        _ => return None,
    })
}

/// When each mouth shape starts (ms into the audio), from the phonemes and the audio itself: the
/// audio is split into voiced runs at its silences, whole words are shared out over the runs, and
/// within a run each phoneme gets its share of the voiced time. As "ms:shape;ms:shape;…".
pub fn viseme_timeline(phonemes: &str, samples: &[f32]) -> String {
    let mut seq: Vec<(&str, f32)> = Vec::new();
    let mut word_starts = vec![0usize];
    for c in phonemes.chars() {
        if c == 'ː' {
            if let Some(last) = seq.last_mut() {
                last.1 += 0.5;
            }
        } else if let Some(v) = viseme_of(c) {
            seq.push(v);
        } else if (c.is_whitespace() || ",.!?;:—…".contains(c)) && word_starts.last() != Some(&seq.len()) {
            word_starts.push(seq.len());
        }
    }
    if word_starts.last() != Some(&seq.len()) {
        word_starts.push(seq.len());
    }
    let frame = (SAMPLE_RATE / 100) as usize;
    if seq.is_empty() || samples.len() < frame {
        return String::new();
    }
    let rms: Vec<f32> = samples.chunks(frame).map(|f| (f.iter().map(|x| x * x).sum::<f32>() / f.len() as f32).sqrt()).collect();
    let peak = rms.iter().cloned().fold(0f32, f32::max);
    let quiet = (peak * 0.06).max(0.004);
    let on: Vec<bool> = rms.iter().map(|r| *r > quiet).collect();
    let mut runs: Vec<(usize, usize)> = Vec::new();
    for (n, v) in on.iter().enumerate() {
        if !*v {
            continue;
        }
        match runs.last_mut() {
            Some(r) if n - r.1 <= 12 => r.1 = n + 1,
            _ => runs.push((n, n + 1)),
        }
    }
    if runs.is_empty() {
        return String::new();
    }
    let voiced_in = |r: &(usize, usize)| on[r.0..r.1].iter().filter(|v| **v).count().max(1);
    let total_voiced: usize = runs.iter().map(voiced_in).sum();
    let weight: Vec<f32> = seq.iter().map(|s| s.1).collect();
    let total: f32 = weight.iter().sum();
    let upto = |i: usize| weight[..i].iter().sum::<f32>();
    let mut bounds = vec![0usize];
    let mut acc = 0usize;
    for (j, r) in runs.iter().enumerate() {
        acc += voiced_in(r);
        if j + 1 == runs.len() {
            bounds.push(seq.len());
            break;
        }
        let want = acc as f32 / total_voiced as f32 * total;
        let prev = *bounds.last().unwrap_or(&0);
        let b = word_starts.iter().cloned().filter(|w| *w >= prev).min_by(|a, b| (upto(*a) - want).abs().total_cmp(&(upto(*b) - want).abs())).unwrap_or(prev);
        bounds.push(b);
    }
    let mut out: Vec<String> = Vec::new();
    let mut last = "";
    let mut emit = |n: usize, shape: &'static str| {
        if shape != last {
            out.push(format!("{}:{}", n * 10, shape));
            last = shape;
        }
    };
    let mut n = 0usize;
    for (j, r) in runs.iter().enumerate() {
        while n < r.0 {
            emit(n, "rest");
            n += 1;
        }
        let (a, b) = (bounds[j], bounds[j + 1]);
        let w: f32 = weight[a..b].iter().sum::<f32>().max(1e-3);
        let frames = voiced_in(r) as f32;
        let (mut done, mut i, mut end) = (0f32, a, if a < b { weight[a] / w * frames } else { f32::MAX });
        while n < r.1 {
            if !on[n] || a == b {
                emit(n, "rest");
            } else {
                while i + 1 < b && done >= end {
                    i += 1;
                    end += weight[i] / w * frames;
                }
                emit(n, seq[i].0);
                done += 1.0;
            }
            n += 1;
        }
    }
    if n < rms.len() {
        emit(n, "rest");
    }
    out.join(";")
}

/// 24 kHz mono float samples → a 16-bit WAV.
pub fn wav(samples: &[f32]) -> Vec<u8> {
    let data = (samples.len() * 2) as u32;
    let mut out = Vec::with_capacity(44 + data as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&SAMPLE_RATE.to_le_bytes());
    out.extend_from_slice(&(SAMPLE_RATE * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data.to_le_bytes());
    for s in samples {
        let v = (s.clamp(-1.0, 1.0) * 32767.0) as i16;
        out.extend_from_slice(&v.to_le_bytes());
    }
    out
}

/// The WAV with its mouth shapes in a "kvis" chunk after the audio (players skip chunks they don't know).
pub fn wav_with_visemes(samples: &[f32], timeline: &str) -> Vec<u8> {
    let mut out = wav(samples);
    if timeline.is_empty() {
        return out;
    }
    let body = timeline.as_bytes();
    out.extend_from_slice(b"kvis");
    out.extend_from_slice(&(body.len() as u32).to_le_bytes());
    out.extend_from_slice(body);
    if body.len() % 2 == 1 {
        out.push(0);
    }
    let riff = (out.len() - 8) as u32;
    out[4..8].copy_from_slice(&riff.to_le_bytes());
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_hugging_face_is_asked() {
        assert!(allowed(&format!("{REPO}/onnx/model.onnx")));
        assert!(allowed("https://us.aws.cdn.hf.co/xet-bridge-us/abc?x=1"));
        assert!(allowed("https://cas-bridge.xethub.hf.co/x"));
        for no in [
            "http://huggingface.co/x",
            "https://huggingface.co.evil.example/x",
            "https://evilhf.co/x",
            "https://.hf.co/x",
            "https://hf.co.example.com/x",
            "https://huggingface.co:8443/x",
            "https://user@huggingface.co/x",
            "https://example.com/model.onnx",
            "file:///etc/passwd",
        ] {
            assert!(!allowed(no), "{no} should be refused");
        }
    }

    #[test]
    fn the_pinned_files_are_the_ones_described() {
        assert_eq!(VOICES.len(), 6);
        for (id, a) in VOICES {
            assert!(crate::talk::call::MAC_VOICES.iter().any(|v| v.0 == *id));
            assert_eq!(a.sha256.len(), 64);
            assert_eq!(a.size, 510 * 256 * 4);
        }
        assert_eq!(MODEL.sha256.len(), 64);
    }

    #[test]
    fn a_file_is_present_only_when_it_checks_out() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("v.bin");
        std::fs::write(&p, b"abc").unwrap();
        let good = Asset { path: "v.bin", size: 3, sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" };
        let bad = Asset { path: "v.bin", size: 3, sha256: "0000000000000000000000000000000000000000000000000000000000000000" };
        assert!(!present(&p, &bad));
        assert!(present(&p, &good));
        assert!(p.with_extension("ok").exists());
        // An empty folder isn't ready, whichever folders are offered.
        assert_eq!(ready_folder(dir.path(), &[dir.path().join("nope")]), None);
    }

    #[test]
    fn a_download_off_hugging_face_is_refused_before_anything_is_asked() {
        let dir = tempfile::tempdir().unwrap();
        let a = Asset { path: "v.bin", size: 3, sha256: "x" };
        let e = fetch(&agent(), "https://example.com/repo", &a, &dir.path().join("v.bin"), |_| {}).unwrap_err();
        assert_eq!(e, "The voice download went somewhere it shouldn't.");
    }

    #[test]
    fn tokens_keep_only_what_the_model_knows() {
        assert_eq!(tokens("hˈə"), vec![50, 156, 83]);
        assert_eq!(tokens("a❓b"), vec![43, 44]);
    }

    #[test]
    fn long_phonemes_are_split_at_pauses() {
        let long = "hˈɛləʊ, ".repeat(120);
        let parts = fit(&long);
        assert!(parts.len() > 1);
        for p in &parts {
            assert!(tokens(p).len() <= MAX_TOKENS);
            assert!(p.ends_with(','), "split at a comma: {p:?}");
        }
        assert_eq!(fit("  "), Vec::<String>::new());
    }

    #[test]
    fn style_is_picked_by_length() {
        let voice: Vec<f32> = (0..STYLES * STYLE).map(|i| (i / STYLE) as f32).collect();
        assert_eq!(style(&voice, 3)[0], 3.0);
        assert_eq!(style(&voice, 9999)[0], (STYLES - 1) as f32);
        assert!(read_voice(&[0; 10]).is_err());
    }

    #[test]
    fn visemes_follow_the_phonemes_and_the_pauses() {
        let tone = |ms: usize| (0..ms * 24).map(|i| (i as f32 * 0.05).sin() * 0.5).collect::<Vec<f32>>();
        let mut s = tone(400);
        s.extend(vec![0.0; 200 * 24]);
        s.extend(tone(300));
        let tl = viseme_timeline("mˈɑːmə fˈiː", &s);
        let parts: Vec<(u32, &str)> = tl
            .split(';')
            .map(|p| {
                let (t, v) = p.split_once(':').unwrap();
                (t.parse().unwrap(), v)
            })
            .collect();
        assert_eq!(parts[0], (0, "MBP"));
        assert!(parts.iter().any(|p| p.1 == "A"));
        let rest = parts.iter().find(|p| p.1 == "rest").unwrap();
        assert!((380..=420).contains(&rest.0), "{tl}");
        let after: Vec<&str> = parts.iter().filter(|p| p.0 > rest.0).map(|p| p.1).collect();
        assert_eq!(after.first(), Some(&"FV"), "{tl}");
        assert!(after.contains(&"I"), "{tl}");
        assert!(parts.windows(2).all(|w| w[0].0 < w[1].0));
        assert_eq!(viseme_timeline("", &s), "");
    }

    #[test]
    fn the_timeline_rides_in_its_own_wav_chunk_and_reads_back() {
        let w = wav_with_visemes(&[0.0, 0.5], "0:A;10:rest");
        assert_eq!(&w[44 + 4..44 + 8], b"kvis");
        assert_eq!(u32::from_le_bytes([w[4], w[5], w[6], w[7]]) as usize, w.len() - 8);
        assert_eq!(w.len() % 2, 0);
        assert_eq!(wav_with_visemes(&[0.0], ""), wav(&[0.0]));
        let back = crate::talk::audio::parse_wav(&w).unwrap();
        assert_eq!(back.rate, SAMPLE_RATE);
        assert_eq!(back.visemes.as_deref(), Some("0:A;10:rest"));
    }
}
