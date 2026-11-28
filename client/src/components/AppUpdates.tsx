// App updates from home (docs/updates.md): the parent's "App updates" section (upload a signed
// build, choose which version is handed out, roll back, delete old ones, see what each app last
// reported), and a small "Get the app / Update available" banner that links to the current build
// for this computer.

import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { Icon, IL } from "./Icons";
import { dayLabel, when } from "./bits";
import { isMacApp } from "../lib/native";

type Target = "darwin" | "windows" | "linux";
interface VersionRow { version: string; notes: string; pubDate: string; uploaded: number; platforms: { platform: string; size: number; sha256: string; file?: string }[] }
interface AppRow { app: string; name: string; current: string | null; versions: VersionRow[]; reported: { platform: string; version: string; seen: number; upToDate: boolean | null }[] }
interface Overview { key: { configured: boolean; usable: boolean; id: string | null }; maxMb: number; apps: AppRow[] }
interface Latest { version: string; notes: string; pub_date: string; platforms: Record<string, { url: string; size?: number }> }

const PLATFORM_NAMES: Record<string, string> = {
  "darwin-aarch64": "Mac (Apple silicon)", "darwin-x86_64": "Mac (Intel)", "windows-x86_64": "Windows", "windows-aarch64": "Windows (ARM)",
  "linux-x86_64": "Linux", "linux-aarch64": "Linux (ARM)",
};
const platformName = (p: string) => PLATFORM_NAMES[p] ?? p;
const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;

/** Semver order, enough for x.y.z with an optional pre-release. */
export function newer(a: string, b: string): boolean {
  const parse = (v: string) => { const [core, pre] = v.split("+")[0].split("-", 2); return { n: core.split(".").map((x) => Number(x) || 0), pre }; };
  const x = parse(a), y = parse(b);
  for (let i = 0; i < 3; i++) if (x.n[i] !== y.n[i]) return (x.n[i] ?? 0) > (y.n[i] ?? 0);
  if (x.pre === y.pre) return false;
  return !x.pre || (!!y.pre && x.pre > y.pre);
}

/** This computer, as the update feed names it ("darwin-aarch64"…), or null for phones and tablets. */
export function thisPlatform(): { target: Target; keys: string[] } | null {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const p = `${nav.userAgentData?.platform ?? ""} ${navigator.platform ?? ""} ${navigator.userAgent}`;
  if (/iPhone|iPad|iPod|Android/i.test(p) || (/Mac/i.test(p) && navigator.maxTouchPoints > 1)) return null;
  // A browser doesn't say which kind of Mac; the Mac builds are universal, so either one will do.
  if (/Mac/i.test(p)) return { target: "darwin", keys: ["darwin-aarch64", "darwin-x86_64"] };
  if (/Win/i.test(p)) return { target: "windows", keys: /ARM|aarch64/i.test(p) ? ["windows-aarch64", "windows-x86_64"] : ["windows-x86_64"] };
  if (/Linux/i.test(p)) return { target: "linux", keys: /aarch64|arm/i.test(p) ? ["linux-aarch64"] : ["linux-x86_64"] };
  return null;
}

// ── The banner ────────────────────────────────────────────────────────────────────────────────

/**
 * In a browser on a computer: "Get Kith for Mac", linking to the current build. In the Mac app,
 * when home has a newer one: "Update available" (the app itself offers to install it).
 */
export function GetAppBanner({ app }: { app: "child" | "parent" }) {
  const [latest, setLatest] = useState<Latest | null>(null);
  const appVersion = (window as { __KITH_VERSION__?: string }).__KITH_VERSION__;
  const inApp = isMacApp();
  const platform = thisPlatform();
  const dismissKey = `kith-getapp-${app}-${latest?.version ?? ""}`;
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (!platform) return;
    fetch(`/api/public/updates/${app}/latest.json`, { credentials: "omit" }).then((r) => (r.ok ? r.json() : null)).then((j: Latest | null) => setLatest(j)).catch(() => undefined);
  }, [app]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { try { setHidden(localStorage.getItem(dismissKey) === "1"); } catch { /* fine */ } }, [dismissKey]);
  if (!latest || !platform || hidden) return null;
  const key = platform.keys.find((k) => latest.platforms[k]);
  if (!key) return null;
  if (inApp && (!appVersion || !newer(latest.version, appVersion))) return null;
  const name = app === "parent" ? "Kith Parent" : "Kith";
  const hide = () => { setHidden(true); try { localStorage.setItem(dismissKey, "1"); } catch { /* fine */ } };
  const where = platform.target === "darwin" ? "Mac" : platform.target === "windows" ? "Windows" : "Linux";
  return (
    <div className="card" role="status" style={{ position: "fixed", right: 16, bottom: 16, zIndex: 50, maxWidth: "min(360px, calc(100vw - 32px))", padding: "12px 14px", display: "flex", gap: 10, alignItems: "flex-start" }}>
      <span style={{ flex: 1, fontSize: "0.875rem", lineHeight: 1.45 }}>
        {inApp ? <>
          <b>Update available: {name} {latest.version}</b><br />
          <span className="small">{name} will ask to install it, or choose {name} › Check for Updates.</span>
        </> : <>
          <b>Get {name} for {where}</b> <span className="small">· {latest.version}</span><br />
          <a href={latest.platforms[key].url} download>Download{latest.platforms[key].size ? ` (${mb(latest.platforms[key].size!)})` : ""}</a>
          {platform.target === "darwin" && <span className="small"> · open it, then drag {name} to Applications</span>}
        </>}
      </span>
      <button type="button" className="btn ghost small" aria-label="Hide" onClick={hide}><Icon name="close" size={16} /></button>
    </div>
  );
}

// ── The parent's section ──────────────────────────────────────────────────────────────────────

function UploadForm({ maxMb, onDone }: { maxMb: number; onDone: () => void }) {
  const [app, setApp] = useState("child");
  const [target, setTarget] = useState<Target>("darwin");
  const [arch, setArch] = useState("universal");
  const [version, setVersion] = useState("");
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [sig, setSig] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const isTar = !!file && /\.tar$/i.test(file.name);
  const send = async () => {
    setMsg("");
    if (!file) return setMsg("Choose the build first.");
    if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version.trim())) return setMsg("The version should look like 0.5.0.");
    if (file.size > maxMb * 1048576) return setMsg(`That’s bigger than the ${maxMb} MB limit.`);
    if (!isTar && !sig) return setMsg("Add the build’s .sig file too (or one .tar holding both).");
    setBusy(true);
    try {
      const sigText = sig ? (await sig.text()).trim() : "";
      const q = new URLSearchParams({ app, target, arch, version: version.trim(), name: file.name });
      if (notes.trim()) q.set("notes", notes.trim());
      const headers: Record<string, string> = { "X-Kith": "1", "Content-Type": "application/x-kith-update" };
      if (sigText) headers["X-Kith-Signature"] = btoa(sigText);
      // fetch directly: the build can be large, and needs its own headers and a long wait.
      const res = await fetch(`/api/parent/updates/upload?${q}`, { method: "POST", headers, body: file, credentials: "include" });
      const j = (await res.json().catch(() => ({}))) as { error?: string; version?: string; platforms?: string[] };
      if (!res.ok) throw new Error(j.error ?? `Upload failed (${res.status}).`);
      setMsg(`Uploaded ${j.version} for ${(j.platforms ?? []).map(platformName).join(" and ")}. The apps will pick it up within a day.`);
      setFile(null); setSig(null); setVersion(""); setNotes("");
      onDone();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
        <label className="field">App
          <select className="select" value={app} onChange={(e) => setApp(e.target.value)}>
            <option value="child">Kith (the child’s app)</option>
            <option value="parent">Kith Parent</option>
            <option value="rn-desktop">Kith desktop (new)</option>
          </select></label>
        <label className="field">Platform
          <select className="select" value={target} onChange={(e) => { const t = e.target.value as Target; setTarget(t); setArch(t === "darwin" ? "universal" : "x86_64"); }}>
            <option value="darwin">Mac</option><option value="windows">Windows</option><option value="linux">Linux</option>
          </select></label>
        <label className="field">Processor
          <select className="select" value={arch} onChange={(e) => setArch(e.target.value)}>
            {target === "darwin" && <option value="universal">Universal (both kinds of Mac)</option>}
            <option value="aarch64">{target === "darwin" ? "Apple silicon" : "ARM (aarch64)"}</option>
            <option value="x86_64">{target === "darwin" ? "Intel" : "x86_64"}</option>
          </select></label>
        <label className="field">Version<input className="input" value={version} placeholder="0.5.0" onChange={(e) => setVersion(e.target.value)} /></label>
      </div>
      <label className="field">What’s new (shown when it asks to install)<input className="input" maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
      <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
        <label className="field">The build (.app.tar.gz, or a .tar with its .sig)<input className="input" type="file" accept=".gz,.tar,.zip,.msi,.exe,.AppImage,.dmg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
        {!isTar && <label className="field">Its signature (.sig)<input className="input" type="file" accept=".sig" onChange={(e) => setSig(e.target.files?.[0] ?? null)} /></label>}
      </div>
      <div className="row" style={{ flexWrap: "wrap", alignItems: "center" }}>
        <button type="button" className="btn small" disabled={busy} onClick={() => void send()}><IL i="cloud">{busy ? "Uploading…" : "Upload"}</IL></button>
        {msg && <span className="small" role="status">{msg}</span>}
      </div>
    </div>
  );
}

export function AppUpdatesCard() {
  const [o, setO] = useState<Overview | null>(null);
  const [gone, setGone] = useState(false);
  const [msg, setMsg] = useState("");
  const load = useCallback(() => api<Overview>("/api/parent/updates").then(setO).catch((e) => { if ((e as { status?: number }).status === 404) setGone(true); }), []);
  useEffect(() => { void load(); }, [load]);
  if (gone) return null; // an older server
  const act = async (fn: () => Promise<unknown>, done: string) => {
    setMsg("");
    try { await fn(); setMsg(done); } catch (e) { setMsg((e as Error).message); }
    void load();
  };
  const makeCurrent = (a: AppRow, v: string) => act(() => api(`/api/parent/updates/${a.app}/current`, { body: { version: v } }),
    a.current && newer(a.current, v) ? `Going back to ${a.name} ${v}: the apps will install it at their next check.` : `${a.name} ${v} is now handed out.`);
  const remove = (a: AppRow, v: string) => { if (confirm(`Delete ${a.name} ${v} from the server?`)) void act(() => api(`/api/parent/updates/${a.app}/${v}`, { method: "DELETE" }), `Deleted ${a.name} ${v}.`); };
  const shown = o?.apps.filter((a) => a.versions.length || a.reported.length) ?? [];
  return (
    <section className="card psec" id="set-updates">
      <h3 className="psec-h"><span className="psec-ic"><Icon name="laptop" size={18} /></span>App updates</h3>
      <span className="small">The Mac apps update from here, your own Kith server, not from the internet. Upload a new build and they’ll offer it within a day. Every build must be signed with your family’s update key; anything else is refused here, and again by the apps.</span>
      {!o ? <span className="small">Checking…</span> : <>
        {!o.key.usable
          ? <div className="pwarn"><Icon name="warn" size={18} /><span>{o.key.configured ? "KITH_UPDATE_PUBLIC_KEY isn’t a valid update public key." : "Uploads are off until the server has your update public key: set KITH_UPDATE_PUBLIC_KEY in .env (the same key as updatePublicKey in mac/kith.config.json) and restart Kith."}</span></div>
          : <span className="small">Update key {o.key.id}. Builds up to {o.maxMb} MB.</span>}
        {o.key.usable && <UploadForm maxMb={o.maxMb} onDone={() => void load()} />}
        {shown.length === 0 && <span className="small">Nothing uploaded yet.</span>}
        {shown.map((a) => (
          <div key={a.app} className="stack" style={{ gap: 6 }}>
            <b>{a.name}</b>
            {a.versions.map((v) => (
              <div key={v.version} className="memrow" style={{ padding: "10px 12px", gap: 10, flexWrap: "wrap" }}>
                <span className="t" style={{ flex: 1, minWidth: 200 }}>
                  <b>{v.version}</b>{a.current === v.version && <span className="small"> · handed out now</span>}<br />
                  <span className="small">{v.platforms.map((p) => platformName(p.platform)).join(", ")} · {v.platforms[0] ? mb(v.platforms[0].size) : ""} · uploaded {dayLabel(v.uploaded).toLowerCase()} {when(v.uploaded)}</span>
                  {v.notes && <><br /><span className="small">{v.notes}</span></>}
                </span>
                {a.current !== v.version && <button type="button" className="btn ghost small" onClick={() => void makeCurrent(a, v.version)}>{a.current && newer(a.current, v.version) ? "Roll back to this" : "Make current"}</button>}
                {a.current !== v.version && <button type="button" className="btn ghost small" onClick={() => remove(a, v.version)}><IL i="trash">Delete</IL></button>}
              </div>
            ))}
            {a.reported.length > 0 && <span className="small">Last reported: {a.reported.map((r) => `${platformName(r.platform)} on ${r.version}${r.upToDate === true ? " (up to date)" : r.upToDate === false ? " (not yet updated)" : ""}, ${dayLabel(r.seen).toLowerCase()} ${when(r.seen)}`).join("; ")}.</span>}
          </div>
        ))}
        {msg && <span className="small" role="status">{msg}</span>}
        <GetAppBannerNote />
      </>}
    </section>
  );
}

function GetAppBannerNote() {
  return <span className="small">Anyone signed in on a computer’s browser sees a “Get Kith” link to the current build for their computer. Rolling back hands out an older build: apps already on a newer one install it at their next check.</span>;
}
