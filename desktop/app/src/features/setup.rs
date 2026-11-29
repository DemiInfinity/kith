//! First run: the server address (screens/setup.slint). Tidied and checked by kith-core
//! (https anywhere, http only at home), then asked whether it really is a Kith server.

use crate::runtime::Ctx;
use crate::{config, AppWindow, SetupStore};
use slint::ComponentHandle;

pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    let c = ctx.clone();
    ui.global::<SetupStore>().on_submit(move |typed| {
        let Some(ui) = c.ui.upgrade() else { return };
        let st = ui.global::<SetupStore>();
        let url = match kith_core::server::normalize_server(&typed) {
            Ok(u) => u,
            Err(e) => {
                st.set_error(e.into());
                return;
            }
        };
        st.set_busy(true);
        st.set_error("".into());
        let u2 = url.clone();
        c.background(move || kith_core::server::check_server(&u2), move |ui, ctx, r| {
            let st = ui.global::<SetupStore>();
            st.set_busy(false);
            match r {
                Ok(info) => {
                    let dir = config::dir(crate::bundle_id(ctx.app));
                    let mut saved = config::load_from(&dir);
                    saved.server = Some(url.clone());
                    if let Err(e) = config::save_to(&dir, &saved) {
                        st.set_error(format!("Couldn’t save the address ({e}).").into());
                        return;
                    }
                    crate::features::signin::show_with(ui, ctx, &url, info);
                }
                Err(e) => st.set_error(e.into()),
            }
        });
    });
}

/// Back to the address form ("Change server"), unless the build is locked to one.
pub fn show(ui: &AppWindow, current: Option<&str>) {
    if config::baked_server().is_some() {
        return;
    }
    let st = ui.global::<SetupStore>();
    st.set_address(current.unwrap_or("").into());
    st.set_error("".into());
    crate::features::shell::set_phase(ui, "setup");
}
