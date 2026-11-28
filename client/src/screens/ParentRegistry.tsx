// "Find an MCP server": searches the public MCP Registry (the list GitHub shows at github.com/mcp)
// through the Kith server. Every result is a community listing Kith hasn't checked; picking one only
// fills in the usual MCP form, and nothing is switched on until the parent checks and approves tools.

import { useState } from "react";
import { api } from "../api";

export interface RegistryResult {
  name: string; title: string; description: string; version: string; publisher: string;
  website: string; repository: string; githubPage: string;
  url: string; transport: "streamable-http" | "sse"; urlNeedsDetails: boolean;
  needsToken: boolean; authHeader: string; tokenHint: string;
  needsSignIn: boolean; unsuitable: string[]; blocked: string;
}
interface Dropped { localOnly: number; inactive: number; notLatest: number; notHttps: number; invalid: number }
type Search = { ok: true; results: RegistryResult[]; dropped: Dropped; nextCursor: string | null } | { ok: false; error: string };

const link = (href: string, text: string) => href && <a className="small" href={href} target="_blank" rel="noopener noreferrer">{text}</a>;

export function RegistrySearch({ onPick, full }: { onPick: (r: RegistryResult) => void; full: boolean }) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<RegistryResult[] | null>(null);
  const [left, setLeft] = useState(0);
  const [next, setNext] = useState<{ q: string; cursor: string } | null>(null);
  const [msg, setMsg] = useState("");

  const run = async (query: string, cursor = "") => {
    const t = query.trim();
    if (t && t.length < 3) { setMsg("Type at least 3 letters."); return; }
    setBusy(true); setMsg("");
    try {
      const r = await api<Search>(`/api/parent/connections/registry?q=${encodeURIComponent(t)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { timeoutMs: 20_000 });
      if (!r.ok) { setMsg(r.error); if (!cursor) setResults(null); }
      else {
        setResults((prev) => (cursor && prev ? [...prev, ...r.results.filter((x) => !prev.some((p) => p.name === x.name))] : r.results));
        setLeft((n) => (cursor ? n : 0) + r.dropped.localOnly + r.dropped.notHttps);
        setNext(r.nextCursor ? { q: t, cursor: r.nextCursor } : null);
        if (!r.results.length && !cursor) setMsg("Nothing hosted matches that. The registry searches server names, so try a shorter word.");
      }
    } catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  };

  return (
    <div className="stack" style={{ gap: 8 }}>
      <span className="small" style={{ fontWeight: 800 }}>Find an MCP server</span>
      <span className="small">Searches the public MCP Registry, the list GitHub shows at github.com/mcp. These are community listings that Kith hasn't checked. Kith only connects to hosted servers and never runs downloaded code, so servers that only come as a package to install aren't shown.</span>
      <form className="row" style={{ gap: 8, flexWrap: "wrap" }} onSubmit={(e) => { e.preventDefault(); void run(q); }}>
        <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, e.g. weather, dictionary, maths" aria-label="Search the MCP Registry" maxLength={60} autoCapitalize="off" spellCheck={false} style={{ flex: 1, minWidth: 180 }} />
        <button className="btn ghost small" type="submit" disabled={busy}>{busy ? "Searching…" : "Search"}</button>
      </form>
      {msg && <span className="small" role="status">{msg}</span>}
      {results && results.length > 0 && (
        <ul className="stack" style={{ gap: 6, listStyle: "none", padding: 0, margin: 0 }}>
          {results.map((r) => (
            <li key={r.name} className="card" style={{ padding: 10, gap: 4, display: "flex", flexDirection: "column", opacity: r.blocked ? 0.75 : 1 }}>
              <span className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "baseline" }}>
                <b>{r.title}</b>
                <span className="small" style={{ color: "var(--text-3)" }}>{r.name}{r.version ? ` · v${r.version}` : ""}</span>
              </span>
              <span className="small" style={{ color: "var(--ember)", fontWeight: 800 }}>Community listing, not checked by Kith</span>
              {r.description && <span className="small">{r.description}</span>}
              {r.unsuitable.length > 0 && <span className="small" role="note" style={{ color: "var(--danger)", fontWeight: 800 }}>Not suitable for a child's companion ({r.unsuitable.join(", ")}).</span>}
              {!r.unsuitable.length && r.needsSignIn && <span className="small" role="note" style={{ color: "var(--danger)" }}>Needs a sign-in Kith can't do yet.</span>}
              {!r.unsuitable.length && !r.needsSignIn && r.blocked && <span className="small" role="note" style={{ color: "var(--danger)" }}>{r.blocked}</span>}
              {!r.blocked && r.needsToken && <span className="small">Needs a token{r.authHeader ? ` (sent in ${r.authHeader})` : ""}{r.tokenHint ? `: ${r.tokenHint}` : "."}</span>}
              {!r.blocked && r.urlNeedsDetails && <span className="small">Its address has parts to fill in (the bits in {"{ }"}).</span>}
              <span className="row" style={{ gap: 12, flexWrap: "wrap" }}>
                {link(r.githubPage, "On github.com/mcp")}
                {link(r.website, "Website")}
                {link(r.repository, "Source code")}
              </span>
              <span className="row" style={{ gap: 8 }}>
                <button className="btn ghost small" disabled={full || Boolean(r.blocked)} onClick={() => onPick(r)} title={r.blocked || "Fills in the form; you still check and approve its tools."}>Use this server</button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {results && left > 0 && <span className="small" style={{ color: "var(--text-3)" }}>{left} more {left === 1 ? "listing isn't" : "listings aren't"} shown: they only run as code you'd download, or aren't on https.</span>}
      {next && <button className="btn ghost small" disabled={busy} onClick={() => void run(next.q, next.cursor)} style={{ alignSelf: "flex-start" }}>More results</button>}
    </div>
  );
}
