// The blocked page, shown over the desk browser when she's driving and a page is refused:
// "That site's blocked (category: X)", why, and (unless it's one of the always-blocked kinds) an
// "Ask <grown-up>" button with an optional short reason. Her reason goes through the safety rules
// on the server; the answer comes back here, in her asks and in today's activity.

import { useState } from "react";
import { api } from "../api";
import { Icon } from "../components/Icons";
import type { BlockedInfo } from "./protocol";

export type AskFn = (url: string, reason: string) => Promise<{ message: string }>;
const askServer: AskFn = (url, reason) => api<{ message: string }>("/api/browser/asks", { body: { url, reason } });

/** What the panel says, in plain words (kept apart so the words are easy to test). */
export function blockedWords(info: BlockedInfo, parentLabel: string) {
  const title = info.category === "safelist" ? "That page isn’t on the safe list" : `That site’s blocked (category: ${info.label})`;
  const locked = info.locked
    ? info.category === "internal" ? "Only public websites can be opened here." : `This kind of site is always blocked, for every age. Not even ${parentLabel} can unblock it.`
    : "";
  const status = info.ask?.status === "open" ? `You’ve asked ${parentLabel}. You’ll see their answer in your asks and in today’s activity.`
    : info.ask?.status === "declined" ? `${parentLabel} said not this one, last time. Thanks for asking first.`
    : "";
  return { title, locked, status, button: `Ask ${parentLabel}` };
}

export function BlockedPanel({ info, parentLabel, canAskHere, onClose, ask = askServer }: {
  info: BlockedInfo; parentLabel: string; canAskHere: boolean; onClose: () => void; ask?: AskFn;
}) {
  const [reason, setReason] = useState("");
  const [sent, setSent] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const w = blockedWords(info, parentLabel);
  const showAsk = canAskHere && info.canAsk && !info.locked && info.ask?.status !== "open" && !sent;
  const submit = async () => {
    setBusy(true); setErr("");
    try { setSent((await ask(info.url, reason.trim())).message); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };
  const stop = (e: React.SyntheticEvent) => e.stopPropagation(); // the page underneath doesn't get these
  return (
    <div className="kb-blocked" role="dialog" aria-label="Blocked site" onPointerDown={stop} onPointerUp={stop} onPointerMove={stop} onKeyDown={stop} onPaste={stop}>
      <div className="kb-blocked-card">
        <span className="kb-blocked-ic"><Icon name={info.locked ? "lock" : "shield"} size={22} /></span>
        <b className="kb-blocked-t">{w.title}</b>
        <span className="kb-blocked-host">{info.host}</span>
        {w.locked ? <p>{w.locked}</p> : info.why && <p>{info.why}</p>}
        {w.status && !sent && <p className="kb-blocked-status">{w.status}</p>}
        {sent && <p className="kb-blocked-status" role="status">{sent}</p>}
        {showAsk && (
          <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            <label className="kb-blocked-l">Why would you like to visit it?{info.reasonRequired ? "" : " (optional)"}
              <input className="input" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. for my history homework" required={info.reasonRequired} />
            </label>
            {err && <p className="kb-blocked-err" role="alert">{err}</p>}
            <div className="kb-blocked-row">
              <button className="btn primary" type="submit" disabled={busy || (info.reasonRequired && !reason.trim())}>{w.button}</button>
              <button className="btn ghost" type="button" onClick={onClose}>Go back</button>
            </div>
          </form>
        )}
        {!showAsk && <div className="kb-blocked-row"><button className="btn ghost" type="button" onClick={onClose}>OK</button></div>}
      </div>
    </div>
  );
}
