// Pip's wardrobe (and each character's), the school uniform designer, and Pip's weekly routine.
// An outfit is only clothes, a hat and accessories, so changing outfit never changes who Pip is.
// Uniforms have no text: no school names, crests, badges or logos (the server refuses a school's
// name in an outfit's name too). The routine is hers to set; the server works out today's outfit.

import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { CAT, SLOTS, type Slot } from "./catalogue";
import { type CurrentOutfit, type Look, type Outfit, outfitOf, type SavedOutfit, wearOutfit } from "./look";
import { renderThumb } from "./thumbs";
import type { PipStage } from "./engine";

const W = CAT.wardrobe;
const newId = (name: string, taken: Set<string>) => {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 18) || "outfit";
  let id = base, n = 2; while (taken.has(id)) id = `${base}-${n++}`; return id;
};
const REASONS: Record<string, string> = { override: "picked for today", bedtime: "for bed", school: "for school", "after-school": "after school", weekend: "for the weekend", holiday: "for the holidays", "bank-holiday": "for the bank holiday", season: "for the season" };

export function useWardrobe(owner: "pip" | number) {
  const q = owner === "pip" ? "" : `?for=${owner}`;
  const [outfits, setOutfits] = useState<SavedOutfit[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api<{ outfits: SavedOutfit[] }>(`/api/pip/wardrobe${q}`).then((w) => setOutfits(w.outfits)).catch((e) => { setErr((e as Error).message); setOutfits([]); }); }, [q]);
  const save = useCallback(async (next: SavedOutfit[]) => {
    setErr("");
    try { const w = await api<{ outfits: SavedOutfit[] }>(`/api/pip/wardrobe${q}`, { method: "PUT", body: { v: 1, outfits: next } }); setOutfits(w.outfits); return true; }
    catch (e) { setErr((e as Error).message); return false; }
  }, [q]);
  return { outfits, save, err };
}

/** The wardrobe: save what it's wearing, try outfits on (with the poof), wear one today, and design a uniform. */
export function WardrobePanel({ owner, look, setLook, stage, companion, onCurrent }: {
  owner: "pip" | number; look: Look; setLook: (l: Look) => void; stage: PipStage | null; companion: string;
  /** Pip only: today's outfit changed (wear today). */
  onCurrent?: (c: CurrentOutfit | null) => void;
}) {
  const { outfits, save, err } = useWardrobe(owner);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [uniform, setUniform] = useState(false);
  const [note, setNote] = useState("");
  const taken = useMemo(() => new Set((outfits ?? []).map((o) => o.id)), [outfits]);
  if (!outfits) return <p className="small">Opening the wardrobe…</p>;
  const full = outfits.length >= W.max;
  const add = async (n: string, outfit: Outfit, isUniform = false) => {
    if (!n.trim() || full || busy) return;
    setBusy(true);
    try {
      const thumb = await renderThumb(wearOutfit(look, outfit), 120).catch(() => null);
      const o: SavedOutfit = { id: newId(n, taken), name: n.trim().slice(0, W.nameMax), outfit, ...(thumb && thumb.length < 52_000 ? { thumb } : {}), ...(isUniform ? { uniform: true } : {}) };
      if (await save([...outfits, o])) { setName(""); setNote(`Saved “${o.name}”.`); }
    } finally { setBusy(false); }
  };
  const tryOn = (o: SavedOutfit) => { const l = wearOutfit(look, o.outfit); if (stage) stage.changeOutfit(l); setLook(l); };
  const wearToday = async (o: SavedOutfit | null) => {
    try { const r = await api<{ current: CurrentOutfit | null }>("/api/pip/wear-today", { body: { outfit: o?.id ?? null } }); onCurrent?.(r.current); setNote(o ? `${companion} is wearing “${o.name}” until midnight.` : "Back to the routine."); }
    catch (e) { setNote((e as Error).message); }
  };
  return (
    <div className="mk-pane bd">
      <h2>Wardrobe</h2>
      <p className="mk-sub">Outfits are just clothes, a hat and extras: changing outfit never changes who {owner === "pip" ? companion : "they"} {owner === "pip" ? "is" : "are"}. Up to {W.max}.</p>
      <div className="bd-wsave">
        <input className="input" maxLength={W.nameMax} placeholder="Name this outfit (School, Party…)" aria-label="Outfit name" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn primary small" disabled={!name.trim() || full || busy} onClick={() => void add(name, outfitOf(look))}>{busy ? "Saving…" : "Save what’s on"}</button>
      </div>
      <div className="chips">{W.suggestions.filter((s) => !outfits.some((o) => o.name === s)).slice(0, 6).map((s) => <button key={s} className="chip" onClick={() => setName(s)}>{s}</button>)}</div>
      {full && <p className="small">The wardrobe is full: remove one to save another.</p>}
      <div className="bd-cards" role="list" aria-label="Outfits">
        {outfits.map((o) => (
          <div key={o.id} className="bd-card bd-outfit" role="listitem">
            <span className="bd-thumb" aria-hidden="true">{o.thumb ? <img src={o.thumb} alt="" width={72} height={72} /> : <span className="bd-thumb-wait">{o.name.slice(0, 1)}</span>}</span>
            <span className="bd-name">{o.name}{o.uniform ? " · uniform" : ""}</span>
            <span className="bd-oacts">
              <button className="chip" onClick={() => tryOn(o)}>Try on</button>
              {owner === "pip" && <button className="chip" onClick={() => void wearToday(o)}>Wear today</button>}
              <button className="chip" aria-label={`Remove ${o.name}`} onClick={() => void save(outfits.filter((x) => x.id !== o.id))}>✕</button>
            </span>
          </div>
        ))}
      </div>
      {owner === "pip" && <button className="btn ghost small" onClick={() => void wearToday(null)}>Back to the routine today</button>}
      <button className="btn ghost small" aria-expanded={uniform} onClick={() => setUniform(!uniform)}>🏫 Design a school uniform</button>
      {uniform && <UniformDesigner look={look} setLook={setLook} busy={busy || full} onSave={(o) => void add("School", o, true)} />}
      {(note || err) && <p className="small" role="status">{err || note}</p>}
    </div>
  );
}

const SLOT_NAMES: Record<Slot, string> = { top: "Shirt, polo or dress", bottom: "Skirt, trousers or shorts", outer: "Blazer, jumper or coat", shoes: "Shoes", socks: "Socks" };
/** Uniform pieces from the catalogue in her school's colours. There's no text anywhere on it, by design. */
function UniformDesigner({ look, setLook, onSave, busy }: { look: Look; setLook: (l: Look) => void; onSave: (o: Outfit) => void; busy: boolean }) {
  const [u, setU] = useState<Outfit>(() => ({ clothes: { top: { id: "school" }, bottom: { id: "pleated" }, outer: { id: "blazer", c: "#2B3560" }, shoes: { id: "maryjanes" }, socks: { id: "knee" } }, acc: [] }));
  const [c1, setC1] = useState("#2B3560"), [c2, setC2] = useState("#C2473F");
  const apply = (next: Outfit) => { setU(next); setLook(wearOutfit(look, next)); };
  const colours = ["#2B3560", "#3A3340", "#4FB27A", "#C2473F", "#6C4FB0", "#8A8FA0", "#B07A4F", "#3E4A7A", "#E3A91C", "#FFF6EE"];
  const paint = (a: string, b: string) => apply({ ...u, clothes: { ...u.clothes, outer: u.clothes.outer && u.clothes.outer.id !== "none" ? { ...u.clothes.outer, c: a } : u.clothes.outer, bottom: { ...(u.clothes.bottom ?? { id: "pleated" }), c: a }, socks: { ...(u.clothes.socks ?? { id: "knee" }), c: u.clothes.socks?.id === "tights" ? a : "#FFF6EE" } } });
  return (
    <div className="bd-uniform">
      <p className="small">Pick the pieces and your school’s colours. There’s no text on uniforms (no names, crests or badges): those would be personal details.</p>
      {SLOTS.map((s) => (
        <div key={s} className="mk-row" role="group" aria-label={SLOT_NAMES[s]}>
          <span className="mk-lbl">{SLOT_NAMES[s].toUpperCase()}</span>
          <div className="chips">{W.uniform[s].map((id) => { const p = CAT.clothes[s].find((x) => x.id === id); return p ? <button key={id} className={`chip ${u.clothes[s]?.id === id ? "on" : ""}`} aria-pressed={u.clothes[s]?.id === id} onClick={() => apply({ ...u, clothes: { ...u.clothes, [s]: { ...u.clothes[s], id } } })}>{p.name}</button> : null; })}</div>
        </div>
      ))}
      <div className="mk-row"><span className="mk-lbl">SCHOOL COLOURS</span>
        <div className="mk-swatches">{colours.map((c) => <button key={c} className="mk-swatch bd-sw" aria-pressed={c1 === c} aria-label={`Main colour ${c}`} style={{ background: c }} onClick={() => { setC1(c); paint(c, c2); }} />)}</div>
        <div className="mk-swatches">{colours.map((c) => <button key={c} className="mk-swatch bd-sw sm" aria-pressed={c2 === c} aria-label={`Tie and trim colour ${c}`} style={{ background: c }} onClick={() => { setC2(c); paint(c1, c); }} />)}</div>
      </div>
      <label className="mk-toggle"><input type="checkbox" checked={(u.clothes.bottom?.p ?? "plain") === "plaid"} onChange={(e) => apply({ ...u, clothes: { ...u.clothes, bottom: { ...(u.clothes.bottom ?? { id: "pleated" }), p: e.target.checked ? "plaid" : undefined } } })} /> Tartan skirt or trousers</label>
      <button className="btn primary small" disabled={busy} onClick={() => onSave(u)}>Save as “School”</button>
    </div>
  );
}

// ── Pip's routine ────────────────────────────────────────────────────────────────────────────

export interface Routine {
  v: 1; on: boolean; schoolDays: number[]; schoolStart: string; schoolEnd: string; school: string | null; home: string | null; bedtime: boolean; pyjamas: string | null;
  weekend: string[]; holidays: { name: string; from: string; to: string; outfits: string[] }[]; bankHolidays: { region: string; outfits: string[] };
  seasonal: { summer: string | null; winter: string | null }; override: { outfit: string; date: string } | null;
}
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const REGIONS: [string, string][] = [["england-and-wales", "England and Wales"], ["scotland", "Scotland"], ["northern-ireland", "Northern Ireland"]];

/** Settings › Pip's routine (also in the wardrobe): which outfit when. Hers to set; the parent can look. */
export function RoutinePanel({ companion, readOnly = false }: { companion: string; readOnly?: boolean }) {
  const { outfits } = useWardrobe("pip");
  const [r, setR] = useState<Routine | null>(null);
  const [cur, setCur] = useState<CurrentOutfit | null>(null);
  const [msg, setMsg] = useState("");
  const [hol, setHol] = useState({ name: "", from: "", to: "" });
  useEffect(() => { api<{ routine: Routine; current: CurrentOutfit | null }>("/api/pip/routine").then((x) => { setR(x.routine); setCur(x.current); }).catch((e) => setMsg((e as Error).message)); }, []);
  if (!r || !outfits) return <p className="small">Loading the routine…</p>;
  const set = async (patch: Partial<Routine>) => {
    const next = { ...r, ...patch }; setR(next); setMsg("");
    if (readOnly) return;
    try { const x = await api<{ routine: Routine; current: CurrentOutfit | null }>("/api/pip/routine", { method: "PUT", body: next }); setR(x.routine); setCur(x.current); setMsg("Saved."); }
    catch (e) { setMsg((e as Error).message); }
  };
  const pickOne = (label: string, value: string | null, onPick: (v: string | null) => void) => (
    <label className="field"><span>{label}</span>
      <select className="input" value={value ?? ""} disabled={readOnly} onChange={(e) => onPick(e.target.value || null)}>
        <option value="">{companion}’s own look</option>
        {outfits.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select></label>
  );
  const pickMany = (label: string, value: string[], onPick: (v: string[]) => void) => (
    <div className="mk-row" role="group" aria-label={label}><span className="mk-lbl">{label.toUpperCase()}</span>
      <div className="chips">{outfits.map((o) => { const on = value.includes(o.id); return <button key={o.id} disabled={readOnly} className={`chip ${on ? "on" : ""}`} aria-pressed={on} onClick={() => onPick(on ? value.filter((x) => x !== o.id) : [...value, o.id].slice(-7))}>{o.name}</button>; })}</div>
      {value.length > 1 && <span className="small">One a day, in turn.</span>}
    </div>
  );
  return (
    <div className="mk-pane bd routine">
      <h2>{companion}’s routine</h2>
      <p className="mk-sub">Which outfit {companion} wears when. {cur ? `Right now: “${cur.name}”, ${REASONS[cur.reason] ?? "today"}.` : `Right now: ${companion}’s own look.`}</p>
      {!outfits.length && <p className="small">Save a few outfits in the wardrobe first (on My {companion}, Build › Wardrobe).</p>}
      <label className="mk-toggle"><input type="checkbox" checked={r.on} disabled={readOnly} onChange={(e) => void set({ on: e.target.checked })} /> Use the routine</label>
      <div className="mk-row" role="group" aria-label="School days"><span className="mk-lbl">SCHOOL DAYS</span>
        <div className="chips">{DAYS.map((d, i) => { const on = r.schoolDays.includes(i); return <button key={d} disabled={readOnly} className={`chip ${on ? "on" : ""}`} aria-pressed={on} onClick={() => void set({ schoolDays: on ? r.schoolDays.filter((x) => x !== i) : [...r.schoolDays, i].sort() })}>{d}</button>; })}</div></div>
      <div className="mk-fields">
        <label className="field"><span>School starts</span><input className="input" type="time" value={r.schoolStart} disabled={readOnly} onChange={(e) => void set({ schoolStart: e.target.value })} /></label>
        <label className="field"><span>School ends</span><input className="input" type="time" value={r.schoolEnd} disabled={readOnly} onChange={(e) => void set({ schoolEnd: e.target.value })} /></label>
        {pickOne("School outfit", r.school, (v) => void set({ school: v }))}
        {pickOne("After school (home)", r.home, (v) => void set({ home: v }))}
      </div>
      <label className="mk-toggle"><input type="checkbox" checked={r.bedtime} disabled={readOnly} onChange={(e) => void set({ bedtime: e.target.checked })} /> Pyjamas from quiet hours</label>
      {r.bedtime && <div className="mk-fields">{pickOne("Pyjamas", r.pyjamas, (v) => void set({ pyjamas: v }))}</div>}
      {pickMany("Weekends", r.weekend, (v) => void set({ weekend: v }))}
      <div className="mk-fields">
        {pickOne("Summer (June to August)", r.seasonal.summer, (v) => void set({ seasonal: { ...r.seasonal, summer: v } }))}
        {pickOne("Winter (December to February)", r.seasonal.winter, (v) => void set({ seasonal: { ...r.seasonal, winter: v } }))}
      </div>
      <h3 className="bd-h">Holidays</h3>
      {r.holidays.map((h, i) => (
        <div key={`${h.name}-${h.from}`} className="bd-hol">
          <b>{h.name}</b> <span className="small">{h.from} to {h.to}</span>
          {pickMany("Outfits", h.outfits, (v) => void set({ holidays: r.holidays.map((x, j) => (j === i ? { ...x, outfits: v } : x)) }))}
          {!readOnly && <button className="btn ghost small" onClick={() => void set({ holidays: r.holidays.filter((_, j) => j !== i) })}>Remove</button>}
        </div>
      ))}
      {!readOnly && r.holidays.length < 16 && (
        <div className="mk-fields">
          <label className="field"><span>Name</span><input className="input" maxLength={40} placeholder="Summer holidays" value={hol.name} onChange={(e) => setHol({ ...hol, name: e.target.value })} /></label>
          <label className="field"><span>From</span><input className="input" type="date" value={hol.from} onChange={(e) => setHol({ ...hol, from: e.target.value })} /></label>
          <label className="field"><span>To</span><input className="input" type="date" value={hol.to} onChange={(e) => setHol({ ...hol, to: e.target.value })} /></label>
          <button className="btn small" disabled={!hol.name.trim() || !hol.from || !hol.to || hol.to < hol.from} onClick={() => { void set({ holidays: [...r.holidays, { ...hol, name: hol.name.trim(), outfits: [] }] }); setHol({ name: "", from: "", to: "" }); }}>Add holiday</button>
        </div>
      )}
      <h3 className="bd-h">Bank holidays</h3>
      <p className="small">They come from GOV.UK automatically (the home server asks gov.uk once a day and sends nothing).</p>
      <div className="chips">{REGIONS.map(([id, n]) => <button key={id} disabled={readOnly} className={`chip ${r.bankHolidays.region === id ? "on" : ""}`} aria-pressed={r.bankHolidays.region === id} onClick={() => void set({ bankHolidays: { ...r.bankHolidays, region: id } })}>{n}</button>)}</div>
      {pickMany("Bank holiday outfits", r.bankHolidays.outfits, (v) => void set({ bankHolidays: { ...r.bankHolidays, outfits: v } }))}
      {msg && <p className="small" role="status">{msg}</p>}
    </div>
  );
}
