//! What the live desk shows, as one value the app keeps on the UI thread: the stream's messages
//! folded in (client/src/desktop/Desktop.tsx's state), and the words the desktop, its taskbar and
//! the browser window show for it (Desktop.tsx, BrowserApp.tsx, apps.tsx). Pure, so it's tested here.

use crate::desk_stream::{BlockedPage, Cursor, Hello, LinkStatus, Notify, ServerMsg, State, SPECIAL_KEYS};
use crate::types::Job;

/// What the app should do after a message.
#[derive(Clone, Debug, PartialEq)]
pub enum Effect {
    /// The desk's files changed: reload GET /api/desk.
    ReloadDesk,
    /// A notification came: show it as a toast (by id) for 7 seconds.
    Toast(String),
    /// An error to show for 5 seconds.
    Error,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Live {
    pub status: LinkStatus,
    pub hello: Option<Hello>,
    pub state: Option<State>,
    pub cursor: Option<Cursor>,
    pub presence: Vec<String>,
    pub jobs: Vec<Job>,
    /// Up to 3, newest last.
    pub toasts: Vec<Notify>,
    /// Up to 30, newest first.
    pub inbox: Vec<Notify>,
    pub error: String,
    blocked_nav: Option<Box<BlockedPage>>,
    dismissed: Option<String>,
}

impl Default for Live {
    fn default() -> Self {
        Live { status: LinkStatus::Connecting, hello: None, state: None, cursor: None, presence: vec![], jobs: vec![], toasts: vec![], inbox: vec![], error: String::new(), blocked_nav: None, dismissed: None }
    }
}

impl Live {
    pub fn apply(&mut self, m: ServerMsg) -> Option<Effect> {
        match m {
            ServerMsg::Hello(h) => self.hello = Some(h),
            ServerMsg::State(s) => {
                if self.state.as_ref().and_then(|old| old.blocked.as_ref()) != s.blocked.as_ref() {
                    self.dismissed = None;
                    self.blocked_nav = None;
                }
                self.state = Some(s);
            }
            ServerMsg::Cursor(c) => self.cursor = Some(c),
            ServerMsg::Presence { watching } => self.presence = watching,
            ServerMsg::Jobs { jobs } => self.jobs = jobs,
            ServerMsg::Files => return Some(Effect::ReloadDesk),
            ServerMsg::Notify(n) => {
                let id = n.id.clone();
                self.inbox.retain(|x| x.id != id);
                self.inbox.insert(0, n.clone());
                self.inbox.truncate(30);
                self.toasts.retain(|x| x.id != id);
                self.toasts.push(n);
                if self.toasts.len() > 3 {
                    self.toasts.remove(0);
                }
                return Some(Effect::Toast(id));
            }
            ServerMsg::Error { blocked: Some(page), .. } => {
                self.blocked_nav = Some(page);
                self.error.clear();
                self.dismissed = None;
            }
            ServerMsg::Error { message, .. } => {
                self.error = message;
                return Some(Effect::Error);
            }
            ServerMsg::Driving { .. } | ServerMsg::Pong { .. } | ServerMsg::Unknown => {}
        }
        None
    }

    pub fn blocked_page(&self) -> Option<&BlockedPage> {
        self.blocked_nav.as_deref().or_else(|| self.state.as_ref()?.blocked.as_deref())
            .filter(|page| self.dismissed.as_ref() != Some(&page.url))
    }

    pub fn dismiss_block(&mut self) {
        self.blocked_nav = None;
        self.dismissed = self.state.as_ref().and_then(|s| s.blocked.as_ref()).map(|page| page.url.clone());
    }

    pub fn may_ask(&self) -> bool {
        self.hello.as_ref().is_some_and(|h| h.role == "child") && self.blocked_page().is_some_and(|page| {
            page.can_ask && !page.locked && !page.ask.as_ref().is_some_and(|a| a.status == "open")
        })
    }

    pub fn drop_toast(&mut self, id: &str) {
        self.toasts.retain(|t| t.id != id);
    }

    pub fn you(&self) -> &str {
        self.hello.as_ref().map(|h| h.you.as_str()).unwrap_or("")
    }
    pub fn driver(&self) -> Option<&str> {
        self.state.as_ref().and_then(|s| s.driver.as_deref()).filter(|d| !d.is_empty())
    }
    /// This person has taken over the browser.
    pub fn driving(&self) -> bool {
        self.driver().is_some_and(|d| d == self.you())
    }
    pub fn someone_else(&self) -> bool {
        self.driver().is_some() && !self.driving()
    }
    pub fn busy(&self) -> bool {
        self.state.as_ref().is_some_and(|s| s.busy)
    }
    /// The browser is asleep (only once the desk has said so).
    pub fn asleep(&self) -> bool {
        self.state.as_ref().is_some_and(|s| !s.running)
    }
    /// Browsing is switched on (the grown-up can switch it off).
    pub fn enabled(&self) -> bool {
        self.hello.as_ref().map(|h| h.browsing.enabled).or(self.state.as_ref().map(|s| s.browsing.enabled)).unwrap_or(true)
    }
    /// The shield chip: "Safe list" or "Filtered".
    pub fn mode_words(&self) -> &'static str {
        let m = self.hello.as_ref().map(|h| h.browsing.mode.as_str()).or(self.state.as_ref().map(|s| s.browsing.mode.as_str())).unwrap_or("");
        if m == "safelist" { "Safe list" } else { "Filtered" }
    }
    pub fn working(&self) -> Option<&Job> {
        self.jobs.iter().find(|j| j.status == "working")
    }
    /// Who else is watching.
    pub fn others(&self) -> Vec<String> {
        self.presence.iter().filter(|p| p.as_str() != self.you()).cloned().collect()
    }
    /// The pointer to draw over the picture (not this person's own while driving).
    pub fn remote_cursor(&self) -> Option<&Cursor> {
        self.cursor.as_ref().filter(|c| !(self.driving() && c.by == "person"))
    }

    /// The taskbar's line about what's happening.
    pub fn now_line(&self, name: &str, activity: &str) -> String {
        if self.driving() {
            return "you’re driving the browser".into();
        }
        if let Some(d) = self.driver() {
            return format!("{d} is driving the browser");
        }
        if let Some(w) = self.working() {
            return if activity.is_empty() { format!("making {}", w.title) } else { format!("making {} · {activity}", w.title) };
        }
        if self.busy() {
            let t = self.state.as_ref().map(|s| s.title.as_str()).unwrap_or("");
            return format!("reading {}", if t.is_empty() { "a page" } else { t });
        }
        format!("{name}’s desk is quiet")
    }
    /// The taskbar's dot is lit.
    pub fn lively(&self) -> bool {
        self.working().is_some() || self.busy() || self.driver().is_some()
    }

    /// The address bar while watching.
    pub fn address(&self) -> String {
        let url = self.state.as_ref().map(|s| s.url.as_str()).unwrap_or("");
        if !url.is_empty() {
            return url.strip_prefix("https://").unwrap_or(url).to_string();
        }
        if self.state.as_ref().is_some_and(|s| !s.tabs.is_empty()) { "Home".into() } else { "nothing open".into() }
    }

    /// The words over the browser's screen when there's no picture to show: (bold, plain).
    pub fn note(&self, name: &str, parent_label: &str, has_picture: bool) -> Option<(String, String)> {
        if !self.enabled() {
            return Some((String::new(), format!("{parent_label} has switched browsing off.")));
        }
        if self.asleep() {
            return Some((format!("{name}’s browser is asleep."), format!("It wakes when {name} looks something up for you, or when you take over.")));
        }
        if !has_picture {
            let quiet = self.state.as_ref().is_some_and(|s| !s.streaming && s.tabs.is_empty());
            return Some((String::new(), if quiet { format!("{name} only browses when it’s looking something up for you.") } else { "Connecting…".into() }));
        }
        None
    }

    /// A flag along the bottom of the screen: (icon, words).
    pub fn flag(&self, name: &str) -> Option<(&'static str, String)> {
        let s = self.state.as_ref()?;
        if s.withheld {
            return Some(("heart", format!("That page was held back because it wasn’t safe. Grown-up? and chat with {name} are here if you need them.")));
        }
        if s.robot_check {
            let t = if self.driving() {
                format!("This site wants a robot check. {name} always stops at these; you can do it yourself.")
            } else {
                format!("This site put up a robot check. {name} stops at those and never tries to get past them.")
            };
            return Some(("shield", t));
        }
        if s.sign_in {
            return Some(("lock", format!("This page asks for a password. Signing in isn’t allowed on {name}’s computer.")));
        }
        None
    }

    /// The line under the browser: (bold, the rest).
    pub fn foot(&self, name: &str) -> (String, String) {
        if self.driving() {
            return ("You’re driving.".into(), " Click, scroll and type on the page. Blocked sites won’t open and signing in isn’t allowed. Everyone watching sees what you do.".into());
        }
        if let Some(d) = self.driver() {
            return (format!("{d} is driving."), " You’re watching live.".into());
        }
        if let Some(s) = self.state.as_ref().filter(|s| s.busy) {
            let reading = if s.title.is_empty() { format!("{name} is reading.") } else { format!("{name} is reading “{}”.", s.title) };
            let why = if !s.why.is_empty() && !s.why.starts_with("taken over") { format!(" You asked “{}”.", s.why) } else { String::new() };
            return (reading, format!("{why} {name} only reads: it never types, signs in or downloads."));
        }
        (String::new(), format!("{name} only reads: it never types, signs in or downloads, and it stops at robot checks. Every page is logged."))
    }

    /// The take-over button's words (None when browsing is off).
    pub fn drive_words(&self, name: &str) -> Option<String> {
        if !self.enabled() {
            return None;
        }
        Some(if self.driving() {
            format!("Give back to {name}")
        } else if let Some(d) = self.driver() {
            format!("Take over from {d}")
        } else {
            "Take over".into()
        })
    }
}

/// A tab's label.
pub fn tab_label(title: &str, url: &str) -> String {
    if !title.is_empty() {
        title.to_string()
    } else if !url.is_empty() {
        url.strip_prefix("https://").unwrap_or(url).to_string()
    } else {
        "Home".into()
    }
}

/// The to-do list: failed jobs only for a day.
pub fn todo_jobs(jobs: &[Job], now_ms: f64) -> Vec<Job> {
    jobs.iter().filter(|j| j.status != "failed" || now_ms - j.ts < 86_400_000.0).cloned().collect()
}

pub fn job_icon(status: &str) -> &'static str {
    match status {
        "done" => "check",
        "working" => "hourglass",
        "failed" => "close",
        _ => "clock",
    }
}

/// A toast's title less " is ready" (the window it opens is named after the thing).
pub fn ready_title(t: &str) -> String {
    t.strip_suffix(" is ready").unwrap_or(t).to_string()
}

/// A key press while driving, as the page takes it.
#[derive(Clone, Debug, PartialEq)]
pub enum KeyIn {
    Key(&'static str),
    Text(String),
}

/// Slint's key text (control characters and the Mac's private-use arrows) → a key the page takes,
/// or text. None for anything else (shortcuts are never sent).
pub fn key_in(text: &str, shift: bool) -> Option<KeyIn> {
    let mut cs = text.chars();
    let c = cs.next()?;
    if cs.next().is_some() {
        return text.chars().all(|c| !c.is_control()).then(|| KeyIn::Text(text.to_string()));
    }
    let named = match c {
        '\n' | '\r' => "Enter",
        '\u{8}' => "Backspace",
        '\u{7f}' => "Delete",
        '\t' | '\u{19}' => "Tab",
        '\u{1b}' => "Escape",
        '\u{F700}' => "ArrowUp",
        '\u{F701}' => "ArrowDown",
        '\u{F702}' => "ArrowLeft",
        '\u{F703}' => "ArrowRight",
        '\u{F729}' => "Home",
        '\u{F72B}' => "End",
        '\u{F72C}' => "PageUp",
        '\u{F72D}' => "PageDown",
        '\u{F728}' => "Delete",
        _ => "",
    };
    if !named.is_empty() {
        let _ = shift;
        return SPECIAL_KEYS.iter().find(|k| **k == named).map(|k| KeyIn::Key(k));
    }
    if c.is_control() || ('\u{F700}'..='\u{F8FF}').contains(&c) {
        return None;
    }
    Some(KeyIn::Text(c.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::desk_stream::parse_message;

    fn live(msgs: &[&str]) -> Live {
        let mut l = Live::default();
        for m in msgs {
            l.apply(parse_message(m).unwrap());
        }
        l
    }

    const HELLO: &str = r#"{"t":"hello","v":1,"you":"Sam","role":"child","name":"Pip","view":{"w":1280,"h":720},"limits":{},"canEdit":true,"browsing":{"enabled":true,"mode":"safelist"}}"#;

    #[test]
    fn blocked_links_and_typed_addresses_follow_the_family_rules() {
        let page = r#"{"url":"https://example.org","host":"example.org","label":"Social","why":"Family rules","canAsk":true,"locked":false,"reasonRequired":true}"#;
        let state = format!(r#"{{"t":"state","blocked":{page}}}"#);
        let nav = format!(r#"{{"t":"error","code":"blocked","blocked":{page}}}"#);
        let mut child = live(&[HELLO, &state]);
        assert!(child.may_ask());
        child.dismiss_block();
        child.apply(parse_message(&state).unwrap());
        assert!(child.blocked_page().is_none());
        child.apply(parse_message(&nav).unwrap());
        assert!(child.may_ask());
        assert!(!live(&[&HELLO.replace("child","parent"), &nav]).may_ask());
        assert!(!live(&[HELLO, &state.replace("false", "true")]).may_ask());
        assert!(!live(&[HELLO, &state.replace(r#""canAsk":true"#, r#""canAsk":true,"ask":{"status":"open"}"#)]).may_ask());
    }

    #[test]
    fn before_the_desk_answers_it_says_connecting() {
        let l = live(&[HELLO]);
        assert!(!l.asleep() && l.enabled() && !l.driving());
        assert_eq!(l.note("Pip", "Mum", false), Some((String::new(), "Connecting…".into())));
        assert_eq!(l.mode_words(), "Safe list");
        assert_eq!(l.address(), "nothing open");
        assert_eq!(l.now_line("Pip", ""), "Pip’s desk is quiet");
        assert_eq!(l.drive_words("Pip").unwrap(), "Take over");
    }

    #[test]
    fn asleep_and_switched_off() {
        let l = live(&[HELLO, r#"{"t":"state","running":false,"streaming":false,"busy":false,"url":"","title":"","why":"","jobId":null,"tabs":[],"active":0,"driver":null,"robotCheck":false,"signIn":false,"browsing":{"enabled":true,"mode":"blocklist"}}"#]);
        assert!(l.asleep());
        assert_eq!(l.note("Pip", "Mum", false).unwrap().0, "Pip’s browser is asleep.");
        let off = live(&[r#"{"t":"hello","v":1,"you":"Sam","browsing":{"enabled":false,"mode":"blocklist"}}"#]);
        assert_eq!(off.note("Pip", "Mum", true).unwrap().1, "Mum has switched browsing off.");
        assert!(off.drive_words("Pip").is_none());
    }

    #[test]
    fn driving_reading_and_someone_else() {
        let st = |driver: &str, busy: bool| format!(r#"{{"t":"state","running":true,"streaming":true,"busy":{busy},"url":"https://en.wikipedia.org/wiki/Moth","title":"Moth","why":"moths","tabs":[{{"title":"Moth","url":"https://en.wikipedia.org/wiki/Moth"}}],"active":0,"driver":{driver},"robotCheck":false,"signIn":true}}"#);
        let me = live(&[HELLO, &st("\"Sam\"", false)]);
        assert!(me.driving());
        assert_eq!(me.now_line("Pip", ""), "you’re driving the browser");
        assert_eq!(me.drive_words("Pip").unwrap(), "Give back to Pip");
        assert_eq!(me.foot("Pip").0, "You’re driving.");
        assert_eq!(me.address(), "en.wikipedia.org/wiki/Moth");
        assert!(me.flag("Pip").unwrap().1.starts_with("This page asks for a password"));
        let mum = live(&[HELLO, &st("\"Mum\"", false)]);
        assert!(mum.someone_else());
        assert_eq!(mum.drive_words("Pip").unwrap(), "Take over from Mum");
        assert_eq!(mum.foot("Pip").0, "Mum is driving.");
        let pip = live(&[HELLO, &st("null", true)]);
        assert_eq!(pip.now_line("Pip", ""), "reading Moth");
        assert_eq!(pip.foot("Pip"), ("Pip is reading “Moth”.".into(), " You asked “moths”. Pip only reads: it never types, signs in or downloads.".into()));
        assert_eq!(pip.note("Pip", "Mum", true), None);
    }

    #[test]
    fn notifications_and_jobs() {
        let mut l = live(&[r#"{"t":"jobs","jobs":[{"id":1,"ts":0,"kind":"quiz","title":"a quiz","status":"working","progress":40}]}"#]);
        assert_eq!(l.now_line("Pip", "drawing"), "making a quiz · drawing");
        for i in 0..5 {
            let e = l.apply(parse_message(&format!(r#"{{"t":"notify","id":"n{i}","kind":"job","icon":"✅","title":"Quiz is ready","body":"","ts":1,"fileId":"q1"}}"#)).unwrap());
            assert_eq!(e, Some(Effect::Toast(format!("n{i}"))));
        }
        assert_eq!(l.toasts.len(), 3);
        assert_eq!(l.inbox.len(), 5);
        assert_eq!(l.inbox[0].id, "n4");
        l.drop_toast("n4");
        assert_eq!(l.toasts.len(), 2);
        assert_eq!(ready_title("Quiz is ready"), "Quiz");
        assert_eq!(l.apply(parse_message(r#"{"t":"files"}"#).unwrap()), Some(Effect::ReloadDesk));
        assert_eq!(l.apply(parse_message(r#"{"t":"error","code":"rate","message":"Slow down"}"#).unwrap()), Some(Effect::Error));
        assert_eq!(l.error, "Slow down");
        let jobs = vec![Job { status: "failed".into(), ts: 0.0, ..Default::default() }, Job { status: "done".into(), ..Default::default() }];
        assert_eq!(todo_jobs(&jobs, 90_000_000.0).len(), 1);
        assert_eq!(job_icon("working"), "hourglass");
    }

    #[test]
    fn keys_go_as_keys_or_text() {
        assert_eq!(key_in("\n", false), Some(KeyIn::Key("Enter")));
        assert_eq!(key_in("\u{F702}", false), Some(KeyIn::Key("ArrowLeft")));
        assert_eq!(key_in("\u{19}", true), Some(KeyIn::Key("Tab")));
        assert_eq!(key_in("a", false), Some(KeyIn::Text("a".into())));
        assert_eq!(key_in(" ", false), Some(KeyIn::Text(" ".into())));
        assert_eq!(key_in("\u{F704}", false), None); // F1
        assert_eq!(key_in("\u{1}", false), None);
        assert_eq!(tab_label("", "https://x.org/a"), "x.org/a");
        assert_eq!(tab_label("", ""), "Home");
    }
}
