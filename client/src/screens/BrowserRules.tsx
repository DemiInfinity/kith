// The browser card's rules (parent view › Settings › Browser): the age band and its categories,
// "Test a site", the family's extra lists, and "Asking to visit a site". Plus the Asks card: what
// she (or Pip) asked about, with a safe preview, and the sites allowed so far. See docs/safety.md.

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Icon } from "../components/Icons";
import { Toggle, when } from "../components/bits";

export type Category = "adult" | "selfharm" | "violence" | "stunts" | "substances" | "hate" | "gambling" | "dating" | "weapons" | "strangers" | "social" | "proxies";
export type AskCategory = Category | "family";
export type Band = "8-10" | "11-12" | "13-15" | "16-17";
export interface AgeS { birthYear: number; birthMonth: number; band: "auto" | Band }
export interface AsksS { enabled: boolean; categories: AskCategory[]; companion: boolean; onceMinutes: 15 | 60 | 1440; maxOpen: number; reasonRequired: boolean; notify: "push" | "report" | "both" }
export interface RulesS { categories: Category[]; extraLists: { url: string; category: Category }[]; asks: AsksS; mode: "blocklist" | "safelist" }

interface Bands {
  bands: Band[]; defaults: Record<Band, Category[]>; askable: AskCategory[]; parentLabel: string; age: number | null; band: Band | null;
  categories: { key: Category; label: string; tier: "primary" | "priority" | "safeguard"; why: string }[];
  lists: { id: string; category: Category; name: string; licence: string; home: string; domains?: number; ok?: boolean }[];
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The band a birth date gives (as the server works it out). */
export function bandFor(a: AgeS, now = new Date()): Band | null {
  if (a.band !== "auto") return a.band;
  if (!a.birthYear) return null;
  const age = Math.floor(((now.getFullYear() - a.birthYear) * 12 + (now.getMonth() + 1 - (a.birthMonth || 1))) / 12);
  return age <= 10 ? "8-10" : age <= 12 ? "11-12" : age <= 15 ? "13-15" : "16-17";
}

export function BrowserRules({ rules, age, setRules, setAge, child, companion = "Pip" }: {
  rules: RulesS; age: AgeS; setRules: (p: Partial<RulesS>) => void; setAge: (a: AgeS) => void; child: string; companion?: string;
}) {
  const [meta, setMeta] = useState<Bands | null>(null);
  const [site, setSite] = useState("");
  const [test, setTest] = useState<{ blocked: boolean; label?: string; locked?: boolean; why?: string; host?: string } | null>(null);
  useEffect(() => { api<Bands>("/api/parent/browser/bands").then(setMeta).catch(() => undefined); }, []);
  const parent = meta?.parentLabel ?? "you";
  const band = bandFor(age);
  const pickAge = (a: AgeS) => {
    setAge(a);
    // A new band brings its defaults (the server does the same when it's saved).
    const b = bandFor(a);
    if (meta && b !== band) setRules({ categories: b ? meta.defaults[b] : meta.categories.map((c) => c.key) });
  };
  const years = Array.from({ length: 18 }, (_, i) => new Date().getFullYear() - 5 - i);
  const runTest = async () => {
    if (!site.trim()) return;
    try { setTest(await api(`/api/parent/browser/test?${new URLSearchParams({ site: site.trim() })}`)); } catch (e) { setTest({ blocked: false, why: (e as Error).message }); }
  };
  const askLabel = (c: AskCategory) => (c === "family" ? "Your own blocked sites" : meta?.categories.find((x) => x.key === c)?.label ?? c);

  return (
    <>
      <b style={{ marginTop: 8 }}>Age band</b>
      <span className="small">The browser’s defaults follow {child}’s age band. They aim to match the UK Online Safety Act’s children’s safety duties and Ofcom’s Protection of Children Codes (this isn’t legal advice). Picking a band resets the switches below to its defaults; you can change them after.</span>
      <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
        <label className="field" style={{ flex: "1 1 140px" }}>Birth year
          <select className="select" value={age.birthYear} onChange={(e) => pickAge({ ...age, birthYear: Number(e.target.value) })}>
            <option value={0}>Not set</option>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select></label>
        <label className="field" style={{ flex: "1 1 120px" }}>Month
          <select className="select" value={age.birthMonth} onChange={(e) => pickAge({ ...age, birthMonth: Number(e.target.value) })}>
            <option value={0}>Not set</option>
            {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select></label>
        <label className="field" style={{ flex: "1 1 180px" }}>Band
          <select className="select" aria-label="Age band" value={age.band} onChange={(e) => pickAge({ ...age, band: e.target.value as AgeS["band"] })}>
            <option value="auto">From the birth date{age.band === "auto" && band ? ` (${band})` : ""}</option>
            {(meta?.bands ?? ["8-10", "11-12", "13-15", "16-17"]).map((b) => <option key={b} value={b}>{b}</option>)}
          </select></label>
      </div>
      {!band && <div className="pwarn"><Icon name="warn" size={18} /><span>Set {child}’s birth year (or pick a band) to get the right defaults. Until then everything below is blocked.</span></div>}

      {rules.mode === "blocklist" && <>
        <b style={{ fontSize: "0.875rem" }}>Blocked categories{band ? ` (${band} defaults, with your changes)` : ""}</b>
        {(meta?.categories ?? []).map((c) => c.tier === "primary" ? (
          <div key={c.key} className="toggle" aria-disabled>
            <input type="checkbox" role="switch" checked disabled aria-label={c.label} />
            <span style={{ flex: 1 }}><Icon name="lock" size={13} /> <b>{c.label}</b>: always blocked. <span className="small">{c.why} {child} can’t ask about these, and they can’t be added to the allowed sites.</span></span>
          </div>
        ) : (
          <Toggle key={c.key} label={<>{c.label} <span className="small">{c.why}</span></>} checked={rules.categories.includes(c.key)}
            onChange={(v) => setRules({ categories: v ? [...rules.categories, c.key] : rules.categories.filter((x) => x !== c.key) })} />
        ))}
        <details>
          <summary className="small">The public lists behind the categories (fetched daily, checked, cached)</summary>
          <ul className="small">{(meta?.lists ?? []).map((l) => <li key={l.id}>{l.name} ({l.licence}) for {meta?.categories.find((c) => c.key === l.category)?.label}{l.domains ? `: ${l.domains.toLocaleString()} sites` : ": not fetched yet"}{l.ok === false ? " (last download failed; the cached copy is in use)" : ""}</li>)}</ul>
        </details>
        <label className="field">Your own extra lists (one per line: the https address, a space, then its category, e.g. “https://example.org/list.txt gambling”)
          <textarea className="textarea" value={rules.extraLists.map((l) => `${l.url} ${l.category}`).join("\n")}
            onChange={(e) => setRules({ extraLists: e.target.value.split("\n").map((l) => l.trim().split(/\s+/)).filter((p) => p[0]).map(([url, cat]) => ({ url, category: (meta?.categories.some((c) => c.key === cat) ? cat : "adult") as Category })).slice(0, 5) })} /></label>
      </>}

      <b style={{ marginTop: 8 }}>Test a site</b>
      <form className="row" style={{ gap: 8 }} onSubmit={(e) => { e.preventDefault(); void runTest(); }}>
        <input className="input" aria-label="A site to test" placeholder="e.g. example.com" value={site} onChange={(e) => setSite(e.target.value)} style={{ flex: 1 }} />
        <button className="btn primary small" type="submit">Test</button>
      </form>
      {test && <span className="small" role="status">{test.blocked ? <><b>{test.host}</b> is blocked: {test.label}{test.locked ? " (always blocked)" : ""}. {test.why}</> : <><b>{test.host ?? site}</b> isn’t blocked. {test.why}</>} (Saved settings: save first to test changes.)</span>}

      <b style={{ marginTop: 8 }}>Asking to visit a site</b>
      <span className="small">When a site is blocked, {child} can ask you about it, with a short reason. You’ll see the site, its category and a safe preview, and can allow it once, for a week or always, or say not this one. The always-blocked categories can never be asked about or allowed.</span>
      <Toggle label="Asking" checked={rules.asks.enabled} onChange={(v) => setRules({ asks: { ...rules.asks, enabled: v } })} />
      {rules.asks.enabled && <>
        <span className="small">Which categories {child} may ask about:</span>
        {(meta?.askable ?? []).map((c) => (
          <Toggle key={c} label={askLabel(c)} checked={rules.asks.categories.includes(c)}
            onChange={(v) => setRules({ asks: { ...rules.asks, categories: v ? [...rules.asks.categories, c] : rules.asks.categories.filter((x) => x !== c) } })} />
        ))}
        <Toggle label={`${companion} may ask too (when something it’s reading is blocked; it carries on without the page)`} checked={rules.asks.companion} onChange={(v) => setRules({ asks: { ...rules.asks, companion: v } })} />
        <Toggle label="A reason is required" checked={rules.asks.reasonRequired} onChange={(v) => setRules({ asks: { ...rules.asks, reasonRequired: v } })} />
        <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
          <label className="field" style={{ flex: "1 1 160px" }}>“Allow once” lasts
            <select className="select" value={rules.asks.onceMinutes} onChange={(e) => setRules({ asks: { ...rules.asks, onceMinutes: Number(e.target.value) as AsksS["onceMinutes"] } })}>
              <option value={15}>15 minutes</option><option value={60}>1 hour</option><option value={1440}>1 day</option>
            </select></label>
          <label className="field" style={{ flex: "1 1 120px" }}>Most open asks at once
            <input className="input" type="number" min={1} max={20} value={rules.asks.maxOpen} onChange={(e) => setRules({ asks: { ...rules.asks, maxOpen: Math.max(1, Math.min(20, Math.round(Number(e.target.value) || 1))) } })} /></label>
          <label className="field" style={{ flex: "1 1 160px" }}>Tell me by
            <select className="select" value={rules.asks.notify} onChange={(e) => setRules({ asks: { ...rules.asks, notify: e.target.value as AsksS["notify"] } })}>
              <option value="push">Notification</option><option value="report">Report</option><option value="both">Both</option>
            </select></label>
        </div>
      </>}
      <span className="small">Asks go to {parent}.</span>
    </>
  );
}

interface AskRow { id: number; ts: number; host: string; url: string; category: string; label: string; reason: string; by: "child" | "companion"; status: string; choice: string | null; until: number | null; title: string; description: string }
interface AllowRow { host: string; until: number | null; ts: number }

/** The asks waiting (and answered), and the sites allowed so far. */
export function AsksCard({ child, companion }: { child: string; companion: string }) {
  const [d, setD] = useState<{ asks: AskRow[]; allowed: AllowRow[] } | null>(null);
  const [msg, setMsg] = useState("");
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const version = useRef(0);
  const load = useCallback(async () => {
    const current = ++version.current;
    try {
      const data = await api<{ asks: AskRow[]; allowed: AllowRow[] }>("/api/browser/asks");
      if (current !== version.current) return;
      setD(data);
      setLoadError(false);
    } catch {
      if (current === version.current) setLoadError(true);
    }
  }, []);
  useEffect(() => {
    void load();
    const timer = setInterval(load, 30_000);
    return () => { clearInterval(timer); version.current++; };
  }, [load]);
  const save = async (action: () => Promise<void>) => {
    if (saving) return;
    setSaving(true);
    setMsg("");
    try { await action(); } catch (e) { setMsg((e as Error).message); }
    await load();
    setSaving(false);
  };
  const answer = (id: number, choice: "once" | "week" | "always" | "no") => save(async () => {
    const result = await api<{ words: string }>(`/api/parent/browser/asks/${id}`, { body: { choice } });
    setMsg(result.words);
  });
  const remove = (host: string) => save(async () => {
    await api(`/api/parent/browser/allow?${new URLSearchParams({ host })}`, { method: "DELETE" });
    setMsg("Site removed.");
  });
  const retry = loadError && <div role="status">Couldn’t refresh site requests. <button type="button" className="btn small" onClick={() => void load()}>Try again</button></div>;
  if (!d) return <><b>Asks</b>{retry || <span role="status">Loading site requests…</span>}</>;
  const open = d.asks.filter((a) => a.status === "open");
  const done = d.asks.filter((a) => a.status !== "open").slice(0, 8);
  return (
    <>
      <b style={{ marginTop: 8 }}>Asks{open.length ? ` (${open.length} waiting)` : ""}</b>
      {retry}
      {!open.length && <span className="small">No asks waiting.</span>}
      {open.map((a) => (
        <div key={a.id} className="card" style={{ display: "flex", flexDirection: "column", gap: 6, padding: 14 }}>
          <span><b>{a.host}</b> · {a.label} · {a.by === "child" ? child : companion} · {when(a.ts)}</span>
          {a.reason && <span className="small">“{a.reason}”</span>}
          <span className="small">{a.title ? <><b>Preview:</b> {a.title}{a.description ? ` — ${a.description}` : ""}</> : "Fetching a safe preview…"} (only you see this)</span>
          <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
            <button className="btn primary small" disabled={saving || loadError} onClick={() => void answer(a.id, "once")}>Allow once</button>
            <button className="btn primary small" disabled={saving || loadError} onClick={() => void answer(a.id, "week")}>Allow for a week</button>
            <button className="btn primary small" disabled={saving || loadError} onClick={() => void answer(a.id, "always")}>Always allow this site</button>
            <button className="btn ghost small" disabled={saving || loadError} onClick={() => void answer(a.id, "no")}>Not this one</button>
          </div>
        </div>
      ))}
      {msg && <span className="small" role="status">{msg}</span>}
      {done.length > 0 && <details><summary className="small">Answered lately</summary><ul className="small">{done.map((a) => <li key={a.id}>{a.host} ({a.label}): {a.status === "declined" ? "not this one" : a.status === "expired" ? "no answer, expired" : a.choice === "always" ? "always allowed" : a.choice === "week" ? "allowed for a week" : "allowed once"}</li>)}</ul></details>}
      <b style={{ marginTop: 8 }}>Allowed sites</b>
      <span className="small">These beat the categories (never the always-blocked ones).</span>
      {!d.allowed.length && <span className="small">None yet.</span>}
      {d.allowed.map((s) => (
        <div key={s.host} className="row" style={{ gap: 8, alignItems: "center" }}>
          <span style={{ flex: 1 }}><b>{s.host}</b> <span className="small">{s.until ? `until ${new Date(s.until).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}` : "always"}</span></span>
          <button className="btn ghost small" disabled={saving || loadError} onClick={() => void remove(s.host)}>Remove</button>
        </div>
      ))}
    </>
  );
}
