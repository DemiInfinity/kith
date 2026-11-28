// Draws the tree from lib/markdown as React DOM elements. Never builds HTML strings: every bit of
// text goes in as a text node, so nothing the model or a person writes can become markup.
import { useMemo, useState, type ReactNode } from "react";
import { inlineText, parseMarkdown, type Block, type Inline } from "../lib/markdown";

function renderInline(nodes: Inline[], key: string): ReactNode[] {
  return nodes.map((n, i) => {
    const k = `${key}.${i}`;
    switch (n.type) {
      case "text": return n.text;
      case "br": return <br key={k} />;
      case "code": return <code key={k} className="mdcode">{n.text}</code>;
      case "strong": return <strong key={k}>{renderInline(n.children, k)}</strong>;
      case "em": return <em key={k}>{renderInline(n.children, k)}</em>;
      case "del": return <del key={k}>{renderInline(n.children, k)}</del>;
      case "link": {
        const words = inlineText(n.children).trim().toLowerCase();
        // Show where a link goes, unless its words already say so.
        const showHost = !!n.host && !words.includes(n.host.toLowerCase());
        return (
          <a key={k} href={n.href} target="_blank" rel="noopener noreferrer">
            {renderInline(n.children, k)}{showHost && <span className="mdhost"> ({n.host})</span>}
          </a>
        );
      }
    }
  });
}

function CodeBlock({ lang, text, markdown }: { lang: string; text: string; markdown: boolean }) {
  const [copied, setCopied] = useState(false);
  const canCopy = typeof navigator !== "undefined" && !!navigator.clipboard;
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* not allowed here */ }
  };
  const label = markdown ? "Markdown" : lang;
  return (
    <div className="mdpre">
      {(label || canCopy) && (
        <div className="mdpre-head">
          <span>{label}</span>
          {canCopy && <button type="button" className="mdcopy" onClick={(e) => { e.stopPropagation(); void copy(); }}>{copied ? "Copied" : "Copy"}</button>}
        </div>
      )}
      <pre><code>{text}</code></pre>
    </div>
  );
}

function renderBlocks(blocks: Block[], key: string, tight = false): ReactNode[] {
  return blocks.map((b, i) => {
    const k = `${key}-${i}`;
    switch (b.type) {
      case "paragraph":
        // In a tight list an item's words sit in the item itself, without paragraph spacing.
        return tight ? <span key={k} className="mdline">{renderInline(b.children, k)}</span> : <p key={k}>{renderInline(b.children, k)}</p>;
      case "heading": {
        const Tag = `h${b.level}` as "h1";
        return <Tag key={k}>{renderInline(b.children, k)}</Tag>;
      }
      case "code": return <CodeBlock key={k} lang={b.lang} text={b.text} markdown={b.markdown} />;
      case "blockquote": return <blockquote key={k}>{renderBlocks(b.children, k)}</blockquote>;
      case "hr": return <hr key={k} />;
      case "list": {
        const items = b.items.map((it, j) => (
          <li key={j} className={it.checked !== null ? "mdtask" : undefined}>
            {it.checked !== null && <input type="checkbox" checked={it.checked} readOnly disabled aria-label={it.checked ? "done" : "not done"} />}
            {renderBlocks(it.children, `${k}.${j}`, !b.loose)}
          </li>
        ));
        return b.ordered ? <ol key={k} start={b.start === 1 ? undefined : b.start}>{items}</ol> : <ul key={k}>{items}</ul>;
      }
      case "table":
        return (
          <div key={k} className="mdtable">
            <table>
              <thead><tr>{b.header.map((c, j) => <th key={j} style={b.align[j] ? { textAlign: b.align[j]! } : undefined}>{renderInline(c, `${k}h${j}`)}</th>)}</tr></thead>
              <tbody>{b.rows.map((r, ri) => <tr key={ri}>{r.map((c, j) => <td key={j} style={b.align[j] ? { textAlign: b.align[j]! } : undefined}>{renderInline(c, `${k}r${ri}.${j}`)}</td>)}</tr>)}</tbody>
            </table>
          </div>
        );
    }
  });
}

/** Markdown, drawn safely. `className` adds to "md" (e.g. "md chatmd" for chat bubbles). */
export function Markdown({ text, className }: { text: string; className?: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  return <div className={className ? `md ${className}` : "md"}>{renderBlocks(blocks, "b")}</div>;
}
