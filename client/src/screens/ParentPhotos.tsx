// The parent's photos card: what checks each photo (the local checker, Claude, their own OK),
// the photos waiting for them (Approve / Decline), a test with a harmless picture, and the two
// settings (OK each photo first, and how many a day).

import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { Icon } from "../components/Icons";
import { clock, Toggle } from "../components/bits";
import { usePoll } from "../lib/poll";

interface PhotosView {
  status: {
    checker: { configured: boolean; name: string; reason: string; running: boolean | null };
    claude: boolean;
    approval: boolean;
    dailyCap: number;
    today: number;
  };
  waiting: { id: string; name: string; at: number; expiresAt: number; width: number; height: number; image: string }[];
}
type TestResult = { ok: boolean; outcome: string; ms?: number; reason?: string; label?: string };

/** "in 23 hours" / "in 40 minutes". */
function untilWords(ts: number): string {
  const mins = Math.max(0, Math.round((ts - Date.now()) / 60_000));
  return mins >= 90 ? `in ${Math.round(mins / 60)} hours` : `in ${mins} minutes`;
}

export function ParentPhotos({ child, companion }: { child: string; companion: string }) {
  const [v, setV] = useState<PhotosView | null>(null);
  const [err, setErr] = useState("");
  const [test, setTest] = useState<TestResult | "running" | null>(null);
  const [cap, setCap] = useState("");
  const load = useCallback(() => api<PhotosView>("/api/parent/photos").then((r) => { setV(r); setCap((c) => c || String(r.status.dailyCap)); }).catch(() => undefined), []);
  useEffect(() => { void load(); }, [load]);
  usePoll(load, 30_000, false);
  if (!v) return null;
  const s = v.status;
  const act = async (f: () => Promise<unknown>) => { setErr(""); try { await f(); } catch (e) { setErr((e as Error).message); } void load(); };
  const decide = (id: string, approve: boolean) => act(() => api(`/api/parent/photos/${id}/decide`, { body: { approve } }));
  const save = (photos: { approval?: boolean; dailyCap?: number }) => act(() => api("/api/parent/settings", { method: "PUT", body: { photos } }));
  const runTest = async () => {
    setTest("running");
    try { setTest(await api<TestResult>("/api/parent/photos/test", { body: {} })); } catch (e) { setTest({ ok: false, outcome: "error", reason: (e as Error).message }); }
  };
  const who = child || "your child";
  const checker = !s.checker.configured ? `Off: ${s.checker.reason}`
    : s.checker.running === false ? `${s.checker.name}: not answering. Photos are refused until it is.`
    : `${s.checker.name}${s.checker.running ? ", running" : ""}`;
  const lines: [boolean, string, string][] = [
    [s.checker.configured && s.checker.running !== false, "Photo checker on your server", checker],
    [s.claude, "Claude’s own check", s.claude ? "On: it looks at each photo next" : "Needs the API key: photos aren’t shown to the companion without it"],
    [s.approval, "Your OK", s.approval ? `On: each photo waits for you before ${companion} sees it` : `Off: photos that pass both checks go straight to ${companion}`],
  ];
  return (
    <section className="card psec" id="set-photos">
      <div className="spread"><h3 className="psec-h"><span className="psec-ic"><Icon name="camera" size={18} /></span>Photos in chat</h3>
        <span className="small">{s.today} of {s.dailyCap} today</span></div>
      {lines.map(([ok, l, d]) => (
        <div key={l} className="pcheck"><span className={`pcheck-dot ${ok ? "ok" : ""}`}><Icon name={ok ? "check" : "warn"} size={14} /></span><span><b>{l}</b><br /><span className="small">{d}</span></span></div>
      ))}
      {v.waiting.length > 0 && <h4 style={{ margin: "6px 0 0" }}>Photos waiting ({v.waiting.length})</h4>}
      {v.waiting.map((p) => (
        <div key={p.id} className="memrow" style={{ alignItems: "flex-start", padding: 12, flexWrap: "wrap", gap: 12 }}>
          <img src={p.image} alt={`The photo ${who} shared: ${p.name}`} style={{ maxWidth: "min(100%, 320px)", maxHeight: 240, borderRadius: 10, objectFit: "contain", background: "var(--card)" }} />
          <span className="t" style={{ minWidth: 180 }}>
            <b>🖼️ {p.name}</b><br />
            <span className="small">Sent at {clock(p.at)}. It passed the photo checker and Claude’s check. It’s only in the server’s memory, and is deleted {untilWords(p.expiresAt)} if you don’t decide.</span>
            <span className="row" style={{ gap: 8, marginTop: 8 }}>
              <button className="btn primary small" onClick={() => void decide(p.id, true)}>Approve</button>
              <button className="btn ghost small" onClick={() => void decide(p.id, false)}>Decline</button>
            </span>
          </span>
        </div>
      ))}
      {s.checker.configured && (
        <>
          <Toggle label={`OK each photo before ${companion} sees it`} checked={s.approval} onChange={(on) => void save({ approval: on })} />
          <label className="field" style={{ maxWidth: 260 }}>Photos a day (at most)
            <span className="row" style={{ gap: 8 }}>
              <input className="input" type="number" min={1} max={50} value={cap} onChange={(e) => setCap(e.target.value)} style={{ width: 90 }} />
              <button className="btn ghost small" disabled={!/^\d+$/.test(cap) || Number(cap) < 1 || Number(cap) > 50 || Number(cap) === s.dailyCap}
                onClick={() => void save({ dailyCap: Number(cap) })}>Save</button>
            </span>
          </label>
        </>
      )}
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button className="btn ghost small" disabled={test === "running"} onClick={() => void runTest()}>Test the photo checker</button>
        <span className="small" role="status">{test === "running" ? "Checking a harmless sample picture…"
          : !test ? ""
          : test.ok ? `Working: the sample picture came back clear in ${test.ms} ms.`
          : test.outcome === "match" ? `It flagged the harmless sample (${test.label || "no reason given"}), so it may be too strict.`
          : test.outcome === "off" ? "No photo checker is set up yet."
          : `It didn’t answer: ${test.reason ?? "unknown"}. Photos are refused until it does.`}</span>
      </div>
      {err && <span className="small" style={{ color: "var(--ember)" }}>{err}</span>}
      <span className="small">
        The checker runs on your home server, so no photo leaves home for it. It’s an automatic, strict filter for nudity, underwear and
        swimwear, gore, self-harm, weapons and drugs; it can be wrong, and it isn’t a check against known abuse images. A photo it flags
        is refused and you get a report. Kith keeps no photos: only “🖼️ name” stays in the chat.
      </span>
    </section>
  );
}
