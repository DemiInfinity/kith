// The character sheet: everything about one OC on a page (traits, palette, relationships, story
// hooks), each written part credited. "Print or save as PDF" uses the browser's own print dialog
// with a print stylesheet; no PDF library. What's printed carries no real names.

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Character, Me, Sheet } from "../../api";
import { Icon } from "../../components/Icons";
import { realNames, scrubNames } from "../../lib/ocExport";
import { CreditTag, YouWrote } from "./Interview";
import type { CreditField } from "../../lib/authorship";
import "./oc.css";

const thumbOk = (u?: string) => typeof u === "string" && u.startsWith("data:image/png;base64,");

/** Who a relationship is with: the linked OC's name when there is one, else what she typed. */
export function relName(r: Sheet["relationships"][number], all: Character[]): string {
  const linked = r.withId ? all.find((c) => c.id === r.withId) : undefined;
  return linked?.sheet.name ?? r.with;
}

function SheetDoc({ sheet, thumb, companion, all, clean, print }: {
  sheet: Sheet; thumb?: string; companion: string; all: Character[]; clean: (s: string) => string; print?: boolean;
}) {
  const name = clean(sheet.name.trim() || "New character");
  const kind = [sheet.species, sheet.pronouns, sheet.age && `age ${sheet.age}`].filter(Boolean).map((x) => clean(x as string)).join(" · ");
  const row = (label: string, field: CreditField | null, value?: string) => value?.trim() ? (
    <div className="oc-sh-row" key={label}>
      <dt>{label}{field && <> <CreditTag sheet={sheet} field={field} companion={companion} /></>}</dt>
      <dd>{clean(value)}</dd>
    </div>
  ) : null;
  const traits = sheet.traits ?? [];
  const hooks = sheet.hooks ?? [];
  return (
    <article className={`oc-sheet ${print ? "print" : ""}`} aria-label={`${name}’s character sheet`}>
      <header className="oc-sh-head">
        {thumbOk(thumb) ? <img className="oc-sh-pic" src={thumb} alt="" /> : <span className="oc-sh-pic ph" aria-hidden>{sheet.icon}</span>}
        <div className="oc-sh-title">
          <span className="mk-lbl">CHARACTER SHEET</span>
          <h3>{name}</h3>
          {kind && <span className="oc-sh-kind">{kind}</span>}
          {sheet.catchphrase && <q className="oc-sh-quote">{clean(sheet.catchphrase)}</q>}
        </div>
      </header>

      {/* Reserved for the 3D export (front, side and back, and a strip of expressions). */}
      <section className="oc-sh-slot" data-slot="turnaround" aria-label="Turnaround and expressions (coming soon)">
        <span className="mk-lbl">TURNAROUND AND EXPRESSIONS</span>
        <div className="oc-sh-slotrow" aria-hidden>
          {["front", "side", "back"].map((v) => <span key={v} className="oc-sh-slotbox">{v}</span>)}
          {["happy", "cross", "surprised", "sleepy"].map((v) => <span key={v} className="oc-sh-slotbox face">{v}</span>)}
        </div>
        <span className="small">Coming soon: views from every side and a row of faces, from their 3D look.</span>
      </section>

      <div className="oc-sh-grid">
        <section className="oc-sh-sec">
          <h4>Traits</h4>
          {traits.length ? <div className="oc-sh-chips">{traits.map((t) => <span key={t}>{t}</span>)}</div> : <span className="small">None picked yet.</span>}
        </section>
        <section className="oc-sh-sec">
          <h4>Palette</h4>
          {sheet.palette.length ? (
            <div className="oc-sh-palette">
              {sheet.palette.map((c, i) => <span key={`${c}${i}`}><i style={{ background: c }} />{c.toUpperCase()}</span>)}
            </div>
          ) : <span className="small">No colours yet.</span>}
        </section>
        <section className="oc-sh-sec wide">
          <h4>About them</h4>
          <dl className="oc-sh-dl">
            {row("Personality", "personality", sheet.personality)}
            {row("Powers or talents", "powers", sheet.powers)}
            {row("Likes", "likes", sheet.likes)}
            {row("Dislikes", "dislikes", sheet.dislikes)}
            {row("Look notes", "look", sheet.look)}
            {row("Theme song", "themeSong", sheet.themeSong)}
          </dl>
        </section>
        <section className="oc-sh-sec">
          <h4>Relationships</h4>
          {sheet.relationships.length ? (
            <ul className="oc-sh-list">
              {sheet.relationships.map((r, i) => <li key={i}><b>{r.kind}</b> of {clean(relName(r, all)) || "someone"}{r.note && <span> · {clean(r.note)}</span>}</li>)}
            </ul>
          ) : <span className="small">No one yet.</span>}
        </section>
        <section className="oc-sh-sec">
          <h4>Story hooks</h4>
          {hooks.length ? (
            <ul className="oc-sh-list">{hooks.map((h, i) => <li key={i}><b>{clean(h.title)}</b>{h.pitch && <span> · {clean(h.pitch)}</span>}</li>)}</ul>
          ) : <span className="small">No story hooks yet.</span>}
        </section>
        {sheet.backstory.trim() && (
          <section className="oc-sh-sec wide">
            <h4>Backstory <CreditTag sheet={sheet} field="backstory" companion={companion} /></h4>
            <p className="oc-sh-story">{clean(sheet.backstory)}</p>
          </section>
        )}
      </div>
      <footer className="oc-sh-foot"><span>Made in the Kith OC workshop</span><YouWrote sheet={sheet} /></footer>
    </article>
  );
}

/** The sheet on screen, its print copy, and room below for more (moodboard, seeds, history). */
export function SheetView({ me, sheet, character, all, children, printExtra }: {
  me: Me; sheet: Sheet; character: Character | null; all: Character[]; children?: ReactNode;
  /** Something that can be printed after the sheet (their world's map), if she ticks it. */
  printExtra?: { label: string; node: ReactNode };
}) {
  const companion = me.profile.name;
  const names = realNames(me.name);
  const clean = (s: string) => scrubNames(s, names);
  const [printing, setPrinting] = useState(false);
  const [withExtra, setWithExtra] = useState(false);
  useEffect(() => {
    const after = () => { document.body.classList.remove("oc-printing"); setPrinting(false); };
    addEventListener("afterprint", after);
    return () => { removeEventListener("afterprint", after); document.body.classList.remove("oc-printing"); };
  }, []);
  const print = () => {
    setPrinting(true);
    document.body.classList.add("oc-printing");
    // One frame for the print copy to be drawn first.
    requestAnimationFrame(() => requestAnimationFrame(() => window.print()));
  };
  const thumb = sheet.thumb ?? character?.sheet.thumb;
  return (
    <div className="mk-pane oc-sheetwrap">
      <div className="row oc-sh-actions">
        <button className="btn ghost small" onClick={print}><Icon name="scroll" size={16} /> Print or save as PDF</button>
        <span className="small">Your name isn’t on it, and nor is anyone else’s real name.</span>
        {printExtra && <label className="mk-toggle"><input type="checkbox" checked={withExtra} onChange={(e) => setWithExtra(e.target.checked)} /> Print {printExtra.label} too</label>}
      </div>
      <SheetDoc sheet={sheet} thumb={thumb} companion={companion} all={all} clean={clean} />
      {children}
      {printing && createPortal(<div className="oc-printroot"><SheetDoc sheet={sheet} thumb={thumb} companion={companion} all={all} clean={clean} print />{withExtra && printExtra && <div className="oc-printmap">{printExtra.node}</div>}</div>, document.body)}
    </div>
  );
}
