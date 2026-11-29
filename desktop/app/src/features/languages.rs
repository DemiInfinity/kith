//! Languages (client/src/screens/Languages.tsx and lib/kana.ts): a card per language with today's
//! ten minutes, the parent-approval states (waiting, declined and tidied away, switched off),
//! flashcards with the Mac's own voice and a reading toggle, the kana trainer, settings for each
//! language, asking for a new one, and practice side chats (opened in the chat feature).
//! Screen: ui/screens/languages.slint. Routes: kith-core api::languages. Kana: kith-core kana.
//!
//! Flashcards and kana use no AI. A week count instead of a streak, so missing a day never feels
//! like failing.

use crate::runtime::Ctx;
use crate::{AppWindow, KanaCell, KanaChartRow, LangRow, LangSummaryRow, LanguagesStore};
use kith_core::api::languages::{self as api, Ask, LangCard, LangInfo, View};
use kith_core::http::ApiError;
use kith_core::kana;
use slint::{ComponentHandle, ModelRc, SharedString, VecModel};
use std::cell::RefCell;
use std::collections::HashSet;

const LEVELS: &[&str] = &["A1", "A2", "B1"];
const TIERS: &[&str] = &["Foundation", "Higher"];
const IMMERSION: &[&str] = &["light", "half", "full"];

#[derive(Default)]
struct Trainer {
    script: String,
    row: usize,
    step: String,
    i: usize,
    picked: String,
    revealed: bool,
    clears: i32,
    learned: HashSet<String>,
}

#[derive(Default)]
struct State {
    view: Option<View>,
    /// The language on the cards or settings screen.
    lang: String,
    due: Option<Vec<LangCard>>,
    /// Cards graded this session (for the little comments).
    reviewed: i64,
    flipped: bool,
    reverse: bool,
    romaji: bool,
    kana: Trainer,
}

thread_local! {
    static S: RefCell<State> = RefCell::new(State::default());
}

fn with<R>(f: impl FnOnce(&mut State) -> R) -> R {
    S.with(|s| f(&mut s.borrow_mut()))
}

fn model<T: Clone + 'static>(v: Vec<T>) -> ModelRc<T> {
    ModelRc::new(VecModel::from(v))
}

fn words(ui: &AppWindow, e: &ApiError) -> String {
    if let Some(t) = &e.told {
        crate::features::help::open_told(ui, t);
        return String::new();
    }
    e.message.clone()
}

fn plural(n: i64, one: &str, many: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { many })
}

fn hello(lang: &str) -> &'static str {
    match lang {
        "es" => "¡Hola!",
        "ja" => "こんにちは",
        _ => "",
    }
}

/// The device voice for this language (Spanish follows Spain or Latin America).
fn voice_of(l: &LangInfo) -> String {
    let v = kana::voice_for(&l.lang, &l.profile.variety);
    if v.is_empty() { l.voice.clone() } else { v.to_string() }
}

// ── Speaking with the Mac's own voices ──────────────────────────────────────────────────────

/// The `say` voice for a locale like "es-ES" (or any voice in that language), if the Mac has one.
pub fn voice_name(list: &str, locale: &str) -> Option<String> {
    let want = locale.replace('-', "_");
    let base = want.split('_').next().unwrap_or("").to_string();
    let voices: Vec<(String, String)> = list
        .lines()
        .filter_map(|l| {
            let head = l.split('#').next()?.trim_end();
            let (name, loc) = head.rsplit_once(char::is_whitespace)?;
            Some((name.trim().to_string(), loc.trim().to_string()))
        })
        .collect();
    voices.iter().find(|(_, l)| *l == want).or_else(|| voices.iter().find(|(_, l)| l.starts_with(&format!("{base}_")))).map(|(n, _)| n.clone())
}

/// Says `text` in `locale` on a worker thread. Calls `none` back on the UI thread if there's no voice.
fn say(ctx: &Ctx, text: &str, locale: &str, none: impl FnOnce(&AppWindow) + Send + 'static) {
    let (text, locale) = (text.to_string(), locale.to_string());
    if locale.is_empty() {
        ctx.on_ui(move |ui, _| none(ui));
        return;
    }
    ctx.background(
        move || {
            let list = std::process::Command::new("/usr/bin/say").args(["-v", "?"]).output().ok().map(|o| String::from_utf8_lossy(&o.stdout).to_string())?;
            let voice = voice_name(&list, &locale)?;
            std::process::Command::new("/usr/bin/say").args(["-v", &voice, "-r", "160", "--", &text]).spawn().ok().map(|_| ())
        },
        move |ui, _ctx, ok| {
            if ok.is_none() {
                none(ui);
            }
        },
    );
}

// ── Home ─────────────────────────────────────────────────────────────────────────────────────

fn render_home(ui: &AppWindow) {
    let st = ui.global::<LanguagesStore>();
    let pip = st.get_pip_name().to_string();
    with(|s| {
        let Some(v) = &s.view else { return };
        let hira = kana::rows("hiragana");
        let learned: HashSet<String> = v.learned_kana().into_iter().collect();
        let next_row = hira.iter().find(|r| r.kana.iter().any(|k| !learned.contains(k)));
        let active: Vec<&LangInfo> = v.languages.iter().filter(|l| l.profile.status == "active").collect();
        let enabled: Vec<&&LangInfo> = active.iter().filter(|l| l.profile.enabled).collect();
        st.set_all_off(!active.is_empty() && enabled.is_empty());
        let days = enabled.iter().map(|l| l.week.days).max().unwrap_or(0).max(0);
        st.set_week(
            format!("{} No streaks to lose.", if days > 0 { format!("This week: {} of practice.", plural(days, "day", "days")) } else { "Nothing yet this week, and that’s fine.".into() })
                .into(),
        );
        let rows = v
            .languages
            .iter()
            .map(|l| {
                let kind = match l.profile.status.as_str() {
                    "pending" => "pending",
                    "declined" => "declined",
                    _ if !l.profile.enabled => "off",
                    _ => "active",
                };
                let sub = match kind {
                    "pending" => "Waiting for your grown-up to say yes. It’ll be ready here as soon as they do.".to_string(),
                    "declined" => "Not this time. You could chat with your grown-up about it.".to_string(),
                    "off" => "Switched off. Tap to turn it on.".to_string(),
                    _ => {
                        let goal = if l.profile.goal == "school" {
                            if l.lang == "ja" { "JLPT N5 path".to_string() } else { format!("School · {}", l.profile.tier) }
                        } else {
                            "For fun".to_string()
                        };
                        let kana = match (&next_row, l.lang == "ja") {
                            (Some(r), true) => format!(" · Hiragana: {} row", r.name),
                            _ => String::new(),
                        };
                        goal + &kana
                    }
                };
                let minutes = ((l.cards.due as f64 * 0.3).round() as i64).max(1);
                let cards_title = if l.cards.total == 0 {
                    "Make your first flashcards".to_string()
                } else if l.cards.due > 0 {
                    format!("{} · {minutes} min", plural(l.cards.due, "card", "cards") + " due")
                } else {
                    "Flashcards: nothing due".to_string()
                };
                let cards_sub = if l.cards.total == 0 { "Pick a topic, or save words from your chats".to_string() } else { format!("{} words you know · {} cards", l.cards.known, l.cards.total) };
                let (kana_show, kana_glyph, kana_title, kana_sub, kana_script) = if l.lang != "ja" {
                    (false, String::new(), String::new(), String::new(), "hiragana")
                } else if let Some(r) = &next_row {
                    let n = learned.iter().filter(|k| kana::is_hiragana_str(k)).count();
                    (true, r.kana[0].clone(), format!("Learn {}", r.kana.join(" ")), if learned.is_empty() { "Your first hiragana".into() } else { format!("{n} of 46 hiragana") }, "hiragana")
                } else {
                    (true, "カ".into(), "Katakana".into(), "All hiragana learned. Amazing!".into(), "katakana")
                };
                // The pairing in "Español (Spanish)" only when they differ.
                let show_name = kind != "active" || l.native != l.name;
                LangRow {
                    lang: l.lang.as_str().into(),
                    kind: kind.into(),
                    badge: l.badge.as_str().into(),
                    native: l.native.as_str().into(),
                    name: l.name.as_str().into(),
                    show_name: show_name && kind != "off",
                    sub: sub.into(),
                    level: l.profile.level.as_str().into(),
                    starter: l.cards.total == 0 && l.starters,
                    starter_sub: format!("{} and friends", hello(&l.lang)).trim().to_string().into(),
                    cards_title: cards_title.into(),
                    cards_sub: cards_sub.into(),
                    kana_show,
                    kana_glyph: kana_glyph.into(),
                    kana_title: kana_title.into(),
                    kana_sub: kana_sub.into(),
                    kana_script: kana_script.into(),
                    chat_title: format!("Chat with {pip}: {}", l.topic).into(),
                    chat_sub: format!("A side chat in {}, at your level. Tap hints when you need them.", l.name).into(),
                }
            })
            .collect();
        st.set_langs(model(rows));
        st.set_summary(model(
            v.summary
                .iter()
                .map(|s| {
                    let native = v.info(&s.lang).map(|l| l.native.clone()).unwrap_or_else(|| s.name.clone());
                    let hira = s.hiragana.map(|h| format!(" · {h} of 46 hiragana")).unwrap_or_default();
                    let topics = if s.week.topics.is_empty() { String::new() } else { format!(" · {}", s.week.topics.join(", ")) };
                    LangSummaryRow { title: format!("{native} · {} · {} words learned{hira}", s.level, s.words).into(), sub: format!("{} practice chats{topics}", s.week.chats).into() }
                })
                .collect(),
        ));
    });
}

fn load(ctx: &Ctx) {
    ctx.api(api::view, |ui, _ctx, r| {
        let st = ui.global::<LanguagesStore>();
        match r {
            Ok(v) => {
                with(|s| s.view = Some(v));
                st.set_error("".into());
                st.set_loaded(true);
                render_home(ui);
            }
            Err(e) => st.set_error(e.message.into()),
        }
    });
}

fn go_home(ui: &AppWindow, ctx: &Ctx) {
    ui.global::<LanguagesStore>().set_screen("home".into());
    load(ctx);
}

fn info(lang: &str) -> Option<LangInfo> {
    with(|s| s.view.as_ref().and_then(|v| v.info(lang).cloned()))
}

// ── Flashcards ───────────────────────────────────────────────────────────────────────────────

/// Japanese: the kana reading (and romaji); other scripts: the romanisation the card carries.
pub fn reading_line(lang: &str, c: &LangCard, romaji: bool) -> String {
    let Some(r) = c.reading.as_deref().filter(|r| !r.is_empty()) else { return String::new() };
    if lang == "ja" {
        if r != c.front {
            if romaji { format!("{r} · {}", kana::to_romaji(r)) } else { r.to_string() }
        } else if romaji {
            kana::to_romaji(r)
        } else {
            String::new()
        }
    } else if romaji {
        r.to_string()
    } else {
        String::new()
    }
}

fn render_cards(ui: &AppWindow) {
    let st = ui.global::<LanguagesStore>();
    with(|s| {
        let lang = s.lang.clone();
        st.set_reverse(s.reverse);
        st.set_romaji(s.romaji);
        st.set_flipped(s.flipped);
        st.set_cards_loaded(s.due.is_some());
        let c = s.due.as_ref().and_then(|d| d.first());
        st.set_has_card(c.is_some());
        if let Some(c) = c {
            let n = s.due.as_ref().map(|d| d.len()).unwrap_or(0);
            st.set_eyebrow(format!("{} · {n} due", if s.flipped { "answer" } else { "question" }).into());
            // The language side shows first, unless she's going English → language.
            st.set_word_side(if !s.reverse { !s.flipped } else { s.flipped });
            st.set_word(c.front.as_str().into());
            st.set_reading(reading_line(&lang, c, s.romaji).into());
            st.set_meaning(c.back.as_str().into());
        }
    });
}

fn load_cards(ctx: &Ctx) {
    let lang = with(|s| s.lang.clone());
    ctx.api(move |c| api::due_cards(c, &lang), |ui, _ctx, r| {
        match r {
            Ok(d) => with(|s| {
                s.due = Some(d);
                s.flipped = false;
            }),
            Err(e) => ui.global::<LanguagesStore>().set_cards_msg(e.message.into()),
        }
        render_cards(ui);
    });
}

fn open_cards(ui: &AppWindow, ctx: &Ctx, lang: &str) {
    let Some(l) = info(lang) else { return };
    let st = ui.global::<LanguagesStore>();
    with(|s| {
        s.lang = lang.to_string();
        s.due = None;
        s.flipped = false;
        s.reverse = false;
        s.romaji = l.profile.romaji;
    });
    st.set_cards_title(format!("{} cards", l.native).into());
    st.set_to_english(format!("{} → English", l.native).into());
    st.set_from_english(format!("English → {}", l.native).into());
    let mut rom = l.romanisation.clone();
    if let Some(f) = rom.get(..1) {
        rom = f.to_uppercase() + &rom[1..];
    }
    st.set_romanisation(rom.into());
    st.set_front_placeholder(match lang {
        "ja" => "Japanese, e.g. ねこ".into(),
        "es" => "Spanish, e.g. el gato".into(),
        _ => l.name.as_str().into(),
    });
    st.set_show_reading(lang == "ja" || !l.romanisation.is_empty());
    st.set_reading_placeholder(if lang == "ja" { "Reading in hiragana (optional)".into() } else { format!("{} (optional)", l.romanisation).into() });
    st.set_topic("".into());
    st.set_front("".into());
    st.set_back("".into());
    st.set_card_reading("".into());
    st.set_cards_msg("".into());
    st.set_screen("cards".into());
    render_cards(ui);
    load_cards(ctx);
}

// ── Kana trainer ─────────────────────────────────────────────────────────────────────────────

fn render_kana(ui: &AppWindow) {
    let st = ui.global::<LanguagesStore>();
    with(|s| {
        let t = &s.kana;
        let all = kana::rows(&t.script);
        let row = &all[t.row.min(all.len() - 1)];
        let k = &row.kana[t.i % row.kana.len()];
        let r = row.romaji[t.i % row.kana.len()];
        st.set_script(t.script.as_str().into());
        st.set_kana_title(format!("{} · {} row", if t.script == "hiragana" { "Hiragana" } else { "Katakana" }, row.name).into());
        st.set_step(t.step.as_str().into());
        st.set_kana(k.as_str().into());
        st.set_kana_romaji(r.into());
        st.set_choices(model(kana::choices(&all, t.row, t.i).into_iter().map(SharedString::from).collect()));
        st.set_picked(t.picked.as_str().into());
        st.set_revealed(t.revealed);
        st.set_row(t.row as i32);
        st.set_clear_tick(t.clears);
        st.set_chart(model(
            all.iter()
                .map(|r| KanaChartRow { name: r.name.into(), cells: model(r.kana.iter().map(|k| KanaCell { k: k.as_str().into(), got: t.learned.contains(k) }).collect()) })
                .collect(),
        ));
        let n = all.iter().flat_map(|r| r.kana.iter()).filter(|k| t.learned.contains(*k)).count();
        st.set_learned(format!("{n} of 46 learned").into());
    });
}

fn open_kana(ui: &AppWindow, script: &str) {
    with(|s| {
        let learned: HashSet<String> = s.view.as_ref().map(|v| v.learned_kana()).unwrap_or_default().into_iter().collect();
        let all = kana::rows(script);
        let row = all.iter().position(|r| r.kana.iter().any(|k| !learned.contains(k))).unwrap_or(0);
        s.kana = Trainer { script: script.into(), row, step: "learn".into(), learned, ..Default::default() };
    });
    ui.global::<LanguagesStore>().set_screen("kana".into());
    render_kana(ui);
}

/// A fresh question: the row, step or script changed, or "Next".
fn kana_reset(t: &mut Trainer, keep_i: bool) {
    if !keep_i {
        t.i = 0;
    }
    t.picked.clear();
    t.revealed = false;
    t.clears += 1;
}

fn mark_kana(ctx: &Ctx, correct: bool) {
    let k = with(|s| {
        let all = kana::rows(&s.kana.script);
        let row = &all[s.kana.row];
        row.kana[s.kana.i % row.kana.len()].clone()
    });
    let k2 = k.clone();
    ctx.api(move |c| api::mark_kana(c, &k2, correct), move |ui, _ctx, r| {
        // Offline: just carry on.
        if let Ok(true) = r {
            with(|s| s.kana.learned.insert(k));
            render_kana(ui);
        }
    });
}

fn current_kana() -> String {
    with(|s| {
        let all = kana::rows(&s.kana.script);
        let row = &all[s.kana.row];
        row.kana[s.kana.i % row.kana.len()].clone()
    })
}

// ── Settings and asking ──────────────────────────────────────────────────────────────────────

fn open_settings(ui: &AppWindow, lang: &str) {
    let Some(l) = info(lang) else { return };
    let st = ui.global::<LanguagesStore>();
    let p = &l.profile;
    with(|s| s.lang = lang.to_string());
    st.set_set_title(format!("{} settings", l.native).into());
    st.set_set_lang(lang.into());
    st.set_set_learn(format!("Learn {}", l.name).into());
    st.set_set_enabled(p.enabled);
    st.set_set_level(LEVELS.iter().position(|x| *x == p.level).unwrap_or(0) as i32);
    st.set_set_goal(if p.goal == "school" { 1 } else { 0 });
    st.set_set_school(if lang == "ja" { "Aiming for JLPT N5".into() } else { "School (GCSE)".into() });
    st.set_set_board(p.board.as_str().into());
    st.set_set_tier(TIERS.iter().position(|x| *x == p.tier).unwrap_or(0) as i32);
    st.set_set_variety(if p.variety == "latam" { 1 } else { 0 });
    st.set_set_immersion(IMMERSION.iter().position(|x| *x == p.immersion).unwrap_or(1) as i32);
    st.set_set_romaji(p.romaji);
    st.set_set_romaji_label(if lang == "ja" {
        "Show romaji (you can switch it off when you’re reading kana)".into()
    } else if !l.romanisation.is_empty() {
        format!("Show {} (switch it off when you’re reading the script)", l.romanisation).into()
    } else {
        "".into()
    });
    st.set_set_interests(p.interests.as_str().into());
    st.set_set_msg("".into());
    st.set_screen("settings".into());
}

fn save_settings(ui: &AppWindow, ctx: &Ctx) {
    let st = ui.global::<LanguagesStore>();
    let lang = with(|s| s.lang.clone());
    let Some(l) = info(&lang) else { return };
    let mut p = l.profile.clone();
    p.enabled = st.get_set_enabled();
    p.level = LEVELS[(st.get_set_level() as usize).min(2)].into();
    p.goal = if st.get_set_goal() == 1 { "school".into() } else { "fun".into() };
    p.board = st.get_set_board().to_string();
    p.tier = TIERS[(st.get_set_tier() as usize).min(1)].into();
    p.variety = if st.get_set_variety() == 1 { "latam".into() } else { "spain".into() };
    p.immersion = IMMERSION[(st.get_set_immersion() as usize).min(2)].into();
    p.romaji = st.get_set_romaji();
    p.interests = st.get_set_interests().to_string();
    ctx.api(move |c| api::save_profile(c, &lang, &p), |ui, ctx, r| match r {
        Ok(_) => {
            ui.global::<LanguagesStore>().set_set_msg("Saved.".into());
            go_home(ui, ctx);
        }
        Err(e) => ui.global::<LanguagesStore>().set_set_msg(e.message.into()),
    });
}

fn open_add(ui: &AppWindow) {
    let st = ui.global::<LanguagesStore>();
    let names: Vec<SharedString> = with(|s| {
        s.view.as_ref().map(|v| v.catalogue.iter().map(|c| if c.native == c.name { c.name.clone() } else { format!("{} · {}", c.name, c.native) }.into()).collect()).unwrap_or_default()
    });
    let mut names = names;
    names.push("Something else…".into());
    st.set_catalogue(model(names));
    st.set_add_pick(0);
    st.set_add_other("".into());
    st.set_add_level(0);
    st.set_add_goal(0);
    st.set_add_board("".into());
    st.set_add_tier(0);
    st.set_add_interests("".into());
    st.set_add_err("".into());
    st.set_add_done("".into());
    st.set_screen("add".into());
}

fn ask(ui: &AppWindow, ctx: &Ctx) {
    let st = ui.global::<LanguagesStore>();
    st.set_add_err("".into());
    let pick = st.get_add_pick() as usize;
    let catalogue: Vec<String> = with(|s| s.view.as_ref().map(|v| v.catalogue.iter().map(|c| c.name.clone()).collect()).unwrap_or_default());
    let language = catalogue.get(pick).cloned().unwrap_or_else(|| st.get_add_other().trim().to_string());
    let a = Ask {
        language,
        level: LEVELS[(st.get_add_level() as usize).min(2)].into(),
        goal: if st.get_add_goal() == 1 { "school".into() } else { "fun".into() },
        board: st.get_add_board().to_string(),
        tier: TIERS[(st.get_add_tier() as usize).min(1)].into(),
        interests: st.get_add_interests().to_string(),
    };
    ctx.api(move |c| api::ask(c, &a), |ui, _ctx, r| {
        let st = ui.global::<LanguagesStore>();
        match r {
            Ok(m) => st.set_add_done(m.into()),
            Err(e) => {
                let w = words(ui, &e);
                st.set_add_err(w.into());
            }
        }
    });
}

// ── Wiring ───────────────────────────────────────────────────────────────────────────────────

/// Connects this area's store callbacks (once, at start-up).
pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    let st = ui.global::<LanguagesStore>();
    st.on_tlen(|s| s.trim().chars().count() as i32);
    let c = ctx.clone();
    st.on_shown(move || {
        if let Some(ui) = c.ui.upgrade() {
            ui.global::<LanguagesStore>().set_summary_open(false);
            go_home(&ui, &c);
        }
    });
    let c = ctx.clone();
    st.on_go_home(move || {
        if let Some(ui) = c.ui.upgrade() {
            go_home(&ui, &c);
        }
    });

    // Home
    let w = ui.as_weak();
    st.on_open_settings(move |l| {
        if let Some(ui) = w.upgrade() {
            open_settings(&ui, &l);
        }
    });
    let c = ctx.clone();
    st.on_dismiss(move |l| {
        let l = l.to_string();
        c.api(move |cl| api::dismiss(cl, &l), |ui, ctx, r| match r {
            Ok(_) => load(ctx),
            Err(e) => crate::features::shell::toast(ui, &format!("Couldn’t tidy that away. {}", e.message), true),
        });
    });
    let c = ctx.clone();
    st.on_starter(move |l| {
        let l = l.to_string();
        let l2 = l.clone();
        c.api(move |cl| api::starter(cl, &l), move |ui, ctx, r| match r {
            Ok(_) => {
                // The view now knows the cards exist.
                with(|s| {
                    if let Some(i) = s.view.as_mut().and_then(|v| v.languages.iter_mut().find(|x| x.lang == l2)) {
                        i.cards.total = i.cards.total.max(1);
                    }
                });
                open_cards(ui, ctx, &l2);
            }
            Err(e) => crate::features::shell::toast(ui, &format!("Couldn’t start that. {}", e.message), true),
        });
    });
    let c = ctx.clone();
    st.on_open_cards(move |l| {
        if let Some(ui) = c.ui.upgrade() {
            open_cards(&ui, &c, &l);
        }
    });
    let w = ui.as_weak();
    st.on_open_kana(move |script| {
        if let Some(ui) = w.upgrade() {
            open_kana(&ui, &script);
        }
    });
    let c = ctx.clone();
    st.on_chat(move |l| {
        // Practice happens in its own side chat in that language, so the main chat stays English.
        let Some(info) = info(&l) else { return };
        c.api(move |cl| api::practice_chat(cl, &info), |ui, ctx, r| match r {
            Ok(t) => crate::features::chat::open_thread(ui, ctx, t.id),
            Err(e) => ui.global::<LanguagesStore>().set_error(e.message.into()),
        });
    });
    let w = ui.as_weak();
    st.on_open_add(move || {
        if let Some(ui) = w.upgrade() {
            open_add(&ui);
        }
    });

    // Flashcards
    let w = ui.as_weak();
    st.on_set_reverse(move |r| {
        with(|s| {
            s.reverse = r;
            s.flipped = false;
        });
        if let Some(ui) = w.upgrade() {
            render_cards(&ui);
        }
    });
    let w = ui.as_weak();
    st.on_toggle_romaji(move || {
        with(|s| s.romaji = !s.romaji);
        if let Some(ui) = w.upgrade() {
            render_cards(&ui);
        }
    });
    let w = ui.as_weak();
    st.on_flip(move || {
        with(|s| s.flipped = !s.flipped);
        if let Some(ui) = w.upgrade() {
            render_cards(&ui);
        }
    });
    let c = ctx.clone();
    st.on_hear(move || {
        let lang = with(|s| s.lang.clone());
        let (Some(l), Some(front)) = (info(&lang), with(|s| s.due.as_ref().and_then(|d| d.first()).map(|c| c.front.clone()))) else { return };
        say(&c, &front, &voice_of(&l), |ui| ui.global::<LanguagesStore>().set_cards_msg("This device doesn’t have a voice for that language yet.".into()));
    });
    let c = ctx.clone();
    st.on_grade(move |g| {
        let Some(id) = with(|s| s.due.as_ref().and_then(|d| d.first()).map(|c| c.id)) else { return };
        let g = g.to_string();
        c.api(move |cl| api::review(cl, id, &g), move |ui, _ctx, r| match r {
            Ok(_) => {
                // A session finished: how many cards, for the little comments.
                let finished = with(|s| {
                    s.reviewed += 1;
                    let last = s.due.as_ref().is_some_and(|d| d.len() == 1);
                    let n = s.reviewed;
                    if last {
                        s.reviewed = 0;
                    }
                    last.then_some(n)
                });
                if let Some(n) = finished {
                    crate::features::remarks::report("languages", kith_core::remarks::RemarkEvent { kind: "lang.flashcards".into(), n: Some(n), ..Default::default() });
                }
                with(|s| {
                    if let Some(d) = &mut s.due
                        && d.first().is_some_and(|c| c.id == id)
                    {
                        d.remove(0);
                    }
                    s.flipped = false;
                });
                render_cards(ui);
            }
            Err(e) => crate::features::shell::toast(ui, &format!("Couldn’t save that card. {}", e.message), true),
        });
    });
    let c = ctx.clone();
    st.on_generate(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let st = ui.global::<LanguagesStore>();
        st.set_cards_msg("Making cards on Low power…".into());
        let (lang, topic) = (with(|s| s.lang.clone()), st.get_topic().to_string());
        c.api(move |cl| api::generate(cl, &lang, &topic, 10), |ui, ctx, r| {
            let st = ui.global::<LanguagesStore>();
            match r {
                Ok(n) => {
                    st.set_cards_msg(format!("Added {n} cards.").into());
                    st.set_topic("".into());
                    load_cards(ctx);
                }
                Err(e) => {
                    let w = words(ui, &e);
                    st.set_cards_msg(w.into());
                }
            }
        });
    });
    let c = ctx.clone();
    st.on_add_card(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let st = ui.global::<LanguagesStore>();
        let (lang, front, back, reading) = (with(|s| s.lang.clone()), st.get_front().to_string(), st.get_back().to_string(), st.get_card_reading().to_string());
        c.api(move |cl| api::add_card(cl, &lang, &front, &back, &reading), |ui, ctx, r| {
            let st = ui.global::<LanguagesStore>();
            match r {
                Ok(_) => {
                    st.set_front("".into());
                    st.set_back("".into());
                    st.set_card_reading("".into());
                    load_cards(ctx);
                }
                Err(e) => {
                    let w = words(ui, &e);
                    st.set_cards_msg(w.into());
                }
            }
        });
    });

    // Kana
    let w = ui.as_weak();
    st.on_set_script(move |script| {
        with(|s| {
            s.kana.script = script.to_string();
            kana_reset(&mut s.kana, false);
        });
        if let Some(ui) = w.upgrade() {
            render_kana(&ui);
        }
    });
    let w = ui.as_weak();
    st.on_set_step(move |step| {
        with(|s| {
            s.kana.step = step.to_string();
            kana_reset(&mut s.kana, false);
        });
        if let Some(ui) = w.upgrade() {
            render_kana(&ui);
        }
    });
    let w = ui.as_weak();
    st.on_pick_row(move |r| {
        with(|s| {
            s.kana.row = (r as usize).min(9);
            kana_reset(&mut s.kana, false);
        });
        if let Some(ui) = w.upgrade() {
            render_kana(&ui);
        }
    });
    let w = ui.as_weak();
    st.on_next(move || {
        with(|s| {
            s.kana.i += 1;
            kana_reset(&mut s.kana, true);
        });
        if let Some(ui) = w.upgrade() {
            render_kana(&ui);
        }
    });
    let w = ui.as_weak();
    st.on_clear(move || {
        with(|s| s.kana.clears += 1);
        if let Some(ui) = w.upgrade() {
            render_kana(&ui);
        }
    });
    let c = ctx.clone();
    st.on_hear_kana(move || say(&c, &current_kana(), "ja-JP", |_| {}));
    let c = ctx.clone();
    st.on_quiz(move |choice| {
        let Some(ui) = c.ui.upgrade() else { return };
        let right = ui.global::<LanguagesStore>().get_kana_romaji() == choice;
        with(|s| s.kana.picked = choice.to_string());
        mark_kana(&c, right);
        say(&c, &current_kana(), "ja-JP", |_| {});
        render_kana(&ui);
    });
    let w = ui.as_weak();
    st.on_reveal(move || {
        with(|s| s.kana.revealed = true);
        if let Some(ui) = w.upgrade() {
            render_kana(&ui);
        }
    });
    let c = ctx.clone();
    st.on_recall(move |got| {
        mark_kana(&c, got);
        with(|s| {
            s.kana.i += 1;
            kana_reset(&mut s.kana, true);
        });
        if let Some(ui) = c.ui.upgrade() {
            render_kana(&ui);
        }
    });

    // Settings and asking
    let c = ctx.clone();
    st.on_save_settings(move || {
        if let Some(ui) = c.ui.upgrade() {
            save_settings(&ui, &c);
        }
    });
    let c = ctx.clone();
    st.on_ask(move || {
        if let Some(ui) = c.ui.upgrade() {
            ask(&ui, &c);
        }
    });
}

/// Someone signed in (`me` says who): load what this area shows.
pub fn signed_in(ui: &AppWindow, ctx: &Ctx, me: &kith_core::types::Me) {
    let st = ui.global::<LanguagesStore>();
    st.set_pip_name(if me.profile.name.is_empty() { "Pip".into() } else { me.profile.name.as_str().into() });
    with(|s| *s = State::default());
    st.set_loaded(false);
    st.set_screen("home".into());
    load(ctx);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mac_voices_are_found_by_locale_then_language() {
        let list = "Albert              en_US    # Hello! My name is Albert.\nMónica              es_ES    # ¡Hola! Me llamo Mónica.\nPaulina             es_MX    # Hola\nKyoko               ja_JP    # こんにちは\nEddy (Spanish (Spain)) es_ES # Hola\n";
        assert_eq!(voice_name(list, "es-MX").as_deref(), Some("Paulina"));
        assert_eq!(voice_name(list, "ja-JP").as_deref(), Some("Kyoko"));
        assert_eq!(voice_name(list, "es-AR").as_deref(), Some("Mónica"));
        assert_eq!(voice_name(list, "fr-FR"), None);
    }

    #[test]
    fn card_readings_follow_the_web() {
        let c = |front: &str, reading: Option<&str>| LangCard { front: front.into(), reading: reading.map(String::from), ..Default::default() };
        assert_eq!(reading_line("ja", &c("猫", Some("ねこ")), true), "ねこ · neko");
        assert_eq!(reading_line("ja", &c("猫", Some("ねこ")), false), "ねこ");
        assert_eq!(reading_line("ja", &c("ねこ", Some("ねこ")), true), "neko");
        assert_eq!(reading_line("ja", &c("ねこ", Some("ねこ")), false), "");
        assert_eq!(reading_line("zh", &c("你好", Some("nǐ hǎo")), true), "nǐ hǎo");
        assert_eq!(reading_line("es", &c("el gato", None), true), "");
    }
}
