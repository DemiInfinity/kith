//! One module per feature area, each with its own screen file(s) and store under ui/screens/.
//! The shell calls `wire` once at start-up and `signed_in` when someone signs in.
//!
//! Built: shell, setup, signin, chat (the reference), help, desk_panel, inbox, updates.
//! Stubs (screens say "coming soon"): the rest. docs/desktop.md › Parity checklist.

pub mod chat;
pub mod desk_panel;
pub mod help;
pub mod inbox;
pub mod setup;
pub mod shell;
pub mod signin;
pub mod titlebar;
pub mod updates;

pub mod art;
pub mod create;
pub mod desk;
pub mod help_centre;
pub mod languages;
pub mod mac;
pub mod my_pip;
pub mod oc;
pub mod parent;
pub mod profile;
pub mod remarks;
pub mod settings;
pub mod stories;
pub mod study;
pub mod talk;

use crate::runtime::Ctx;
use crate::AppWindow;

/// Connects every area's callbacks, once.
pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    shell::wire(ui, ctx);
    titlebar::wire(ui, ctx);
    setup::wire(ui, ctx);
    signin::wire(ui, ctx);
    chat::wire(ui, ctx);
    help::wire(ui, ctx);
    desk_panel::wire(ui, ctx);
    updates::wire(ui, ctx);

    talk::wire(ui, ctx);
    study::wire(ui, ctx);
    languages::wire(ui, ctx);
    create::wire(ui, ctx);
    stories::wire(ui, ctx);
    art::wire(ui, ctx);
    oc::wire(ui, ctx);
    my_pip::wire(ui, ctx);
    desk::wire(ui, ctx);
    settings::wire(ui, ctx);
    profile::wire(ui, ctx);
    help_centre::wire(ui, ctx);
    parent::wire(ui, ctx);
    mac::wire(ui, ctx);
    remarks::wire(ui, ctx);
}

/// Someone signed in: the areas that load something when that happens. (The shell has already
/// started chat, help, the desk panel and the inbox.)
pub fn wire_signed_in(ui: &AppWindow, ctx: &Ctx, me: &kith_core::types::Me) {
    talk::signed_in(ui, ctx, me);
    study::signed_in(ui, ctx, me);
    languages::signed_in(ui, ctx, me);
    create::signed_in(ui, ctx, me);
    stories::signed_in(ui, ctx, me);
    art::signed_in(ui, ctx, me);
    oc::signed_in(ui, ctx, me);
    my_pip::signed_in(ui, ctx, me);
    desk::signed_in(ui, ctx, me);
    settings::signed_in(ui, ctx, me);
    profile::signed_in(ui, ctx, me);
    help_centre::signed_in(ui, ctx, me);
    parent::signed_in(ui, ctx, me);
    mac::signed_in(ui, ctx, me);
    remarks::signed_in(ui, ctx, me);
}
