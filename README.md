# WinClip — Windows 11-Style Clipboard & Emoji Manager for GNOME Shell

WinClip (`winclip@lucaspujia.github.io`) is a native GNOME Shell 48–51 extension (verified on **GNOME Shell 50.1 / Wayland**) forked from [Copyous](https://github.com/boerdereinar/copyous). It pairs Copyous's event-driven clipboard core, rich content types, tags, and custom actions with a compact vertical Windows 11 Fluent popup, reversible `Super+V` / `Super+.` shortcut conflict resolution, terminal-aware guarded auto-paste, and lazy-loaded ES/EN emoji, kaomoji, and symbol pickers.

## Features

- **Native St / Clutter UI (No WebView)**: Compact vertical Fluent-inspired popup (`360×480` logical px default), light/dark/high-contrast Win11 themes (plus Copyous's Default, Yaru, Custom, and Automatic themes), configurable accent color, font size, card density (`Comfortable` / `Compact`), thumbnail height, and optional header drag handle.
- **Rich Clipboard History**: Text, multi-line text, code snippets (optional Highlight.js), links/URLs (with optional metadata previews), images & screenshots, files/folders (`text/uri-list` / `x-special/gnome-copied-files`), colors (swatch previews), and characters.
- **Guarded Auto-Paste & Terminal Support**: Restores clipboard content, closes the popup, waits cleanly for modal release & target window focus (`focus_window === savedTarget`), and dispatches `Ctrl+V` (or `Ctrl+Shift+V` in terminals).
- **Reversible Global Shortcuts (`Super+V` / `Super+.`)**: Detects collisions against GNOME Shell (`toggle-message-tray`), WM/Mutter, media-keys/custom bindings, and IBus emoji hotkeys; presents an interactive approval dialog; snapshots and restores original system bindings cleanly on `disable()` while preserving live user edits.
- **Emojis, Kaomojis & Symbols**: Compressed local GResource datasets (`1,906` emojis with 5 skin tones + recents, `964` kaomojis, `2,470` categorized Unicode symbols), bilingual English & Spanish normalized search, lazy instantiated tabs, and direct transient auto-paste without polluting clipboard history.
- **Privacy & Persistence**: Incognito toggle, lock-screen suspension, default password-manager `WM_CLASS` exclusions, sensitive MIME hints check, private `0o700`/`0o600` file permissions, JSON/SQLite (Gda)/Memory backends, pinned/tagged protection, and orphan cache/image cleanup.
- **GTK4 / Libadwaita Preferences**: Organized into **General**, **History**, **Appearance**, **Shortcuts**, **Privacy**, and **Actions**.

## System Dependencies

### Runtime (required on user machine)
- **GNOME Shell** `48`, `49`, `50` (tested on **50.1 Wayland**), or `51`
- **GJS**, **GTK4**, **Libadwaita** (for Preferences)
- **Optional recommended packages**:
  - `gir1.2-gda-5.0` (or Libgda 6.0 with SQLite provider) — enables SQLite history backend (automatically falls back to persistent JSON if unavailable)
  - `gir1.2-gsound-1.0` — enables sound effects
  - `xdg-desktop-portal` / Clutter virtual keyboard (bundled with Mutter/GNOME Shell Wayland)

Install optional packages on Ubuntu / Debian:

```bash
sudo apt install gir1.2-gda-5.0 gir1.2-gsound-1.0
```

### Build & Development
- `make`, `node` (>= 20), `pnpm`, `jq`, `zip`, `gettext` (`xgettext`, `msgmerge`), `glib-compile-schemas`, `glib-compile-resources`, `rsync`
- Headless testing tools (optional): `gnome-shell` (`--headless`), `dbus-run-session`, `dbus-daemon`, `python3-gi` (`Gtk 4.0`)

## Installation

### From Release ZIP (recommended)
Build or obtain `dist/winclip@lucaspujia.github.io.zip` and install without overwriting Copyous:

```bash
gnome-extensions install -f dist/winclip@lucaspujia.github.io.zip
```

Log out and back in on Wayland so GNOME Shell discovers the newly installed extension, then enable it:

```bash
gnome-extensions enable winclip@lucaspujia.github.io
```

### From Source

```bash
git clone --recurse-submodules https://github.com/LucasPujia/gnome-extension-winclip.git
cd gnome-extension-winclip
pnpm install
make build RELEASE=1
gnome-extensions install -f dist/winclip@lucaspujia.github.io.zip
```

### Updating & Uninstalling

- **Update**: Rebuild and reinstall with `gnome-extensions install -f dist/winclip@lucaspujia.github.io.zip`, then restart your GNOME session.
- **Uninstall**:
  ```bash
  gnome-extensions disable winclip@lucaspujia.github.io
  gnome-extensions uninstall winclip@lucaspujia.github.io
  ```
  User history/cache under `~/.local/share/winclip@lucaspujia.github.io`, `~/.cache/winclip@lucaspujia.github.io`, and `~/.config/winclip@lucaspujia.github.io` can be removed manually if you want a full purge.

## Default Shortcuts & D-Bus

| Action | Default Shortcut |
|---|---|
| Open / toggle Clipboard History | `Super+V` (or `Super+Shift+V` fallback if conflict declined) |
| Open Emoji Picker | `Super+.` (or `Super+Shift+.` fallback if conflict declined) |
| Toggle Incognito Mode | `Super+Ctrl+Shift+V` |
| Close popup | `Escape` |
| Navigate items / cells | Arrow keys / `Tab` / `Shift+Tab` |
| Select & paste item | `Enter` |
| Focus search | Type or `Ctrl+F` |
| Pin / unpin selected item | `Ctrl+S` |
| Delete selected item | `Delete` (`Shift+Delete` overrides pin protection) |

D-Bus service: `org.gnome.Shell.Extensions.WinClip` at `/org/gnome/Shell/Extensions/WinClip` exposing `Toggle()`, `Show()`, `Hide()`, and `ClearHistory(all: boolean)`.

## Development & Testing

```bash
make build                                # Compile TS + SCSS + GResources + Pack ZIP
make lint                                 # ESLint + Prettier check
./node_modules/.bin/tsx tests/unit/run-unit-tests.ts   # Pure TypeScript unit tests
bash tests/run-headless-tests.sh          # Isolated headless GNOME Shell 50.1 Wayland suite + Prefs check
bash tests/run-benchmarks.sh              # 4-way PSS / latency benchmark in headless GNOME Shell 50.1
```

All automated tests use isolated temporary `XDG_*` directories, `GSETTINGS_BACKEND=keyfile`, and a private session/system D-Bus so your host GNOME session and `~/.local/share/gnome-shell/extensions/` are untouched.

## Documentation

- [docs/ANALYSIS.md](docs/ANALYSIS.md) — Reference project analysis & feature comparison matrix
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Module layout, lifecycle, Wayland & privacy architecture
- [docs/UPSTREAM_DIFF.md](docs/UPSTREAM_DIFF.md) — Differences vs Copyous upstream & merge/rebase guide
- [docs/BENCHMARKS.md](docs/BENCHMARKS.md) — GNOME Shell 50.1 test results, memory/latency benchmarks & limitations
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) — Licenses and upstream project attributions

## License

Licensed under **GPL-3.0-or-later** ([LICENSE](LICENSE)). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for third-party attributions.
