#!/usr/bin/env python3
"""Writes a "coming soon" screen for each section that isn't built yet (ui/screens/<id>.slint).

Only writes files that don't exist, so a screen someone has started is never overwritten.
Run:  python3 desktop/app/tools/make_stub_screens.py
"""
import pathlib

SCREENS = pathlib.Path(__file__).resolve().parent.parent / "ui" / "screens"

# id, component name, title, what it is (the web app's words)
STUBS = [
    ("talk", "Talk", "Call Pip", "Talk out loud with Pip: hands-free or tap the mic. Pip's voice on this Mac."),
    ("study", "Study", "Study", "GCSE subjects, flashcards, practice questions and focus sessions."),
    ("languages", "Languages", "Languages", "Spanish, Japanese and more: cards, kana, starters and side chats in the language."),
    ("create", "Create", "Create", "Ask Pip to make something, or open Stories, Art, the OC workshop and My Pip."),
    ("stories", "Stories", "Stories with a friend", "Write together; every part credited."),
    ("art", "Art", "Art", "Challenges, sketchbook, mood board and feedback."),
    ("oc", "Oc", "OC workshop", "Your characters and their world."),
    ("my-pip", "MyPip", "My Pip", "Make Pip in 3D: there's only one."),
    ("desk", "Desk", "The desk", "Everything Pip has made: quizzes, games, comics, slides and more, and its browser, live."),
    ("settings", "Settings", "Settings", "Notifications, Google, what Pip sees, connectors, the Mac's own parts."),
    ("personality", "Personality", "Personality", "How Pip talks: chatty, silly, detail, and what it helps with."),
    ("memory", "Memory", "What Pip remembers", "The things Pip remembers about you, to keep or forget."),
    ("shared", "Shared", "What's shared", "What your grown-up can see, and what's been passed on."),
    ("google", "Google", "Google", "Drive and Docs: files you've shared and changes waiting for your yes."),
    ("notifications", "Notifications", "Notifications", "Check-ins, reminders and \"your thing is ready\"."),
    ("connectors", "Connectors", "Connectors", "The things your grown-up has connected Pip to."),
    ("help-centre", "HelpCentre", "Help", "How Kith works, and how to get help."),
    ("parent", "Parent", "Grown-up view", "Overview, reports, settings, safeguards, connections, skills, languages, sign-ins and app updates."),
]

for sid, comp, title, about in STUBS:
    p = SCREENS / f"{sid}.slint"
    if p.exists():
        continue
    p.write_text(f'''// {title}: not built in the desktop app yet (docs/desktop.md › Parity checklist). Replace this
// stub with the real screen; keep the component name ({comp}Screen) so the shell finds it.

import {{ ComingSoon }} from "../components/bits.slint";
import {{ ShellStore }} from "../shell-store.slint";

export component {comp}Screen inherits ComingSoon {{
    title: @tr("{title}");
    about: @tr("{about.replace('"', chr(92) + '"')}");
    open-web => {{ ShellStore.open-web("{sid}"); }}
}}
''')
    print("wrote", p)
