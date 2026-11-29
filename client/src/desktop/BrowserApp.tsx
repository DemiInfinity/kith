// The companion's browser, live: the desk's Chromium streamed as pictures onto a canvas, with real
// tabs and an address bar. Watching shows exactly what the companion (or whoever's driving) sees,
// pointer and all. Taking over sends pointer, wheel, keys and text straight to the page; the desk
// checks everything (blocked sites, no password boxes, no sign-ins) as before.

import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icons";
import type { DeskLink } from "./link";
import { addressFor, SPECIAL_KEYS, toPage, type BlockedInfo, type Frame, type ServerMsg, type SpecialKey, type StateMsg } from "./protocol";
import { BlockedPanel } from "./BlockedPanel";

type Hello = Extract<ServerMsg, { t: "hello" }>;
type Cursor = Extract<ServerMsg, { t: "cursor" }>;
const VIEW = { w: 1280, h: 720 };
const SPECIAL = new Set<string>(SPECIAL_KEYS);

export interface FrameSink { current: ((f: Frame) => void) | null }

export function BrowserApp({ link, hello, state, cursor, presence, frames, visible, error, name, parentLabel, blocked: blockedNav = null, onBlockedClose }: {
  link: DeskLink | null; hello: Hello | null; state: StateMsg | null; cursor: Cursor | null; presence: string[];
  frames: FrameSink; visible: boolean; error: string; name: string; parentLabel: string;
  /** A blocked address typed into the bar (the server said why). */
  blocked?: BlockedInfo | null; onBlockedClose?: () => void;
}) {
  // The blocked page: an address typed in, or a link she clicked (the desk noticed). Closed by hand.
  const [closedBlock, setClosedBlock] = useState("");
  const shownBlock = blockedNav ?? state?.blocked ?? null;
  const blockKey = shownBlock ? `${shownBlock.url}|${shownBlock.ask?.status ?? ""}` : "";
  const stage = useRef<HTMLDivElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const screen = useRef<HTMLDivElement | null>(null);
  const mine = useRef<SVGSVGElement | null>(null);
  const [hasPicture, setHasPicture] = useState(false);
  const [urlText, setUrlText] = useState("");
  const [editingUrl, setEditingUrl] = useState(false);
  const [quality, setQuality] = useState<"auto" | "high" | "saver">(() => {
    try { const q = localStorage.getItem("kith-desk-quality"); return q === "high" || q === "saver" ? q : "auto"; } catch { return "auto"; }
  });
  const you = hello?.you ?? "";
  const driving = !!state?.driver && state.driver === you;
  const someoneElse = !!state?.driver && !driving;
  const asleep = state ? !state.running : false;
  const enabled = hello?.browsing.enabled ?? state?.browsing.enabled ?? true;

  // ── Pictures: drawn as they come, the latest wins, each acknowledged once drawn ────────────
  useEffect(() => {
    let drawing = false;
    let next: Frame | null = null;
    const draw = async (f: Frame) => {
      if (drawing) { if (next) link?.ack(next.header.seq); next = f; return; }
      drawing = true;
      try {
        const c = canvas.current;
        const ctx = c?.getContext("2d");
        if (c && ctx) {
          const bmp = await createImageBitmap(new Blob([f.image as BlobPart], { type: "image/jpeg" }));
          if (c.width !== bmp.width || c.height !== bmp.height) { c.width = bmp.width; c.height = bmp.height; }
          ctx.drawImage(bmp, 0, 0);
          bmp.close();
          setHasPicture(true);
        }
      } catch { /* a bad picture: skip it */ }
      finally {
        link?.ack(f.header.seq);
        drawing = false;
        if (next) { const n = next; next = null; void draw(n); }
      }
    };
    frames.current = (f) => void draw(f);
    return () => { frames.current = null; };
  }, [link, frames]);

  // ── Watching: only while this window is showing; pictures sized to the window ──────────────
  useEffect(() => {
    if (!link) return;
    if (!visible) { link.watch({ on: false }); return; }
    const el = stage.current;
    const send = () => {
      const r = el?.getBoundingClientRect();
      const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
      const w = r ? Math.round(r.width * dpr) : VIEW.w;
      link.watch({ on: true, maxW: Math.max(320, Math.min(VIEW.w, w)), maxH: Math.max(180, Math.min(VIEW.h, Math.round((w * 9) / 16))), quality });
    };
    send();
    let t: ReturnType<typeof setTimeout> | null = null;
    const ro = new ResizeObserver(() => { if (t) clearTimeout(t); t = setTimeout(send, 400); });
    if (el) ro.observe(el);
    return () => { ro.disconnect(); if (t) clearTimeout(t); link.watch({ on: false }); };
  }, [link, visible, quality]);

  useEffect(() => { if (!editingUrl) setUrlText(state?.url ?? ""); }, [state?.url, editingUrl]);

  // ── Input while driving ─────────────────────────────────────────────────────────────────
  // The screen box is always the page's shape (16:9), so it maps straight onto the page.
  const rectOf = () => screen.current!.getBoundingClientRect();
  const at = (e: { clientX: number; clientY: number }) => toPage(e.clientX, e.clientY, rectOf(), VIEW);
  const showMine = (p: { x: number; y: number }) => {
    const m = mine.current;
    if (m) { m.style.left = `${(p.x / VIEW.w) * 100}%`; m.style.top = `${(p.y / VIEW.h) * 100}%`; m.style.display = "block"; }
  };
  const touch = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);

  const onPointerDown = (e: React.PointerEvent) => {
    if (!driving || !link) return;
    stage.current?.focus();
    const p = at(e);
    if (e.pointerType === "touch") { touch.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false }; return; }
    e.currentTarget.setPointerCapture(e.pointerId);
    const b = (e.button === 1 ? 1 : e.button === 2 ? 2 : 0) as 0 | 1 | 2;
    link.input({ k: "down", ...p, b, n: Math.max(1, Math.min(3, e.detail || 1)) as 1 | 2 | 3 });
    showMine(p);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!driving || !link) return;
    const t = touch.current;
    if (t && e.pointerId === t.id) {
      // A finger dragging scrolls the page (like on a phone), rather than selecting.
      const dx = t.x - e.clientX, dy = t.y - e.clientY;
      if (t.moved || Math.hypot(dx, dy) > 8) {
        t.moved = true;
        const r = rectOf();
        link.input({ k: "wheel", ...at(e), dx: (dx / r.width) * VIEW.w, dy: (dy / r.height) * VIEW.h });
        t.x = e.clientX; t.y = e.clientY;
      }
      return;
    }
    const p = at(e);
    link.input({ k: "move", ...p });
    showMine(p);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (!driving || !link) return;
    const p = at(e);
    const t = touch.current;
    if (t && e.pointerId === t.id) {
      touch.current = null;
      if (!t.moved) { link.input({ k: "down", ...p, b: 0, n: 1 }); link.input({ k: "up", ...p, b: 0, n: 1 }); showMine(p); }
      return;
    }
    const b = (e.button === 1 ? 1 : e.button === 2 ? 2 : 0) as 0 | 1 | 2;
    link.input({ k: "up", ...p, b, n: Math.max(1, Math.min(3, e.detail || 1)) as 1 | 2 | 3 });
  };
  useEffect(() => {
    const el = stage.current;
    if (!el || !driving || !link) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 600 : 1;
      link.input({ k: "wheel", ...at(e), dx: e.deltaX * k, dy: e.deltaY * k });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  });
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!driving || !link) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return; // no shortcuts (paste comes as a paste event)
    if (e.key === " ") { e.preventDefault(); link.input({ k: "text", text: " " }); return; }
    if (e.key.length === 1) { e.preventDefault(); link.input({ k: "text", text: e.key }); return; }
    if (SPECIAL.has(e.key)) { e.preventDefault(); link.input({ k: "key", key: e.key as SpecialKey, shift: e.shiftKey }); }
  };
  const onPaste = (e: React.ClipboardEvent) => {
    if (!driving || !link) return;
    e.preventDefault();
    const t = e.clipboardData.getData("text/plain").slice(0, 500);
    if (t) link.input({ k: "text", text: t });
  };

  const nav = (a: "back" | "forward" | "reload" | "home" | "newtab") => link?.send({ t: "nav", a });
  const go = () => { const u = urlText.trim(); if (u) onBlockedClose?.(); if (u) link?.send({ t: "nav", a: "go", url: addressFor(u) }); setEditingUrl(false); stage.current?.focus(); };
  const setQ = (q: typeof quality) => { setQuality(q); try { localStorage.setItem("kith-desk-quality", q); } catch { /* fine */ } };

  const tabs = state?.tabs ?? [];
  const others = presence.filter((p) => p !== you);
  const remote = cursor && !(driving && cursor.by === "person") ? cursor : null;
  const why = state?.why && !state.why.startsWith("taken over") ? state.why : "";

  return (
    <div className="kb">
      <div className="kb-tabs" role="tablist" aria-label="Tabs">
        {tabs.map((t, i) => (
          <span key={i} role="tab" aria-selected={i === state?.active} className={`kb-tab ${i === state?.active ? "on" : ""}`}>
            <button className="kb-tab-t" disabled={!driving} onClick={() => link?.send({ t: "nav", a: "switch", index: i })} title={t.url}>{t.title || (t.url ? t.url.replace(/^https:\/\//, "") : "Home")}</button>
            {driving && <button className="kb-tab-x" aria-label={`Close ${t.title || "tab"}`} onClick={() => link?.send({ t: "nav", a: "close", index: i })}><Icon name="close" size={11} /></button>}
          </span>
        ))}
        {driving && <button className="kb-tab-new" aria-label="New tab" onClick={() => nav("newtab")}><Icon name="plus" size={14} /></button>}
        <span style={{ flex: 1 }} />
        {others.length > 0 && <span className="kb-presence" title="Also watching"><Icon name="eye" size={13} /> {others.join(", ")}</span>}
      </div>
      <div className="kb-bar">
        {driving ? (
          <>
            <button className="kb-ib" aria-label="Back" onClick={() => nav("back")}><Icon name="back" size={16} /></button>
            <button className="kb-ib" aria-label="Forward" onClick={() => nav("forward")}><Icon name="arrow" size={16} /></button>
            <button className="kb-ib" aria-label="Reload" onClick={() => nav("reload")}><Icon name="newchat" size={16} /></button>
            <button className="kb-ib" aria-label="Home" onClick={() => nav("home")}><Icon name="home" size={16} /></button>
            <form className="kb-url" onSubmit={(e) => { e.preventDefault(); go(); }}>
              <Icon name="lock" size={13} />
              <input aria-label="Address" placeholder="Search or type an address" value={urlText} onFocus={() => setEditingUrl(true)} onBlur={() => setEditingUrl(false)} onChange={(e) => setUrlText(e.target.value)} />
            </form>
          </>
        ) : (
          <div className="kb-url ro"><Icon name="lock" size={13} /><span>{state?.url ? state.url.replace(/^https:\/\//, "") : tabs.length ? "Home" : "nothing open"}</span></div>
        )}
        <span className="kb-chip"><Icon name="shield" size={12} />{(hello?.browsing.mode ?? state?.browsing.mode) === "safelist" ? "Safe list" : "Filtered"}</span>
        <select className="kb-q" aria-label="Picture quality" value={quality} onChange={(e) => setQ(e.target.value as typeof quality)}>
          <option value="auto">Auto</option><option value="high">Sharp</option><option value="saver">Data saver</option>
        </select>
        {enabled && (driving
          ? <button className="kb-drive on" onClick={() => link?.send({ t: "release" })}><Icon name="joystick" size={15} /> Give back to {name}</button>
          : <button className="kb-drive" onClick={() => link?.send({ t: "takeover" })}><Icon name="joystick" size={15} /> {someoneElse ? `Take over from ${state!.driver}` : "Take over"}</button>)}
      </div>
      <div ref={stage} className={`kb-stage ${driving ? "driving" : ""}`} tabIndex={driving ? 0 : -1}
        aria-label={driving ? "The page. Click to use it; type to type into it." : `What ${name}'s browser shows`}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => { touch.current = null; }}
        onPointerLeave={() => { if (mine.current) mine.current.style.display = "none"; }}
        onKeyDown={onKeyDown} onPaste={onPaste} onContextMenu={(e) => { if (driving) e.preventDefault(); }}>
        <div ref={screen} className="kb-screen">
        <canvas ref={canvas} className="kb-canvas" width={1280} height={720} style={{ visibility: hasPicture && !asleep ? "visible" : "hidden" }} />
        <div className="kb-layer">
          {remote && !asleep && hasPicture && (
            <svg className={`kb-cursor ${remote.by === "companion" ? "pip" : ""}`} viewBox="0 0 24 24" aria-hidden style={{ left: `${(remote.x / VIEW.w) * 100}%`, top: `${(remote.y / VIEW.h) * 100}%` }}>
              <path d="M4 3l14 7-6 1.6L9.6 18 4 3Z" fill={remote.by === "companion" ? "#D9A3E0" : "#fff"} stroke="#2A1D3A" strokeWidth="1.6" strokeLinejoin="round" />
            </svg>
          )}
          {remote && !asleep && hasPicture && remote.by === "companion" && <span className="kb-cursor-tag" style={{ left: `${(remote.x / VIEW.w) * 100}%`, top: `${(remote.y / VIEW.h) * 100}%` }}>{name}</span>}
          <svg ref={mine} className="kb-cursor mine" viewBox="0 0 24 24" aria-hidden style={{ display: "none" }}>
            <path d="M4 3l14 7-6 1.6L9.6 18 4 3Z" fill="#fff" stroke="#2A1D3A" strokeWidth="1.6" strokeLinejoin="round" />
          </svg>
        </div>
        </div>
        {!enabled && <div className="kb-note">{parentLabel} has switched browsing off.</div>}
        {enabled && asleep && <div className="kb-note"><b>{name}’s browser is asleep.</b><span>It wakes when {name} looks something up for you, or when you take over.</span></div>}
        {enabled && !asleep && !hasPicture && <div className="kb-note">{state?.streaming === false && !tabs.length ? `${name} only browses when it’s looking something up for you.` : "Connecting…"}</div>}
        {state?.robotCheck && <div className="kb-flag"><Icon name="shield" size={16} />{driving ? `This site wants a robot check. ${name} always stops at these; you can do it yourself.` : `This site put up a robot check. ${name} stops at those and never tries to get past them.`}</div>}
        {state?.signIn && !state.robotCheck && <div className="kb-flag"><Icon name="lock" size={16} />This page asks for a password. Signing in isn’t allowed on {name}’s computer.</div>}
        {state?.withheld && <div className="kb-flag"><Icon name="heart" size={16} />That page was held back because it wasn’t safe. If anything on your mind is hard right now, Grown-up? and chat with {name} are always there.</div>}
        {error && <div className="kb-flag err"><Icon name="warn" size={16} />{error}</div>}
        {shownBlock && driving && closedBlock !== blockKey && (
          <BlockedPanel info={shownBlock} parentLabel={parentLabel} canAskHere={hello?.role === "child"}
            onClose={() => { setClosedBlock(blockKey); onBlockedClose?.(); }} />
        )}
      </div>
      <div className="kb-foot">
        {driving ? <span><b>You’re driving.</b> Click, scroll and type on the page. Blocked sites won’t open and signing in isn’t allowed. Everyone watching sees what you do.</span>
          : someoneElse ? <span><b>{state!.driver} is driving.</b> You’re watching live.</span>
          : state?.busy ? <span><b>{name} is reading{state.title ? ` “${state.title}”` : ""}.</b>{why ? ` You asked “${why}”.` : ""} {name} only reads: it never types, signs in or downloads.</span>
          : <span>{name} only reads: it never types, signs in or downloads, and it stops at robot checks. Every page is logged.</span>}
      </div>
    </div>
  );
}
