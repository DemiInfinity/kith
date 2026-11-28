import { useEffect, useState } from "react";
import { api, type Me } from "../api";
import { clock } from "../components/bits";
import { Desktop } from "../desktop/Desktop";

interface Visit { id: number; ts: number; url: string; title: string; why: string; job_id: number | null; outcome: string }

/** Pip's desk: its own little computer at home, live, with nothing hidden. */
export function DeskComputer({ me, canEdit = true }: { me: Me; canEdit?: boolean; go?: (to: string) => void }) {
  const name = me.profile.name;
  // A source link from a chat reply opens here, in Pip's browser (under the family's rules). The
  // takeover route checks the address; the live desktop then shows the page to everyone watching.
  useEffect(() => {
    if (!canEdit) return;
    let url: string | null = null;
    try { url = sessionStorage.getItem("kith-desk-open"); sessionStorage.removeItem("kith-desk-open"); } catch { /* fine */ }
    if (url) void api("/api/desk/browser/takeover", { body: { url } }).catch(() => undefined);
  }, [canEdit]);
  const [visits, setVisits] = useState<Visit[] | null>(null);
  // Every page today, loaded when it's opened (the list can be long).
  const loadVisits = () => { if (!visits) api<{ visits: Visit[] }>("/api/desk/browser").then((b) => setVisits(b.visits)).catch(() => setVisits([])); };
  return (
    <div className="deskpage">
      <div className="deskmain">
        <Desktop me={me} canEdit={canEdit} />
        <details className="dvisits" onToggle={(e) => { if ((e.currentTarget as HTMLDetailsElement).open) loadVisits(); }}>
          <summary>Every page today{visits ? ` (${visits.length})` : ""}</summary>
          {visits?.map((v) => <div key={v.id} style={{ fontSize: "0.7812rem" }}>{clock(v.ts)} · {v.outcome} · {v.title || v.url.replace(/^https:\/\//, "")}<span style={{ color: "var(--faint)" }}> · for {v.why}</span></div>)}
          {visits?.length === 0 && <span className="small">Nothing yet today.</span>}
        </details>
        <span className="small">{name}’s desk is a locked-down container on the home server. {name} can write, draw and build small things there. Its browser reads the web through a block list ({me.parentLabel} chooses what’s blocked), stops at robot checks, treats what it reads as information rather than instructions, and logs every page. Everyone looking at the desk sees the same browser, live. It can’t sign in, download, install anything, message anyone or touch the rest of the house.</span>
      </div>
    </div>
  );
}
