//! Help (the web's KidHelp in HelpCentre.tsx, and ParentHelp for Kith Parent): the topics and their short answers, searching them,
//! and which question is open. Screen: ui/screens/help-centre.slint.
//!
//! The answers are the web's words, as Markdown (its <b> is **bold** here), drawn by md.rs.

use crate::runtime::Ctx;
use crate::{AppWindow, HelpCentreStore, HelpItem, HelpTopic, ParentStore};
use kith_core::types::AppHint;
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

/// The grown-up's topics (the web's ParentHelp), with Pip's name (`n`) and the child's (`child`).
/// The web's <code> is `code` here, its <b> **bold**, and its paragraphs blank-line apart.
pub fn parent_topics(n: &str, child: &str) -> Vec<Topic> {
    vec![
        Topic {
            icon: "home",
            title: "Getting started".into(),
            items: vec![
                item("What do I need to set up?", "Kith runs with Docker Compose on your home server. In **.env**: `KITH_SESSION_SECRET`, `KITH_DESK_TOKEN` and `KITH_SECRET_KEY` (each `openssl rand -hex 32`), `KITH_PUBLIC_URL`, and sign-in (Pocket ID, below). Then `docker compose up -d`.\n\nThen add the Anthropic API key in Settings › Claude. The full walkthrough is in `docs/setup.md`.", "install docker env"),
                item("Where does the Anthropic API key go?", "Settings › Claude. It’s checked with Anthropic, stored encrypted with `KITH_SECRET_KEY` and never shown again (only the last four characters). It overrides `ANTHROPIC_API_KEY` in .env.\n\nUse an **API organisation** under Anthropic’s Commercial Terms, and set a monthly spend limit in the Console as your real safety net (see `docs/minors-policy.md`).", "api key claude anthropic console"),
                item("How do sign-ins work (Pocket ID)?", "Sign-in is OpenID Connect, set in .env because changing it from inside the app could lock you out: `KITH_OIDC_ISSUER`, `KITH_OIDC_CLIENT_ID` (and secret, or a public client with PKCE).\n\nRoles come from Pocket ID groups (`KITH_OIDC_CHILD_GROUP`, `KITH_OIDC_PARENT_GROUP`) or from listed emails/user IDs. Unverified emails are ignored unless `KITH_OIDC_TRUST_EMAIL` is set. Signing out also signs out of Pocket ID.", "oidc login groups passkey"),
            ],
        },
        Topic {
            icon: "fire",
            title: "Budgets and power".into(),
            items: vec![
                item("How do Full power and Low power switch?", "**Full power** (`claude-sonnet-5-5`) is used while more than your “Low power below” % is left in both this week’s chat budget and the current window (default 5 hours, with rollover from quieter windows).\n\n**Low power** (`claude-haiku-5-5`) takes over when either runs low, and Full power comes back on its own as the window frees up or the week resets. Study always uses Low power. At the monthly **hard stop** everything rests (Grown-up? still works).", "sonnet haiku model money"),
                item("How is the money split?", "The weekly budget is split between chat and calls, and the desk (Studio, browsing, journal, heartbeat). The desk gets a daily slice; unused days roll on within the week. The Overview shows spending, a month projection and where it went.", ""),
            ],
        },
        Topic {
            icon: "shield",
            title: "Safety and reports".into(),
            items: vec![
                item("What gets reported to me?", format!("Every message is checked (fixed rules plus a safety model). If something needs you, {n} **tells {child} first**, then sends a report at its level: **Right now**, **Today** or **Just so you know**, through your reporters (e.g. Home Assistant). {child} sees the same list.\n\nUse “Send a test” under Reports to check delivery."), "report alert notify"),
                item("What are safeguards?", format!("Rules that always come first, ahead of the soul and personality {child} writes, and ahead of any skill. Built-in ones are always on; add your family’s own in Settings › Safeguards. They’re not shown on {child}’s profile."), "rules"),
                item("Can I read their chats?", format!("No, by design. You see money, reports, the weekly summary you both see, the desk, tools used, and the heartbeat log. That trust is what makes {child} willing to talk to {n} about hard things."), "privacy"),
                item("How long is data kept?", "Chats (and their archived history) are deleted after your retention setting (max 30 days). Reports, weekly summaries and the journal are kept for a year. Spending for about 13 months.", "retention delete"),
            ],
        },
        Topic {
            icon: "heart",
            title: "Heartbeat".into(),
            items: vec![
                item("What is the heartbeat?", format!("Every 30 minutes, always (it can’t be switched off), {n} looks at what’s coming up (reminders, exam dates, things it made, things {child} mentioned) against your checklist in Settings › Heartbeat, and decides if anything needs doing. Usually nothing.\n\nWhen something does, it sends **one gentle check-in** (within your daily limit, never in quiet hours, never while they’re chatting, safety-checked) or writes a line in its journal."), "muse schedule"),
                item("What does it cost?", "Very little: it runs on Low power from the desk’s budget, beats “asleep” in quiet hours without calling Claude, and skips calling Claude when nothing has changed since the last beat. Recent beats are listed under Settings › Heartbeat.", ""),
            ],
        },
        Topic {
            icon: "desk",
            title: "The desk and its browser".into(),
            items: vec![
                item("What is the desk?", format!("A locked-down container where {n} makes things (games, quizzes, stories, slides). It has no internet except its browser, and can’t touch the rest of your network."), ""),
                item("How does the browser stay safe?", format!("The whole web minus a block list (categories, your own list, and a public list fetched daily), enforced in three places: the server, the desk browser and the egress proxy. {n} only reads, stops at robot checks, and every page is safety-checked and logged.\n\nWhen someone takes over they can click and type, but sign-ins are blocked. You can clear its saved data in Settings › Browser."), "block list proxy captcha"),
            ],
        },
        Topic {
            icon: "sparkle",
            title: "Connectors and skills".into(),
            items: vec![
                item("What are connectors?", format!("Things {n} can use beyond chat. They’re MCP servers (Home Assistant, Kin, or any other) unless you choose a specific API instead. You check each server’s tools and approve the ones {n} may use; read-only ones are suggested, and a tool the server adds or changes later waits for you to look again. https only, except on your home network if you tick it. Each is “look only” or “can act”; anything that spends money, messages people or posts online is never offered. Tokens stay on the server. {child} sees what’s on."), "mcp safe mcp home assistant tools review changed"),
                item("What can it do in my child’s Google account?", format!("By default it only saves what it makes into a Kith folder in their own Drive. In Connections › Google you can also switch on, separately: editing Docs, Sheets and Slides they pick (or Kith made), their Google Calendar, and a Homework list in Google Tasks.\n\nEvery change is shown to {child} first as a short summary, and only happens when they tap Yes. Google keeps every version of an edited file. Coursework is never edited. Calendar events never have guests, and Kith only changes events it added. Nothing is ever deleted, shared or emailed, and Gmail, contacts and photos are never used. Every read and write is in the tool log. Setup steps are in docs/google.md."), "google drive docs sheets slides calendar tasks homework edit"),
                item("What are skills and /commands?", format!("How-tos you write (Skills page). {n} sees each name and when to use it, and loads the full text only when relevant. Give one a command and {child} can type it in chat, e.g. `/quiz`.\n\nBuilt-in commands (`/usage`, `/connectors`, `/skills`, `/reload-skills`, `/memory`…) show a card without using energy."), "skill command slash"),
            ],
        },
        Topic {
            icon: "bell",
            title: "Notifications".into(),
            items: vec![
                item("How do I get notifications myself?", format!("Settings › Notifications to you › “Let notifications reach this device”, on each phone or computer you want them on (they’re separate from {child}’s). Choose which reports reach you: “Right now” is on by default and comes through even in quiet hours; “Today” and “Just so you know” are off by default, and wait until quiet hours end. You can also get the weekly summary and budget alerts.\n\nBy default the lock screen only says something needs you. Turn on “Show the report’s one-line summary” if you’d rather see it there. {child}’s chat text is never sent."), "push alert phone parent"),
                item("Why does my Dock or Home Screen app say “Kith” instead of “Kith Parent”?", "An installed app keeps the name it was installed with. Sign in as the parent first, then add it (Safari › File › Add to Dock, or Share › Add to Home Screen on iPhone). If you added it before this change, remove it and add it again.", "name dock home screen install title"),
                item("Why aren’t notifications working?", format!("They need VAPID keys in .env (`KITH_VAPID_PUBLIC_KEY`, `KITH_VAPID_PRIVATE_KEY`). On an iPhone, Kith must be added to the Home Screen first. {child} chooses which kinds they get in Settings › Notifications."), "push vapid iphone"),
            ],
        },
        Topic {
            icon: "warn",
            title: "Troubleshooting".into(),
            items: vec![
                item(format!("{n} says it isn’t switched on yet"), "No API key is set. Add it in Settings › Claude (needs `KITH_SECRET_KEY`).", ""),
                item("The desk can’t save (EACCES)", "The desk volume belongs to an older user. Run the one-off fix in `docs/setup.md` (chown the desk volume to uid 1001).", ""),
                item("A site won’t open in the desk browser", "It may be on a block list, need sign-in (blocked), or show a robot check. Check “Every page today” on the desk.", ""),
            ],
        },
    ]
}

/// The topics with only the questions that match (all of them when the search is empty).
pub fn search<'a>(all: &'a [Topic], q: &str) -> Vec<(&'a Topic, Vec<&'a Item>)> {
    let t = q.trim().to_lowercase();
    all.iter()
        .map(|tp| {
            let items: Vec<&Item> = tp.items.iter().filter(|it| t.is_empty() || format!("{} {} {}", it.q, it.a.replace("**", "").replace('`', ""), it.words).to_lowercase().contains(&t)).collect();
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
    let all = if me.role == AppHint::Parent {
        // The parent view's names (the overview sets them; "your child" until it has).
        let ps = ui.global::<ParentStore>();
        parent_topics(&ps.get_pip_name(), &ps.get_child_name())
    } else {
        let g = if me.parent_label.is_empty() { "your grown-up".to_string() } else { me.parent_label };
        topics(&n, &g)
    };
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

    #[test]
    fn the_parent_help_has_the_webs_topics() {
        let all = parent_topics("Pip", "Sam");
        assert_eq!(all.len(), 8);
        assert_eq!(all.iter().map(|t| t.items.len()).sum::<usize>(), 22);
        assert_eq!(all[7].items[0].q, "Pip says it isn’t switched on yet");
        // Code words are searchable without their backticks.
        let r = search(&all, "kith_vapid_public_key");
        assert_eq!(r.len(), 1);
        assert_eq!(r[0].1[0].q, "Why aren’t notifications working?");
        assert!(search(&all, "captcha").iter().any(|(_, i)| i.iter().any(|x| x.q == "How does the browser stay safe?")));
    }
}
