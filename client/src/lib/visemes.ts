// Mouth shapes for the voice: eight visemes, guessed from the sound itself (band energies of the
// spectrum, roughly where the first two formants and the hiss of "f" and "s" sit), or read from a
// timeline the Mac voice sends with its audio. Plain maths, so it can be tested.

export const VISEMES = ["A", "E", "I", "O", "U", "MBP", "FV", "rest"] as const;
export type Viseme = (typeof VISEMES)[number];

/** Energy in a band of a power spectrum (linear power per bin), between two frequencies. */
export function bandEnergy(power: ArrayLike<number>, binHz: number, lo: number, hi: number): number {
  let sum = 0;
  const a = Math.max(0, Math.floor(lo / binHz)), b = Math.min(power.length - 1, Math.ceil(hi / binHz));
  for (let i = a; i <= b; i++) sum += power[i];
  return sum;
}

/** An analyser's byte spectrum (dB between min and max) as linear power. */
export function bytesToPower(bytes: ArrayLike<number>, minDb = -100, maxDb = -30, out = new Float32Array(bytes.length)): Float32Array {
  for (let i = 0; i < bytes.length; i++) out[i] = bytes[i] === 0 ? 0 : 10 ** ((minDb + (bytes[i] / 255) * (maxDb - minDb)) / 10);
  return out;
}

/**
 * The likeliest mouth shape for one frame of speech. `open` is how loud it is (0–1). Hiss with
 * little voice is F/V; a quiet low hum is closed lips; otherwise the first two formants are
 * estimated from band centroids and the nearest vowel shape wins (little energy above 1 kHz is a
 * rounded O or U).
 */
export function classifyViseme(power: ArrayLike<number>, binHz: number, open: number): Viseme {
  if (open < 0.06) return "rest";
  const lowHum = bandEnergy(power, binHz, 60, 200), low = bandEnergy(power, binHz, 200, 1000), high = bandEnergy(power, binHz, 1000, 3200);
  const hiss = bandEnergy(power, binHz, 4000, 9000), voice = lowHum + low + high;
  if (voice + hiss <= 0) return "rest";
  // hiss with little voice: "f", "v", "s", "th"
  if (hiss / (voice + hiss) > 0.5) return "FV";
  // closed lips: quiet, nearly all low hum ("m", "b", "p")
  if (open < 0.2 && lowHum / voice > 0.55) return "MBP";
  const f1 = centroid(power, binHz, 200, 1000), f2 = centroid(power, binHz, 1000, 3200), hiFrac = high / (low + high + 1e-12);
  // almost nothing above 1 kHz: a back, rounded vowel, more open with a higher first formant
  if (hiFrac < 0.06) return f1 > 430 ? "O" : "U";
  // otherwise the first formant says how open (real voices tilt down, so these sit lower than the
  // textbook values), and a high second formant spreads the lips
  if (f1 > 560 || (f1 > 480 && open > 0.55)) return "A";
  if (f1 < 420 && f2 > 2100) return "I";
  if (hiFrac < 0.12 && f2 < 1500) return f1 > 430 ? "O" : "U";
  return "E";
}

/** The power-weighted mean frequency of a band. */
function centroid(power: ArrayLike<number>, binHz: number, lo: number, hi: number): number {
  let s = 0, w = 0;
  const a = Math.max(0, Math.floor(lo / binHz)), b = Math.min(power.length - 1, Math.ceil(hi / binHz));
  for (let i = a; i <= b; i++) { s += power[i] * i * binHz; w += power[i]; }
  return w > 0 ? s / w : (lo + hi) / 2;
}

/** Keeps a shape for at least `holdMs`, so the mouth doesn't flicker between shapes. */
export class VisemeSmoother {
  private shape: Viseme = "rest";
  private since = -Infinity;
  constructor(private holdMs = 70) {}
  push(next: Viseme, now: number): Viseme {
    if (next !== this.shape && (now - this.since >= this.holdMs || next === "rest" || this.shape === "rest")) { this.shape = next; this.since = now; }
    return this.shape;
  }
}

/** A timeline of shapes from the Mac voice: start times (seconds) in order. */
export type VisemeTimeline = { t: number; v: Viseme }[];

/** The shape at `t` seconds into the audio. */
export function visemeAt(tl: VisemeTimeline, t: number): Viseme {
  let lo = 0, hi = tl.length - 1, ans: Viseme = "rest";
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (tl[mid].t <= t) { ans = tl[mid].v; lo = mid + 1; } else hi = mid - 1; }
  return ans;
}

/** The "kvis" chunk the Mac voice adds to its WAV: "t:v;t:v;…" with t in milliseconds. */
export function parseTimeline(text: string): VisemeTimeline {
  const out: VisemeTimeline = [];
  for (const part of text.split(";")) {
    const [t, v] = part.split(":");
    const ms = Number(t);
    if (Number.isFinite(ms) && (VISEMES as readonly string[]).includes(v)) out.push({ t: ms / 1000, v: v as Viseme });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** The old loudness-only shapes, for anything that only knows how open the mouth is. */
export function shapeFromOpen(open: number): Viseme {
  return open <= 0 ? "rest" : open < 0.3 ? "MBP" : open < 0.55 ? "E" : open < 0.8 ? "O" : "A";
}

/**
 * The mouth shapes the Mac voice put in its WAV (a "kvis" chunk: "ms:shape;…", made from the
 * phonemes in kokoro.rs), or null when there are none.
 */
export function wavTimeline(bytes: ArrayBuffer): VisemeTimeline | null {
  try {
    const v = new DataView(bytes);
    const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
    if (bytes.byteLength < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
    let off = 12;
    while (off + 8 <= bytes.byteLength) {
      const id = tag(off), size = v.getUint32(off + 4, true), body = off + 8;
      if (id === "kvis") return parseTimeline(new TextDecoder().decode(new Uint8Array(bytes, body, Math.min(size, bytes.byteLength - body))));
      off = body + size + (size % 2);
    }
    return null;
  } catch { return null; }
}
