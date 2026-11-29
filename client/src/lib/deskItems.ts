// Structured desk items (docs/desk-items.md): the rules of each kind, as plain state machines.
// The item is content only (server/src/desk/items.ts makes it); these decide what's on screen
// (`view`, a list of blocks) and what a tap does (`act`). desktop/core/src/desk_items.rs is the
// same machine in Rust, block for block and word for word, so the two apps stay 1:1.

export type Btn = { id: string; label: string; state?: "" | "on" | "right" | "wrong" | "done" | "off"; style?: "primary" | "ghost" | "choice" | "tile" | "card" };
export type Block =
  | { t: "title" | "big" | "text" | "muted" | "good" | "bad" | "mono" | "md"; text: string }
  | { t: "svg"; svg: string; label: string }
  | { t: "progress"; value: number }
  | { t: "swatch"; hex: string; text: string; sub: string }
  | { t: "bubble"; text: string; sub: string }
  | { t: "event"; text: string; sub: string; body: string }
  | { t: "buttons"; items: Btn[]; layout: "row" | "column" | "grid"; cols?: number };

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Data = { type: string; v: number; [k: string]: any };
export type State = { data: Data; [k: string]: any };
export type Rand = () => number;

/** The item's JSON, if it's one these apps draw (else the web shows it as it did before). */
export function parseItem(content: string): Data | null {
  try {
    const d = JSON.parse(content);
    return d && typeof d === "object" && KNOWN.includes(d.type) ? (d as Data) : null;
  } catch {
    return null;
  }
}
const KNOWN = ["quiz", "flashcards", "timer", "timeline", "slides", "adventure", "comic", "poster", "card", "palette", "game"];

export function shuffle<T>(xs: T[], rand: Rand): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const btn = (id: string, label: string, style: Btn["style"] = "ghost", state: Btn["state"] = ""): Btn => ({ id, label, style, state });
const row = (...items: Btn[]): Block => ({ t: "buttons", items, layout: "row" });
const said = (score: number, n: number) => (score / n >= 0.8 ? "Brilliant!" : score / n >= 0.5 ? "Nice work!" : "Good practice. Try again?");
export const LIVES = 6;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export function start(data: Data, rand: Rand = Math.random): State {
  const s: State = { data };
  switch (data.type) {
    case "quiz": return { ...s, i: 0, picked: null, score: 0, finished: false };
    case "flashcards": return { ...s, queue: range(data.cards.length), flipped: false, got: 0 };
    case "timer": return { ...s, phase: 0, round: 1, running: false, endsAt: 0, left: data.phases[0].minutes * 60_000, finished: false };
    case "slides": return { ...s, i: 0 };
    case "adventure": return { ...s, at: data.start, path: [] };
    case "card": return { ...s, open: false };
    case "game": return startGame(data, rand);
    default: return s;
  }
}

function startGame(data: Data, rand: Rand): State {
  const s: State = { data };
  switch (data.template) {
    case "memory": return { ...s, cards: shuffle(data.pairs.flatMap((_: unknown, p: number) => [[p, 0], [p, 1]]), rand), up: [], matched: [], moves: 0 };
    case "wordsearch": return { ...s, sel: null, found: [], cells: [] };
    case "wordguess": return { ...s, i: 0, guessed: [], score: 0, finished: false };
    case "sort": return { ...s, order: shuffle(data.buckets.flatMap((b: { items: string[] }, bi: number) => b.items.map((text) => ({ text, bucket: bi }))), rand), i: 0, firstTry: 0, missed: false, wrong: null };
    default: return { ...s, i: 0, picked: null, score: 0, finished: false };
  }
}

/** What a tap (or key, or the clock) does. `now` is in ms. */
export function act(s: State, a: string, now = Date.now(), rand: Rand = Math.random): State {
  const d = s.data;
  const [verb, arg, arg2] = a.split(":");
  if (verb === "again") return start(d, rand);
  switch (d.type) {
    case "quiz": {
      if (verb === "pick" && s.picked === null) { const k = Number(arg); return { ...s, picked: k, score: s.score + (k === d.questions[s.i].answer ? 1 : 0) }; }
      if (verb === "next" && s.picked !== null) return s.i + 1 >= d.questions.length ? { ...s, finished: true } : { ...s, i: s.i + 1, picked: null };
      return s;
    }
    case "flashcards": {
      if (!s.queue.length) return s;
      if (verb === "flip") return { ...s, flipped: !s.flipped };
      if (verb === "got") return { ...s, queue: s.queue.slice(1), got: s.got + 1, flipped: false };
      if (verb === "later") return { ...s, queue: [...s.queue.slice(1), s.queue[0]], flipped: false };
      if (verb === "shuffle") return { ...s, queue: shuffle(s.queue, rand), flipped: false };
      return s;
    }
    case "timer": return timer(s, verb, now);
    case "slides": {
      const n = d.slides.length;
      if (verb === "next" || verb === "right") return { ...s, i: Math.min(n - 1, s.i + 1) };
      if (verb === "prev" || verb === "left") return { ...s, i: Math.max(0, s.i - 1) };
      return s;
    }
    case "adventure": {
      if (verb === "go" && node(d, arg)) return { ...s, at: arg, path: [...s.path, s.at] };
      if (verb === "back" && s.path.length) return { ...s, at: s.path[s.path.length - 1], path: s.path.slice(0, -1) };
      return s;
    }
    case "card": return verb === "open" ? { ...s, open: true } : verb === "close" ? { ...s, open: false } : s;
    case "game": return game(s, verb, arg, arg2);
    default: return s;
  }
}

const node = (d: Data, id: string) => d.nodes.find((n: { id: string }) => n.id === id);

function timer(s: State, verb: string, now: number): State {
  const d = s.data;
  const ms = (p: number) => d.phases[p].minutes * 60_000;
  const advance = (x: State): State => {
    let phase = x.phase + 1, round = x.round;
    if (phase >= d.phases.length) { phase = 0; round += 1; }
    if (round > d.rounds) return { ...x, running: false, finished: true, left: 0 };
    return { ...x, phase, round, left: ms(phase), endsAt: x.running ? now + ms(phase) : 0 };
  };
  if (s.finished && verb !== "reset") return s;
  if (verb === "start" && !s.running) return { ...s, running: true, endsAt: now + s.left };
  if (verb === "pause" && s.running) return { ...s, running: false, left: Math.max(0, s.endsAt - now) };
  if (verb === "skip") return advance(s);
  if (verb === "reset") return start(d);
  if (verb === "tick" && s.running && now >= s.endsAt) return advance(s);
  return s;
}

function game(s: State, verb: string, arg: string, arg2: string): State {
  const d = s.data;
  switch (d.template) {
    case "memory": {
      if (verb !== "flip") return s;
      const k = Number(arg);
      const [p] = s.cards[k];
      if (s.matched.includes(p) || s.up.includes(k)) return s;
      const up = s.up.length >= 2 ? [k] : [...s.up, k];
      if (up.length < 2) return { ...s, up };
      const same = s.cards[up[0]][0] === s.cards[up[1]][0];
      return { ...s, up: same ? [] : up, matched: same ? [...s.matched, p] : s.matched, moves: s.moves + 1 };
    }
    case "wordsearch": {
      if (verb !== "cell") return s;
      const at: [number, number] = [Number(arg), Number(arg2)];
      if (!s.sel) return { ...s, sel: at };
      const word = line(d.grid, s.sel, at);
      const hit = d.words.find((w: { word: string }) => !s.found.includes(w.word) && word && (w.word === word.text || w.word === [...word.text].reverse().join("")));
      return hit ? { ...s, sel: null, found: [...s.found, hit.word], cells: [...s.cells, ...word!.cells] } : { ...s, sel: s.sel[0] === at[0] && s.sel[1] === at[1] ? null : at };
    }
    case "wordguess": {
      const w = d.words[s.i]?.word as string;
      if (verb === "letter" && !s.finished && !over(s)) return s.guessed.includes(arg) ? s : { ...s, guessed: [...s.guessed, arg] };
      if (verb === "next" && over(s)) {
        const score = s.score + (won(w, s.guessed) ? 1 : 0);
        return s.i + 1 >= d.words.length ? { ...s, score, finished: true } : { ...s, i: s.i + 1, guessed: [], score };
      }
      return s;
    }
    case "sort": {
      if (verb !== "put" || s.i >= s.order.length) return s;
      const b = Number(arg);
      if (b !== s.order[s.i].bucket) return { ...s, missed: true, wrong: b };
      return { ...s, i: s.i + 1, firstTry: s.firstTry + (s.missed ? 0 : 1), missed: false, wrong: null };
    }
    default: {
      if (verb === "pick" && s.picked === null) { const k = arg === "true"; return { ...s, picked: k, score: s.score + (k === d.statements[s.i].answer ? 1 : 0) }; }
      if (verb === "next" && s.picked !== null) return s.i + 1 >= d.statements.length ? { ...s, finished: true } : { ...s, i: s.i + 1, picked: null };
      return s;
    }
  }
}

/** The letters on a straight line between two cells (across, down or diagonal), or null. */
export function line(grid: string[], a: [number, number], b: [number, number]): { text: string; cells: string[] } | null {
  const dr = Math.sign(b[0] - a[0]), dc = Math.sign(b[1] - a[1]);
  const n = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
  if (n === 0 || (dr && dc && Math.abs(b[0] - a[0]) !== Math.abs(b[1] - a[1]))) return null;
  const cells = range(n + 1).map((i) => [a[0] + dr * i, a[1] + dc * i]);
  return { text: cells.map(([r, c]) => grid[r][c]).join(""), cells: cells.map(([r, c]) => `${r},${c}`) };
}
const misses = (w: string, g: string[]) => g.filter((l) => !w.includes(l)).length;
const won = (w: string, g: string[]) => [...w].every((l) => l === " " || g.includes(l));
const over = (s: State) => { const w = s.data.words[s.i].word; return won(w, s.guessed) || misses(w, s.guessed) >= LIVES; };
const mmss = (ms: number) => { const t = Math.ceil(Math.max(0, ms) / 1000); return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`; };

/** Whether the item needs the clock (a running timer): call act("tick") and redraw every second. */
export const ticking = (s: State) => s.data.type === "timer" && s.running;

export function view(s: State, now = Date.now()): Block[] {
  const d = s.data;
  switch (d.type) {
    case "quiz": {
      const n = d.questions.length;
      if (s.finished) return [{ t: "big", text: `${s.score} / ${n}` }, { t: "text", text: said(s.score, n) }, row(btn("again", "Try again", "primary"))];
      const q = d.questions[s.i];
      const out: Block[] = [];
      if (s.i === 0 && s.picked === null && d.intro) out.push({ t: "muted", text: d.intro });
      out.push({ t: "muted", text: `Question ${s.i + 1} of ${n}` }, { t: "progress", value: s.i / n }, { t: "title", text: q.q });
      out.push({ t: "buttons", layout: "column", items: q.choices.map((c: string, k: number) => btn(`pick:${k}`, c, "choice", s.picked === null ? "" : k === q.answer ? "right" : k === s.picked ? "wrong" : "off")) });
      if (s.picked !== null) {
        out.push(s.picked === q.answer ? { t: "good", text: "Right!" } : { t: "bad", text: `Not quite. It’s “${q.choices[q.answer]}”.` });
        if (q.explain) out.push({ t: "text", text: q.explain });
        out.push(row(btn("next", s.i + 1 >= n ? "See my score" : "Next", "primary")));
      }
      return out;
    }
    case "flashcards": {
      const n = d.cards.length;
      if (!s.queue.length) return [{ t: "big", text: "All done!" }, { t: "text", text: `You went through all ${n} card${n === 1 ? "" : "s"}.` }, row(btn("again", "Start again", "primary"))];
      const c = d.cards[s.queue[0]];
      return [
        { t: "muted", text: `${s.queue.length} to go · ${s.got} got it` },
        { t: "progress", value: s.got / n },
        { t: "buttons", layout: "column", items: [btn("flip", s.flipped ? c.back : c.front, "card", s.flipped ? "on" : "")] },
        { t: "muted", text: s.flipped ? "Tap the card to see the front" : "Tap the card to flip it" },
        row(btn("later", "Again later"), btn("got", "Got it", "primary"), btn("shuffle", "Shuffle")),
      ];
    }
    case "timer": {
      if (s.finished) return [{ t: "big", text: "All done!" }, { t: "text", text: "Every round finished. Well done!" }, row(btn("reset", "Start over", "primary"))];
      const p = d.phases[s.phase];
      const left = s.running ? s.endsAt - now : s.left;
      const out: Block[] = [
        { t: "muted", text: `Round ${s.round} of ${d.rounds}` },
        { t: "title", text: p.label },
        { t: "big", text: mmss(left) },
        { t: "progress", value: 1 - Math.max(0, left) / (p.minutes * 60_000) },
        row(btn(s.running ? "pause" : "start", s.running ? "Pause" : "Start", "primary"), btn("skip", "Skip"), btn("reset", "Reset")),
      ];
      if (d.tip) out.push({ t: "muted", text: d.tip });
      return out;
    }
    case "timeline": return d.events.map((e: { when: string; what: string; detail: string }) => ({ t: "event", text: e.when, sub: e.what, body: e.detail }));
    case "slides": {
      const sl = d.slides[s.i];
      const out: Block[] = [{ t: "muted", text: `${s.i + 1} / ${d.slides.length}` }, { t: "title", text: sl.title }];
      if (sl.svg) out.push({ t: "svg", svg: sl.svg, label: sl.title });
      if (sl.body) out.push({ t: "md", text: sl.body });
      out.push(row(btn("prev", "Previous", "ghost", s.i === 0 ? "off" : ""), btn("next", "Next", "primary", s.i + 1 >= d.slides.length ? "off" : "")));
      return out;
    }
    case "adventure": {
      const n = node(d, s.at) ?? d.nodes[0];
      const out: Block[] = [{ t: "md", text: n.text }];
      if (n.choices.length) out.push({ t: "buttons", layout: "column", items: n.choices.map((c: { label: string; to: string }) => btn(`go:${c.to}`, c.label, "choice")) });
      else out.push({ t: "muted", text: "The end." }, row(btn("again", "Start again", "primary")));
      if (s.path.length) out.push(row(btn("back", "Go back")));
      return out;
    }
    case "comic": return d.panels.flatMap((p: { svg: string; caption: string; bubbles: { who: string; text: string }[] }, i: number) => [
      ...(p.svg ? [{ t: "svg" as const, svg: p.svg, label: `Panel ${i + 1}` }] : []),
      ...(p.caption ? [{ t: "muted" as const, text: p.caption }] : []),
      ...p.bubbles.map((b) => ({ t: "bubble" as const, text: b.text, sub: b.who })),
    ]);
    case "poster": return [
      ...(d.svg ? [{ t: "svg" as const, svg: d.svg, label: d.headline }] : []),
      { t: "big", text: d.headline },
      ...(d.tagline ? [{ t: "muted" as const, text: d.tagline }] : []),
      ...(d.body ? [{ t: "md" as const, text: d.body }] : []),
      ...d.points.map((p: string) => ({ t: "text" as const, text: `• ${p}` })),
    ];
    case "card": return s.open
      ? [{ t: "md", text: d.message }, ...(d.from ? [{ t: "muted" as const, text: `From ${d.from}` }] : []), row(btn("close", "Close the card"))]
      : [...(d.svg ? [{ t: "svg" as const, svg: d.svg, label: d.front }] : []), { t: "big", text: d.front }, row(btn("open", "Open the card", "primary"))];
    case "palette": return d.swatches.map((w: { name: string; hex: string; note: string }) => ({ t: "swatch", hex: w.hex, text: `${w.name} · ${w.hex}`, sub: w.note }));
    case "game": return [...(d.intro ? [{ t: "muted" as const, text: d.intro }] : []), ...gameView(s)];
    default: return [];
  }
}

function gameView(s: State): Block[] {
  const d = s.data;
  switch (d.template) {
    case "memory": {
      const n = d.pairs.length;
      const out: Block[] = [{ t: "muted", text: `Moves: ${s.moves} · pairs found: ${s.matched.length} of ${n}` }];
      out.push({ t: "buttons", layout: "grid", cols: 4, items: s.cards.map(([p, side]: [number, number], k: number) => {
        const shown = s.matched.includes(p) || s.up.includes(k);
        return btn(`flip:${k}`, shown ? (side ? d.pairs[p].b : d.pairs[p].a) : "?", "tile", s.matched.includes(p) ? "done" : s.up.includes(k) ? "on" : "");
      }) });
      if (s.matched.length === n) out.push({ t: "good", text: `All pairs found in ${s.moves} moves!` }, row(btn("again", "Play again", "primary")));
      return out;
    }
    case "wordsearch": {
      const g: string[] = d.grid;
      const n = d.words.length;
      const out: Block[] = [{ t: "muted", text: `Found ${s.found.length} of ${n}` }];
      out.push({ t: "buttons", layout: "grid", cols: g.length, items: g.flatMap((r, ri) => [...r].map((ch, ci) => btn(`cell:${ri}:${ci}`, ch, "tile", s.cells.includes(`${ri},${ci}`) ? "done" : s.sel && s.sel[0] === ri && s.sel[1] === ci ? "on" : ""))) });
      out.push({ t: "muted", text: "Tap the first letter of a word, then its last letter." });
      out.push(...d.words.map((w: { word: string; hint: string }) => ({ t: "text" as const, text: `${s.found.includes(w.word) ? "✓" : "○"} ${w.word}${w.hint ? ` · ${w.hint}` : ""}` })));
      if (s.found.length === n) out.push({ t: "good", text: "You found them all!" }, row(btn("again", "Play again", "primary")));
      return out;
    }
    case "wordguess": {
      const n = d.words.length;
      if (s.finished) return [{ t: "big", text: `${s.score} / ${n}` }, { t: "text", text: said(s.score, n) }, row(btn("again", "Play again", "primary"))];
      const w = d.words[s.i];
      const word: string = w.word;
      const left = LIVES - misses(word, s.guessed);
      const out: Block[] = [{ t: "muted", text: `Word ${s.i + 1} of ${n}${w.hint ? ` · ${w.hint}` : ""}` }];
      out.push({ t: "mono", text: [...word].map((l) => (l === " " ? " " : s.guessed.includes(l) || over(s) ? l : "_")).join(" ") });
      out.push({ t: "muted", text: `Tries left: ${left}` });
      if (!over(s)) out.push({ t: "buttons", layout: "grid", cols: 9, items: [...ALPHABET].map((l) => btn(`letter:${l}`, l, "tile", !s.guessed.includes(l) ? "" : word.includes(l) ? "right" : "wrong")) });
      else out.push(won(word, s.guessed) ? { t: "good", text: "You got it!" } : { t: "bad", text: `It was “${word}”.` }, row(btn("next", s.i + 1 >= n ? "See my score" : "Next word", "primary")));
      return out;
    }
    case "sort": {
      const n = s.order.length;
      if (s.i >= n) return [{ t: "good", text: "All sorted!" }, { t: "text", text: `${s.firstTry} of ${n} right first time.` }, row(btn("again", "Play again", "primary"))];
      const out: Block[] = [{ t: "muted", text: `${s.i} of ${n} sorted` }, { t: "progress", value: s.i / n }, { t: "title", text: s.order[s.i].text }];
      out.push({ t: "buttons", layout: "row", items: d.buckets.map((b: { name: string }, k: number) => btn(`put:${k}`, b.name, "choice", s.wrong === k ? "wrong" : "")) });
      if (s.wrong !== null) out.push({ t: "bad", text: "Not quite. Try another group." });
      return out;
    }
    default: {
      const n = d.statements.length;
      if (s.finished) return [{ t: "big", text: `${s.score} / ${n}` }, { t: "text", text: said(s.score, n) }, row(btn("again", "Try again", "primary"))];
      const st = d.statements[s.i];
      const out: Block[] = [{ t: "muted", text: `${s.i + 1} of ${n}` }, { t: "progress", value: s.i / n }, { t: "title", text: st.text }];
      const st8 = (k: boolean): Btn["state"] => (s.picked === null ? "" : k === st.answer ? "right" : k === s.picked ? "wrong" : "off");
      out.push(row(btn("pick:true", "True", "choice", st8(true)), btn("pick:false", "False", "choice", st8(false))));
      if (s.picked !== null) {
        out.push(s.picked === st.answer ? { t: "good", text: "Right!" } : { t: "bad", text: `Not quite. It’s ${st.answer ? "true" : "false"}.` });
        if (st.explain) out.push({ t: "text", text: st.explain });
        out.push(row(btn("next", s.i + 1 >= n ? "See my score" : "Next", "primary")));
      }
      return out;
    }
  }
}
