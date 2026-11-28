#!/usr/bin/env python3
"""Writes an empty feature module for each area that isn't built yet (src/features/<area>.rs).

Only writes files that don't exist. Run:  python3 desktop/app/tools/make_stub_features.py
"""
import pathlib

FEATURES = pathlib.Path(__file__).resolve().parent.parent / "src" / "features"

# module, screen file(s), api file, what it is
AREAS = [
    ("talk", "talk.slint", "voice.rs", "Calls with Pip: speech to text, Pip's voice (Kokoro on this Mac), hands-free, the mini call window."),
    ("study", "study.slint", "study.rs", "GCSE study: subjects, flashcards, practice, focus sessions, the help log."),
    ("languages", "languages.slint", "languages.rs", "Languages: cards, kana, starters, ask, language side chats."),
    ("create", "create.slint", "create.rs", "Create: ask Pip to make something, schedules, the menu of making things."),
    ("stories", "stories.slint", "stories.rs", "Stories with a friend: passages, the bible, suggestions, Google Docs."),
    ("art", "art.slint", "art.rs", "Art: challenges, sketchbook, mood board, feedback."),
    ("oc", "oc.slint", "oc.rs", "The OC workshop: characters and their world."),
    ("my_pip", "my-pip.slint", "profile.rs", "My Pip: the 3D maker (wgpu, docs/desktop.md › The 3D Pip)."),
    ("desk", "desk.slint", "desk.rs", "The desk: items drawn natively (md, svg, json), HTML items (docs/desktop.md › The desk), the live view."),
    ("settings", "settings.slint, notifications.slint, connectors.slint, shared.slint, google.slint", "settings.rs, google.rs", "Settings and its pages."),
    ("profile", "personality.slint, memory.slint", "profile.rs", "Edit Pip: personality, what it remembers, the changes it asked for."),
    ("help_centre", "help-centre.slint", "help.rs", "The help centre and messaging the grown-up."),
    ("parent", "parent.slint", "parent.rs", "Kith Parent: the whole grown-up view."),
    ("mac", "(none: menus, tray, shortcut)", "mac.rs", "The Mac's own parts: Calendar & Reminders, documents, the menu bar and tray, the global shortcut."),
]

for mod, screens, api, about in AREAS:
    p = FEATURES / f"{mod}.rs"
    if p.exists():
        continue
    p.write_text(f'''//! {about}
//!
//! Not built yet (docs/desktop.md › Parity checklist): the screen is a "coming soon" stub.
//! Screen: ui/screens/{screens}. Routes: kith-core src/api/{api}. Follow features/chat.rs.

use crate::runtime::Ctx;
use crate::AppWindow;

/// Connects this area's store callbacks (once, at start-up).
pub fn wire(_ui: &AppWindow, _ctx: &Ctx) {{}}

/// Someone signed in (`me` says who): load what this area shows.
pub fn signed_in(_ui: &AppWindow, _ctx: &Ctx, _me: &kith_core::types::Me) {{}}
''')
    print("wrote", p)
