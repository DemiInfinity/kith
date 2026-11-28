// The guided interview: a stack of question cards, one at a time. Each has three ideas from the
// companion (only when she asks for them) and "My own idea". A tapped idea shows as ghost text:
// she takes it as it is, takes it and edits it, or writes over it. Every field remembers what was
// the companion's idea, so the sheet can credit each part and say how much she wrote.

import { useEffect, useRef, useState } from "react";
import { api, type Sheet } from "../../api";
import { Icon } from "../../components/Icons";
import { fieldCredit, ownAnswer, takeIdea, youWrote, type CreditField } from "../../lib/authorship";
import "./oc.css";

export interface Question { field: CreditField; ask: string; hint: string; max: number }

let questionsCache: Question[] | null = null;

/** The "you wrote N%" badge (nothing until there are words on the sheet). */
export function YouWrote({ sheet }: { sheet: Sheet }) {
  const n = youWrote(sheet);
  if (n === null) return null;
  return <span className="oc-wrote" title="How much of the writing on this sheet is yours">you wrote {n}%</span>;
}

/** A small credit on a field: "you", "you + Pip" or "Pip's idea". */
export function CreditTag({ sheet, field, companion }: { sheet: Sheet; field: CreditField; companion: string }) {
  const c = fieldCredit((sheet[field] as string | undefined) ?? "", sheet.pipText?.[field]);
  if (!c) return null;
  return <span className={`oc-credit ${c}`}>{c === "you" ? "you" : c === "both" ? `you + ${companion}` : `${companion}’s idea`}</span>;
}

export function Interview({ sheet, setSheet, companion, onDone }: {
  sheet: Sheet; setSheet: (s: Sheet) => void; companion: string; onDone: () => void;
}) {
  const [questions, setQuestions] = useState<Question[] | null>(questionsCache);
  const [i, setI] = useState(0);
  const [ideas, setIdeas] = useState<Record<string, string[]>>({});
  const [ghost, setGhost] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (questionsCache) return;
    api<{ questions: Question[] }>("/api/oc/interview").then((r) => { questionsCache = r.questions; setQuestions(r.questions); }).catch((e) => setErr((e as Error).message));
  }, []);
  // Start on the first question that hasn't been answered yet.
  useEffect(() => {
    if (!questions) return;
    const first = questions.findIndex((q) => !((sheet[q.field] as string | undefined) ?? "").trim());
    setI(Math.max(first, 0));
  }, [questions]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setGhost(null); setErr(""); }, [i]);

  if (!questions) return <div className="mk-pane"><span className="small">{err || "…"}</span></div>;
  const done = i >= questions.length;
  const q = questions[Math.min(i, questions.length - 1)];
  const value = (sheet[q.field] as string | undefined) ?? "";
  const shown = ideas[q.field] ?? [];

  const askIdeas = async () => {
    setBusy(true); setErr("");
    try {
      const r = await api<{ ideas: string[] }>("/api/oc/ideas", {
        body: {
          field: q.field, name: sheet.name, species: sheet.species ?? "", traits: sheet.traits ?? [], look: sheet.look, personality: sheet.personality,
          powers: sheet.powers, likes: sheet.likes, backstory: sheet.backstory, draft: value,
        },
      });
      setIdeas((x) => ({ ...x, [q.field]: r.ideas }));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const take = (edit: boolean) => {
    if (ghost === null) return;
    setSheet(takeIdea(sheet, q.field, ghost.slice(0, q.max)));
    setGhost(null);
    if (edit) requestAnimationFrame(() => { const b = box.current; if (b) { b.focus(); b.setSelectionRange(b.value.length, b.value.length); } });
  };
  const type = (text: string) => {
    setGhost(null);
    // Writing into an empty field is her own answer; editing the companion's idea keeps the credit honest word by word.
    setSheet(sheet.pipText?.[q.field] && value ? { ...sheet, [q.field]: text } : ownAnswer(sheet, q.field, text));
  };
  const own = () => {
    setGhost(null);
    if (value && value === sheet.pipText?.[q.field]) setSheet(ownAnswer(sheet, q.field, ""));
    box.current?.focus();
  };

  if (done) {
    return (
      <div className="mk-pane oc-iv">
        <div className="oc-iv-card oc-iv-done">
          <h3>That’s every question!</h3>
          <p className="mk-sub">Read it all on the Sheet, change anything you like in Story, then save.</p>
          <YouWrote sheet={sheet} />
          <div className="row" style={{ flexWrap: "wrap", justifyContent: "center" }}>
            <button className="btn ghost small" onClick={() => setI(0)}>Start again from the top</button>
            <button className="btn primary small" onClick={onDone}>See the sheet</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mk-pane oc-iv">
      <div className="spread">
        <span className="mk-lbl">QUESTION {i + 1} OF {questions.length}</span>
        <YouWrote sheet={sheet} />
      </div>
      <div className="oc-iv-stack">
        <article className="oc-iv-card" aria-live="polite" key={q.field}>
          <h3>{q.ask}</h3>
          <div className="chips oc-ideas" role="group" aria-label="Ideas">
            {shown.map((idea) => (
              <button key={idea} className={`chip oc-idea ${ghost === idea ? "on" : ""}`} aria-pressed={ghost === idea} onClick={() => setGhost(idea)}>{idea}</button>
            ))}
            {!shown.length && (
              <button className="chip oc-idea ask" disabled={busy} onClick={askIdeas}><Icon name="sparkle" size={14} /> {busy ? "Thinking…" : `3 ideas from ${companion}`}</button>
            )}
            <button className="chip oc-idea mine" onClick={own}><Icon name="pencil" size={14} /> My own idea</button>
          </div>
          <div className="oc-ghostwrap">
            <textarea ref={box} className="textarea oc-answer" rows={q.field === "backstory" ? 5 : 3} maxLength={q.max} value={value}
              placeholder={ghost && !value ? "" : `For example: ${q.hint}`} aria-label={q.ask}
              onChange={(e) => type(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Tab" && ghost !== null && !value) { e.preventDefault(); take(false); } }} />
            {ghost && !value && <div className="oc-ghost" aria-hidden>{ghost}</div>}
          </div>
          {ghost !== null && (
            <div className="oc-ghostbar">
              <span className="small">{value ? `${companion}’s idea: “${ghost}”` : `${companion}’s idea, in grey. It’s only yours if you take it.`}</span>
              <div className="row" style={{ flexWrap: "wrap" }}>
                <button className="btn primary small" onClick={() => take(false)}>{value ? "Swap it in" : "Use it"}</button>
                <button className="btn ghost small" onClick={() => take(true)}>Use it and change it</button>
                <button className="btn ghost small" onClick={() => setGhost(null)}>No thanks</button>
              </div>
            </div>
          )}
          {err && <span className="small mk-err" role="alert">{err}</span>}
          <div className="oc-iv-nav">
            <button className="btn ghost small" disabled={i === 0} onClick={() => setI(i - 1)}><Icon name="back" size={14} /> Back</button>
            <button className="btn ghost small" onClick={() => setI(i + 1)}>{value.trim() ? "Next" : "Skip"}</button>
          </div>
        </article>
      </div>
      <span className="small">{companion} only suggests. You choose, and you can change every word. Friendships, rivalries and adventures: yes. Romance: not here.</span>
    </div>
  );
}
