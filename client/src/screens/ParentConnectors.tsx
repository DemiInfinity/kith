// The parent's connector tools: adding one (an MCP server by default, a specific API only on
// purpose), the server-side token, and reviewing an MCP server's tools before any are switched on.
// The rules themselves live on the server; this page only shows them and asks.

import { useState } from "react";
import { api } from "../api";
import { IL } from "../components/Icons";
import { RegistrySearch, type RegistryResult } from "./ParentRegistry";

export type ConnKind = "home-assistant" | "kin" | "jellyfin" | "calculator" | "dictionary" | "web" | "mcp" | "google-drive";
export interface Connection {
  id: string; kind: ConnKind; name: string; enabled: boolean; level: "look" | "act"; url: string; tokenEnv: string;
  allowedTools: string[]; entities: string[]; sites: string[]; account: string;
  features?: { edit: boolean; calendar: boolean; tasks: boolean };
  preset?: string; transport?: "auto" | "streamable-http" | "sse"; allowLan?: boolean; authHeader?: string; legacyTrust?: boolean;
  /** Found in the MCP Registry (display only; it's checked like any other server). */
  source?: { registry: "mcp-registry"; name: string; version: string };
}
export const isMcp = (c: Pick<Connection, "kind">) => c.kind === "mcp" || c.kind === "kin";

export interface CatalogueEntry { preset: string; name: string; kind: "mcp" | "kin"; url: string; urlIsExample: boolean; allowLan: boolean; tokenEnv: string; needsToken: boolean; about: string; setup: string[] }
export interface TokenState { stored: boolean; env: boolean }
export type ConnStatus =
  | { ok: true; needsReview: boolean; urlChanged: boolean; approved: number; changed: string[]; added: string[]; missing: string[]; pinnedAt: number | null }
  | { ok: false; error: string };

interface ToolRow {
  name: string; title: string; description: string; level: "look" | "act"; forbidden: boolean; destructive: boolean; openWorld: boolean;
  why: string[]; suggested: boolean; status: "approved" | "available" | "new" | "changed" | "forbidden"; enabled: boolean;
}
type Inspection = { ok: true; transport: string; tools: ToolRow[]; needsReview: boolean; pinnedAt: number | null; urlChanged: boolean; missing: string[] } | { ok: false; error: string };

const newId = (k: string) => `${k.toLowerCase().replace(/[^a-z]/g, "").slice(0, 20) || "mcp"}-${Date.now().toString(36).slice(-5)}`;
const blank = (kind: ConnKind, name: string): Connection => ({
  id: newId(kind), kind, name, enabled: false, level: "look", url: "", tokenEnv: "", allowedTools: [], entities: [], sites: [], account: "",
  preset: "", transport: "auto", allowLan: false, authHeader: "", legacyTrust: false,
});
export const fromCatalogue = (e: CatalogueEntry): Connection => ({
  ...blank(e.kind, e.name), id: newId(e.preset), preset: e.preset, url: e.urlIsExample ? "" : e.url, allowLan: false, tokenEnv: e.tokenEnv,
});

/** A registry listing -> a new, switched-off MCP connector with its address filled in. Nothing else carries over. */
export const fromRegistry = (r: RegistryResult): Connection => ({
  ...blank("mcp", (r.title || r.name).slice(0, 60)), id: newId(r.name.split("/")[1] ?? "mcp"),
  url: r.url, transport: r.transport, authHeader: r.authHeader,
  source: { registry: "mcp-registry", name: r.name, version: r.version },
});

/** The card's line about where a connector came from. */
export const sourceWords = (c: Connection) =>
  c.source ? `From the MCP Registry: ${c.source.name}${c.source.version ? ` v${c.source.version}` : ""}. Community listing, not checked by Kith.` : "";

const SPECIFIC_APIS: [ConnKind, string, string][] = [
  ["home-assistant", "Home Assistant (REST, listed devices only)", "Talks to Home Assistant's REST API and only ever touches the devices you list. Use it if you can't narrow what's exposed to Assist."],
  ["jellyfin", "Jellyfin", "Search the family film and music library; with “Can act”, make playlists."],
  ["web", "Allowed websites", "Read pages from a fixed list of sites."],
];

/** The add buttons: an MCP server first, the suggested catalogue, the registry search, then specific APIs tucked away. */
export function AddConnector({ catalogue, onAdd, full }: { catalogue: CatalogueEntry[]; onAdd: (c: Connection) => void; full: boolean }) {
  return (
    <div className="stack" style={{ gap: 8 }}>
      <span className="row" style={{ flexWrap: "wrap", gap: 8 }}>
        <span className="small" style={{ fontWeight: 800 }}>Add:</span>
        <button className="btn small" disabled={full} onClick={() => onAdd(blank("mcp", "MCP server"))}><IL i="sparkle">An MCP server</IL></button>
      </span>
      {catalogue.length > 0 && <span className="row" style={{ flexWrap: "wrap", gap: 8 }}>
        <span className="small" style={{ fontWeight: 800 }}>Suggested:</span>
        {catalogue.map((e) => (
          <button key={e.preset} className="btn ghost small" disabled={full} title={e.about} onClick={() => onAdd(fromCatalogue(e))}>{e.name}</button>
        ))}
      </span>}
      <RegistrySearch full={full} onPick={(r) => onAdd(fromRegistry(r))} />
      <details className="pconn-more">
        <summary>Use a specific API instead (advanced)</summary>
        <span className="small">Connectors are MCP servers unless you choose otherwise. These talk to one product's own API, with Kith's own limits.</span>
        {SPECIFIC_APIS.map(([k, l, about]) => (
          <span key={k} className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <button className="btn ghost small" disabled={full} onClick={() => onAdd(blank(k, l))}>{l}</button>
            <span className="small">{about}</span>
          </span>
        ))}
      </details>
    </div>
  );
}

/** A short word for the card's header. */
export function statusWords(c: Connection, st: ConnStatus | undefined): { text: string; warn: boolean } | null {
  if (!isMcp(c)) return { text: "Specific API", warn: false };
  if (!c.url) return { text: "Needs an address", warn: false };
  if (!st) return null;
  if (!st.ok) return { text: "Can't reach it", warn: true };
  if (st.urlChanged) return { text: "New address, needs review", warn: true };
  if (st.changed.length) return { text: "Changed, needs review", warn: true };
  if (st.pinnedAt === null && !c.legacyTrust) return { text: "Tools not reviewed yet", warn: true };
  if (st.added.length) return { text: `${st.added.length} new tool${st.added.length === 1 ? "" : "s"} to review`, warn: true };
  return { text: `${st.approved} tool${st.approved === 1 ? "" : "s"} on`, warn: false };
}

const STATUS_WORDS: Record<ToolRow["status"], string> = { approved: "On", available: "Off", new: "New: needs review", changed: "Changed: needs review", forbidden: "Never allowed" };

/** MCP settings: address, home-network box, token, transport, and the tool review. */
export function McpSettings({ c, set, token, canStoreTokens, onTokenChanged, onApproved }: {
  c: Connection; set: (patch: Partial<Connection>) => void; token: TokenState | undefined; canStoreTokens: boolean;
  onTokenChanged: () => void; onApproved: (c: Connection) => void;
}) {
  const [tok, setTok] = useState("");
  const [tmsg, setTmsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [insp, setInsp] = useState<Inspection | null>(null);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState("");

  const saveToken = async () => {
    setTmsg("");
    try { await api(`/api/parent/connections/${c.id}/token`, { method: "PUT", body: { token: tok } }); setTok(""); setTmsg("Token saved on the server."); onTokenChanged(); }
    catch (e) { setTmsg((e as Error).message); }
  };
  const dropToken = async () => {
    try { await api(`/api/parent/connections/${c.id}/token`, { method: "DELETE" }); setTmsg("Token removed."); onTokenChanged(); }
    catch (e) { setTmsg((e as Error).message); }
  };
  const check = async () => {
    setBusy(true); setMsg(""); setInsp(null);
    try {
      const r = await api<Inspection>("/api/parent/connections/inspect", { method: "POST", body: { connection: c }, timeoutMs: 60_000 });
      setInsp(r);
      if (r.ok) {
        const first = r.pinnedAt === null && c.allowedTools.length === 0;
        setPick(new Set(r.tools.filter((t) => !t.forbidden && (c.allowedTools.includes(t.name) || (first && t.suggested))).map((t) => t.name)));
      }
    } catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  };
  const approve = async () => {
    setBusy(true); setMsg("");
    try {
      const r = await api<{ connection: Connection; inspection: Inspection }>("/api/parent/connections/approve", { method: "POST", body: { connection: c, tools: [...pick] }, timeoutMs: 60_000 });
      setInsp(r.inspection);
      onApproved(r.connection);
      setMsg(`Saved: ${pick.size} tool${pick.size === 1 ? "" : "s"} on. If the server changes them, they'll wait here for you.`);
    } catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  };
  const toggle = (name: string, on: boolean) => setPick((p) => { const n = new Set(p); if (on) n.add(name); else n.delete(name); return n; });
  const tokenWhere = token?.stored ? "A token is saved on the server." : token?.env ? `Using the token in ${c.tokenEnv}.` : "No token yet.";

  return (
    <div className="stack" style={{ gap: 10 }}>
      <label className="field">Server address (MCP, Streamable HTTP or SSE)
        <input className="input" value={c.url} onChange={(e) => set({ url: e.target.value })} placeholder="https://…/mcp" inputMode="url" autoCapitalize="off" spellCheck={false} />
      </label>
      <label className="row small" style={{ gap: 8, alignItems: "flex-start" }}>
        <input type="checkbox" checked={Boolean(c.allowLan)} onChange={(e) => set({ allowLan: e.target.checked })} />
        <span><b>This is on our home network.</b> Lets Kith reach a private address (like 192.168.x.x or homeassistant.local), and plain http:// there. Without it, only https:// on the internet works. Cloud metadata and link-local addresses are never reachable.</span>
      </label>
      <div className="stack" style={{ gap: 6 }}>
        <span className="small"><b>Token</b> · {tokenWhere} It stays on the server and is never shown again.</span>
        <span className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <input className="input" type="password" autoComplete="off" value={tok} onChange={(e) => setTok(e.target.value)} placeholder={canStoreTokens ? "Paste a token" : "Needs KITH_SECRET_KEY on the server"} disabled={!canStoreTokens} style={{ flex: 1, minWidth: 180 }} />
          <button className="btn ghost small" disabled={!tok.trim() || !canStoreTokens} onClick={saveToken}>Save token</button>
          {token?.stored && <button className="btn ghost small" onClick={dropToken}>Remove</button>}
        </span>
        {tmsg && <span className="small" role="status">{tmsg}</span>}
      </div>
      <details className="pconn-more"><summary>Advanced</summary>
        <label className="field">Or: token environment variable<input className="input" value={c.tokenEnv} onChange={(e) => set({ tokenEnv: e.target.value })} placeholder="KITH_CONN_…_TOKEN" /></label>
        <label className="field">Header for the token (empty: Authorization: Bearer)<input className="input" value={c.authHeader ?? ""} onChange={(e) => set({ authHeader: e.target.value })} placeholder="X-API-Key" /></label>
        <label className="field">Transport
          <select className="select" value={c.transport ?? "auto"} onChange={(e) => set({ transport: e.target.value as Connection["transport"] })}>
            <option value="auto">Automatic (Streamable HTTP, then SSE)</option>
            <option value="streamable-http">Streamable HTTP</option>
            <option value="sse">HTTP + SSE (older servers)</option>
          </select></label>
      </details>

      <div className="stack" style={{ gap: 8 }}>
        <span className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <button className="btn small" onClick={check} disabled={busy || !c.url}>{busy ? "Checking…" : "Check its tools"}</button>
          {c.legacyTrust && <span className="small">Set up before tool reviews: the tools you'd listed ({c.allowedTools.join(", ")}) keep working until you review them.</span>}
        </span>
        {insp && !insp.ok && <span className="small" role="alert">{insp.error}</span>}
        {insp?.ok && <>
          {insp.urlChanged && <span className="small"><b>The address changed</b>, so every tool needs your review again.</span>}
          {insp.missing.length > 0 && <span className="small">No longer offered by the server: {insp.missing.join(", ")}.</span>}
          <span className="small">Read-only tools are ticked to start with. Tools that can change things need “Can act”. Anything that could send, post, share or buy is never allowed.</span>
          <ul className="stack" style={{ gap: 6, listStyle: "none", padding: 0, margin: 0 }}>
            {insp.tools.map((t) => {
              const needsAct = t.level === "act" && c.level !== "act";
              return (
                <li key={t.name} className="card" style={{ padding: 10, gap: 4, display: "flex", flexDirection: "column", opacity: t.forbidden ? 0.6 : 1 }}>
                  <label className="row" style={{ gap: 8, alignItems: "flex-start" }}>
                    <input type="checkbox" disabled={t.forbidden || needsAct} checked={pick.has(t.name) && !t.forbidden} onChange={(e) => toggle(t.name, e.target.checked)} />
                    <span className="stack" style={{ gap: 2 }}>
                      <span><b>{t.title || t.name}</b> <span className="small">· {t.level === "look" ? "Look only" : "Can act"} · <span style={{ color: t.status === "changed" || t.status === "new" ? "var(--ember)" : t.forbidden ? "var(--danger)" : undefined }}>{STATUS_WORDS[t.status]}</span></span></span>
                      {t.description && <span className="small">{t.description}</span>}
                      <span className="small" style={{ color: "var(--text-3)" }}>{t.why.join(" ")}{needsAct && !t.forbidden ? " Switch the connector to “Can act” to allow it." : ""}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <span className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <button className="btn primary small" onClick={approve} disabled={busy}>Approve {pick.size} tool{pick.size === 1 ? "" : "s"}</button>
            <span className="small">Approving saves this connector and remembers exactly what each tool looks like now.</span>
          </span>
        </>}
        {msg && <span className="small" role="status">{msg}</span>}
      </div>
    </div>
  );
}
