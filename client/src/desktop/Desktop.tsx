// The companion's desktop: a real little desktop with windows you can move, resize, minimise,
// maximise and stack, a taskbar of what's running, a start menu, notifications from the
// companion's jobs, and a clock. The browser in it is the desk's real Chromium, streamed live;
// Files is the desk's real file store; each thing the companion made opens as its own window.
// Everyone looking at the desk sees the same browser, live, and each person's windows stay where
// they left them (saved on the server).

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { api, type DeskItem, type DeskView, type Me } from "../api";
import { appHint } from "../lib/appHint";
import { Icon, type IconName } from "../components/Icons";
import { clock } from "../components/bits";
import { MakeSheet } from "../screens/Desk";
import { BrowserApp, type FrameSink } from "./BrowserApp";
import { FilesApp, ItemApp, JournalApp, TodoApp } from "./apps";
import { DeskLink, type LinkStatus } from "./link";
import { streamUrl, type BlockedInfo, type JobInfo, type NotifyMsg, type ServerMsg, type StateMsg } from "./protocol";
import { empty, reduce, stacked, toLayout, type AppId, type Bounds, type Win } from "./wm";
import "./desktop.css";

type Hello = Extract<ServerMsg, { t: "hello" }>;
type Cursor = Extract<ServerMsg, { t: "cursor" }>;

const APP: Record<Exclude<AppId, "item" | "about">, { icon: IconName; label: (name: string) => string }> = {
  browser: { icon: "compass", label: (n) => `${n}’s browser` },
  files: { icon: "folder", label: () => "Files" },
  todo: { icon: "check", label: (n) => `${n}’s to-do` },
  journal: { icon: "journal", label: (n) => `${n}’s journal` },
};

export function Desktop({ me, canEdit }: { me: Me; canEdit: boolean }) {
  const name = me.profile.name;
  const [wm, dispatch] = useReducer(reduce, empty);
  const area = useRef<HTMLDivElement | null>(null);
  const [bounds, setBounds] = useState<Bounds>({ w: 1100, h: 640 });
  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;

  // ── The live link ──────────────────────────────────────────────────────────────────────
  const [link, setLink] = useState<DeskLink | null>(null);
  const [status, setStatus] = useState<LinkStatus>("connecting");
  const [hello, setHello] = useState<Hello | null>(null);
  const [state, setState] = useState<StateMsg | null>(null);
  const [cursor, setCursor] = useState<Cursor | null>(null);
  const [presence, setPresence] = useState<string[]>([]);
  const [jobs, setJobs] = useState<JobInfo[]>([]);
  const [toasts, setToasts] = useState<NotifyMsg[]>([]);
  const [inbox, setInbox] = useState<NotifyMsg[]>([]);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState<BlockedInfo | null>(null);
  const frames = useRef<FrameSink["current"]>(null) as FrameSink;
  const [desk, setDesk] = useState<DeskView | null>(null);
  const loadDesk = useCallback(() => api<DeskView>("/api/desk").then(setDesk).catch(() => undefined), []);

  useEffect(() => {
    const base = (import.meta.env.VITE_KITH_API as string | undefined) ?? "";
    let l: DeskLink | null = null;
    let errTimer: ReturnType<typeof setTimeout> | null = null;
    l = new DeskLink({
      url: streamUrl(base, location, appHint()),
      onStatus: setStatus,
      onFrame: (f) => { if (frames.current) frames.current(f); else l?.ack(f.header.seq); },
      onMessage: (m) => {
        if (m.t === "hello") setHello(m);
        else if (m.t === "state") setState(m);
        else if (m.t === "cursor") setCursor(m);
        else if (m.t === "presence") setPresence(m.watching);
        else if (m.t === "jobs") setJobs(m.jobs);
        else if (m.t === "files") void loadDesk();
        else if (m.t === "notify") {
          setInbox((x) => [m, ...x.filter((y) => y.id !== m.id)].slice(0, 30));
          setToasts((x) => [...x.filter((y) => y.id !== m.id), m].slice(-3));
          setTimeout(() => setToasts((x) => x.filter((y) => y.id !== m.id)), 7000);
        } else if (m.t === "error") {
          if (m.blocked) { setBlocked(m.blocked); return; } // the blocked page says it, kindly
          setError(m.message);
          if (errTimer) clearTimeout(errTimer);
          errTimer = setTimeout(() => setError(""), 5000);
        }
      },
    });
    l.connect();
    setLink(l);
    void loadDesk();
    const t = setInterval(() => void loadDesk(), 30_000);
    return () => { clearInterval(t); l?.close(); if (errTimer) clearTimeout(errTimer); };
  }, [loadDesk, frames]);

  // ── Windows: the desktop's size, the saved layout, saving changes ──────────────────────────
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const fit = () => { const b = { w: el.clientWidth, h: el.clientHeight }; setBounds(b); dispatch({ type: "fit", bounds: b }); };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    api<{ layout: unknown }>("/api/desk/desktop").then((r) => {
      if (r.layout) dispatch({ type: "load", layout: r.layout, bounds: boundsRef.current });
      else dispatch({ type: "open", app: "browser", bounds: boundsRef.current });
    }).catch(() => dispatch({ type: "open", app: "browser", bounds: boundsRef.current })).finally(() => setLoaded(true));
  }, []);
  const layoutKey = JSON.stringify(toLayout(wm));
  useEffect(() => {
    if (!loaded) return;
    const t = setTimeout(() => void api("/api/desk/desktop", { method: "PUT", body: { layout: JSON.parse(layoutKey) } }).catch(() => undefined), 800);
    return () => clearTimeout(t);
  }, [layoutKey, loaded]);
  // Windows for things that have gone (moved to the bin) close.
  useEffect(() => {
    if (!desk?.reachable) return;
    const ids = new Set(desk.items.map((i) => i.id));
    dispatch({ type: "keep", ids: (id) => !id.startsWith("item:") || ids.has(id.slice(5)) });
  }, [desk]);

  const open = (app: AppId, item?: string, title?: string) => { dispatch({ type: "open", app, item, title, bounds }); setStart(false); poke(); };
  const openItem = (it: DeskItem) => open("item", it.id, it.title);
  // /desk?item=… (the desktop app's "This one opens in Kith on the web") opens that item.
  useEffect(() => {
    if (!loaded) return;
    let id: string | null = null;
    try { id = sessionStorage.getItem("kith-desk-item"); sessionStorage.removeItem("kith-desk-item"); } catch { /* fine */ }
    if (id) dispatch({ type: "open", app: "item", item: id, bounds });
    // Once, after the saved layout is back (which would otherwise replace it).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  // ── When the companion starts browsing, its browser comes up for everyone watching ─────────
  const wasBusy = useRef(false);
  useEffect(() => {
    const busy = !!state?.busy;
    if (busy && !wasBusy.current && !wm.windows.some((w) => w.app === "browser")) dispatch({ type: "open", app: "browser", bounds });
    wasBusy.current = busy;
  }, [state?.busy, wm.windows, bounds]);

  // ── The screen sleeps after two quiet minutes (the desk's browser may then sleep too) ─────
  const [awake, setAwake] = useState(true);
  const lastPoke = useRef(Date.now());
  const poke = () => { lastPoke.current = Date.now(); if (!awake) setAwake(true); };
  const driving = !!state?.driver && state.driver === hello?.you;
  useEffect(() => {
    if (!awake || driving) return;
    const t = setInterval(() => {
      if (Date.now() - lastPoke.current > 2 * 60_000 && !state?.busy) { setAwake(false); link?.send({ t: "sleep" }); }
    }, 10_000);
    return () => clearInterval(t);
  }, [awake, driving, link, state?.busy]);
  useEffect(() => { if (state?.busy || driving) poke(); }, [state?.busy, driving]);

  // ── Start menu, notifications, clock, full screen ───────────────────────────────────────
  const [startOpen, setStart] = useState(false);
  const [bellOpen, setBell] = useState(false);
  const [making, setMaking] = useState(false);
  const [full, setFull] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (!full) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !(e.target as HTMLElement | null)?.closest?.(".kb-stage")) setFull(false); };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [full]);

  const working = jobs.find((j) => j.status === "working");
  const favourites = (desk?.items ?? []).filter((i) => i.favourite).slice(0, 8);
  const recent = (desk?.items ?? []).slice(0, 6);
  const titleOf = (w: Win) => (w.app === "item" ? w.title || "…" : w.app === "about" ? "About" : APP[w.app].label(name));
  const iconOf = (w: Win): React.ReactNode => {
    if (w.app === "item") return <span className="kd-emoji">{desk?.items.find((i) => i.id === w.item)?.icon || "📄"}</span>;
    return <Icon name={w.app === "about" ? "question" : APP[w.app].icon} size={15} />;
  };
  const nowLine = driving ? "you’re driving the browser"
    : state?.driver ? `${state.driver} is driving the browser`
    : working ? `making ${working.title}${desk?.status.activity ? ` · ${desk.status.activity}` : ""}`
    : state?.busy ? `reading ${state.title || "a page"}`
    : `${name}’s desk is quiet`;

  const body = (w: Win) => {
    const visible = w.state !== "min" && awake;
    switch (w.app) {
      case "browser": return <BrowserApp link={link} hello={hello} state={state} cursor={cursor} presence={presence} frames={frames} visible={visible} error={error} name={name} parentLabel={me.parentLabel} blocked={blocked} onBlockedClose={() => setBlocked(null)} />;
      case "files": return <FilesApp desk={desk} canEdit={canEdit} open={openItem} reload={() => void loadDesk()} />;
      case "todo": return <TodoApp jobs={jobs} name={name} status={desk?.status.activity ?? ""} />;
      case "journal": return <JournalApp desk={desk} name={name} parentLabel={me.parentLabel} />;
      case "item": return <ItemApp id={w.item!} canEdit={canEdit} onTitle={(t) => { if (t !== w.title) dispatch({ type: "title", id: w.id, title: t }); }} onChanged={() => void loadDesk()} />;
      default: return <div className="kt"><span className="kt-sub">{name}’s desk is a locked-down container on the home server. Its browser reads the web through a block list, every page is logged, and it can’t sign in, download or touch the rest of the house.</span></div>;
    }
  };

  return (
    <div className={`kd ${full ? "full" : ""}`} onPointerDown={poke} onKeyDown={poke} role="application" aria-label={`${name}’s computer`}>
      <div className="kd-area" ref={area} onPointerDown={(e) => { if (e.target === e.currentTarget) { setStart(false); setBell(false); } }}>
        <div className="kd-icons">
          {(Object.keys(APP) as (keyof typeof APP)[]).map((a) => (
            <button key={a} className="kd-icon" onDoubleClick={() => open(a)} onClick={(e) => { if (e.detail === 0 || matchMedia("(pointer: coarse)").matches) open(a); }} title={`Open ${APP[a].label(name)}`}>
              <span className="kd-icon-g"><Icon name={APP[a].icon} size={28} /></span><span>{APP[a].label(name)}</span>
            </button>
          ))}
          {favourites.map((it) => (
            <button key={it.id} className="kd-icon" onDoubleClick={() => openItem(it)} onClick={(e) => { if (e.detail === 0 || matchMedia("(pointer: coarse)").matches) openItem(it); }} title={`Open ${it.title}`}>
              <span className="kd-icon-g kd-emoji">{it.icon || "📄"}</span><span>{it.title}</span>
            </button>
          ))}
        </div>
        {stacked(wm).map((w) => (
          <Window key={w.id} win={w} focused={wm.focused === w.id} title={titleOf(w)} icon={iconOf(w)} bounds={bounds} dispatch={dispatch}
            busy={w.app === "browser" && (!!state?.busy || !!state?.driver)}>
            {body(w)}
          </Window>
        ))}
        <div className="kd-toasts" aria-live="polite">
          {toasts.map((t) => (
            <button key={t.id} className="kd-toast" onClick={() => { if (t.fileId) open("item", t.fileId, t.title.replace(/ is ready$/, "")); else open("todo"); setToasts((x) => x.filter((y) => y.id !== t.id)); }}>
              <span className="kd-emoji">{t.icon}</span><span><b>{t.title}</b>{t.body && <small>{t.body}</small>}</span>
            </button>
          ))}
        </div>
        {startOpen && (
          <div className="kd-start" role="menu" aria-label="Start">
            <b className="kd-start-h">{name}’s computer</b>
            {(Object.keys(APP) as (keyof typeof APP)[]).map((a) => <button key={a} role="menuitem" onClick={() => open(a)}><Icon name={APP[a].icon} size={16} />{APP[a].label(name)}</button>)}
            {canEdit && <button role="menuitem" onClick={() => { setMaking(true); setStart(false); }} disabled={desk ? !desk.energy.canWork : true}><Icon name="sparkle" size={16} />Make something…</button>}
            {recent.length > 0 && <span className="kd-start-sub">Recent</span>}
            {recent.map((it) => <button key={it.id} role="menuitem" onClick={() => openItem(it)}><span className="kd-emoji">{it.icon || "📄"}</span>{it.title}</button>)}
            <span className="kd-start-sub" />
            <button role="menuitem" onClick={() => open("about")}><Icon name="shield" size={16} />About this computer</button>
            <button role="menuitem" onClick={() => { setStart(false); setAwake(false); link?.send({ t: "sleep" }); }}><Icon name="moon" size={16} />Sleep</button>
          </div>
        )}
        {bellOpen && (
          <div className="kd-inbox" role="dialog" aria-label="Notifications">
            <b className="kd-start-h">Notifications</b>
            {inbox.length === 0 && <span className="kd-start-sub">Nothing new.</span>}
            {inbox.map((n) => <button key={n.id} onClick={() => { if (n.fileId) open("item", n.fileId); else open("todo"); setBell(false); }}><span className="kd-emoji">{n.icon}</span><span><b>{n.title}</b><small>{clock(n.ts)}{n.body ? ` · ${n.body}` : ""}</small></span></button>)}
            {inbox.length > 0 && <button className="kd-clear" onClick={() => setInbox([])}>Clear</button>}
          </div>
        )}
        {!awake && (
          <button className="kd-sleep" onClick={(e) => { e.stopPropagation(); poke(); }} aria-label={`Wake ${name}’s computer`}>
            <span className="zz" aria-hidden>z<small>z</small><small>z</small></span>
            <b>{name}’s computer is asleep</b>
            <span>{working ? `${name} is busy making ${working.title}. ` : ""}Click to wake it.</span>
          </button>
        )}
        {status !== "open" && awake && <div className="kd-conn">{status === "connecting" ? "Connecting to the desk…" : "Not connected"}</div>}
      </div>
      <div className="kd-bar" role="toolbar" aria-label="Taskbar">
        <button className={`kd-startbtn ${startOpen ? "on" : ""}`} aria-expanded={startOpen} onClick={() => { setStart(!startOpen); setBell(false); }}><Icon name="desk" size={17} /><span className="kd-hide-sm">{name}</span></button>
        <div className="kd-tasks">
          {wm.windows.map((w) => (
            <button key={w.id} className={`kd-task ${wm.focused === w.id && w.state !== "min" ? "on" : ""} ${w.state === "min" ? "min" : ""} ${w.app === "browser" && state?.busy && w.state === "min" ? "attn" : ""}`}
              onClick={() => (wm.focused === w.id && w.state !== "min" ? dispatch({ type: "minimise", id: w.id }) : dispatch({ type: "restore", id: w.id }))} title={titleOf(w)}>
              {iconOf(w)}<span className="kd-task-t">{titleOf(w)}</span>
            </button>
          ))}
        </div>
        <span className="kd-now"><span className={`dot ${working || state?.busy || state?.driver ? "" : "idle"}`} /><span className="kd-hide-sm">{nowLine}</span>{working && <b>{working.progress}%</b>}</span>
        {presence.filter((p) => p !== hello?.you).length > 0 && <span className="kd-presence kd-hide-sm" title="Also watching"><Icon name="eye" size={14} />{presence.filter((p) => p !== hello?.you).join(", ")}</span>}
        <button className={`kd-bell ${inbox.length ? "has" : ""}`} aria-label={`Notifications (${inbox.length})`} onClick={() => { setBell(!bellOpen); setStart(false); }}><Icon name="bell" size={16} />{inbox.length > 0 && <i>{inbox.length}</i>}</button>
        <button className="kd-full" aria-label={full ? "Leave full screen" : "Full screen"} onClick={() => setFull(!full)}><Icon name={full ? "shrink" : "expand"} size={15} /></button>
        <time className="kd-clock" dateTime={new Date(now).toISOString()}>{new Date(now).toLocaleDateString("en-GB", { weekday: "short" })} {clock(now)}</time>
      </div>
      {making && <MakeSheet me={me} onClose={() => setMaking(false)} onStarted={() => { void loadDesk(); open("todo"); }} />}
    </div>
  );
}

/** One window: drag by its title bar, resize from its edges, double-click the title to maximise. */
function Window({ win, focused, title, icon, bounds, dispatch, busy, children }: {
  win: Win; focused: boolean; title: string; icon: React.ReactNode; bounds: Bounds; dispatch: (a: Parameters<typeof reduce>[1]) => void; busy: boolean; children: React.ReactNode;
}) {
  const drag = useRef<{ kind: "move" | "e" | "s" | "se"; sx: number; sy: number; x: number; y: number; w: number; h: number } | null>(null);
  const [moving, setMoving] = useState(false);
  const start = (kind: "move" | "e" | "s" | "se") => (e: React.PointerEvent) => {
    if (e.button !== 0 || (kind === "move" && (e.target as HTMLElement).closest("button"))) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { kind, sx: e.clientX, sy: e.clientY, x: win.x, y: win.y, w: win.w, h: win.h };
    setMoving(true);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (d.kind === "move") dispatch({ type: "move", id: win.id, x: d.x + dx, y: d.y + dy, bounds });
    else dispatch({ type: "resize", id: win.id, w: d.kind === "s" ? d.w : d.w + dx, h: d.kind === "e" ? d.h : d.h + dy, bounds });
  };
  const end = () => { drag.current = null; setMoving(false); };
  const style: React.CSSProperties = win.state === "max"
    ? { left: 0, top: 0, width: "100%", height: "100%", zIndex: win.z }
    : { left: win.x, top: win.y, width: win.w, height: win.h, zIndex: win.z };
  const k = (e: React.KeyboardEvent) => {
    // Keyboard moves for the title bar: arrows move, Shift+arrows resize.
    const step = 24;
    const map: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const m = map[e.key];
    if (!m) return;
    e.preventDefault();
    if (e.shiftKey) dispatch({ type: "resize", id: win.id, w: win.w + m[0], h: win.h + m[1], bounds });
    else dispatch({ type: "move", id: win.id, x: win.x + m[0], y: win.y + m[1], bounds });
  };
  return (
    <section className={`kw ${focused ? "focused" : ""} ${win.state} ${moving ? "moving" : ""} app-${win.app}`} style={style} aria-label={title}
      onPointerDownCapture={() => { if (!focused) dispatch({ type: "focus", id: win.id }); }}>
      <header className="kw-tb" onPointerDown={start("move")} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
        onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest("button")) dispatch({ type: "toggleMax", id: win.id }); }}
        tabIndex={0} onKeyDown={k} aria-label={`${title}: drag to move, double-click to maximise`}>
        <span className="kw-ic">{icon}</span>
        <b className="kw-t">{title}</b>
        {busy && <span className="kw-live">LIVE</span>}
        <button className="kw-b" aria-label={`Minimise ${title}`} onClick={() => dispatch({ type: "minimise", id: win.id })}><svg viewBox="0 0 10 10" width="10" height="10" aria-hidden><path d="M2 5h6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg></button>
        <button className="kw-b" aria-label={win.state === "max" ? `Restore ${title}` : `Maximise ${title}`} onClick={() => dispatch({ type: "toggleMax", id: win.id })}><svg viewBox="0 0 10 10" width="10" height="10" aria-hidden><path d={win.state === "max" ? "M3 3h4v4H3z" : "M2 2h6v6H2z"} fill="none" stroke="currentColor" strokeWidth="1.4" /></svg></button>
        <button className="kw-b close" aria-label={`Close ${title}`} onClick={() => dispatch({ type: "close", id: win.id })}><Icon name="close" size={10} /></button>
      </header>
      <div className="kw-body">{children}</div>
      {win.state === "normal" && (
        <>
          <span className="kw-r e" onPointerDown={start("e")} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />
          <span className="kw-r s" onPointerDown={start("s")} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />
          <span className="kw-r se" onPointerDown={start("se")} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />
        </>
      )}
    </section>
  );
}

