# WinClip Architecture

WinClip preserves Copyous's modular separation between clipboard capture, database persistence, GNOME Shell integration, shortcuts, UI widgets, and GTK4/Libadwaita preferences while integrating Windows 11-style vertical navigation and lazy pickers.

## Module Overview

```
src/
├── extension.ts                     # Extension lifecycle (enable/disable), GResource reg, D-Bus & tab wiring
├── prefs.ts                         # Adw.PreferencesWindow with 6 pages (General, History, Appearance, Shortcuts, Privacy, Actions)
├── lib/common/
│   ├── constants.ts                 # ItemTypes, Tags, Data/Cache/Config paths
│   ├── dbus.ts                      # org.gnome.Shell.Extensions.WinClip interface
│   ├── icons.ts                     # Bundled WinClip/Copyous/WinV symbolic SVG icon map
│   └── settings.ts                  # Typed GSettings wrapper (org.gnome.shell.extensions.winclip)
├── lib/database/
│   ├── database.ts                  # Database interface, ClipboardEntry, Metadata types
│   ├── entryTracker.ts              # Backend selection (Gda SQLite / JSON / Memory), limits, orphan file pruning
│   ├── gda.ts / json.ts / memory.ts # Storage implementations (0700 dirs, 0600 JSON files)
├── lib/misc/
│   ├── clipboard.ts                 # Wayland Meta.Selection watcher, dedup, privacy filters, guarded auto-paste
│   ├── keybindConflict.ts           # Snapshot/override/restore for GNOME Shell, WM, Mutter, media-keys, custom & IBus bindings
│   ├── shortcuts.ts                 # grab_accelerator + allowKeybinding retry, conflict dialog flow
│   ├── keyboard.ts                  # Clutter virtual keyboard chord synthesis (Ctrl+V / Ctrl+Shift+V)
│   ├── theme.ts                     # Theme stylesheets (Default, Yaru, Custom, Auto, Win11) + accent/font overrides
│   ├── link.ts                      # Async Soup link metadata & image cache
│   └── mediaProbe.ts                # Subprocess image/video metadata worker
├── lib/ui/
│   ├── clipboardDialog.ts           # Modal St/Clutter popup, multi-monitor clamping, lazy picker hosting
│   ├── searchEntry.ts               # Bilingual filter bar + item type/tag/pinned popover
│   ├── layout.ts                    # FitConstraint (8px work-area clamp), CollapsibleHeaderLayout
│   ├── components/
│   │   ├── dialogDragHandle.ts      # Polling pointer-drag handle + double-click reset + close button
│   │   ├── dialogTabBar.ts          # Segmented top tab bar + IncognitoButton + Settings trigger
│   │   ├── conflictDialog.ts        # Scrollable non-truncating shortcut conflict approval ModalDialog
│   │   ├── clipboardItemMenu.ts     # Context menu (Copy, Paste, Paste Plain Text, Open File Location, Pin, Tags, Actions)
│   │   └── contentPreview.ts        # Thumbnail/text/image/QR/code previews with configurable thumbnail-height
│   ├── items/                       # ClipboardItem cards & type-specific renderers
│   └── pickers/
│       ├── pickerSearch.ts          # Pure TypeScript diacritic-folding search & ES/EN token matcher
│       ├── pickerData.ts            # Lazy compressed GResource JSON loaders & RecentPickerStore
│       ├── pickerGrid.ts            # Paginated St.ScrollView + Clutter.GridLayout grid
│       ├── emojiPickerView.ts       # Categories, 5 skin tones, recents, ES/EN search
│       ├── kaomojiPickerView.ts     # Categorized kaomoji grid + search
│       └── symbolPickerView.ts      # Categorized Unicode symbols + recents + search
└── lib/preferences/                 # GTK4 / Libadwaita preference groups (General, History, Appearance, Shortcuts, Privacy, Actions)
```

## Lifecycle (`enable()` and `disable()`)

On `enable()`:
1. Registers `resources.gresource` (`data/*.json`, actions, prefs CSS) and initializes `ThemeManager` (`theme.gresource` + dynamic accent/font `override-theme.css`).
2. Creates `ClipboardDialog` (registers lazy picker factories for `Emoji`, `Kaomoji`, `Symbols` — datasets are not parsed until the user switches to a picker tab).
3. Starts `ClipboardIndicator`, `DbusService`, `NotificationManager`, optional `SoundManager`, `ShortcutManager` (with reversible `KeybindConflictResolver`), `ClipboardEntryTracker`, and `ClipboardManager`.

On `disable()`:
1. Disconnects all GObject and GSettings signals (`disconnectObject(this)`).
2. Cancels timers (`historyTimeoutId`, `ShortcutManager` retry timer, `DialogDragHandle` poll timer, `ClipboardManager` paste timer).
3. Unregisters `ShortcutManager` accelerators via `ungrab_accelerator`, closes any open `ConflictDialog`, and invokes `KeybindConflictResolver.destroy()` to restore temporarily overridden system keybindings (preserving any external edits made by the user while WinClip was active).
4. Destroys UI actors, `Keyboard` virtual device, `DbusService`, and `ClipboardEntryTracker` database connections.
5. Clears lazy picker dataset caches (`clearPickerDataCache()`) and unregisters `resources.gresource`.

## Wayland & GNOME Shell 50.1 Specifics

- **Modal grab validation**: Uses `grab.is_revoked()` on GNOME >= 50 instead of deprecated `get_seat_state()`.
- **Header drag in modal state**: Uses pointer polling while mouse button 1 is pressed because modal Clutter grabs on GNOME 50 suppress regular actor motion events.
- **Signal safety on `St.BoxLayout`**: Picker views emit `'item-picked'` rather than `'pick'` to avoid colliding with `Clutter.Actor::pick(ClutterPickContext)`.
- **Auto-paste & focus race protection**: Records `global.display.focus_window` before opening the modal (`savePasteTarget()`), closes the popup, waits for `Main.modalCount === 0`, modifiers released, and `global.display.focus_window === targetWindow` (`50ms` poll, `1000ms` timeout) before synthesizing `Ctrl+V` or `Ctrl+Shift+V` (terminals).

## Privacy & Security Boundaries

- **Password / sensitive content limitation**: Under Wayland, applications are not required to advertise standardized secret-content MIME hints when copying passwords. WinClip treats `x-kde-passwordManagerHint`, `application/x-keepass-clipboard`, `x-mac-creds`, and `secret` MIME types as sensitive, excludes common password managers by `WM_CLASS` / app ID (`1password`, `keepassxc`, `keepass`, `bitwarden`, `org.gnome.World.Secrets`, `gnome-secrets`, `dashlane`, `lastpass`, `enpass`), suspends capture when `Main.sessionMode.isLocked` is true, and writes local storage with `0o700` directories / `0o600` files (`Gio.FileCreateFlags.PRIVATE`). **This reduces exposure substantially but cannot guarantee 100% suppression of sensitive copies across arbitrary third-party Wayland clients.**
- **Local only**: Zero telemetry, analytics, or external API calls (`tryGetMetadata` only runs on copied URLs when link previews are enabled in preferences).
