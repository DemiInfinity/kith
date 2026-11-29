//! The desk column (screens/desk-panel.slint): status from /api/state, items, jobs and journal
//! from /api/desk every 30 seconds. The full Desk screen (items drawn natively, the live view) is
//! features/desk.rs.

use crate::runtime::Ctx;
use crate::{AppWindow, DeskItemRow, DeskPanelStore, JobRow};
use kith_core::api;
use kith_core::types::AppState;
use slint::{ComponentHandle, ModelRc, VecModel};
use std::time::Duration;

pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    let c = ctx.clone();
    ui.global::<DeskPanelStore>().on_open_item(move |_id| {
        if let Some(ui) = c.ui.upgrade() {
            crate::features::shell::navigate(&ui, &c, "desk");
        }
    });
}

pub fn signed_in(ui: &AppWindow, ctx: &Ctx) {
    refresh(ui, ctx);
    let c = ctx.clone();
    crate::features::shell::every(Duration::from_secs(30), move || {
        if let Some(ui) = c.ui.upgrade() {
            refresh(&ui, &c);
        }
    });
}

pub fn from_state(ui: &AppWindow, _ctx: &Ctx, st: &AppState) {
    let d = ui.global::<DeskPanelStore>();
    d.set_energy(st.desk.percent as f32);
    d.set_browsing(st.desk.browsing.as_ref().map(|b| b.title.as_str()).unwrap_or("").into());
    match &st.desk.working {
        Some(j) => {
            d.set_activity(format!("Working on {}", j.title).into());
            d.set_progress(j.progress as f32);
        }
        None => {
            d.set_activity("".into());
            d.set_progress(0.0);
        }
    }
}

fn refresh(_ui: &AppWindow, ctx: &Ctx) {
    ctx.api(api::desk::view, |ui, _ctx, r| {
        let Ok(v) = r else { return };
        let d = ui.global::<DeskPanelStore>();
        d.set_reachable(v.reachable);
        if !v.status.activity.is_empty() {
            d.set_activity(v.status.activity.as_str().into());
            d.set_progress(v.status.progress as f32);
        }
        let mut items = v.items.clone();
        items.sort_by(|a, b| b.updated_at.total_cmp(&a.updated_at));
        let rows: Vec<DeskItemRow> = items
            .iter()
            .take(8)
            .map(|i| DeskItemRow { id: i.id.as_str().into(), title: i.title.as_str().into(), icon: i.icon.as_str().into(), format: i.format.as_str().into(), summary: i.summary.as_str().into() })
            .collect();
        d.set_items(ModelRc::new(VecModel::from(rows)));
        let jobs: Vec<JobRow> = v
            .jobs
            .iter()
            .filter(|j| j.status == "queued" || j.status == "working")
            .map(|j| JobRow { title: j.title.as_str().into(), status: j.status.as_str().into(), progress: j.progress as f32 })
            .collect();
        d.set_jobs(ModelRc::new(VecModel::from(jobs)));
        d.set_journal(v.journal.first().map(|j| j.text.as_str()).unwrap_or("").into());
    });
}
