//! The Mac's menus, the menu bar item and ⌃⌥Space, as mac/src-tauri/src/main.rs has them, built
//! with muda (via tray-icon) and global-hotkey. features/mac.rs decides what they do; this only
//! builds them and says which was chosen.
//!
//! They're made on the main thread once the event loop is running (AppKit wants that), and live
//! there: none of these types can cross threads.

use tray_icon::menu::accelerator::Accelerator;
use tray_icon::menu::{AboutMetadata, CheckMenuItem, IsMenuItem, Menu, MenuEvent, MenuItem, MenuItemKind, PredefinedMenuItem, Submenu};
use tray_icon::{TrayIcon, TrayIconBuilder};

/// What she chose from a menu (or ⌃⌥Space).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Choice {
    CallPip,
    Open,
    Quit,
    CheckUpdates,
    InstallOnQuit(bool),
    ShareCalendar(bool),
    /// A calendar ("cal") or reminder list ("list") ticked or unticked in Choose What Pip Sees.
    Source(String, String),
    ChangeServer,
}

pub const CALL_SHORTCUT_LABEL: &str = "⌃⌥Space";

/// The items that change while Kith runs.
pub struct MenuBar {
    _menu: Menu,
    tray: TrayIcon,
    pub call: MenuItem,
    pub tray_call: MenuItem,
    pub tray_open: MenuItem,
    pub tray_quit: MenuItem,
    pub quit: MenuItem,
    pub share: CheckMenuItem,
    pub install_on_quit: Option<CheckMenuItem>,
    pub choose: Submenu,
    pub sees: MenuItem,
    _hotkeys: Option<global_hotkey::GlobalHotKeyManager>,
}

pub struct Options {
    pub app_name: String,
    pub version: String,
    /// Kith Parent: no Calendar & Reminders, no Call Pip, no ⌃⌥Space.
    pub parent: bool,
    pub share_on: bool,
    /// The updater is on in this build: Check for Updates… and Install Updates When Quitting.
    pub updates: Option<bool>,
    pub can_change_server: bool,
    /// Don't take ⌃⌥Space (the dev drive, so a test run doesn't take it from the real app).
    pub no_hotkey: bool,
}

fn accel(s: &str) -> Option<Accelerator> {
    s.parse().ok()
}

fn tray_icon_image() -> Option<tray_icon::Icon> {
    let bytes: &[u8] = include_bytes!("../../../../design/icon/icons/menubar/menubarTemplate@2x.png");
    let mut dec = png::Decoder::new(std::io::Cursor::new(bytes));
    dec.set_transformations(png::Transformations::EXPAND);
    let mut r = dec.read_info().ok()?;
    let mut buf = vec![0; r.output_buffer_size()?];
    let info = r.next_frame(&mut buf).ok()?;
    let rgba: Vec<u8> = match info.color_type {
        png::ColorType::Rgba => buf[..info.buffer_size()].to_vec(),
        png::ColorType::GrayscaleAlpha => buf[..info.buffer_size()].chunks(2).flat_map(|p| [p[0], p[0], p[0], p[1]]).collect(),
        _ => return None,
    };
    tray_icon::Icon::from_rgba(rgba, info.width, info.height).ok()
}

impl MenuBar {
    /// Builds the menus and the menu bar item, and takes ⌃⌥Space. `on` gets each choice (on the
    /// main thread is up to the caller: these handlers run wherever AppKit calls them).
    pub fn build(o: &Options, on: impl Fn(Choice) + Send + Sync + 'static) -> Result<MenuBar, String> {
        let e = |e: tray_icon::menu::Error| e.to_string();
        let name = o.app_name.as_str();
        let call = MenuItem::with_id("call", "Call Pip", !o.parent, accel("Ctrl+Alt+Space"));
        let share = CheckMenuItem::with_id("share-calendar", "Share Calendar & Reminders with Pip", !o.parent, o.share_on, None);
        let choose = Submenu::new("Choose What Pip Sees", !o.parent);
        let sees = MenuItem::new("", false, None);
        let quit = MenuItem::with_id("quit", format!("Quit {name}"), true, accel("CmdOrCtrl+Q"));
        let about = PredefinedMenuItem::about(
            Some(&format!("About {name}")),
            Some(AboutMetadata { name: Some(name.to_string()), version: Some(o.version.clone()), copyright: Some("AGPL-3.0-only".into()), ..Default::default() }),
        );
        let check_updates = MenuItem::with_id("check-updates", "Check for Updates…", true, None);
        let install_on_quit = o.updates.map(|on| CheckMenuItem::with_id("install-on-quit", "Install Updates When Quitting", true, on, None));
        let server = MenuItem::with_id("server", "Change Server…", true, None);

        let sep = PredefinedMenuItem::separator;
        let mut app_items: Vec<Box<dyn IsMenuItem>> = vec![Box::new(about)];
        if let Some(i) = &install_on_quit {
            app_items.push(Box::new(check_updates.clone()));
            app_items.push(Box::new(i.clone()));
        }
        app_items.push(Box::new(sep()));
        if !o.parent {
            app_items.push(Box::new(share.clone()));
            app_items.push(Box::new(choose.clone()));
            app_items.push(Box::new(sees.clone()));
        }
        if o.can_change_server {
            app_items.push(Box::new(server));
        }
        for it in [sep(), PredefinedMenuItem::services(None), sep(), PredefinedMenuItem::hide(None), PredefinedMenuItem::hide_others(None), PredefinedMenuItem::show_all(None), sep()] {
            app_items.push(Box::new(it));
        }
        app_items.push(Box::new(quit.clone()));
        let refs: Vec<&dyn IsMenuItem> = app_items.iter().map(|b| b.as_ref()).collect();
        let app_menu = Submenu::with_items(name, true, &refs).map_err(e)?;
        let edit = Submenu::with_items(
            "Edit",
            true,
            &[
                &PredefinedMenuItem::undo(None),
                &PredefinedMenuItem::redo(None),
                &sep(),
                &PredefinedMenuItem::cut(None),
                &PredefinedMenuItem::copy(None),
                &PredefinedMenuItem::paste(None),
                &PredefinedMenuItem::select_all(None),
            ],
        )
        .map_err(e)?;
        let view = Submenu::with_items("View", true, &[&call, &sep(), &PredefinedMenuItem::fullscreen(None)]).map_err(e)?;
        let window = Submenu::with_items(
            "Window",
            true,
            &[&PredefinedMenuItem::minimize(None), &PredefinedMenuItem::maximize(None), &sep(), &PredefinedMenuItem::close_window(None)],
        )
        .map_err(e)?;
        let menu = Menu::with_items(&[&app_menu, &edit, &view, &window]).map_err(e)?;
        #[cfg(target_os = "macos")]
        {
            menu.init_for_nsapp();
            window.set_as_windows_menu_for_nsapp();
        }

        // The menu bar item: Kith stays here when its window is closed, so notifications still arrive.
        let tray_open = MenuItem::with_id("tray-open", format!("Open {name}"), true, None);
        let tray_call = MenuItem::with_id("tray-call", "Call Pip", !o.parent, accel("Ctrl+Alt+Space"));
        let tray_quit = MenuItem::with_id("tray-quit", format!("Quit {name}"), true, None);
        let tray_menu = Menu::with_items(&[&tray_open, &tray_call, &sep(), &tray_quit]).map_err(e)?;
        let mut tb = TrayIconBuilder::new().with_id("kith").with_menu(Box::new(tray_menu)).with_tooltip(name).with_icon_as_template(true);
        if let Some(icon) = tray_icon_image() {
            tb = tb.with_icon(icon);
        }
        let tray = tb.build().map_err(|e| e.to_string())?;

        // ⌃⌥Space from anywhere (not in Kith Parent). If another app already uses it, Kith carries on without it.
        let hotkeys = if o.parent || o.no_hotkey {
            None
        } else {
            use global_hotkey::hotkey::{Code, HotKey, Modifiers};
            match global_hotkey::GlobalHotKeyManager::new() {
                Ok(m) => {
                    if let Err(err) = m.register(HotKey::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::Space)) {
                        eprintln!("[kith] {CALL_SHORTCUT_LABEL} is taken: {err}");
                    }
                    Some(m)
                }
                Err(err) => {
                    eprintln!("[kith] {CALL_SHORTCUT_LABEL} isn't available: {err}");
                    None
                }
            }
        };

        let on = std::sync::Arc::new(on);
        let (s2, i2) = (share.clone().into_id(), install_on_quit.as_ref().map(|i| i.clone().into_id()));
        let o2 = on.clone();
        MenuEvent::set_event_handler(Some(move |ev: MenuEvent| {
            let id = ev.id().0.as_str();
            let choice = match id {
                "call" | "tray-call" => Some(Choice::CallPip),
                "tray-open" => Some(Choice::Open),
                "quit" | "tray-quit" => Some(Choice::Quit),
                "check-updates" => Some(Choice::CheckUpdates),
                "server" => Some(Choice::ChangeServer),
                // The check items flip themselves; features/mac.rs reads which way.
                _ if *ev.id() == s2 => Some(Choice::ShareCalendar(true)),
                _ if i2.as_ref() == Some(ev.id()) => Some(Choice::InstallOnQuit(true)),
                _ => id.split_once(':').filter(|(k, _)| matches!(*k, "cal" | "list")).map(|(k, s)| Choice::Source(k.to_string(), s.to_string())),
            };
            if let Some(c) = choice {
                o2(c);
            }
        }));
        global_hotkey::GlobalHotKeyEvent::set_event_handler(Some(move |ev: global_hotkey::GlobalHotKeyEvent| {
            if ev.state == global_hotkey::HotKeyState::Pressed {
                on(Choice::CallPip);
            }
        }));

        Ok(MenuBar {
            _menu: menu,
            tray,
            call,
            tray_call,
            tray_open,
            tray_quit,
            quit,
            share,
            install_on_quit,
            choose,
            sees,
            _hotkeys: hotkeys,
        })
    }

    /// Kith › Choose What Pip Sees: her calendars and lists, ticked if shared.
    pub fn set_sources(&self, on: bool, cals: &[(String, String, bool)], lists: &[(String, String, bool)]) {
        for it in self.choose.items() {
            let _ = match &it {
                MenuItemKind::MenuItem(i) => self.choose.remove(i),
                MenuItemKind::Check(i) => self.choose.remove(i),
                MenuItemKind::Predefined(i) => self.choose.remove(i),
                MenuItemKind::Submenu(i) => self.choose.remove(i),
                MenuItemKind::Icon(i) => self.choose.remove(i),
            };
        }
        let add = |kind: &str, title: &str, items: &[(String, String, bool)]| {
            let _ = self.choose.append(&MenuItem::new(title, false, None));
            if items.is_empty() {
                let _ = self.choose.append(&MenuItem::new(if on { "  (none, or Kith isn't allowed in)" } else { "  (turn on sharing first)" }, false, None));
            }
            for (id, t, ticked) in items {
                let _ = self.choose.append(&CheckMenuItem::with_id(format!("{kind}:{id}"), t, on, *ticked, None));
            }
        };
        add("cal", "Calendars", cals);
        let _ = self.choose.append(&PredefinedMenuItem::separator());
        add("list", "Reminder lists", lists);
    }

    pub fn set_tooltip(&self, name: &str) {
        let _ = self.tray.set_tooltip(Some(name));
    }
}
