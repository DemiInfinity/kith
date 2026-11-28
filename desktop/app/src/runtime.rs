//! How features talk to the server without freezing the window.
//!
//! The UI runs on the main thread (Slint's event loop). Anything that waits (the network, the
//! Keychain, a file) runs on a worker thread through `Ctx::api` / `Ctx::background`, and its result
//! comes back to the UI thread with `slint::invoke_from_event_loop`. A feature never holds the
//! window across threads: it gets `&AppWindow` again in the `then` closure.
//!
//! A 401 from any request means the session ended (signed out elsewhere, expired, taken out of the
//! config): `api` sends the app back to the sign-in screen by itself.

use crate::services::Services;
use crate::AppWindow;
use kith_core::http::{ApiError, Client, Token};
use kith_core::types::{AppHint, Me};
use std::sync::{Arc, RwLock};

/// Who's signed in, to which server. Shared by every feature.
#[derive(Default)]
pub struct Session {
    client: RwLock<Option<Client>>,
    me: RwLock<Option<Me>>,
}

impl Session {
    pub fn client(&self) -> Option<Client> {
        self.client.read().unwrap_or_else(|e| e.into_inner()).clone()
    }
    pub fn set_client(&self, c: Option<Client>) {
        *self.client.write().unwrap_or_else(|e| e.into_inner()) = c;
    }
    #[allow(dead_code)] // for the feature areas
    pub fn me(&self) -> Option<Me> {
        self.me.read().unwrap_or_else(|e| e.into_inner()).clone()
    }
    pub fn set_me(&self, m: Option<Me>) {
        *self.me.write().unwrap_or_else(|e| e.into_inner()) = m;
    }
    pub fn server(&self) -> Option<String> {
        self.client().map(|c| c.server().to_string())
    }
    pub fn token(&self) -> Option<Token> {
        self.client().map(|c| c.token().clone())
    }
}

/// What every feature gets: the window (weakly), the session and the native services.
#[derive(Clone)]
pub struct Ctx {
    pub ui: slint::Weak<AppWindow>,
    pub session: Arc<Session>,
    pub services: Arc<Services>,
    /// Which app this build is: Kith (child) or Kith Parent.
    pub app: AppHint,
}

impl Ctx {
    /// Runs `job` with the API client on a worker thread, then `then` on the UI thread.
    /// Without a session, `then` gets a 401 error straight away.
    pub fn api<T, J, F>(&self, job: J, then: F)
    where
        T: Send + 'static,
        J: FnOnce(&Client) -> Result<T, ApiError> + Send + 'static,
        F: FnOnce(&AppWindow, &Ctx, Result<T, ApiError>) + Send + 'static,
    {
        let ctx = self.clone();
        std::thread::spawn(move || {
            let result = match ctx.session.client() {
                Some(c) => job(&c),
                None => Err(ApiError::new(kith_core::strings::signed_out(), 401, None)),
            };
            let ended = matches!(&result, Err(e) if e.signed_out());
            let c2 = ctx.clone();
            let _ = slint::invoke_from_event_loop(move || {
                if let Some(ui) = c2.ui.upgrade() {
                    if ended && c2.session.client().is_some() {
                        crate::features::shell::session_ended(&ui, &c2);
                    }
                    then(&ui, &c2, result);
                }
            });
        });
    }

    /// Runs any slow `job` on a worker thread, then `then` on the UI thread.
    pub fn background<T, J, F>(&self, job: J, then: F)
    where
        T: Send + 'static,
        J: FnOnce() -> T + Send + 'static,
        F: FnOnce(&AppWindow, &Ctx, T) + Send + 'static,
    {
        let ctx = self.clone();
        std::thread::spawn(move || {
            let out = job();
            let _ = slint::invoke_from_event_loop(move || {
                if let Some(ui) = ctx.ui.upgrade() {
                    then(&ui, &ctx, out);
                }
            });
        });
    }

    /// Runs `f` on the UI thread (from any thread).
    pub fn on_ui(&self, f: impl FnOnce(&AppWindow, &Ctx) + Send + 'static) {
        let ctx = self.clone();
        let _ = slint::invoke_from_event_loop(move || {
            if let Some(ui) = ctx.ui.upgrade() {
                f(&ui, &ctx);
            }
        });
    }
}
