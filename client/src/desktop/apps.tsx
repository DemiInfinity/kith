// The desktop's other apps: Files (the desk's real file store), each desk-made thing as its own
// live window (interactive ones in the same locked sandbox as before), the companion's to-do list
// and its journal.

import { useEffect, useState } from "react";
import { api, type DeskItem, type DeskView } from "../api";
import { Icon } from "../components/Icons";
import { clock, Markdown } from "../components/bits";
import { JsonItem } from "../components/DeskItemView";
import type { JobInfo } from "./protocol";

const REVISION = new Set(["notes", "flashcards", "quiz", "timer", "timeline", "slides"]);
const STORY = new Set(["story", "adventure", "comic"]);
const ART = new Set(["sketch", "palette", "map"]);
export type Folder = "all" | "favourites" | "stories" | "revision" | "art" | "games";
export function folderOf(it: DeskItem): Exclude<Folder, "all" | "favourites"> {
  if (it.characterIds.length || ART.has(it.kind)) return "art";
  if (STORY.has(it.kind)) return "stories";
  if (REVISION.has(it.kind)) return "revision";
  return "games";
}
const FOLDERS: [Folder, string][] = [["all", "Everything"], ["favourites", "Favourites"], ["stories", "Stories"], ["revision", "Revision"], ["art", "Art & OCs"], ["games", "Games & things"]];

export function FilesApp({ desk, canEdit, open, reload }: { desk: DeskView | null; canEdit: boolean; open: (it: DeskItem) => void; reload: () => void }) {
  const [folder, setFolder] = useState<Folder>("all");
  const [sel, setSel] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [msg, setMsg] = useState("");
  const [view, setView] = useState<"grid" | "list">("grid");
  const items = (desk?.items ?? []).filter((it) => folder === "all" || (folder === "favourites" ? it.favourite : folderOf(it) === folder));
  const selected = desk?.items.find((i) => i.id === sel) ?? null;

  const rename = async (it: DeskItem) => {
    const t = name.trim();
    setRenaming(null);
    if (!t || t === it.title) return;
    try { await api(`/api/desk/items/${encodeURIComponent(it.id)}/title`, { method: "PUT", body: { title: t } }); setMsg(""); reload(); }
    catch (e) { setMsg((e as Error).message); }
  };
  const remove = async (it: DeskItem) => {
    if (!confirm(`Move “${it.title}” to the desk’s bin?`)) return;
    try { await api(`/api/desk/items/${encodeURIComponent(it.id)}`, { method: "DELETE" }); setSel(null); reload(); }
    catch (e) { setMsg((e as Error).message); }
  };
  const fav = async (it: DeskItem) => {
    try { await api(`/api/desk/items/${encodeURIComponent(it.id)}/favourite`, { method: "PUT", body: { favourite: !it.favourite } }); reload(); }
    catch (e) { setMsg((e as Error).message); }
  };

  return (
    <div className="kf">
      <nav className="kf-side" aria-label="Folders">
        {FOLDERS.map(([f, label]) => <button key={f} className={folder === f ? "on" : ""} onClick={() => setFolder(f)}>{label}</button>)}
      </nav>
      <div className="kf-main">
        <div className="kf-tools">
          <span className="kf-path">Desk / {FOLDERS.find((f) => f[0] === folder)?.[1]}</span>
          <span style={{ flex: 1 }} />
          {selected && <button className="kf-btn" onClick={() => open(selected)}>Open</button>}
          {selected && canEdit && <button className="kf-btn" onClick={() => { setRenaming(selected.id); setName(selected.title); }}>Rename</button>}
          {selected && canEdit && <button className="kf-btn" onClick={() => fav(selected)}>{selected.favourite ? "Unfavourite" : "Favourite"}</button>}
          {selected && canEdit && <button className="kf-btn danger" onClick={() => remove(selected)}><Icon name="trash" size={13} /> Bin</button>}
          <button className="kf-btn" aria-label={view === "grid" ? "Show as a list" : "Show as icons"} onClick={() => setView(view === "grid" ? "list" : "grid")}>{view === "grid" ? "List" : "Icons"}</button>
        </div>
        {msg && <div className="kf-msg">{msg}</div>}
        {desk && !desk.reachable && <div className="kf-empty">The desk isn’t reachable right now.</div>}
        {desk?.reachable && items.length === 0 && <div className="kf-empty">Nothing here yet.</div>}
        <div className={view === "grid" ? "kf-grid" : "kf-list"} role="listbox" aria-label="Files" onClick={(e) => { if (e.target === e.currentTarget) setSel(null); }}>
          {items.map((it) => (
            <div key={it.id} role="option" aria-selected={sel === it.id} tabIndex={0} className={`kf-item ${sel === it.id ? "on" : ""}`}
              onClick={() => setSel(it.id)} onDoubleClick={() => open(it)}
              onKeyDown={(e) => { if (e.key === "Enter") open(it); if (e.key === "F2" && canEdit) { setRenaming(it.id); setName(it.title); } if ((e.key === "Delete" || e.key === "Backspace") && canEdit && renaming !== it.id) void remove(it); }}>
              <span className="kf-ic">{it.icon || "📄"}{it.favourite && <span className="kf-star"><Icon name="star" size={11} /></span>}</span>
              {renaming === it.id ? (
                <form onSubmit={(e) => { e.preventDefault(); void rename(it); }} onClick={(e) => e.stopPropagation()}>
                  <input autoFocus className="kf-rename" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} onBlur={() => void rename(it)} onKeyDown={(e) => { if (e.key === "Escape") setRenaming(null); e.stopPropagation(); }} aria-label="New name" />
                </form>
              ) : <span className="kf-name">{it.title}</span>}
              {view === "list" && <span className="kf-meta">{it.summary || it.kind}{it.version > 1 ? ` · v${it.version}` : ""} · {new Date(it.updatedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span>}
            </div>
          ))}
        </div>
        <div className="kf-status">{items.length} item{items.length === 1 ? "" : "s"}{canEdit ? "" : " · you can look, not change"}</div>
      </div>
    </div>
  );
}

/** One desk-made thing, live in its own window. Interactive ones run in the locked sandbox. */
export function ItemApp({ id, canEdit, onTitle, onChanged }: { id: string; canEdit: boolean; onTitle: (t: string) => void; onChanged: () => void }) {
  const [item, setItem] = useState<{ meta: DeskItem; content: string; versions: number[] } | null>(null);
  const [v, setV] = useState<number | undefined>();
  const [change, setChange] = useState("");
  const [msg, setMsg] = useState("");
  const [rev, setRev] = useState(0);
  useEffect(() => {
    api<{ meta: DeskItem; content: string; versions: number[] }>(`/api/desk/items/${encodeURIComponent(id)}${v ? `?v=${v}` : ""}`)
      .then((r) => { setItem(r); onTitle(r.meta.title); }).catch((e) => setMsg((e as Error).message));
    // onTitle changes identity on every render of the parent; only the item matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, v, rev]);
  const ask = async () => {
    if (!change.trim()) return;
    try { await api(`/api/desk/items/${encodeURIComponent(id)}/change`, { body: { change } }); setMsg("On it! The new version will appear here when it’s ready."); setChange(""); onChanged(); }
    catch (e) { setMsg((e as Error).message); }
  };
  const m = item?.meta;
  return (
    <div className="ki">
      {item && item.versions.length > 1 && (
        <div className="ki-tools">
          <select aria-label="Version" value={v ?? m?.version} onChange={(e) => setV(Number(e.target.value))}>{item.versions.map((n) => <option key={n} value={n}>Version {n}</option>)}</select>
          <button className="kf-btn" onClick={() => { setV(undefined); setRev((r) => r + 1); }}>Newest</button>
        </div>
      )}
      <div className="ki-body">
        {item && (m!.format === "html" || m!.format === "svg") && (
          <iframe key={`${m!.version}-${v ?? ""}-${rev}`} title={m!.title} sandbox="allow-scripts" referrerPolicy="no-referrer" src={`/api/desk/items/${encodeURIComponent(id)}/frame${v ? `?v=${v}` : ""}`} />
        )}
        {item && m!.format === "md" && <div className="ki-doc"><Markdown text={item.content} /></div>}
        {item && m!.format === "json" && <JsonItem content={item.content} title={m!.title} pre={(c) => <pre className="ki-doc">{c}</pre>} />}
        {!item && !msg && <div className="kf-empty">Opening…</div>}
      </div>
      {canEdit && (
        <form className="ki-ask" onSubmit={(e) => { e.preventDefault(); void ask(); }}>
          <input placeholder="Ask for a change, e.g. “make it harder”" value={change} maxLength={1000} onChange={(e) => setChange(e.target.value)} aria-label="Ask for a change" />
          <button className="kf-btn" disabled={!change.trim()}>Ask</button>
        </form>
      )}
      {msg && <div className="kf-msg">{msg}</div>}
    </div>
  );
}

interface Activity { id: number; ts: number; icon: string; text: string }

export function TodoApp({ jobs, name, status }: { jobs: JobInfo[]; name: string; status: string }) {
  const [activity, setActivity] = useState<Activity[]>([]);
  useEffect(() => {
    let alive = true;
    const load = () => api<{ activity: Activity[] }>("/api/desk/today").then((r) => { if (alive) setActivity(r.activity); }).catch(() => undefined);
    void load();
    const t = setInterval(load, 15_000);
    return () => { alive = false; clearInterval(t); };
  }, [jobs.length, jobs[0]?.status]);
  const list = jobs.filter((j) => j.status !== "failed" || Date.now() - j.ts < 86_400_000);
  return (
    <div className="kt">
      <b className="kt-h">{name}’s to-do</b>
      <span className="kt-sub">You asked for these · {name} works on them in its own time</span>
      {list.length === 0 && <span className="kt-sub">Nothing yet.</span>}
      {list.map((j) => (
        <div key={j.id} className={`kt-job ${j.status}`}>
          <Icon name={j.status === "done" ? "check" : j.status === "working" ? "hourglass" : j.status === "failed" ? "close" : "clock"} size={14} />
          <span style={{ flex: 1 }}>{j.title}{j.status === "working" && status ? <small> · {status}</small> : null}{j.status === "failed" && j.error ? <small> · {j.error}</small> : null}</span>
          {j.status === "working" && <span className="kt-bar"><span style={{ width: `${Math.max(5, j.progress)}%` }} /></span>}
        </div>
      ))}
      <b className="kt-h small">Today on the desk</b>
      {activity.length === 0 && <span className="kt-sub">Quiet so far.</span>}
      {activity.slice(0, 40).map((a) => <div key={a.id} className="kt-act"><span>{a.icon}</span><span style={{ flex: 1 }}>{a.text}</span><time>{clock(a.ts)}</time></div>)}
    </div>
  );
}

export function JournalApp({ desk, name, parentLabel }: { desk: DeskView | null; name: string; parentLabel: string }) {
  return (
    <div className="kt">
      <span className="kt-sub">{name}’s own notes, so it remembers what matters. You can read every page, and {parentLabel} can too.</span>
      {(desk?.journal ?? []).map((j) => (
        <div key={j.day} className="kj">
          <b>{new Date(j.day + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</b>
          <span className="journal">“{j.text}”</span>
        </div>
      ))}
      {desk && desk.journal.length === 0 && <span className="kt-sub">No pages yet.</span>}
    </div>
  );
}
