//! Signing in (screens/signin.slint) with the server's native flow (kith-core auth.rs): the
//! browser for the provider and the "Finish signing in?" page, the same 4-digit code shown big
//! here, the session collected with the app's secret and kept in the Keychain. Dev sign-in when
//! the server runs with KITH_DEV_LOGIN=true. The app never turns dev sign-in on itself.

use crate::runtime::Ctx;
use crate::{config, AppWindow, SignInStore};
use kith_core::auth;
use kith_core::types::SignInInfo;
use slint::{ComponentHandle, ModelRc, SharedString, VecModel};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

/// The sign-in in progress can be cancelled (Cancel, or starting again).
static CANCEL: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);

fn cancel_running() {
    if let Some(flag) = CANCEL.lock().unwrap_or_else(|e| e.into_inner()).take() {
        flag.store(true, Ordering::Relaxed);
    }
}

fn set_code(ui: &AppWindow, code: &str) {
    let st = ui.global::<SignInStore>();
    st.set_code(code.into());
    let digits: Vec<SharedString> = code.chars().map(|c| c.to_string().into()).collect();
    st.set_code_spoken(code.chars().map(String::from).collect::<Vec<_>>().join(" ").into());
    st.set_digits(ModelRc::new(VecModel::from(digits)));
}

pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    let st = ui.global::<SignInStore>();
    st.set_app_name(if ctx.app == kith_core::types::AppHint::Parent { "Kith Parent".into() } else { "Kith".into() });
    st.set_can_change_server(config::baked_server().is_none());

    let c = ctx.clone();
    st.on_start(move || {
        let Some(ui) = c.ui.upgrade() else { return };
        start(&ui, &c);
    });
    let c = ctx.clone();
    st.on_cancel(move || {
        cancel_running();
        if let Some(ui) = c.ui.upgrade() {
            set_code(&ui, "");
            ui.global::<SignInStore>().set_busy(false);
            ui.global::<SignInStore>().set_error(auth::sign_in_words(Some("cancelled")).into());
        }
    });
    let c = ctx.clone();
    st.on_dev_sign_in(move |_| {
        let Some(ui) = c.ui.upgrade() else { return };
        let server = ui.global::<SignInStore>().get_server().to_string();
        let st = ui.global::<SignInStore>();
        st.set_busy(true);
        st.set_error("".into());
        // Always as this app's own person (Kith: the child; Kith Parent: the grown-up).
        let role = c.app;
        let s2 = server.clone();
        c.background(move || auth::dev_native_sign_in(&s2, role), move |ui, ctx, r| {
            ui.global::<SignInStore>().set_busy(false);
            match r {
                Ok(sess) => crate::features::shell::signed_in(ui, ctx, &server, &sess.token),
                Err(e) => ui.global::<SignInStore>().set_error(e.message.into()),
            }
        });
    });
    let c = ctx.clone();
    st.on_change_server(move || {
        cancel_running();
        if let Some(ui) = c.ui.upgrade() {
            let server = ui.global::<SignInStore>().get_server().to_string();
            crate::features::setup::show(&ui, Some(&server));
        }
    });
}

/// The sign-in screen for this server: asks how it signs people in first.
pub fn show(ui: &AppWindow, ctx: &Ctx, server: &str) {
    let st = ui.global::<SignInStore>();
    st.set_server(server.into());
    st.set_busy(true);
    set_code(ui, "");
    crate::features::shell::set_phase(ui, "signin");
    let s2 = server.to_string();
    ctx.background(move || kith_core::server::check_server(&s2), |ui, _ctx, r| {
        let st = ui.global::<SignInStore>();
        st.set_busy(false);
        match r {
            Ok(info) => apply(ui, &info),
            Err(e) => st.set_error(e.into()),
        }
    });
}

pub fn show_with(ui: &AppWindow, _ctx: &Ctx, server: &str, info: SignInInfo) {
    let st = ui.global::<SignInStore>();
    st.set_server(server.into());
    st.set_busy(false);
    set_code(ui, "");
    apply(ui, &info);
    crate::features::shell::set_phase(ui, "signin");
}

fn apply(ui: &AppWindow, info: &SignInInfo) {
    let st = ui.global::<SignInStore>();
    st.set_oidc(info.oidc);
    st.set_dev(info.dev);
    st.set_label(info.label.as_str().into());
    st.set_error("".into());
}

fn start(ui: &AppWindow, ctx: &Ctx) {
    cancel_running();
    let server = ui.global::<SignInStore>().get_server().to_string();
    let st = ui.global::<SignInStore>();
    st.set_busy(true);
    st.set_error("".into());
    let app = ctx.app;
    let s2 = server.clone();
    ctx.background(move || auth::start_native_sign_in(&s2, app), move |ui, ctx, r| {
        let st = ui.global::<SignInStore>();
        let handoff = match r {
            Ok(h) => h,
            Err(e) => {
                st.set_busy(false);
                st.set_error(e.message.into());
                return;
            }
        };
        set_code(ui, &handoff.code);
        if !ctx.services.desktop.open_url(&handoff.login_url) {
            st.set_busy(false);
            set_code(ui, "");
            st.set_error("Couldn’t open your browser to sign in.".into());
            return;
        }
        let flag = Arc::new(AtomicBool::new(false));
        *CANCEL.lock().unwrap_or_else(|e| e.into_inner()) = Some(flag.clone());
        let s3 = server.clone();
        let f2 = flag.clone();
        ctx.background(move || auth::wait_for_native_session(&s3, &handoff, &|| f2.load(Ordering::Relaxed)), move |ui, ctx, r| {
            if flag.load(Ordering::Relaxed) {
                return; // cancelled: the screen has already said so
            }
            let st = ui.global::<SignInStore>();
            st.set_busy(false);
            set_code(ui, "");
            match r {
                Ok(sess) => crate::features::shell::signed_in(ui, ctx, &server, &sess.token),
                Err(e) => st.set_error(e.message.into()),
            }
        });
    });
}
