//! Calendar & Reminders: the shapes and the choices, ported from mac/src-tauri/src/eventkit.rs,
//! native.rs and main.rs. The app reads and adds through EventKit (app/src/services/calendar.rs).
//!
//! - Off until she ticks Kith › Share Calendar & Reminders with Pip (and macOS lets Kith in).
//! - Kith › Choose What Pip Sees: all of her calendars and lists until she unticks one; from then
//!   on an explicit list, so calendars added later aren't shared without her say.
//! - The next 7 days of events and the reminders due in the next 7 days (none without a due date)
//!   go to the server every 10 minutes while she shares.
//! - Every addition Pip asks for shows a native "Add / Not now" prompt first (the server keeps at
//!   most 5 waiting); nothing is added without her yes.

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub title: String,
    /// Milliseconds since 1970 (UTC).
    pub start: i64,
    pub end: i64,
    pub all_day: bool,
    pub calendar: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reminder {
    pub title: String,
    /// Milliseconds since 1970 (UTC), if it has a due date.
    pub due: Option<i64>,
    pub list: String,
}

/// What goes to the server (PUT /api/native/calendar).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Snapshot {
    pub events: Vec<Event>,
    pub reminders: Vec<Reminder>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum Access {
    NotAsked,
    Allowed,
    Denied,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Event,
    Reminder,
}

/// Something Pip asked to add (GET /api/native/actions), waiting for her answer.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Action {
    #[serde(rename = "event")]
    Event {
        id: i64,
        title: String,
        start: i64,
        #[serde(default)]
        end: Option<i64>,
        #[serde(default)]
        all_day: bool,
    },
    #[serde(rename = "reminder")]
    Reminder {
        id: i64,
        title: String,
        #[serde(default)]
        due: Option<i64>,
    },
}

impl Action {
    pub fn id(&self) -> i64 {
        match self {
            Action::Event { id, .. } | Action::Reminder { id, .. } => *id,
        }
    }
}

/// What she chose, as the server wants it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Answer {
    Added,
    Declined,
    Failed,
}

impl Answer {
    pub fn as_str(self) -> &'static str {
        match self {
            Answer::Added => "added",
            Answer::Declined => "declined",
            Answer::Failed => "failed",
        }
    }
}

/// One of her calendars or reminder lists, for the choice of what Pip sees.
#[derive(Clone, Debug, PartialEq)]
pub struct Source {
    pub id: String,
    pub title: String,
}

/// Which calendars or lists she shares. `None`: everything (until she unticks one).
pub type Chosen = Option<Vec<String>>;

pub fn is_chosen(chosen: &Chosen, id: &str) -> bool {
    chosen.as_ref().is_none_or(|ids| ids.iter().any(|c| c == id))
}

/// A calendar or list ticked or unticked: from "all of them" to an explicit list.
pub fn toggle(chosen: &Chosen, all: &[String], id: &str) -> Chosen {
    let mut ids: Vec<String> = chosen.clone().unwrap_or_else(|| all.to_vec());
    if let Some(i) = ids.iter().position(|c| c == id) {
        ids.remove(i);
    } else if all.iter().any(|c| c == id) {
        ids.push(id.to_string());
    }
    Some(ids)
}

pub const MAX_ITEMS: usize = 60;
/// Reminders due from the start of today until this far ahead (no undated ones).
pub const REMINDER_DAYS: i64 = 7;

pub fn clip(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

/// "School, Home" / "3 calendars" / "no calendars": short enough for a menu, and exact.
pub fn shared_names(all: &[Source], chosen: &Chosen, one: &str, many: &str) -> String {
    let names: Vec<&str> = all.iter().filter(|c| is_chosen(chosen, &c.id)).map(|c| c.title.as_str()).collect();
    match names.len() {
        0 => format!("no {many}"),
        1..=3 => {
            let list = names.join(", ");
            if list.chars().count() <= 48 { list } else { format!("{} {}", names.len(), if names.len() == 1 { one } else { many }) }
        }
        n => format!("{n} {many}"),
    }
}

/// Kith › "Pip sees: …", exactly what's shared.
pub fn sees_line(on: bool, cal: Option<(&[Source], &Chosen)>, lists: Option<(&[Source], &Chosen)>) -> String {
    if !on {
        return "Pip sees nothing from Calendar or Reminders".into();
    }
    let mut parts = vec![];
    if let Some((all, chosen)) = cal {
        parts.push(format!("{} (next 7 days)", shared_names(all, chosen, "calendar", "calendars")));
    }
    if let Some((all, chosen)) = lists {
        parts.push(format!("{} (due in the next 7 days)", shared_names(all, chosen, "list", "lists")));
    }
    if parts.is_empty() { "Pip sees nothing (Kith isn't allowed in)".into() } else { format!("Pip sees: {}", parts.join(" · ")) }
}

pub const PROMPT_TITLE: &str = "Pip would like to add this";
pub const NOT_ALLOWED: &str = "Kith isn't allowed to see your Calendar or Reminders, so nothing is shared. You can let it in from System Settings › Privacy & Security › Calendars (or Reminders), then tick this again.";

/// The Add / Not now prompt's words. `when` formats a time (the app's local clock).
pub fn prompt_text(a: &Action, when: impl Fn(i64, bool) -> String) -> String {
    match a {
        Action::Event { title, start, all_day, .. } => format!("“{}”, {}, to your calendar.", clip(title, 120), when(*start, *all_day)),
        Action::Reminder { title, due, .. } => {
            let due = due.map(|d| format!(", due {}", when(d, false))).unwrap_or_default();
            format!("“{}”{} to your reminders.", clip(title, 120), due)
        }
    }
}

/// An event's end: as asked, or an hour (a day when it's all day).
pub fn event_end(start: i64, end: Option<i64>, all_day: bool) -> i64 {
    end.filter(|e| *e > start).unwrap_or(start + if all_day { 86_400_000 } else { 3_600_000 })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn src(id: &str, t: &str) -> Source {
        Source { id: id.into(), title: t.into() }
    }

    #[test]
    fn nothing_chosen_yet_means_everything_an_empty_choice_means_nothing() {
        assert!(is_chosen(&None, "a"));
        assert!(!is_chosen(&Some(vec![]), "a"));
        assert!(is_chosen(&Some(vec!["a".into()]), "a"));
        assert!(!is_chosen(&Some(vec!["a".into()]), "b"));
    }

    #[test]
    fn unticking_one_makes_the_choice_explicit_so_new_calendars_arent_shared() {
        let all = vec!["a".to_string(), "b".to_string()];
        let c = toggle(&None, &all, "a");
        assert_eq!(c, Some(vec!["b".to_string()]));
        assert_eq!(toggle(&c, &all, "a"), Some(vec!["b".to_string(), "a".to_string()]));
        // A calendar that isn't hers can't be added.
        assert_eq!(toggle(&c, &all, "zzz"), Some(vec!["b".to_string()]));
    }

    #[test]
    fn the_pip_sees_line_is_exact() {
        let cals = vec![src("1", "Home"), src("2", "School")];
        let lists = vec![src("3", "Homework")];
        assert_eq!(sees_line(false, None, None), "Pip sees nothing from Calendar or Reminders");
        assert_eq!(sees_line(true, None, None), "Pip sees nothing (Kith isn't allowed in)");
        assert_eq!(
            sees_line(true, Some((&cals, &None)), Some((&lists, &None))),
            "Pip sees: Home, School (next 7 days) · Homework (due in the next 7 days)"
        );
        assert_eq!(shared_names(&cals, &Some(vec![]), "calendar", "calendars"), "no calendars");
        let many: Vec<Source> = (0..5).map(|i| src(&i.to_string(), "A calendar")).collect();
        assert_eq!(shared_names(&many, &None, "calendar", "calendars"), "5 calendars");
        let long = vec![src("1", &"x".repeat(60))];
        assert_eq!(shared_names(&long, &None, "calendar", "calendars"), "1 calendar");
    }

    #[test]
    fn reads_pips_requests_and_words_the_prompt() {
        let a: Vec<Action> = serde_json::from_str(
            r#"[{"id":1,"kind":"event","title":"Swimming","start":1000,"end":null,"allDay":false},{"id":2,"kind":"reminder","title":"Hand in essay","due":null}]"#,
        )
        .unwrap();
        assert_eq!(a[0].id(), 1);
        let when = |ms: i64, day: bool| format!("{ms}{}", if day { " (day)" } else { "" });
        assert_eq!(prompt_text(&a[0], when), "“Swimming”, 1000, to your calendar.");
        assert_eq!(prompt_text(&a[1], when), "“Hand in essay” to your reminders.");
        let r = Action::Reminder { id: 3, title: "Bins".into(), due: Some(5) };
        assert_eq!(prompt_text(&r, when), "“Bins”, due 5 to your reminders.");
        assert_eq!(event_end(0, None, false), 3_600_000);
        assert_eq!(event_end(0, Some(-1), true), 86_400_000);
        assert_eq!(event_end(0, Some(10), false), 10);
        assert_eq!(Answer::Declined.as_str(), "declined");
    }
}
