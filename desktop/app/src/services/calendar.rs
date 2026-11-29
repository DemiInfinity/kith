//! Calendar & Reminders through EventKit, ported from mac/src-tauri/src/eventkit.rs, and the native
//! "Add / Not now" prompt (native.rs). The choices and words are in kith-core (mac/calendar.rs).
//!
//! Nothing here asks macOS for access by itself: `request` does, and the app calls it only when she
//! ticks Kith › Share Calendar & Reminders with Pip (or says yes to adding something).

use super::Calendar;
use kith_core::mac::calendar::{clip, is_chosen, Access, Action, Chosen, Event, Kind, Reminder, Snapshot, Source, MAX_ITEMS, PROMPT_TITLE};

pub struct MacCalendar;

impl Calendar for MacCalendar {
    fn available(&self) -> bool {
        true
    }
    fn access(&self, kind: Kind) -> Access {
        imp::access(kind)
    }
    fn request(&self, kind: Kind) -> Access {
        imp::request(kind)
    }
    fn sources(&self, kind: Kind) -> Vec<Source> {
        imp::sources(kind)
    }
    fn snapshot(&self, from: i64, today: i64, to: i64, cals: &Chosen, lists: &Chosen) -> Snapshot {
        Snapshot { events: imp::events(from, to, cals), reminders: imp::reminders(today, to, lists) }
    }
    fn add(&self, a: &Action) -> Result<(), String> {
        match a {
            Action::Event { title, start, end, all_day, .. } => imp::add_event(title, *start, *end, *all_day),
            Action::Reminder { title, due, .. } => imp::add_reminder(title, *due),
        }
    }
    fn ask(&self, text: &str) -> bool {
        use rfd::{MessageButtons, MessageDialog, MessageDialogResult, MessageLevel};
        let r = MessageDialog::new()
            .set_level(MessageLevel::Info)
            .set_title(PROMPT_TITLE)
            .set_description(text)
            .set_buttons(MessageButtons::OkCancelCustom("Add".into(), "Not now".into()))
            .show();
        matches!(r, MessageDialogResult::Ok | MessageDialogResult::Yes) || matches!(r, MessageDialogResult::Custom(ref s) if s == "Add")
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use super::*;
    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::{Bool, NSObjectProtocol};
    use objc2::{sel, AllocAnyThread};
    use objc2_event_kit::{EKAuthorizationStatus, EKCalendar, EKEntityType, EKEvent, EKEventStore, EKReminder, EKSpan};
    use objc2_foundation::{NSArray, NSCalendar, NSCalendarUnit, NSDate, NSError, NSString};
    use std::sync::mpsc;
    use std::time::Duration;

    fn kind_of(k: Kind) -> EKEntityType {
        if k == Kind::Event { EKEntityType::Event } else { EKEntityType::Reminder }
    }
    fn store() -> Retained<EKEventStore> {
        unsafe { EKEventStore::init(EKEventStore::alloc()) }
    }
    fn date(ms: i64) -> Retained<NSDate> {
        NSDate::dateWithTimeIntervalSince1970(ms as f64 / 1000.0)
    }
    fn ms(d: &NSDate) -> i64 {
        (d.timeIntervalSince1970() * 1000.0) as i64
    }
    fn status(kind: EKEntityType) -> EKAuthorizationStatus {
        unsafe { EKEventStore::authorizationStatusForEntityType(kind) }
    }

    pub fn access(k: Kind) -> Access {
        let s = status(kind_of(k));
        if s == EKAuthorizationStatus::FullAccess {
            Access::Allowed
        } else if s == EKAuthorizationStatus::NotDetermined {
            Access::NotAsked
        } else {
            Access::Denied
        }
    }

    fn can_write(kind: EKEntityType) -> bool {
        let s = status(kind);
        s == EKAuthorizationStatus::FullAccess || s == EKAuthorizationStatus::WriteOnly
    }

    /// Asks macOS (the first time only; after that it's her answer in System Settings).
    pub fn request(k: Kind) -> Access {
        if access(k) != Access::NotAsked {
            return access(k);
        }
        let kind = kind_of(k);
        let (tx, rx) = mpsc::channel::<bool>();
        let tx = std::sync::Mutex::new(tx);
        let block = RcBlock::new(move |granted: Bool, _err: *mut NSError| {
            let _ = tx.lock().map(|t| t.send(granted.as_bool()));
        });
        let st = store();
        unsafe {
            let ptr = &*block as *const block2::DynBlock<dyn Fn(Bool, *mut NSError)> as *mut _;
            let full = if kind == EKEntityType::Event { sel!(requestFullAccessToEventsWithCompletion:) } else { sel!(requestFullAccessToRemindersWithCompletion:) };
            if st.respondsToSelector(full) {
                if kind == EKEntityType::Event {
                    st.requestFullAccessToEventsWithCompletion(ptr);
                } else {
                    st.requestFullAccessToRemindersWithCompletion(ptr);
                }
            } else {
                #[allow(deprecated)]
                st.requestAccessToEntityType_completion(kind, ptr);
            }
        }
        match rx.recv_timeout(Duration::from_secs(120)) {
            Ok(true) => Access::Allowed,
            Ok(false) => Access::Denied,
            Err(_) => access(k),
        }
    }

    pub fn sources(k: Kind) -> Vec<Source> {
        if access(k) != Access::Allowed {
            return vec![];
        }
        let st = store();
        let mut out: Vec<Source> = unsafe {
            st.calendarsForEntityType(kind_of(k)).iter().map(|c| Source { id: c.calendarIdentifier().to_string(), title: clip(&c.title().to_string(), 60) }).collect()
        };
        out.sort_by_key(|a| a.title.to_lowercase());
        out
    }

    fn chosen_calendars(st: &EKEventStore, kind: EKEntityType, chosen: &Chosen) -> Option<Retained<NSArray<EKCalendar>>> {
        let all = unsafe { st.calendarsForEntityType(kind) };
        let picked: Vec<Retained<EKCalendar>> = all.iter().filter(|c| is_chosen(chosen, &unsafe { c.calendarIdentifier() }.to_string())).collect();
        (!picked.is_empty()).then(|| NSArray::from_retained_slice(&picked))
    }

    pub fn events(from: i64, to: i64, chosen: &Chosen) -> Vec<Event> {
        if access(Kind::Event) != Access::Allowed {
            return vec![];
        }
        let st = store();
        let Some(cals) = chosen_calendars(&st, EKEntityType::Event, chosen) else { return vec![] };
        let mut out: Vec<Event> = unsafe {
            let pred = st.predicateForEventsWithStartDate_endDate_calendars(&date(from), &date(to), Some(&cals));
            let found: Retained<NSArray<EKEvent>> = st.eventsMatchingPredicate(&pred);
            found
                .iter()
                .map(|e| Event {
                    title: clip(&e.title().to_string(), 200),
                    start: ms(&e.startDate()),
                    end: ms(&e.endDate()),
                    all_day: e.isAllDay(),
                    calendar: e.calendar().map(|c| clip(&c.title().to_string(), 80)).unwrap_or_default(),
                })
                .collect()
        };
        out.sort_by_key(|e| e.start);
        out.truncate(MAX_ITEMS);
        out
    }

    pub fn reminders(from: i64, to: i64, chosen: &Chosen) -> Vec<Reminder> {
        if access(Kind::Reminder) != Access::Allowed {
            return vec![];
        }
        let st = store();
        let Some(lists) = chosen_calendars(&st, EKEntityType::Reminder, chosen) else { return vec![] };
        let (tx, rx) = mpsc::channel::<Vec<Reminder>>();
        let tx = std::sync::Mutex::new(tx);
        let block = RcBlock::new(move |found: *mut NSArray<EKReminder>| {
            let mut out = vec![];
            if let Some(found) = unsafe { found.as_ref() } {
                let cal = NSCalendar::currentCalendar();
                for r in found.iter() {
                    unsafe {
                        let due = r.dueDateComponents().and_then(|c| cal.dateFromComponents(&c)).map(|d| ms(&d));
                        out.push(Reminder {
                            title: clip(&r.title().to_string(), 200),
                            due,
                            list: r.calendar().map(|c| clip(&c.title().to_string(), 80)).unwrap_or_default(),
                        });
                    }
                }
            }
            let _ = tx.lock().map(|t| t.send(out));
        });
        unsafe {
            let pred = st.predicateForIncompleteRemindersWithDueDateStarting_ending_calendars(Some(&date(from)), Some(&date(to)), Some(&lists));
            let _ = st.fetchRemindersMatchingPredicate_completion(&pred, &block);
        }
        let mut out = rx.recv_timeout(Duration::from_secs(20)).unwrap_or_default();
        out.sort_by_key(|r| r.due.unwrap_or(i64::MAX));
        out.truncate(MAX_ITEMS);
        out
    }

    pub fn add_event(title: &str, start: i64, end: Option<i64>, all_day: bool) -> Result<(), String> {
        request(Kind::Event);
        if !can_write(EKEntityType::Event) {
            return Err("Kith isn't allowed to use Calendar. Turn it on in System Settings › Privacy & Security › Calendars.".into());
        }
        let st = store();
        unsafe {
            let ev = EKEvent::eventWithEventStore(&st);
            ev.setTitle(Some(&NSString::from_str(&clip(title, 200))));
            ev.setStartDate(Some(&date(start)));
            ev.setEndDate(Some(&date(kith_core::mac::calendar::event_end(start, end, all_day))));
            ev.setAllDay(all_day);
            let cal = st.defaultCalendarForNewEvents().ok_or("There's no calendar to add to on this Mac.")?;
            ev.setCalendar(Some(&cal));
            st.saveEvent_span_error(&ev, EKSpan::ThisEvent).map_err(|err| err.localizedDescription().to_string())
        }
    }

    pub fn add_reminder(title: &str, due: Option<i64>) -> Result<(), String> {
        request(Kind::Reminder);
        if !can_write(EKEntityType::Reminder) {
            return Err("Kith isn't allowed to use Reminders. Turn it on in System Settings › Privacy & Security › Reminders.".into());
        }
        let st = store();
        unsafe {
            let rem = EKReminder::reminderWithEventStore(&st);
            rem.setTitle(Some(&NSString::from_str(&clip(title, 200))));
            if let Some(due) = due {
                let cal = NSCalendar::currentCalendar();
                let units = NSCalendarUnit::Year | NSCalendarUnit::Month | NSCalendarUnit::Day | NSCalendarUnit::Hour | NSCalendarUnit::Minute;
                let comps = cal.components_fromDate(units, &date(due));
                rem.setDueDateComponents(Some(&comps));
            }
            let list = st.defaultCalendarForNewReminders().ok_or("There's no Reminders list to add to on this Mac.")?;
            rem.setCalendar(Some(&list));
            st.saveReminder_commit_error(&rem, true).map_err(|err| err.localizedDescription().to_string())
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    use super::*;
    pub fn access(_: Kind) -> Access {
        Access::Denied
    }
    pub fn request(_: Kind) -> Access {
        Access::Denied
    }
    pub fn sources(_: Kind) -> Vec<Source> {
        vec![]
    }
    pub fn events(_: i64, _: i64, _: &Chosen) -> Vec<Event> {
        vec![]
    }
    pub fn reminders(_: i64, _: i64, _: &Chosen) -> Vec<Reminder> {
        vec![]
    }
    pub fn add_event(_: &str, _: i64, _: Option<i64>, _: bool) -> Result<(), String> {
        Err("Only on a Mac.".into())
    }
    pub fn add_reminder(_: &str, _: Option<i64>) -> Result<(), String> {
        Err("Only on a Mac.".into())
    }
}
