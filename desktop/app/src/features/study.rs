//! GCSE study (client/src/screens/Study.tsx): the plan with countdowns and a focus timer, subjects
//! (board, confidence, coursework, dates), flashcards (due, flip, grade, make 12, write your own),
//! exam-style practice and marking, "Ask Pip" (the main chat in study mode) and the coursework
//! help log. Screen: ui/screens/study.slint. Routes: kith-core api::study.
//!
//! Coursework is tutor-only on the server; here it's the words the web shows and the context the
//! chat is opened with. A "told your grown-up" answer (a topic that worried the check) opens the
//! Grown-up? sheet with Pip's words, never a red error.

use crate::runtime::Ctx;
use crate::{AppWindow, StudyCountdown, StudyDateItem, StudyLogItem, StudyPlanRow, StudyPoint, StudyStore, StudySubjectItem};
use kith_core::api::study::{self as api, Card, Practice, StudyView, Subject, SubjectDate};
use kith_core::http::ApiError;
use slint::{ComponentHandle, Model, ModelRc, SharedString, VecModel};
use std::cell::RefCell;
use std::time::{Duration, Instant};

mod print;

#[derive(Default)]
struct State {
    view: Option<StudyView>,
    /// The subject being edited: its id (None for a new one) and the draft.
    editing: Option<(Option<i64>, Subject)>,
    /// Subject asked about in the remove question.
    removing: Option<i64>,
    due: Vec<Card>,
    /// Cards graded this session (for the little comments).
    reviewed: i64,
    flipped: bool,
    question: Option<Practice>,
    /// The focus session: when it ends, its minutes and subject.
    focus: Option<(Instant, i64, Option<i64>)>,
    ask_coursework: bool,
}

thread_local! {
    static S: RefCell<State> = RefCell::new(State::default());
    static TICK: RefCell<Option<slint::Timer>> = const { RefCell::new(None) };
}

fn with<R>(f: impl FnOnce(&mut State) -> R) -> R {
    S.with(|s| f(&mut s.borrow_mut()))
}

fn model<T: Clone + 'static>(v: Vec<T>) -> ModelRc<T> {
    ModelRc::new(VecModel::from(v))
}

fn strings(v: Vec<String>) -> ModelRc<SharedString> {
    model(v.into_iter().map(SharedString::from).collect())
}

/// "Sat 28 Nov" (en-GB weekday short, day, month short).
pub fn day(d: &str) -> String {
    chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").map(|d| d.format("%a %-d %b").to_string()).unwrap_or_else(|_| d.to_string())
}

/// "28 Nov 2026, 14:05" (en-GB medium date, short time).
pub fn when(ts_ms: f64) -> String {
    use chrono::{Local, TimeZone};
    Local.timestamp_millis_opt(ts_ms as i64).single().map(|t| t.format("%-d %b %Y, %H:%M").to_string()).unwrap_or_default()
}

/// The words for an error: a "told your grown-up" answer opens the Grown-up? sheet instead.
fn words(ui: &AppWindow, e: &ApiError) -> String {
    if let Some(t) = &e.told {
        crate::features::help::open_told(ui, t);
        return String::new();
    }
    e.message.clone()
}

fn subject_names(v: &StudyView) -> Vec<String> {
    v.subjects.iter().map(|s| s.subject.name.clone()).collect()
}

/// Draws everything but the flashcards and practice (which change on their own).
fn render(ui: &AppWindow) {
    let st = ui.global::<StudyStore>();
    with(|s| {
        let Some(v) = &s.view else {
            st.set_loaded(false);
            return;
        };
        st.set_loaded(true);
        st.set_due(v.due() as i32);
        st.set_subject_count(v.subjects.len() as i32);
        st.set_too_late(v.too_late);
        st.set_latest_study(v.profile.latest_study.as_str().into());
        st.set_focus_today(v.focus_minutes_today.round() as i32);
        st.set_countdowns(model(
            v.countdowns
                .iter()
                .take(4)
                .map(|c| StudyCountdown {
                    glyph: match c.kind.as_str() {
                        "mock" => "📝",
                        "exam" => "🎓",
                        _ => "📌",
                    }
                    .into(),
                    subject: c.subject.as_str().into(),
                    what: if c.label.is_empty() { c.kind.clone() } else { format!("{} · {}", c.kind, c.label) }.into(),
                    days: if c.days == 0 { "today".into() } else { format!("{} days", c.days).into() },
                })
                .collect(),
        ));
        st.set_plan(model(
            v.plan
                .iter()
                .map(|d| StudyPlanRow {
                    day: day(&d.date).into(),
                    text: if d.sessions.is_empty() {
                        "Rest day".into()
                    } else {
                        d.sessions.iter().map(|x| format!("{} ({}m, {})", x.subject, x.minutes, x.why)).collect::<Vec<_>>().join(" · ").into()
                    },
                })
                .collect(),
        ));
        let names = subject_names(v);
        st.set_subject_names(strings(names.clone()));
        st.set_card_subjects(strings(std::iter::once("All subjects".to_string()).chain(names.iter().cloned()).collect()));
        st.set_ask_subjects(strings(std::iter::once("Any subject".to_string()).chain(names).collect()));
        st.set_boards(strings(if v.boards.is_empty() { api::BOARDS.iter().map(|b| b.to_string()).collect() } else { v.boards.clone() }));
        st.set_subjects(model(
            v.subjects
                .iter()
                .map(|s| StudySubjectItem {
                    id: s.id as i32,
                    name: s.subject.name.as_str().into(),
                    line: format!("{}{}", s.subject.board, if s.subject.coursework { " · coursework" } else { "" }).into(),
                    coursework: s.subject.coursework,
                })
                .collect(),
        ));
        // isCoursework: the switch, or a coursework subject picked.
        let picked = (st.get_ask_subject() as usize).checked_sub(1).and_then(|i| v.subjects.get(i));
        st.set_ask_coursework(s.ask_coursework || picked.is_some_and(|p| p.subject.coursework));
    });
    render_editor(ui);
}

fn render_editor(ui: &AppWindow) {
    let st = ui.global::<StudyStore>();
    with(|s| {
        st.set_editing(s.editing.is_some());
        if let Some((_, d)) = &s.editing {
            st.set_ed_dates(model(
                d.dates.iter().map(|x| StudyDateItem { kind: ["mock", "exam", "deadline"].iter().position(|k| *k == x.kind).unwrap_or(1) as i32, date: x.date.as_str().into() }).collect(),
            ));
        }
    });
}

fn render_cards(ui: &AppWindow) {
    let st = ui.global::<StudyStore>();
    with(|s| {
        let c = s.due.first();
        st.set_has_card(c.is_some());
        st.set_flipped(s.flipped);
        st.set_due_here(s.due.len() as i32);
        st.set_card_front(c.map(|c| c.front.as_str()).unwrap_or("").into());
        st.set_card_back(c.map(|c| c.back.as_str()).unwrap_or("").into());
    });
}

fn load(ctx: &Ctx) {
    ctx.api(api::view, |ui, _ctx, r| {
        if let Ok(v) = r {
            let st = ui.global::<StudyStore>();
            st.set_curriculum(v.profile.curriculum.as_str().into());
            st.set_year(v.profile.year.as_str().into());
            with(|s| s.view = Some(v));
            render(ui);
        }
    });
}

fn card_subject(ui: &AppWindow) -> Option<i64> {
    let i = ui.global::<StudyStore>().get_card_subject() as usize;
    with(|s| s.view.as_ref().and_then(|v| i.checked_sub(1).and_then(|i| v.subjects.get(i)).map(|x| x.id)))
}

fn load_cards(ui: &AppWindow, ctx: &Ctx) {
    let subject = card_subject(ui);
    ctx.api(move |c| api::due_cards(c, subject), |ui, _ctx, r| {
        if let Ok(cards) = r {
            with(|s| {
                s.due = cards;
                s.flipped = false;
            });
            ui.global::<StudyStore>().set_cards_loaded(true);
            render_cards(ui);
        }
    });
}

fn practice_subject(ui: &AppWindow) -> Option<i64> {
    let i = ui.global::<StudyStore>().get_pr_subject() as usize;
    with(|s| s.view.as_ref().and_then(|v| v.subjects.get(i)).map(|x| x.id))
}

fn pick_tab(ui: &AppWindow, ctx: &Ctx, tab: &str) {
    let st = ui.global::<StudyStore>();
    st.set_tab(tab.into());
    match tab {
        "cards" => {
            st.set_card_subject(0);
            st.set_cards_loaded(false);
            st.set_cards_msg("".into());
            with(|s| s.due.clear());
            render_cards(ui);
            load_cards(ui, ctx);
        }
        "practice" => {
            // The first subject that isn't coursework.
            let i = with(|s| s.view.as_ref().and_then(|v| v.subjects.iter().position(|x| !x.subject.coursework)).unwrap_or(0));
            st.set_pr_subject(i as i32);
            st.set_has_q(false);
            st.set_has_marked(false);
            st.set_pr_msg("".into());
            st.set_answer("".into());
            st.set_pr_topic("".into());
            st.set_pr_marks(4);
        }
        "log" => {
            ctx.api(api::help_log, |ui, _ctx, r| {
                if let Ok(entries) = r {
                    let items = entries
                        .iter()
                        .map(|l| StudyLogItem { subject: l.subject.as_str().into(), when: when(l.ts).into(), asked: l.asked.as_str().into(), help: l.help.as_str().into() })
                        .collect();
                    ui.global::<StudyStore>().set_log(model(items));
                }
            });
        }
        _ => {}
    }
}

fn shown(ui: &AppWindow, ctx: &Ctx) {
    let st = ui.global::<StudyStore>();
    // A fresh visit starts on the plan, as the web screen does when it mounts.
    st.set_tab("plan".into());
    with(|s| {
        s.editing = None;
        s.ask_coursework = false;
    });
    st.set_ask_subject(0);
    st.set_focus_subject(0);
    render(ui);
    load(ctx);
}

// ── Focus ────────────────────────────────────────────────────────────────────────────────────

fn draw_focus(ui: &AppWindow) {
    let st = ui.global::<StudyStore>();
    let left = with(|s| s.focus.map(|(end, ..)| end.saturating_duration_since(Instant::now())));
    st.set_focus_running(left.is_some());
    if let Some(l) = left {
        let secs = (l.as_millis() as u64).div_ceil(1000);
        st.set_focus_left(format!("{}:{:02}", secs / 60, secs % 60).into());
    }
}

fn focus_tick(ui: &AppWindow, ctx: &Ctx) {
    let done = with(|s| match s.focus {
        Some((end, minutes, subject)) if Instant::now() >= end => {
            s.focus = None;
            Some((minutes, subject))
        }
        _ => None,
    });
    draw_focus(ui);
    if let Some((minutes, subject)) = done {
        TICK.with(|t| *t.borrow_mut() = None);
        ctx.api(move |c| api::focus(c, minutes, subject), |ui, _ctx, r| {
            let msg = match r {
                Ok(f) => format!(
                    "Nice focus! {} minutes today. Have a proper break: stretch, water, look out of a window.{}",
                    f.minutes_today.round(),
                    if f.too_late { " It’s getting late, so maybe call it a day." } else { "" }
                ),
                Err(_) => "Nice focus! Have a proper break: stretch, water, look out of a window. (I couldn’t save the minutes just now.)".into(),
            };
            ui.global::<StudyStore>().set_focus_msg(msg.into());
        });
    }
}

fn focus_start(ui: &AppWindow, ctx: &Ctx) {
    let st = ui.global::<StudyStore>();
    st.set_focus_msg("".into());
    let minutes = st.get_focus_len() as i64;
    let i = st.get_focus_subject() as usize;
    let subject = with(|s| s.view.as_ref().and_then(|v| v.subjects.get(i)).map(|x| x.id));
    // The session's end time, not a count of ticks: a sleeping Mac still finishes on time.
    with(|s| s.focus = Some((Instant::now() + Duration::from_secs(minutes as u64 * 60), minutes, subject)));
    let t = slint::Timer::default();
    let c = ctx.clone();
    t.start(slint::TimerMode::Repeated, Duration::from_millis(500), move || {
        if let Some(ui) = c.ui.upgrade() {
            focus_tick(&ui, &c);
        }
    });
    TICK.with(|x| *x.borrow_mut() = Some(t));
    draw_focus(ui);
}

fn focus_stop(ui: &AppWindow) {
    with(|s| s.focus = None);
    TICK.with(|t| *t.borrow_mut() = None);
    draw_focus(ui);
}

// ── Subjects ─────────────────────────────────────────────────────────────────────────────────

fn edit(ui: &AppWindow, id: i64) {
    let st = ui.global::<StudyStore>();
    let row = with(|s| s.view.as_ref().and_then(|v| v.subject(id)).cloned());
    let (key, subj) = match row {
        Some(r) => (Some(r.id), r.subject),
        None => (None, Subject::default()),
    };
    st.set_ed_name(subj.name.as_str().into());
    let boards: Vec<String> = with(|s| s.view.as_ref().map(|v| v.boards.clone()).unwrap_or_default());
    let boards = if boards.is_empty() { api::BOARDS.iter().map(|b| b.to_string()).collect() } else { boards };
    st.set_ed_board(boards.iter().position(|b| *b == subj.board).unwrap_or(0) as i32);
    st.set_ed_confidence(subj.confidence.clamp(1, 5) as i32);
    st.set_ed_coursework(subj.coursework);
    st.set_ed_err("".into());
    with(|s| s.editing = Some((key, subj)));
    render_editor(ui);
}

fn save_subject(ui: &AppWindow, ctx: &Ctx) {
    let st = ui.global::<StudyStore>();
    let boards: Vec<String> = st.get_boards().iter().map(|b| b.to_string()).collect();
    let Some((id, mut subj)) = with(|s| s.editing.clone()) else { return };
    subj.name = st.get_ed_name().to_string();
    subj.board = boards.get(st.get_ed_board() as usize).cloned().unwrap_or_else(|| "AQA".into());
    subj.confidence = st.get_ed_confidence() as i64;
    subj.coursework = st.get_ed_coursework();
    ctx.api(move |c| api::save_subject(c, id, &subj), |ui, ctx, r| match r {
        Ok(_) => {
            with(|s| s.editing = None);
            render_editor(ui);
            load(ctx);
        }
        Err(e) => {
            let w = words(ui, &e);
            ui.global::<StudyStore>().set_ed_err(w.into());
        }
    });
}

fn edit_dates(ui: &AppWindow, f: impl FnOnce(&mut Vec<SubjectDate>)) {
    with(|s| {
        if let Some((_, d)) = &mut s.editing {
            f(&mut d.dates);
        }
    });
    render_editor(ui);
}

// ── Wiring ───────────────────────────────────────────────────────────────────────────────────

/// Connects this area's store callbacks (once, at start-up).
pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    let st = ui.global::<StudyStore>();
    st.on_tlen(|s| s.trim().chars().count() as i32);
    let c = ctx.clone();
    st.on_shown(move || {
        if let Some(ui) = c.ui.upgrade() {
            shown(&ui, &c);
        }
    });
    let c = ctx.clone();
    st.on_pick_tab(move |t| {
        if let Some(ui) = c.ui.upgrade() {
            pick_tab(&ui, &c, &t);
        }
    });
    let c = ctx.clone();
    st.on_go_languages(move || {
        if let Some(ui) = c.ui.upgrade() {
            crate::features::shell::navigate(&ui, &c, "languages");
        }
    });

    // Focus
    let c = ctx.clone();
    st.on_focus_start(move || {
        if let Some(ui) = c.ui.upgrade() {
            focus_start(&ui, &c);
        }
    });
    let w = ui.as_weak();
    st.on_focus_stop(move || {
        if let Some(ui) = w.upgrade() {
            focus_stop(&ui);
        }
    });

    // Subjects
    let c = ctx.clone();
    st.on_save_profile(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let st = ui.global::<StudyStore>();
        let Some(mut p) = with(|s| s.view.as_ref().map(|v| v.profile.clone())) else { return };
        p.curriculum = st.get_curriculum().to_string();
        p.year = st.get_year().to_string();
        if with(|s| s.view.as_ref().is_some_and(|v| v.profile == p)) {
            return;
        }
        with(|s| {
            if let Some(v) = &mut s.view {
                v.profile = p.clone();
            }
        });
        c.api(move |cl| api::save_profile(cl, &p), |ui, _ctx, r| {
            if let Err(e) = r {
                crate::features::shell::toast(ui, &format!("Couldn’t save that. {}", e.message), true);
            }
        });
    });
    let w = ui.as_weak();
    st.on_edit(move |id| {
        if let Some(ui) = w.upgrade() {
            edit(&ui, id as i64);
        }
    });
    let c = ctx.clone();
    st.on_ed_save(move || {
        if let Some(ui) = c.ui.upgrade() {
            save_subject(&ui, &c);
        }
    });
    let w = ui.as_weak();
    st.on_ed_cancel(move || {
        with(|s| s.editing = None);
        if let Some(ui) = w.upgrade() {
            render_editor(&ui);
        }
    });
    let w = ui.as_weak();
    st.on_ed_add_date(move || {
        if let Some(ui) = w.upgrade() {
            let today = chrono::Local::now().format("%Y-%m-%d").to_string();
            edit_dates(&ui, |d| d.push(SubjectDate { kind: "exam".into(), label: String::new(), date: today }));
        }
    });
    let w = ui.as_weak();
    st.on_ed_remove_date(move |i| {
        if let Some(ui) = w.upgrade() {
            edit_dates(&ui, |d| {
                if (i as usize) < d.len() {
                    d.remove(i as usize);
                }
            });
        }
    });
    let w = ui.as_weak();
    st.on_ed_date_kind(move |i, k| {
        if let Some(ui) = w.upgrade() {
            edit_dates(&ui, |d| {
                if let Some(x) = d.get_mut(i as usize) {
                    x.kind = ["mock", "exam", "deadline"].get(k as usize).unwrap_or(&"exam").to_string();
                }
            });
        }
    });
    st.on_ed_date(move |i, t| {
        // Kept without redrawing, so typing in the field isn't interrupted.
        with(|s| {
            if let Some((_, d)) = &mut s.editing
                && let Some(x) = d.dates.get_mut(i as usize)
            {
                x.date = t.trim().to_string();
            }
        });
    });
    let w = ui.as_weak();
    st.on_remove_subject(move |id| {
        let Some(ui) = w.upgrade() else { return };
        let name = with(|s| s.view.as_ref().and_then(|v| v.subject(id as i64)).map(|x| x.subject.name.clone()));
        if let Some(n) = name {
            with(|s| s.removing = Some(id as i64));
            ui.global::<StudyStore>().set_confirm(format!("Remove {n}?").into());
        }
    });
    let c = ctx.clone();
    st.on_confirmed(move |yes| {
        let Some(ui) = c.ui.upgrade() else { return };
        ui.global::<StudyStore>().set_confirm("".into());
        let Some(id) = with(|s| s.removing.take()) else { return };
        if yes {
            c.api(move |cl| api::delete_subject(cl, id), |ui, ctx, r| match r {
                Ok(_) => load(ctx),
                Err(e) => crate::features::shell::toast(ui, &format!("Couldn’t remove that subject. {}", e.message), true),
            });
        }
    });

    // Cards
    let c = ctx.clone();
    st.on_card_subject_picked(move |_| {
        if let Some(ui) = c.ui.upgrade() {
            load_cards(&ui, &c);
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
    st.on_grade(move |g| {
        let Some(id) = with(|s| s.due.first().map(|c| c.id)) else { return };
        let g = g.to_string();
        c.api(move |cl| api::review(cl, id, &g), move |ui, ctx, r| match r {
            Ok(_) => {
                // A session finished (every due card done): how many, for the little comments.
                let finished = with(|s| {
                    s.reviewed += 1;
                    let last = s.due.len() == 1;
                    let n = s.reviewed;
                    if last {
                        s.reviewed = 0;
                    }
                    last.then_some(n)
                });
                if let Some(n) = finished {
                    let subject = practice_subject(ui);
                    crate::features::remarks::report("study", kith_core::remarks::RemarkEvent { kind: "study.flashcards".into(), n: Some(n), subject_id: subject, ..Default::default() });
                }
                with(|s| {
                    if s.due.first().is_some_and(|c| c.id == id) {
                        s.due.remove(0);
                    }
                    s.flipped = false;
                });
                render_cards(ui);
                load(ctx);
            }
            Err(e) => crate::features::shell::toast(ui, &format!("Couldn’t save that card. {}", e.message), true),
        });
    });
    let c = ctx.clone();
    st.on_generate(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let st = ui.global::<StudyStore>();
        st.set_cards_msg("Making cards on Low power…".into());
        let topic = st.get_topic().to_string();
        let subject = card_subject(&ui);
        c.api(move |cl| api::generate(cl, subject, &topic, 12), |ui, ctx, r| {
            let st = ui.global::<StudyStore>();
            match r {
                Ok(n) => {
                    st.set_cards_msg(format!("Added {n} cards.").into());
                    st.set_topic("".into());
                    load_cards(ui, ctx);
                    load(ctx);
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
        let st = ui.global::<StudyStore>();
        let (front, back) = (st.get_front().to_string(), st.get_back().to_string());
        let subject = card_subject(&ui);
        c.api(move |cl| api::add_card(cl, subject, &front, &back), |ui, ctx, r| match r {
            Ok(_) => {
                let st = ui.global::<StudyStore>();
                st.set_front("".into());
                st.set_back("".into());
                load_cards(ui, ctx);
                load(ctx);
            }
            Err(e) => crate::features::shell::toast(ui, &format!("Couldn’t add that card. {}", e.message), true),
        });
    });

    // Practice
    let c = ctx.clone();
    st.on_ask_question(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let st = ui.global::<StudyStore>();
        let Some(subject) = practice_subject(&ui) else { return };
        st.set_pr_busy(true);
        st.set_pr_msg("".into());
        st.set_has_marked(false);
        st.set_answer("".into());
        let (topic, marks) = (st.get_pr_topic().to_string(), st.get_pr_marks() as i64);
        c.api(move |cl| api::practice(cl, subject, &topic, marks), |ui, _ctx, r| {
            let st = ui.global::<StudyStore>();
            match r {
                Ok(q) => {
                    st.set_has_q(true);
                    st.set_q_eyebrow(format!("{} marks · {}", q.marks, q.command_word).into());
                    st.set_q_text(q.question.as_str().into());
                    with(|s| s.question = Some(q));
                }
                Err(e) => {
                    let w = words(ui, &e);
                    st.set_pr_msg(w.into());
                }
            }
            st.set_pr_busy(false);
        });
    });
    let c = ctx.clone();
    st.on_mark(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let st = ui.global::<StudyStore>();
        let (Some(subject), Some(q)) = (practice_subject(&ui), with(|s| s.question.clone())) else { return };
        st.set_pr_busy(true);
        let answer = st.get_answer().to_string();
        c.api(move |cl| api::mark(cl, subject, &q, &answer), move |ui, _ctx, r| {
            let st = ui.global::<StudyStore>();
            match r {
                Ok(m) => {
                    crate::features::remarks::report("study", kith_core::remarks::RemarkEvent { kind: "study.quiz".into(), n: Some(m.score as i64), of: Some(m.out_of as i64), subject_id: Some(subject), ..Default::default() });
                    st.set_has_marked(true);
                    st.set_score(format!("{} / {}", m.score, m.out_of).into());
                    st.set_points(model(m.points.iter().map(|p| StudyPoint { text: p.point.as_str().into(), met: p.met }).collect()));
                    st.set_next_step(m.next_step.as_str().into());
                    st.set_encouragement(m.encouragement.as_str().into());
                }
                Err(e) => {
                    let w = words(ui, &e);
                    st.set_pr_msg(w.into());
                }
            }
            st.set_pr_busy(false);
        });
    });

    // Ask Pip
    let w = ui.as_weak();
    st.on_ask_subject_picked(move |_| {
        if let Some(ui) = w.upgrade() {
            render(&ui);
        }
    });
    let w = ui.as_weak();
    st.on_ask_coursework_toggled(move |v| {
        with(|s| s.ask_coursework = v);
        if let Some(ui) = w.upgrade() {
            render(&ui);
        }
    });
    let c = ctx.clone();
    st.on_ask_in_chat(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let st = ui.global::<StudyStore>();
        let i = st.get_ask_subject() as usize;
        let subj = with(|s| s.view.as_ref().and_then(|v| i.checked_sub(1).and_then(|i| v.subjects.get(i)).cloned()));
        let coursework = st.get_ask_coursework();
        let label = format!("Studying{}{}", subj.as_ref().map(|s| format!(" {}", s.subject.name)).unwrap_or_default(), if coursework { " · coursework" } else { "" });
        if let Some(cx) = kith_core::chat::ChatContext::ask("study", subj.as_ref().map(|s| s.id), coursework, &label) {
            crate::features::chat::ask(&ui, &c, cx);
        }
    });

    // Help log: the Mac's print panel (print it, or save it as a PDF), as the web's window.print().
    let c = ctx.clone();
    st.on_print_log(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        let st = ui.global::<StudyStore>();
        let n = st.get_pip_name().to_string();
        let entries: Vec<print::Entry> = st
            .get_log()
            .iter()
            .map(|l| print::Entry { subject: l.subject.to_string(), when: l.when.to_string(), asked: l.asked.to_string(), help: l.help.to_string() })
            .collect();
        let intro = format!("Every time you asked {n} for help with coursework. Show this to your teacher if they ask how you used AI. {n} only explained, asked questions and gave feedback.");
        if !print::print("Help log", &print::rtf(&intro, "Nothing yet.", &entries)) {
            // No print panel on this computer: the clipboard, to paste into a document.
            let text: Vec<String> = entries.iter().map(|l| format!("{} · {}\nAsked: {}\n{}\n", l.subject, l.when, l.asked, l.help)).collect();
            c.services.desktop.copy_text(&text.join("\n"));
            crate::features::shell::toast(&ui, "Copied your help log. Paste it into a document to print it.", false);
        }
    });
}

/// Someone signed in (`me` says who): load what this area shows.
pub fn signed_in(ui: &AppWindow, ctx: &Ctx, me: &kith_core::types::Me) {
    let st = ui.global::<StudyStore>();
    st.set_pip_name(if me.profile.name.is_empty() { "Pip".into() } else { me.profile.name.as_str().into() });
    focus_stop(ui);
    with(|s| *s = State::default());
    render(ui);
    load(ctx);
}

#[cfg(test)]
mod tests {
    #[test]
    fn dates_read_like_the_web() {
        assert_eq!(super::day("2026-11-28"), "Sat 28 Nov");
        assert_eq!(super::day("nonsense"), "nonsense");
        assert!(super::when(1_795_888_430_000.0).contains("2026"));
    }
}
