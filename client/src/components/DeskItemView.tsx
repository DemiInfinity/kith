import { type ReactNode, useEffect, useMemo, useState } from "react";
import { act, type Block, type Data, parseItem, start, ticking, view } from "../lib/deskItems";
import { Markdown } from "./Markdown";
import "./deskItem.css";

/**
 * A structured desk item (a quiz, flashcards, a game…), drawn here from its JSON: nothing in it
 * runs, and drawings are shown as images (an <img> never runs scripts or loads anything else).
 * The same blocks as the desktop app's (desktop/app/ui/screens/desk-item.slint).
 */
export function DeskItemView({ data, title }: { data: Data; title: string }) {
  const [s, setS] = useState(() => start(data));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => setS(start(data)), [data]);
  const live = ticking(s);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => { const n = Date.now(); setNow(n); setS((x) => act(x, "tick", n)); }, 250);
    return () => clearInterval(t);
  }, [live]);
  const tap = (a: string) => { const n = Date.now(); setNow(n); setS((x) => act(x, a, n)); };
  const blocks = useMemo(() => view(s, now), [s, now]);
  return (
    <div
      className="di"
      role="region"
      aria-label={title}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") { tap(e.key === "ArrowLeft" ? "left" : "right"); }
      }}
    >
      <div className="di-in" aria-live="polite">{blocks.map((b, i) => <BlockView key={`${s.data.type}-${i}`} b={b} tap={tap} />)}</div>
    </div>
  );
}

/** A JSON item: drawn natively when it's one of the structured kinds, else shown as it was before. */
export function JsonItem({ content, title, pre }: { content: string; title: string; pre: (c: string) => ReactNode }) {
  const data = useMemo(() => parseItem(content), [content]);
  return data ? <DeskItemView key={content} data={data} title={title} /> : <>{pre(content)}</>;
}

/** As an image (which never runs or loads anything); an <svg> drawn as an image needs its namespace. */
export const svgSrc = (svg: string) => {
  const withNs = /<svg\b[^>]*\bxmlns=/i.test(svg) ? svg : svg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(withNs)}`;
};

function BlockView({ b, tap }: { b: Block; tap: (a: string) => void }) {
  switch (b.t) {
    case "md": return <div className="di-md"><Markdown text={b.text} /></div>;
    case "svg": return <img className="di-svg" alt={b.label} src={svgSrc(b.svg)} />;
    case "progress": return <span className="di-progress" role="progressbar" aria-valuenow={Math.round(b.value * 100)} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${Math.round(b.value * 100)}%` }} /></span>;
    case "swatch": return <div className="di-swatch"><span className="di-chip" style={{ background: b.hex }} aria-hidden /><span><b>{b.text}</b>{b.sub && <small>{b.sub}</small>}</span></div>;
    case "bubble": return <div className="di-bubble"><small>{b.sub}</small>{b.text}</div>;
    case "event": return <div className="di-event"><small>{b.text}</small><b>{b.sub}</b>{b.body && <span>{b.body}</span>}</div>;
    case "buttons": return (
      <div className={`di-btns ${b.layout}`} style={b.cols ? { gridTemplateColumns: `repeat(${b.cols}, minmax(0, 1fr))` } : undefined}>
        {b.items.map((x) => (
          <button key={x.id} type="button" className={`di-btn ${x.style ?? "ghost"} ${x.state ?? ""}`} disabled={x.state === "off"} aria-pressed={x.state === "on" || undefined} onClick={() => tap(x.id)}>{x.label}</button>
        ))}
      </div>
    );
    default: return <p className={`di-${b.t}`}>{b.text}</p>;
  }
}
