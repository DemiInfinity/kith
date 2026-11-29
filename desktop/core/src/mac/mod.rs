//! The Mac's own parts that don't need the Mac to decide: listening along (what's asked of Apple
//! Music and Spotify, and what Pip is told) and Calendar & Reminders (what's shared, the "Pip sees"
//! line, the Add / Not now words). The app does the asking (app/src/services/).

pub mod calendar;
pub mod music;
