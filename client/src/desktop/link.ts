// One connection to the desk's live desktop (see protocol.ts): reconnects by itself, sends input
// in small batches (pointer moves merged, at most one batch per animation frame), and lets the
// caller acknowledge each picture once it's drawn. No React and no DOM beyond WebSocket and timers.

import { decodeFrame, queueInput, type ClientMsg, type Frame, type InputEvent, type ServerMsg } from "./protocol";

export type LinkStatus = "connecting" | "open" | "closed";

export interface LinkOptions {
  url: string;
  onMessage: (m: ServerMsg) => void;
  onFrame: (f: Frame) => void;
  onStatus?: (s: LinkStatus) => void;
  /** For apps that bring their own WebSocket (React Native passes its own, with the cookie header). */
  makeSocket?: (url: string) => WebSocket;
}

export class DeskLink {
  private ws: WebSocket | null = null;
  private stopped = false;
  private wait = 500;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private pending: InputEvent[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private watchMsg: ClientMsg | null = null;
  private pinger: ReturnType<typeof setInterval> | null = null;
  status: LinkStatus = "connecting";

  constructor(private o: LinkOptions) {}

  connect() {
    this.stopped = false;
    this.open();
  }

  close() {
    this.stopped = true;
    if (this.retry) clearTimeout(this.retry);
    if (this.pinger) clearInterval(this.pinger);
    this.ws?.close();
    this.ws = null;
  }

  private setStatus(s: LinkStatus) { this.status = s; this.o.onStatus?.(s); }

  private open() {
    this.setStatus("connecting");
    let ws: WebSocket;
    try { ws = this.o.makeSocket ? this.o.makeSocket(this.o.url) : new WebSocket(this.o.url); }
    catch { this.again(); return; }
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onopen = () => {
      this.wait = 500;
      this.setStatus("open");
      if (this.watchMsg) this.send(this.watchMsg);
      if (this.pinger) clearInterval(this.pinger);
      this.pinger = setInterval(() => this.send({ t: "ping", ts: Date.now() }), 25_000);
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data === "string") {
        try { this.o.onMessage(JSON.parse(ev.data) as ServerMsg); } catch { /* not for us */ }
        return;
      }
      const f = decodeFrame(ev.data as ArrayBuffer);
      if (f) this.o.onFrame(f);
    };
    ws.onclose = () => {
      if (this.ws === ws) this.ws = null;
      if (this.pinger) { clearInterval(this.pinger); this.pinger = null; }
      this.again();
    };
    ws.onerror = () => undefined; // onclose follows
  }

  private again() {
    if (this.stopped) { this.setStatus("closed"); return; }
    this.setStatus("connecting");
    this.retry = setTimeout(() => this.open(), this.wait);
    this.wait = Math.min(10_000, this.wait * 2);
  }

  send(m: ClientMsg) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m));
  }

  /** Start (or adjust, or stop) pictures. Remembered, so a reconnect carries on. */
  watch(m: Omit<Extract<ClientMsg, { t: "watch" }>, "t">) {
    this.watchMsg = { t: "watch", ...m };
    this.send(this.watchMsg);
  }

  ack(seq: number) { this.send({ t: "ack", seq }); }

  /** Queues input; presses and keys go at once, moves and wheel at most once per frame. */
  input(e: InputEvent) {
    this.pending = queueInput(this.pending, e);
    if (e.k === "move" || e.k === "wheel" || e.k === "text") {
      if (!this.flushTimer) this.flushTimer = setTimeout(() => this.flush(), 16);
    } else this.flush();
  }

  flush() {
    if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = null; }
    if (!this.pending.length) return;
    const e = this.pending;
    this.pending = [];
    for (let i = 0; i < e.length; i += 64) this.send({ t: "in", e: e.slice(i, i + 64) });
  }
}
