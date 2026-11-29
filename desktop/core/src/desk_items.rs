//! Structured desk items (docs/desk-items.md): quizzes, flashcards, timers, timelines, slides,
//! adventures, comics, posters, cards, palettes and the five game templates, drawn natively.
//!
//! The item is content only (the server's `server/src/desk/items.ts` makes and checks it). The
//! rules are here, as one state machine per kind: [`Play::view`] says what's on screen as a list
//! of [`Block`]s and [`Play::act`] what a tap, key or the clock does. It is the same machine as
//! the web's `client/src/lib/deskItems.ts`, block for block and word for word; the shared fixture
//! (`fixtures/desk_items.json`) holds both to it. Nothing in an item ever runs: drawings go through
//! `desk_svg::clean`, Markdown through the safe parser.
//!
//! HTML items made before this ([`html_text`]) are never run either: the app shows a card and,
//! where there is some, the page's readable text.

use serde::{Deserialize, Serialize};

// ── The content (serde shapes of server/src/desk/items.ts) ─────────────────────────────────────

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Question {
    pub q: String,
    pub choices: Vec<String>,
    pub answer: usize,
    pub explain: String,
}
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Quiz {
    pub intro: String,
    pub questions: Vec<Question>,
}
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct FlashCard {
    pub front: String,
    pub back: String,
}
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Flashcards {
    pub cards: Vec<FlashCard>,
}
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Phase {
    pub label: String,
    pub minutes: u32,
    pub kind: String,
}
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Timer {
    pub phases: Vec<Phase>,
    pub rounds: u32,
    pub tip: String,
}
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Event {
    pub when: String,
    pub what: String,
    pub detail: String,
}
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Timeline {
    pub events: Vec<Event>,
}
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Slide {
    pub title: String,
    pub body: String,
    pub svg: String,
}
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Slides {
    pub slides: Vec<Slide>,
}
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Choice {
    pub label: String,
    pub to: String,
}
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Node {
    pub id: String,
    pub text: String,
    pub choices: Vec<Choice>,
}
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Adventure {
    pub start: String,
    pub nodes: Vec<Node>,
}
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Bubble {
    pub who: String,
    pub text: String,
}
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Panel {
    pub svg: String,
    pub caption: String,
    pub bubbles: Vec<Bubble>,
}
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Comic {
    pub panels: Vec<Panel>,
}
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Poster {
    pub headline: String,
    pub tagline: String,
    pub body: String,
    pub points: Vec<String>,
    pub svg: String,
}
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Card {
    pub front: String,
    pub svg: String,
    pub message: String,
    pub from: String,
}
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Swatch {
    pub name: String,
    pub hex: String,
    pub note: String,
}
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Palette {
    pub swatches: Vec<Swatch>,
}
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Pair {
    pub a: String,
    pub b: String,
}
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Word {
    pub word: String,
    pub hint: String,
}
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Bucket {
    pub name: String,
    pub items: Vec<String>,
}
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Statement {
    pub text: String,
    pub answer: bool,
    pub explain: String,
}
/// A game: rules fixed in code (`template`), content as data.
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Game {
    pub template: String,
    pub intro: String,
    pub pairs: Vec<Pair>,
    pub words: Vec<Word>,
    pub buckets: Vec<Bucket>,
    pub statements: Vec<Statement>,
    pub grid: Vec<String>,
}

/// One structured item, by its `type`.
#[derive(Deserialize, Clone, Debug)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Item {
    Quiz(Quiz),
    Flashcards(Flashcards),
    Timer(Timer),
    Timeline(Timeline),
    Slides(Slides),
    Adventure(Adventure),
    Comic(Comic),
    Poster(Poster),
    Card(Card),
    Palette(Palette),
    Game(Game),
}

/// The item's JSON, if it's one this app draws and has what its rules need (else it's shown as text).
pub fn parse(content: &str) -> Option<Item> {
    let it: Item = serde_json::from_str(content).ok()?;
    let ok = match &it {
        Item::Quiz(q) => !q.questions.is_empty() && q.questions.iter().all(|q| q.answer < q.choices.len()),
        Item::Flashcards(f) => !f.cards.is_empty(),
        Item::Timer(t) => !t.phases.is_empty() && t.rounds > 0,
        Item::Slides(s) => !s.slides.is_empty(),
        Item::Adventure(a) => !a.nodes.is_empty(),
        Item::Game(g) => match g.template.as_str() {
            "memory" => !g.pairs.is_empty(),
            "wordsearch" => !g.grid.is_empty() && g.grid.iter().all(|r| r.len() == g.grid[0].len() && r.is_ascii()),
            "wordguess" => !g.words.is_empty(),
            "sort" => !g.buckets.is_empty(),
            _ => !g.statements.is_empty(),
        },
        _ => true,
    };
    ok.then_some(it)
}

// ── What's on screen ─────────────────────────────────────────────────────────────────────────

/// A button: `id` is the action it sends; `state` is "", on, right, wrong, done or off (disabled).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Btn {
    pub id: String,
    pub label: String,
    pub state: &'static str,
    pub style: &'static str,
}

/// One block: `t` is title, big, text, muted, good, bad, mono, md, svg, progress, swatch, bubble,
/// event or buttons; the other fields are used as the web's `Block` uses them.
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
pub struct Block {
    pub t: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub svg: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hex: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sub: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub items: Option<Vec<Btn>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub layout: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cols: Option<usize>,
}

fn tx(t: &'static str, text: impl Into<String>) -> Block {
    Block { t, text: Some(text.into()), ..Default::default() }
}
fn progress(v: f64) -> Block {
    Block { t: "progress", value: Some(v), ..Default::default() }
}
fn svg(svg: &str, label: &str) -> Block {
    Block { t: "svg", svg: Some(svg.into()), label: Some(label.into()), ..Default::default() }
}
fn btns(layout: &'static str, items: Vec<Btn>) -> Block {
    Block { t: "buttons", items: Some(items), layout: Some(layout), ..Default::default() }
}
fn grid(cols: usize, items: Vec<Btn>) -> Block {
    Block { cols: Some(cols), ..btns("grid", items) }
}
fn btn(id: impl Into<String>, label: impl Into<String>, style: &'static str, state: &'static str) -> Btn {
    Btn { id: id.into(), label: label.into(), state, style }
}
fn ghost(id: &str, label: &str) -> Btn {
    btn(id, label, "ghost", "")
}
fn primary(id: &str, label: &str) -> Btn {
    btn(id, label, "primary", "")
}
fn said(score: usize, n: usize) -> &'static str {
    let r = score as f64 / n as f64;
    if r >= 0.8 {
        "Brilliant!"
    } else if r >= 0.5 {
        "Nice work!"
    } else {
        "Good practice. Try again?"
    }
}
fn mmss(ms: f64) -> String {
    let t = (ms.max(0.0) / 1000.0).ceil() as u64;
    format!("{:02}:{:02}", t / 60, t % 60)
}

pub const LIVES: usize = 6;
const ALPHABET: &str = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/// Random numbers in [0, 1) (the app passes a seeded generator; tests the fixture's).
pub type Rand<'a> = &'a mut dyn FnMut() -> f64;

pub fn shuffle<T: Clone>(xs: &[T], rand: Rand) -> Vec<T> {
    let mut a = xs.to_vec();
    for i in (1..a.len()).rev() {
        let j = (rand() * (i + 1) as f64).floor() as usize;
        a.swap(i, j);
    }
    a
}

/// A small xorshift generator for shuffles in the app (not for anything secret).
pub struct Rng(u64);
impl Rng {
    pub fn new(seed: u64) -> Self {
        Rng(seed | 1)
    }
    pub fn next_f64(&mut self) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) as f64 / (1u64 << 53) as f64
    }
}

// ── The state machines ───────────────────────────────────────────────────────────────────────

#[derive(Clone, Debug, PartialEq)]
enum St {
    Quiz { i: usize, picked: Option<usize>, score: usize, finished: bool },
    Cards { queue: Vec<usize>, flipped: bool, got: usize },
    Timer { phase: usize, round: u32, running: bool, ends_at: f64, left: f64, finished: bool },
    Slides { i: usize },
    Adventure { at: String, path: Vec<String> },
    Card { open: bool },
    Still,
    Memory { cards: Vec<(usize, u8)>, up: Vec<usize>, matched: Vec<usize>, moves: usize },
    Search { sel: Option<(usize, usize)>, found: Vec<String>, cells: Vec<(usize, usize)> },
    Guess { i: usize, guessed: Vec<char>, score: usize, finished: bool },
    Sort { order: Vec<(String, usize)>, i: usize, first_try: usize, missed: bool, wrong: Option<usize> },
    TrueFalse { i: usize, picked: Option<bool>, score: usize, finished: bool },
}

/// An item being looked at or played.
#[derive(Clone, Debug)]
pub struct Play {
    pub item: Item,
    st: St,
}

fn misses(w: &str, g: &[char]) -> usize {
    g.iter().filter(|l| !w.contains(**l)).count()
}
fn won(w: &str, g: &[char]) -> bool {
    w.chars().all(|l| l == ' ' || g.contains(&l))
}

/// The letters on a straight line between two cells (across, down or diagonal), or None.
pub fn line(grid: &[String], a: (usize, usize), b: (usize, usize)) -> Option<(String, Vec<(usize, usize)>)> {
    let (dr, dc) = ((b.0 as i64 - a.0 as i64).signum(), (b.1 as i64 - a.1 as i64).signum());
    let (ar, ac) = ((b.0 as i64 - a.0 as i64).abs(), (b.1 as i64 - a.1 as i64).abs());
    let n = ar.max(ac);
    if n == 0 || (dr != 0 && dc != 0 && ar != ac) {
        return None;
    }
    let cells: Vec<(usize, usize)> = (0..=n).map(|i| ((a.0 as i64 + dr * i) as usize, (a.1 as i64 + dc * i) as usize)).collect();
    let text = cells.iter().map(|&(r, c)| grid.get(r).and_then(|row| row.as_bytes().get(c)).map(|b| *b as char).unwrap_or(' ')).collect();
    Some((text, cells))
}

impl Play {
    pub fn start(item: Item, rand: Rand) -> Play {
        let st = match &item {
            Item::Quiz(_) => St::Quiz { i: 0, picked: None, score: 0, finished: false },
            Item::Flashcards(f) => St::Cards { queue: (0..f.cards.len()).collect(), flipped: false, got: 0 },
            Item::Timer(t) => St::Timer { phase: 0, round: 1, running: false, ends_at: 0.0, left: t.phases[0].minutes as f64 * 60_000.0, finished: false },
            Item::Slides(_) => St::Slides { i: 0 },
            Item::Adventure(a) => St::Adventure { at: a.start.clone(), path: vec![] },
            Item::Card(_) => St::Card { open: false },
            Item::Game(g) => match g.template.as_str() {
                "memory" => {
                    let all: Vec<(usize, u8)> = (0..g.pairs.len()).flat_map(|p| [(p, 0), (p, 1)]).collect();
                    St::Memory { cards: shuffle(&all, rand), up: vec![], matched: vec![], moves: 0 }
                }
                "wordsearch" => St::Search { sel: None, found: vec![], cells: vec![] },
                "wordguess" => St::Guess { i: 0, guessed: vec![], score: 0, finished: false },
                "sort" => {
                    let all: Vec<(String, usize)> = g.buckets.iter().enumerate().flat_map(|(bi, b)| b.items.iter().map(move |t| (t.clone(), bi))).collect();
                    St::Sort { order: shuffle(&all, rand), i: 0, first_try: 0, missed: false, wrong: None }
                }
                _ => St::TrueFalse { i: 0, picked: None, score: 0, finished: false },
            },
            _ => St::Still,
        };
        Play { item, st }
    }

    /// Whether the clock matters (a running timer): send "tick" and redraw every second or so.
    pub fn ticking(&self) -> bool {
        matches!(self.st, St::Timer { running: true, .. })
    }

    /// What a tap (or key, or "tick" from the clock) does. `now` is in ms.
    pub fn act(&mut self, a: &str, now: f64, rand: Rand) {
        let mut parts = a.split(':');
        let verb = parts.next().unwrap_or("");
        let arg = parts.next().unwrap_or("");
        let arg2 = parts.next().unwrap_or("");
        if verb == "again" {
            *self = Play::start(self.item.clone(), rand);
            return;
        }
        let item = &self.item;
        match (&mut self.st, item) {
            (St::Quiz { i, picked, score, finished }, Item::Quiz(q)) => {
                if verb == "pick" && picked.is_none() {
                    let k: usize = arg.parse().unwrap_or(usize::MAX);
                    *picked = Some(k);
                    if k == q.questions[*i].answer {
                        *score += 1;
                    }
                } else if verb == "next" && picked.is_some() {
                    if *i + 1 >= q.questions.len() {
                        *finished = true;
                    } else {
                        *i += 1;
                        *picked = None;
                    }
                }
            }
            (St::Cards { queue, flipped, got }, Item::Flashcards(_)) => {
                if queue.is_empty() {
                    return;
                }
                match verb {
                    "flip" => *flipped = !*flipped,
                    "got" => {
                        queue.remove(0);
                        *got += 1;
                        *flipped = false;
                    }
                    "later" => {
                        let c = queue.remove(0);
                        queue.push(c);
                        *flipped = false;
                    }
                    "shuffle" => {
                        *queue = shuffle(queue, rand);
                        *flipped = false;
                    }
                    _ => {}
                }
            }
            (St::Timer { .. }, Item::Timer(t)) => {
                let t = t.clone();
                self.timer(&t, verb, now);
            }
            (St::Slides { i }, Item::Slides(s)) => match verb {
                "next" | "right" => *i = (*i + 1).min(s.slides.len() - 1),
                "prev" | "left" => *i = i.saturating_sub(1),
                _ => {}
            },
            (St::Adventure { at, path }, Item::Adventure(a)) => {
                if verb == "go" && a.nodes.iter().any(|n| n.id == arg) {
                    path.push(std::mem::replace(at, arg.to_string()));
                } else if verb == "back"
                    && let Some(p) = path.pop()
                {
                    *at = p;
                }
            }
            (St::Card { open }, Item::Card(_)) => match verb {
                "open" => *open = true,
                "close" => *open = false,
                _ => {}
            },
            (St::Memory { cards, up, matched, moves }, Item::Game(_)) => {
                if verb != "flip" {
                    return;
                }
                let Ok(k) = arg.parse::<usize>() else { return };
                let Some(&(p, _)) = cards.get(k) else { return };
                if matched.contains(&p) || up.contains(&k) {
                    return;
                }
                if up.len() >= 2 {
                    up.clear();
                }
                up.push(k);
                if up.len() < 2 {
                    return;
                }
                *moves += 1;
                if cards[up[0]].0 == cards[up[1]].0 {
                    matched.push(p);
                    up.clear();
                }
            }
            (St::Search { sel, found, cells }, Item::Game(g)) => {
                if verb != "cell" {
                    return;
                }
                let (Ok(r), Ok(c)) = (arg.parse::<usize>(), arg2.parse::<usize>()) else { return };
                let Some(s0) = *sel else {
                    *sel = Some((r, c));
                    return;
                };
                let hit = line(&g.grid, s0, (r, c)).and_then(|(text, cs)| {
                    let rev: String = text.chars().rev().collect();
                    g.words.iter().find(|w| !found.contains(&w.word) && (w.word == text || w.word == rev)).map(|w| (w.word.clone(), cs))
                });
                match hit {
                    Some((w, cs)) => {
                        found.push(w);
                        cells.extend(cs);
                        *sel = None;
                    }
                    None => *sel = if s0 == (r, c) { None } else { Some((r, c)) },
                }
            }
            (St::Guess { i, guessed, score, finished }, Item::Game(g)) => {
                let w = g.words[*i].word.clone();
                let over = won(&w, guessed) || misses(&w, guessed) >= LIVES;
                if verb == "letter" && !*finished && !over {
                    if let Some(l) = arg.chars().next()
                        && !guessed.contains(&l)
                    {
                        guessed.push(l);
                    }
                } else if verb == "next" && over {
                    if won(&w, guessed) {
                        *score += 1;
                    }
                    if *i + 1 >= g.words.len() {
                        *finished = true;
                    } else {
                        *i += 1;
                        guessed.clear();
                    }
                }
            }
            (St::Sort { order, i, first_try, missed, wrong }, Item::Game(_)) => {
                if verb != "put" || *i >= order.len() {
                    return;
                }
                let b: usize = arg.parse().unwrap_or(usize::MAX);
                if b != order[*i].1 {
                    *missed = true;
                    *wrong = Some(b);
                } else {
                    *i += 1;
                    if !*missed {
                        *first_try += 1;
                    }
                    *missed = false;
                    *wrong = None;
                }
            }
            (St::TrueFalse { i, picked, score, finished }, Item::Game(g)) => {
                if verb == "pick" && picked.is_none() {
                    let k = arg == "true";
                    *picked = Some(k);
                    if k == g.statements[*i].answer {
                        *score += 1;
                    }
                } else if verb == "next" && picked.is_some() {
                    if *i + 1 >= g.statements.len() {
                        *finished = true;
                    } else {
                        *i += 1;
                        *picked = None;
                    }
                }
            }
            _ => {}
        }
    }

    fn timer(&mut self, t: &Timer, verb: &str, now: f64) {
        let ms = |p: usize| t.phases[p].minutes as f64 * 60_000.0;
        let St::Timer { phase, round, running, ends_at, left, finished } = &mut self.st else { return };
        if *finished && verb != "reset" {
            return;
        }
        let advance = |phase: &mut usize, round: &mut u32, running: &mut bool, ends_at: &mut f64, left: &mut f64, finished: &mut bool| {
            let (mut p, mut r) = (*phase + 1, *round);
            if p >= t.phases.len() {
                p = 0;
                r += 1;
            }
            if r > t.rounds {
                *running = false;
                *finished = true;
                *left = 0.0;
                return;
            }
            *phase = p;
            *round = r;
            *left = ms(p);
            *ends_at = if *running { now + ms(p) } else { 0.0 };
        };
        match verb {
            "start" if !*running => {
                *running = true;
                *ends_at = now + *left;
            }
            "pause" if *running => {
                *running = false;
                *left = (*ends_at - now).max(0.0);
            }
            "skip" => advance(phase, round, running, ends_at, left, finished),
            "reset" => {
                self.st = St::Timer { phase: 0, round: 1, running: false, ends_at: 0.0, left: ms(0), finished: false };
            }
            "tick" if *running && now >= *ends_at => advance(phase, round, running, ends_at, left, finished),
            _ => {}
        }
    }

    pub fn view(&self, now: f64) -> Vec<Block> {
        match (&self.st, &self.item) {
            (St::Quiz { i, picked, score, finished }, Item::Quiz(d)) => {
                let n = d.questions.len();
                if *finished {
                    return vec![tx("big", format!("{score} / {n}")), tx("text", said(*score, n)), btns("row", vec![primary("again", "Try again")])];
                }
                let q = &d.questions[*i];
                let mut out = vec![];
                if *i == 0 && picked.is_none() && !d.intro.is_empty() {
                    out.push(tx("muted", &d.intro));
                }
                out.push(tx("muted", format!("Question {} of {n}", i + 1)));
                out.push(progress(*i as f64 / n as f64));
                out.push(tx("title", &q.q));
                let state = |k: usize| match picked {
                    None => "",
                    Some(_) if k == q.answer => "right",
                    Some(p) if *p == k => "wrong",
                    Some(_) => "off",
                };
                out.push(btns("column", q.choices.iter().enumerate().map(|(k, c)| btn(format!("pick:{k}"), c, "choice", state(k))).collect()));
                if let Some(p) = picked {
                    out.push(if *p == q.answer { tx("good", "Right!") } else { tx("bad", format!("Not quite. It’s “{}”.", q.choices[q.answer])) });
                    if !q.explain.is_empty() {
                        out.push(tx("text", &q.explain));
                    }
                    out.push(btns("row", vec![primary("next", if i + 1 >= n { "See my score" } else { "Next" })]));
                }
                out
            }
            (St::Cards { queue, flipped, got }, Item::Flashcards(d)) => {
                let n = d.cards.len();
                let Some(&k) = queue.first() else {
                    return vec![tx("big", "All done!"), tx("text", format!("You went through all {n} card{}.", if n == 1 { "" } else { "s" })), btns("row", vec![primary("again", "Start again")])];
                };
                let c = &d.cards[k];
                vec![
                    tx("muted", format!("{} to go · {got} got it", queue.len())),
                    progress(*got as f64 / n as f64),
                    btns("column", vec![btn("flip", if *flipped { &c.back } else { &c.front }, "card", if *flipped { "on" } else { "" })]),
                    tx("muted", if *flipped { "Tap the card to see the front" } else { "Tap the card to flip it" }),
                    btns("row", vec![ghost("later", "Again later"), primary("got", "Got it"), ghost("shuffle", "Shuffle")]),
                ]
            }
            (St::Timer { phase, round, running, ends_at, left, finished }, Item::Timer(d)) => {
                if *finished {
                    return vec![tx("big", "All done!"), tx("text", "Every round finished. Well done!"), btns("row", vec![primary("reset", "Start over")])];
                }
                let p = &d.phases[*phase];
                let left = if *running { ends_at - now } else { *left };
                let mut out = vec![
                    tx("muted", format!("Round {round} of {}", d.rounds)),
                    tx("title", &p.label),
                    tx("big", mmss(left)),
                    progress(1.0 - left.max(0.0) / (p.minutes as f64 * 60_000.0)),
                    btns("row", vec![if *running { primary("pause", "Pause") } else { primary("start", "Start") }, ghost("skip", "Skip"), ghost("reset", "Reset")]),
                ];
                if !d.tip.is_empty() {
                    out.push(tx("muted", &d.tip));
                }
                out
            }
            (_, Item::Timeline(d)) => d.events.iter().map(|e| Block { t: "event", text: Some(e.when.clone()), sub: Some(e.what.clone()), body: Some(e.detail.clone()), ..Default::default() }).collect(),
            (St::Slides { i }, Item::Slides(d)) => {
                let sl = &d.slides[*i];
                let mut out = vec![tx("muted", format!("{} / {}", i + 1, d.slides.len())), tx("title", &sl.title)];
                if !sl.svg.is_empty() {
                    out.push(svg(&sl.svg, &sl.title));
                }
                if !sl.body.is_empty() {
                    out.push(tx("md", &sl.body));
                }
                out.push(btns("row", vec![btn("prev", "Previous", "ghost", if *i == 0 { "off" } else { "" }), btn("next", "Next", "primary", if i + 1 >= d.slides.len() { "off" } else { "" })]));
                out
            }
            (St::Adventure { at, path }, Item::Adventure(d)) => {
                let n = d.nodes.iter().find(|n| &n.id == at).unwrap_or(&d.nodes[0]);
                let mut out = vec![tx("md", &n.text)];
                if n.choices.is_empty() {
                    out.push(tx("muted", "The end."));
                    out.push(btns("row", vec![primary("again", "Start again")]));
                } else {
                    out.push(btns("column", n.choices.iter().map(|c| btn(format!("go:{}", c.to), &c.label, "choice", "")).collect()));
                }
                if !path.is_empty() {
                    out.push(btns("row", vec![ghost("back", "Go back")]));
                }
                out
            }
            (_, Item::Comic(d)) => {
                let mut out = vec![];
                for (i, p) in d.panels.iter().enumerate() {
                    if !p.svg.is_empty() {
                        out.push(svg(&p.svg, &format!("Panel {}", i + 1)));
                    }
                    if !p.caption.is_empty() {
                        out.push(tx("muted", &p.caption));
                    }
                    out.extend(p.bubbles.iter().map(|b| Block { t: "bubble", text: Some(b.text.clone()), sub: Some(b.who.clone()), ..Default::default() }));
                }
                out
            }
            (_, Item::Poster(d)) => {
                let mut out = vec![];
                if !d.svg.is_empty() {
                    out.push(svg(&d.svg, &d.headline));
                }
                out.push(tx("big", &d.headline));
                if !d.tagline.is_empty() {
                    out.push(tx("muted", &d.tagline));
                }
                if !d.body.is_empty() {
                    out.push(tx("md", &d.body));
                }
                out.extend(d.points.iter().map(|p| tx("text", format!("• {p}"))));
                out
            }
            (St::Card { open }, Item::Card(d)) => {
                if *open {
                    let mut out = vec![tx("md", &d.message)];
                    if !d.from.is_empty() {
                        out.push(tx("muted", format!("From {}", d.from)));
                    }
                    out.push(btns("row", vec![ghost("close", "Close the card")]));
                    out
                } else {
                    let mut out = vec![];
                    if !d.svg.is_empty() {
                        out.push(svg(&d.svg, &d.front));
                    }
                    out.push(tx("big", &d.front));
                    out.push(btns("row", vec![primary("open", "Open the card")]));
                    out
                }
            }
            (_, Item::Palette(d)) => d.swatches.iter().map(|w| Block { t: "swatch", hex: Some(w.hex.clone()), text: Some(format!("{} · {}", w.name, w.hex)), sub: Some(w.note.clone()), ..Default::default() }).collect(),
            (st, Item::Game(g)) => {
                let mut out = vec![];
                if !g.intro.is_empty() {
                    out.push(tx("muted", &g.intro));
                }
                out.extend(game_view(st, g));
                out
            }
            _ => vec![],
        }
    }
}

fn game_view(st: &St, d: &Game) -> Vec<Block> {
    match st {
        St::Memory { cards, up, matched, moves } => {
            let n = d.pairs.len();
            let mut out = vec![tx("muted", format!("Moves: {moves} · pairs found: {} of {n}", matched.len()))];
            out.push(grid(
                4,
                cards
                    .iter()
                    .enumerate()
                    .map(|(k, &(p, side))| {
                        let shown = matched.contains(&p) || up.contains(&k);
                        let label = if !shown { "?".to_string() } else if side == 1 { d.pairs[p].b.clone() } else { d.pairs[p].a.clone() };
                        btn(format!("flip:{k}"), label, "tile", if matched.contains(&p) { "done" } else if up.contains(&k) { "on" } else { "" })
                    })
                    .collect(),
            ));
            if matched.len() == n {
                out.push(tx("good", format!("All pairs found in {moves} moves!")));
                out.push(btns("row", vec![primary("again", "Play again")]));
            }
            out
        }
        St::Search { sel, found, cells } => {
            let n = d.words.len();
            let mut out = vec![tx("muted", format!("Found {} of {n}", found.len()))];
            let cols = d.grid.len();
            out.push(grid(
                cols,
                d.grid
                    .iter()
                    .enumerate()
                    .flat_map(|(ri, r)| r.chars().enumerate().map(move |(ci, ch)| (ri, ci, ch)))
                    .map(|(ri, ci, ch)| btn(format!("cell:{ri}:{ci}"), ch.to_string(), "tile", if cells.contains(&(ri, ci)) { "done" } else if *sel == Some((ri, ci)) { "on" } else { "" }))
                    .collect(),
            ));
            out.push(tx("muted", "Tap the first letter of a word, then its last letter."));
            out.extend(d.words.iter().map(|w| tx("text", format!("{} {}{}", if found.contains(&w.word) { "✓" } else { "○" }, w.word, if w.hint.is_empty() { String::new() } else { format!(" · {}", w.hint) }))));
            if found.len() == n {
                out.push(tx("good", "You found them all!"));
                out.push(btns("row", vec![primary("again", "Play again")]));
            }
            out
        }
        St::Guess { i, guessed, score, finished } => {
            let n = d.words.len();
            if *finished {
                return vec![tx("big", format!("{score} / {n}")), tx("text", said(*score, n)), btns("row", vec![primary("again", "Play again")])];
            }
            let w = &d.words[*i];
            let word = w.word.as_str();
            let over = won(word, guessed) || misses(word, guessed) >= LIVES;
            let mut out = vec![tx("muted", format!("Word {} of {n}{}", i + 1, if w.hint.is_empty() { String::new() } else { format!(" · {}", w.hint) }))];
            let shown: Vec<String> = word.chars().map(|l| if l == ' ' { " ".into() } else if guessed.contains(&l) || over { l.to_string() } else { "_".into() }).collect();
            out.push(tx("mono", shown.join(" ")));
            out.push(tx("muted", format!("Tries left: {}", LIVES.saturating_sub(misses(word, guessed)))));
            if !over {
                out.push(grid(
                    9,
                    ALPHABET
                        .chars()
                        .map(|l| btn(format!("letter:{l}"), l.to_string(), "tile", if !guessed.contains(&l) { "" } else if word.contains(l) { "right" } else { "wrong" }))
                        .collect(),
                ));
            } else {
                out.push(if won(word, guessed) { tx("good", "You got it!") } else { tx("bad", format!("It was “{word}”.")) });
                out.push(btns("row", vec![primary("next", if i + 1 >= n { "See my score" } else { "Next word" })]));
            }
            out
        }
        St::Sort { order, i, first_try, wrong, .. } => {
            let n = order.len();
            if *i >= n {
                return vec![tx("good", "All sorted!"), tx("text", format!("{first_try} of {n} right first time.")), btns("row", vec![primary("again", "Play again")])];
            }
            let mut out = vec![tx("muted", format!("{i} of {n} sorted")), progress(*i as f64 / n as f64), tx("title", &order[*i].0)];
            out.push(btns("row", d.buckets.iter().enumerate().map(|(k, b)| btn(format!("put:{k}"), &b.name, "choice", if *wrong == Some(k) { "wrong" } else { "" })).collect()));
            if wrong.is_some() {
                out.push(tx("bad", "Not quite. Try another group."));
            }
            out
        }
        St::TrueFalse { i, picked, score, finished } => {
            let n = d.statements.len();
            if *finished {
                return vec![tx("big", format!("{score} / {n}")), tx("text", said(*score, n)), btns("row", vec![primary("again", "Try again")])];
            }
            let s = &d.statements[*i];
            let mut out = vec![tx("muted", format!("{} of {n}", i + 1)), progress(*i as f64 / n as f64), tx("title", &s.text)];
            let state = |k: bool| match picked {
                None => "",
                Some(_) if k == s.answer => "right",
                Some(p) if *p == k => "wrong",
                Some(_) => "off",
            };
            out.push(btns("row", vec![btn("pick:true", "True", "choice", state(true)), btn("pick:false", "False", "choice", state(false))]));
            if let Some(p) = picked {
                out.push(if *p == s.answer { tx("good", "Right!") } else { tx("bad", format!("Not quite. It’s {}.", if s.answer { "true" } else { "false" })) });
                if !s.explain.is_empty() {
                    out.push(tx("text", &s.explain));
                }
                out.push(btns("row", vec![primary("next", if i + 1 >= n { "See my score" } else { "Next" })]));
            }
            out
        }
        _ => vec![],
    }
}

// ── HTML items from before ───────────────────────────────────────────────────────────────────

/**
 * The readable text of an HTML item made before items were structured: what's between the tags,
 * with scripts, styles and comments dropped (never run, never shown), block elements as line
 * breaks and the common entities decoded. At most `max` characters.
 */
pub fn html_text(html: &str, max: usize) -> String {
    let lower = html.to_ascii_lowercase();
    let mut out = String::new();
    let mut i = 0;
    let b = html.as_bytes();
    while i < b.len() {
        if b[i] == b'<' {
            if lower[i..].starts_with("<!--") {
                i = lower[i..].find("-->").map(|e| i + e + 3).unwrap_or(b.len());
                continue;
            }
            let end = lower[i..].find('>').map(|e| i + e + 1).unwrap_or(b.len());
            let tag: String = lower[i + 1..end.saturating_sub(1).max(i + 1)].trim_start_matches('/').chars().take_while(|c| c.is_ascii_alphanumeric()).collect();
            if matches!(tag.as_str(), "script" | "style" | "template" | "svg" | "noscript" | "title") && !lower[i + 1..].starts_with('/') {
                let close = format!("</{tag}");
                i = lower[end..].find(&close).map(|e| end + e).and_then(|s| lower[s..].find('>').map(|e| s + e + 1)).unwrap_or(b.len());
                continue;
            }
            if matches!(tag.as_str(), "p" | "div" | "br" | "li" | "tr" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "section" | "article" | "header" | "footer" | "button" | "dt" | "dd" | "blockquote" | "figcaption" | "main" | "ul" | "ol" | "table") {
                out.push('\n');
            } else {
                out.push(' ');
            }
            i = end;
        } else {
            let next = html[i..].find('<').map(|e| i + e).unwrap_or(b.len());
            out.push_str(&decode(&html[i..next]));
            i = next;
        }
    }
    let lines: Vec<String> = out.lines().map(|l| l.split_whitespace().collect::<Vec<_>>().join(" ")).filter(|l| !l.is_empty()).collect();
    let text = lines.join("\n");
    if text.chars().count() > max {
        let cut: String = text.chars().take(max).collect();
        format!("{}…", cut.trim_end())
    } else {
        text
    }
}

fn decode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        let Some(semi) = rest[..rest.len().min(12)].find(';') else {
            out.push('&');
            rest = &rest[1..];
            continue;
        };
        let ent = &rest[1..semi];
        let ch = match ent {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" | "#39" => Some('\''),
            "nbsp" => Some(' '),
            "rsquo" => Some('’'),
            "lsquo" => Some('‘'),
            "ldquo" => Some('“'),
            "rdquo" => Some('”'),
            "hellip" => Some('…'),
            "mdash" => Some('—'),
            "ndash" => Some('–'),
            e if e.starts_with("#x") => u32::from_str_radix(&e[2..], 16).ok().and_then(char::from_u32),
            e if e.starts_with('#') => e[1..].parse().ok().and_then(char::from_u32),
            _ => None,
        };
        match ch {
            Some(c) => {
                out.push(c);
                rest = &rest[semi + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// A drawing inside an item, with the SVG namespace added when Pip left it out (the web adds it
/// too), so it's read as SVG. desk_svg::clean still checks everything in it.
pub fn with_svg_ns(svg: &str) -> String {
    let head_end = svg.find('>').unwrap_or(svg.len());
    if svg[..head_end].contains("xmlns=") {
        return svg.to_string();
    }
    match svg.find("<svg") {
        Some(i) => format!("{}<svg xmlns=\"http://www.w3.org/2000/svg\"{}", &svg[..i], &svg[i + 4..]),
        None => svg.to_string(),
    }
}

/// Kinds that are structured now: an HTML one of these can be remade for this app.
pub const STRUCTURED: &[&str] = &["quiz", "flashcards", "timer", "timeline", "slides", "adventure", "comic", "poster", "card", "palette", "game"];

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn lcg() -> impl FnMut() -> f64 {
        let mut x: u64 = 1;
        move || {
            x = (x * 16807) % 2147483647;
            x as f64 / 2147483647.0
        }
    }
    /// Numbers as f64 to 9 places, so 0 (from the web's JSON) equals 0.0 and parsing doesn't matter.
    fn norm(v: Value) -> Value {
        match v {
            Value::Number(n) => serde_json::json!((n.as_f64().unwrap() * 1e9).round() / 1e9),
            Value::Array(a) => Value::Array(a.into_iter().map(norm).collect()),
            Value::Object(o) => Value::Object(o.into_iter().map(|(k, v)| (k, norm(v))).collect()),
            v => v,
        }
    }

    #[test]
    fn every_script_in_the_shared_fixture_gives_the_web_s_blocks() {
        let fx: Value = serde_json::from_str(include_str!("../fixtures/desk_items.json")).unwrap();
        let scripts = fx["scripts"].as_array().unwrap();
        assert!(scripts.len() > 30);
        for (i, sc) in scripts.iter().enumerate() {
            let name = sc["item"].as_str().unwrap();
            let item = parse(&fx["items"][name].to_string()).unwrap_or_else(|| panic!("{name} didn't parse"));
            let mut rand = lcg();
            let mut p = Play::start(item, &mut rand);
            let actions = sc["actions"].as_array().unwrap();
            for (k, a) in actions.iter().enumerate() {
                p.act(a.as_str().unwrap(), 1_000_000.0 + 1000.0 * k as f64, &mut rand);
            }
            let got = norm(serde_json::to_value(p.view(1_000_000.0 + 1000.0 * actions.len() as f64)).unwrap());
            assert_eq!(got, norm(fx["expect"][i].clone()), "script {i}: {name} after {actions:?}");
        }
    }

    #[test]
    fn only_items_whose_rules_can_work_are_drawn() {
        assert!(parse(r#"{"type":"quiz","v":1,"questions":[{"q":"Q","choices":["a","b"],"answer":1}]}"#).is_some());
        assert!(parse(r#"{"type":"quiz","v":1,"questions":[{"q":"Q","choices":["a"],"answer":3}]}"#).is_none());
        assert!(parse(r#"{"type":"quiz","v":1,"questions":[]}"#).is_none());
        assert!(parse(r#"{"type":"html"}"#).is_none());
        assert!(parse("<html>").is_none());
        assert!(parse(r#"{"type":"game","template":"wordsearch","grid":["AB","C"]}"#).is_none());
    }

    #[test]
    fn a_timer_counts_down_and_moves_through_its_rounds() {
        let item = parse(r#"{"type":"timer","phases":[{"label":"Focus","minutes":1,"kind":"focus"},{"label":"Break","minutes":1,"kind":"break"}],"rounds":1}"#).unwrap();
        let mut r = Rng::new(7);
        let mut rand = || r.next_f64();
        let mut p = Play::start(item, &mut rand);
        assert!(!p.ticking());
        p.act("start", 0.0, &mut rand);
        assert!(p.ticking());
        assert_eq!(p.view(30_500.0)[2].text.as_deref(), Some("00:30"));
        p.act("tick", 60_000.0, &mut rand);
        assert_eq!(p.view(60_000.0)[1].text.as_deref(), Some("Break"));
        p.act("tick", 120_000.0, &mut rand);
        assert_eq!(p.view(120_000.0)[0].text.as_deref(), Some("All done!"));
        assert!(!p.ticking());
    }

    #[test]
    fn word_search_lines_go_any_straight_way() {
        let g: Vec<String> = ["MARS", "UQQQ", "NQQQ", "QQQQ"].iter().map(|s| s.to_string()).collect();
        assert_eq!(line(&g, (0, 0), (0, 3)).unwrap().0, "MARS");
        assert_eq!(line(&g, (2, 0), (0, 0)).unwrap().0, "NUM");
        assert!(line(&g, (0, 0), (2, 1)).is_none());
        assert!(line(&g, (1, 1), (1, 1)).is_none());
    }

    #[test]
    fn drawings_get_their_namespace_and_are_still_checked() {
        let s = with_svg_ns(r#"<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>"#);
        assert!(s.starts_with(r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox"#));
        assert!(crate::desk_svg::clean(&s).is_some());
        let had = r#"<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>"#;
        assert_eq!(with_svg_ns(had), had);
        let bad = crate::desk_svg::clean(&with_svg_ns("<svg><script>x()</script><rect/></svg>")).unwrap_or_default();
        assert!(!bad.contains("script"));
    }

    #[test]
    fn the_app_generator_stays_in_range() {
        let mut r = Rng::new(0);
        assert!((0..1000).map(|_| r.next_f64()).all(|x| (0.0..1.0).contains(&x)));
    }

    #[test]
    fn html_from_before_becomes_readable_text_with_no_script() {
        let page = r#"<!doctype html><html><head><style>body{color:red}</style><title>Quiz</title></head>
            <body><h1>Victorians &amp; you</h1><p>Who was&nbsp;queen?</p><!-- hidden --><button onclick="go()">Victoria</button>
            <script>const secret = "<p>not shown</p>"; if (a < b) {}</script><svg><text>drawn</text></svg><p>It&#8217;s &#x263A;</p></body></html>"#;
        let t = html_text(page, 500);
        assert_eq!(t, "Victorians & you\nWho was queen?\nVictoria\nIt’s ☺");
        assert!(!t.contains("secret") && !t.contains("color") && !t.contains("hidden") && !t.contains("drawn"));
        assert_eq!(html_text("<p>abcdefgh</p>", 4), "abcd…");
        assert_eq!(html_text("Tom &amp Jerry & co", 50), "Tom &amp Jerry & co");
    }
}
