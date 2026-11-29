//! Create (the CreateMenu in client/src/App.tsx): Stories with a friend, Art, the OC workshop,
//! My Pip, and "Ask Pip to make something" (the web opens the companion's desk; here, the desk).
//! Screen: ui/screens/create.slint.

use crate::runtime::Ctx;
use crate::{AppWindow, CreateEntry, CreateStore};
use slint::{ComponentHandle, ModelRc, VecModel};

/// The menu, word for word from the web (`name` is the companion's name).
pub fn entries(name: &str) -> Vec<(&'static str, &'static str, String, String)> {
    vec![
        ("stories", "✏️", "Stories with a friend".into(), "Write together; every part credited".into()),
        ("art", "🎨", "Art".into(), "Challenges, sketchbook, mood board, feedback".into()),
        ("oc", "☆", "OC workshop".into(), "Your characters and their world".into()),
        ("my-pip", "☆", format!("My {name}"), format!("Make {name} in 3D: there’s only one")),
        ("desk", "🖥️", format!("Ask {name} to make something"), "On its desk: quizzes, games, comics, slides and more".into()),
    ]
}

/// Connects this area's store callbacks (once, at start-up).
pub fn wire(ui: &AppWindow, ctx: &Ctx) {
    let c = ctx.clone();
    ui.global::<CreateStore>().on_go(move |to| {
        if let Some(ui) = c.ui.upgrade() {
            crate::features::shell::navigate(&ui, &c, &to);
        }
    });
}

/// Someone signed in (`me` says who): the menu names their companion.
pub fn signed_in(ui: &AppWindow, _ctx: &Ctx, me: &kith_core::types::Me) {
    let name = if me.profile.name.is_empty() { "Pip" } else { me.profile.name.as_str() };
    let items: Vec<CreateEntry> = entries(name)
        .into_iter()
        .map(|(to, glyph, title, sub)| CreateEntry { to: to.into(), glyph: glyph.into(), title: title.into(), sub: sub.into() })
        .collect();
    let st = ui.global::<CreateStore>();
    st.set_entries(ModelRc::new(VecModel::from(items)));
    st.set_loaded(true);
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_menu_names_the_companion() {
        let e = super::entries("Juno");
        assert_eq!(e.len(), 5);
        assert_eq!(e[3].2, "My Juno");
        assert_eq!(e[4].2, "Ask Juno to make something");
    }
}
