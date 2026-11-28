// Voice in and out for calls. The microphone audio is held in memory, turned into 16 kHz mono
// PCM and sent to the home server for speech-to-text. Nothing is recorded or saved.

import { bytesToPower, classifyViseme, parseTimeline, type Viseme, type VisemeTimeline, visemeAt, VisemeSmoother } from "./visemes";

/** An AudioContext made (and resumed) inside a tap, which iOS Safari needs before it plays or records.
 *  Calls make one when the mic is first tapped (or on opening the call, if the browser allows it
 *  then) and reuse it for listening and speaking. */
export function audioContextFromTap(existing: AudioContext | null): AudioContext {
  const ctx = existing && existing.state !== "closed" ? existing : new AudioContext();
  if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
  return ctx;
}

/**
 * The microphone, open for a call. Each small frame of audio (and how loud it is) goes to onFrame;
 * what's kept for a turn is decided by the call (vad.ts). Stopping it releases the microphone, so the
 * system's "mic on" light goes off.
 */
export class MicStream {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private src: MediaStreamAudioSourceNode | null = null;
  private node: AudioWorkletNode | null = null;
  /** Bumped by stop(), so a start() still waiting for the microphone gives it straight back. */
  private gen = 0;
  onFrame: (samples: Float32Array, rms: number) => void = () => {};

  get sampleRate(): number { return this.ctx?.sampleRate ?? 48000; }
  get open(): boolean { return this.stream !== null; }

  /** Starts listening, on the call's AudioContext (made in a tap). */
  async start(ctx: AudioContext) {
    const gen = ++this.gen;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    if (gen !== this.gen) { stream.getTracks().forEach((t) => t.stop()); return; }
    this.stream = stream;
    try {
      this.ctx = ctx;
      if (ctx.state === "suspended") await ctx.resume().catch(() => undefined);
      await ctx.audioWorklet.addModule("/pcm-worklet.js");
    } catch (e) {
      // Don't leave the microphone on (and its indicator showing) if the worklet couldn't load.
      this.stop();
      throw e;
    }
    if (gen !== this.gen || !this.stream) return; // stopped while it was starting
    const src = ctx.createMediaStreamSource(this.stream);
    this.src = src;
    this.node = new AudioWorkletNode(ctx, "pcm-collector");
    this.node.port.onmessage = (e: MessageEvent<{ samples: Float32Array; rms: number }>) => this.onFrame(e.data.samples, e.data.rms);
    src.connect(this.node);
  }

  stop() {
    this.gen++;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.src?.disconnect();
    this.src = null;
    if (this.node) { this.node.port.onmessage = null; this.node.disconnect(); this.node = null; }
    this.ctx = null;
  }
}

/** A turn's frames as 16 kHz, 16-bit mono PCM for speech-to-text. */
export function joinPcm(chunks: Float32Array[], rate: number): ArrayBuffer {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const all = new Float32Array(total);
  let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.length; }
  return toPcm16(all, rate, 16000);
}

export function toPcm16(input: Float32Array, fromRate: number, toRate: number): ArrayBuffer {
  const ratio = fromRate / toRate;
  const len = Math.floor(input.length / ratio);
  const out = new Int16Array(len);
  for (let i = 0; i < len; i++) {
    // average the samples that fall into this output sample (a simple low-pass)
    const start = Math.floor(i * ratio), end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    const v = Math.max(-1, Math.min(1, sum / Math.max(1, end - start)));
    out[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  return out.buffer;
}

/**
 * A plain 16-bit PCM WAV (Pip's voices: the Mac's own and the home server's) read straight into an
 * AudioBuffer. The Mac app's web view can fail to decode these itself; null for anything else.
 */
export function pcmWav(ctx: BaseAudioContext, bytes: ArrayBuffer): AudioBuffer | null {
  try {
    const v = new DataView(bytes);
    const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
    if (bytes.byteLength < 44 || tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
    let off = 12, rate = 0, channels = 0, bits = 0;
    while (off + 8 <= bytes.byteLength) {
      const id = tag(off), size = v.getUint32(off + 4, true), body = off + 8;
      if (id === "fmt ") {
        if (v.getUint16(body, true) !== 1) return null; // PCM only
        channels = v.getUint16(body + 2, true); rate = v.getUint32(body + 4, true); bits = v.getUint16(body + 14, true);
      } else if (id === "data") {
        if (bits !== 16 || channels < 1 || !rate) return null;
        const end = Math.min(bytes.byteLength, body + (size || bytes.byteLength - body));
        const frames = Math.floor((end - body) / (2 * channels));
        if (!frames) return null;
        const buf = ctx.createBuffer(channels, frames, rate);
        for (let c = 0; c < channels; c++) {
          const out = buf.getChannelData(c);
          for (let i = 0; i < frames; i++) out[i] = v.getInt16(body + (i * channels + c) * 2, true) / 32768;
        }
        return buf;
      }
      off = body + size + (size % 2);
    }
    return null;
  } catch { return null; }
}

/**
 * The mouth shapes
 the Mac voice put in its WAV (a "kvis" chunk: "ms:shape;…", made from the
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

/**
 * Plays a WAV and reports how open the mouth is and its shape (a viseme), frame by frame, so the
 * avatar's mouth can follow. `onStart` hears the audio's length (seconds) as it starts.
 */
export async function playWithMouth(wav: Blob, onMouth: (open: number, shape?: Viseme) => void, signal?: AbortSignal, shared?: AudioContext, onStart?: (secs: number) => void): Promise<void> {
  const ctx = shared && shared.state !== "closed" ? shared : new AudioContext();
  try {
    if (ctx.state === "suspended") await ctx.resume().catch(() => undefined);
    // Never hang silently: if the browser won't let sound start, say so instead of waiting forever.
    if (ctx.state !== "running") throw new Error("sound-blocked");
    const bytes = await wav.arrayBuffer();
    const buf = pcmWav(ctx, bytes) ?? await ctx.decodeAudioData(bytes);
    if (signal?.aborted) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.3;
    src.connect(analyser);
    analyser.connect(ctx.destination);
    const data = new Uint8Array(analyser.fftSize);
    const spec = new Uint8Array(analyser.frequencyBinCount), power = new Float32Array(analyser.frequencyBinCount);
    const binHz = ctx.sampleRate / analyser.fftSize;
    // The Mac voice sends its own timeline of shapes (from the phonemes); otherwise they're guessed
    // from the spectrum, frame by frame.
    const timeline = wavTimeline(bytes);
    const hold = new VisemeSmoother();
    let smooth = 0;
    let raf = 0;
    let startAt = 0;
    const frame = () => {
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (const v of data) { const x = (v - 128) / 128; sum += x * x; }
      const rms = Math.sqrt(sum / data.length);
      const target = Math.min(1, rms * 5.5);
      smooth = smooth * 0.55 + target * 0.45;
      const open = smooth < 0.05 ? 0 : smooth;
      let shape: Viseme;
      if (timeline?.length) shape = visemeAt(timeline, ctx.currentTime - startAt - (ctx.outputLatency || 0));
      else { analyser.getByteFrequencyData(spec); shape = classifyViseme(bytesToPower(spec, analyser.minDecibels, analyser.maxDecibels, power), binHz, open); }
      onMouth(open, open ? hold.push(shape, performance.now()) : "rest");
      raf = requestAnimationFrame(frame);
    };
    await new Promise<void>((resolve) => {
      src.onended = () => resolve();
      signal?.addEventListener("abort", () => { try { src.stop(); } catch { /* already stopped */ } resolve(); }, { once: true });
      src.start();
      startAt = ctx.currentTime;
      onStart?.(buf.duration);
      frame();
    });
    cancelAnimationFrame(raf);
    onMouth(0, "rest");
  } finally {
    if (ctx !== shared) await ctx.close().catch(() => undefined);
  }
}
