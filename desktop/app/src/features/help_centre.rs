//! Help (the web's KidHelp in HelpCentre.tsx): the topics and their short answers, searching them,
//! and which question is open. Screen: ui/screens/help-centre.slint.
//!
//! The answers are the web's words, as Markdown (its <b> is **bold** here), drawn by md.rs.

use crate::runtime::Ctx;
use crate::{AppWindow, HelpCentreStore, HelpItem, HelpTopic};
use slint::{ComponentHandle, ModelRc, VecModel};
use std::cell::RefCell;

pub struct Item {
    pub q: String,
    pub a: String,
    pub words: &'static str,
}

pub struct Topic {
    pub icon: &'static str,
    pub title: String,
    pub items: Vec<Item>,
}

fn item(q: impl Into<String>, a: impl Into<String>, words: &'static str) -> Item {
    Item { q: q.into(), a: a.into(), words }
}

/// The child's topics, with Pip's name (`n`) and the grown-up's (`g`).
pub fn topics(n: &str, g: &str) -> Vec<Topic> {
    vec![
        Topic {
            icon: "heart",
            title: format!("About {n}"),
            items: vec![
                item(format!("Is {n} a real person?"), format!("No. {n} is an AI: a computer program that’s good at chatting. It isn’t a person, and it can get things wrong sometimes, so check important stuff."), "ai robot human"),
                item(format!("Where does {n} live?"), "On your family’s home server, a computer at home. Not out on the internet.", ""),
                item(format!("Can I change {n}’s name or personality?"), format!("Yes! Settings › Edit {n}. You can change the name, personality and voice any time. You can also write {n}’s soul in its profile (tap {n}’s picture › Who {n} is)."), "rename voice look"),
            ],
        },
        Topic {
            icon: "shield",
            title: "Privacy and safety".into(),
            items: vec![
                item(format!("Can {g} read my chats?"), format!("No. Your everyday chats are between you and {n}. {g} sees how much energy is used, the weekly summary you both see, and anything {n} is worried about."), "private secret mum dad parent see"),
                item(format!("What if {n} is worried about me?"), format!("{n} will **tell you first**, then let {g} know. You won’t be in trouble. It’s to keep you safe."), "report tell"),
                item("What’s Grown-up?", format!("It’s on every screen. Tap it to message {g}, or call Childline (0800 1111, free, any time) or 999 if you’re in danger."), "help emergency childline 999"),
                item("What does the heartbeat do?", format!("Every half hour, {n} has a quick look at what’s coming up, like reminders and exams. Usually it does nothing. Sometimes it sends one gentle check-in. Never at night."), "heartbeat scheduled"),
            ],
        },
        Topic {
            icon: "battery",
            title: "Energy".into(),
            items: vec![
                item("What’s Full power and Low power?", format!("{n} has energy each week. On Full power it’s at its smartest. When energy gets low it switches to Low power: still there to chat, just a bit simpler. It tops up again on its own."), "usage battery"),
                item("How do I see how much is left?", "Type **/usage** in chat, or look in Settings.", ""),
            ],
        },
        Topic {
            icon: "chat2",
            title: "Chatting".into(),
            items: vec![
                item("What are side chats?", "A separate chat for a different topic, so you don’t lose your place. Tap any message › Side chat from here, or type **/new**.", "thread split"),
                item("What can I type after /?", format!("Type **/** in chat to see everything: **/usage**, **/skills**, **/connectors**, **/memory**, **/help** and any commands {g} made for you."), "commands slash"),
                item(format!("Can {n} remember things?"), format!("Yes, things that matter, like a test coming up, but {n} always asks first and only remembers it if you tap yes. {n} can’t change or forget memories itself: you can see and delete them in Settings › What {n} remembers, or type **/memory**."), "memory forget"),
                item("Can we talk out loud?", format!("Yes: tap the phone button to call {n}. It listens, and talks back in the voice you picked."), "call voice talk"),
            ],
        },
        Topic {
            icon: "desk",
            title: format!("{n}’s desk"),
            items: vec![
                item("What’s the desk?", format!("{n}’s own little computer at home. It makes things you ask for there: quizzes, stories, games, flashcards. Tap {n}’s picture to see it."), ""),
                item("Can I use the browser?", "Yes: Take over on the desk’s bottom bar lets you click and type. Some sites are blocked, and signing in isn’t allowed.", "web internet"),
            ],
        },
        Topic {
            icon: "study",
            title: "School".into(),
            items: vec![
                item(format!("Will {n} do my homework?"), format!("{n} helps you **learn** it: hints, explanations, quizzes. For coursework it only gives feedback and asks questions. That way it’s really your work."), "coursework cheat"),
                item("How do I revise with it?", format!("Open Study: add your subjects and exam dates, and {n} makes a gentle plan, flashcards and practice questions."), ""),
            ],
        },
        Topic {
            icon: "bell",
            title: "Notifications".into(),
            items: vec![item("How do I turn them on?", "Settings › Notifications. On an iPhone, add Kith to your Home Screen first (Share › Add to Home Screen).", "iphone push")],
        },
    ]
}

/// The topics with only the questions that match (all of them when the search is empty).
pub fn search<'a>(all: &'a [Topic], q: &str) -> Vec<(&'a Topic, Vec<&'a Item>)> {
    let t = q.trim().to_lowercase();
    all.iter()
        .map(|tp| {
            let items: Vec<&Item> = tp.items.iter().filter(|it| t.is_empty() || format!("{} {} {}", it.q, it.a.replace("**", ""), it.words).to_lowercase().contains(&t)).collect();
            (tp, items)
        })
        .filter(|(_, items)| !items.is_empty())
        .collect()
}

thread_local! {
    static OPEN: RefCell<String> = const { RefCell::new(String::new()) };
}

fn render(ui: &AppWindow, ctx: &Ctx) {
    let me = ctx.session.me().unwrap_or_default();
    let n = if me.profile.name.is_empty() { "Pip".to_string() } else { me.profile.name };
    let g = if me.parent_label.is_empty() { "your grown-up".to_string() } else { me.parent_label };
    let all = topics(&n, &g);
    let hs = ui.global::<HelpCentreStore>();
    let q = hs.get_query().to_string();
    let open = OPEN.with(|o| o.borrow().clone());
    let shown: Vec<HelpTopic> = search(&all, &q)
        .into_iter()
        .map(|(tp, items)| HelpTopic {
            icon: tp.icon.into(),
            title: tp.title.as_str().into(),
            items: ModelRc::new(VecModel::from(
                items
                    .iter()
                    .map(|it| {
                        let key = format!("{}|{}", tp.title, it.q);
                        HelpItem { open: !q.trim().is_empty() || key == open, key: key.into(), q: it.q.as_str().into(), a: crate::md::rows(&it.a) }
                    })
                    .collect::<Vec<_>>(),
            )),
        })
        .collect();
    hs.set_topics(ModelRc::new(VecModel::from(shown)));
}

pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    let hs = ui.global::<HelpCentreStore>();
    let c = ctx.clone();
    hs.on_search(move |_| {
        if let Some(ui) = c.ui.upgrade() {
            render(&ui, &c);
        }
    });
    let c = ctx.clone();
    hs.on_toggle(move |key| {
        OPEN.with(|o| {
            let mut o = o.borrow_mut();
            *o = if *o == key.as_str() { String::new() } else { key.to_string() };
        });
        if let Some(ui) = c.ui.upgrade() {
            render(&ui, &c);
        }
    });
}

pub fn signed_in(ui: &AppWindow, ctx: &Ctx, _me: &kith_core::types::Me) {
    OPEN.with(|o| o.borrow_mut().clear());
    ui.global::<HelpCentreStore>().set_query("".into());
    render(ui, ctx);
}

/// A section came into view.
pub fn shown(ui: &AppWindow, ctx: &Ctx, id: &str) {
    if id == "help-centre" {
        render(ui, ctx);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn searching_finds_answers_and_extra_words() {
        let all = topics("Pip", "your grown-up");
        assert_eq!(search(&all, "").len(), 7);
        let r = search(&all, "childline");
        assert_eq!(r.len(), 1);
        assert_eq!(r[0].1[0].q, "What’s Grown-up?");
        assert!(search(&all, "MUM").iter().any(|(_, i)| i.iter().any(|x| x.q == "Can your grown-up read my chats?")));
        assert!(search(&all, "zzzz nothing").is_empty());
    }
}
