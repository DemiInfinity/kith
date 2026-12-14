//! kith-core: everything the desktop app knows about Kith that isn't drawing. No UI and no
//! platform code, so it builds and tests anywhere (docs/desktop.md › Module map).
//!
//! - `types`: the server's shapes (serde), shared by several screens.
//! - `http`: the API client (bearer auth, X-Kith, timeouts, retries, friendly errors).
//! - `api::<area>`: the routes, one file per feature area.
//! - `server`: the server address rules and the "is this a Kith server?" check.
//! - `auth`: native sign-in (PKCE-style handoff, the 4-digit code, dev sign-in, sign-out).
//! - `markdown`: the safe Markdown parser and the rows the UI draws.
//! - `chat`: chat state (a reducer).
//! - `kana`: the kana rows, romaji and the quiz (Languages).
//! - `worry`: "told your grown-up" answers.
//! - `inbox`: notifications from the server's inbox, and the burst throttle.
//! - `updates`, `install`: the home-server update feed, minisign checks, installing.
//! - `strings`: words shown to her that come from Rust (the .slint files use @tr()).

pub mod api;
pub mod auth;
pub mod chat;
pub mod desk_items;
pub mod desk_live;
pub mod desk_stream;
pub mod desk_svg;
pub mod desk_wm;
pub mod http;
pub mod inbox;
pub mod install;
pub mod kana;
pub mod mac;
pub mod markdown;
pub mod ocmap;
pub mod remarks;
pub mod server;
pub mod strings;
pub mod talk;
pub mod types;
pub mod updates;
pub mod worry;

#[cfg(test)]
pub(crate) mod testing;

pub use http::{ApiError, Client, Token};
