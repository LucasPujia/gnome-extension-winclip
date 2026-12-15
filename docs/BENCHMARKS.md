# Benchmarks, Test Validation & Status

All automated integration tests and benchmarks were executed on **GNOME Shell 50.1 (Wayland)** in isolated headless compositor sessions (`gnome-shell --mode=user --headless --wayland --no-x11`, `GSETTINGS_BACKEND=keyfile`, private session & system D-Bus, `LIBGL_ALWAYS_SOFTWARE=1`), leaving the host session and `~/.local/share/gnome-shell/extensions/` completely untouched.

> Note: On this host, optional `gir1.2-gda-5.0` and `gir1.2-gsound-1.0` are not installed, so both Copyous and WinClip automatically ran with the persistent JSON database backend during benchmarking.

## 1. Performance Comparison (GNOME Shell 50.1 Headless Wayland)

| Configuration | Idle PSS | Idle RSS | Incremental PSS vs Empty | Idle CPU (2s) | Popup Open Latency (Median / Avg) | Open Popup PSS | 200 Items Populate | 200 Items Search | 1080p PNG Insert | 20 Open/Close Cycles PSS Delta |
|---|---|---|---|---|---|---|---|---|---|---|
| **GNOME Shell 50.1 (Empty)** | `113,917 kB` (111.2 MiB) | `234,576 kB` | — | `2.0%` | — | — | — | — | — | — |
| **GNOME Shell 50.1 + Copyous (`d31a4c7`)** | `120,861 kB` (118.0 MiB) | `241,792 kB` | `+6,944 kB` (+6.8 MiB) | `2.0%` | `9.93 ms` / `36.36 ms` | `164,253 kB` | `911.51 ms` | `4.70 ms` | `11.86 ms` | `-5,897 kB` |
| **GNOME Shell 50.1 + WinClip** | `129,925 kB` (126.9 MiB) | `250,760 kB` | `+16,008 kB` (+15.6 MiB) | `2.0%` | `19.92 ms` / `53.19 ms` | `168,363 kB` | `1,392.73 ms` | `34.59 ms` | `18.70 ms` | `-5,196 kB` |
| **Win11 Clipboard History (`/usr/bin/win11-clipboard-history`)** | `441,236 kB` (430.9 MiB, 7 procs) | `1,124,996 kB` | `+441,236 kB` standalone | — | — | — | — | — | — | — |

Additional WinClip measurement:
- **Lazy Emoji picker first-open** (`1,906` emojis parsed from compressed `resources.gresource` + first `70` cells rendered): `93.97 ms` (one-time per session; zero idle RAM cost prior to opening the Emoji tab).
- **`win11-clipboard-history` 7-process tree breakdown**: `win11-clipboard` (`79,180 kB`), 3× `WebKitWebProces` (`144,209 kB` + `115,087 kB` + `84,111 kB`), `WebKitNetworkPr` (`11,124 kB`), `glycin-svg` (`5,268 kB`), `glycin-image-rs` (`2,257 kB`). WinClip's incremental shell footprint (`~15.6 MiB`) is roughly **27× smaller** than the standalone WebKit/Tauri app.
- **No memory leak observed**: Across 20 repeated popup open/close cycles followed by `System.gc()`, PSS returned `-5,196 kB` vs pre-cycle measurement.

## 2. Automated Test Suite Results

### Pure TypeScript Unit Tests (`./node_modules/.bin/tsx tests/unit/run-unit-tests.ts`)
- `6/6` passed: `normalizeSearch` diacritic folding/trimming, `resolveEmoji` base & 5 skin tones, `filterIndexedRecords` multi-token ES/EN queries & category predicates, real generated datasets (`1,906` emojis, `964` kaomojis, `2,470` symbols), `globToRegex`, and `Color.parse`.

### Headless GNOME Shell 50.1 Integration Suite (`bash tests/run-headless-tests.sh`)
Verified inside dual-virtual-monitor (`1280x900` + `1920x1080`) Wayland session:
- **Extension activation** & GTK4/Libadwaita Preferences smoke check (`tests/prefs-check.js`): all 6 pages (`General`, `History`, `Appearance`, `Shortcuts`, `Privacy`, `Actions`) and all new rows verified cleanly.
- **Shortcut conflict detection & reversible restore**: Startup `ConflictDialog` detected native `Super+V` collision with `toggle-message-tray`, persisted user approval while keeping `Super+M`, and `KeybindConflictResolver.sync()` / `destroy()` reversibly stripped and restored test bindings.
- **Clipboard capture, deduplication & incognito**: Verified real Wayland captures from GTK4 `IntegrationTarget` app across Plain Text, Code, Link, Color (`#0078d4`), Image (PNG), and File URI (`text/uri-list`), confirmed deduplication, and confirmed incognito suppression.
- **Pinning, D-Bus `ClearHistory(false)`, monitor bounds, guarded auto-paste & focus restoration**: Verified popup fits cleanly inside active monitor work area and auto-pastes selected history text back into the previously focused GTK4 `Gtk.TextView`.
- **Emoji / Kaomoji / Symbols pickers**: Verified lazy instantiation, bilingual Spanish search (`"corazon"`), transient emoji insertion into `Gtk.TextView`, and clean closure.
- **Orphan cleanup, search/Pinned filter, persistence & lifecycle**: Verified `cleanOrphanFiles()` removal of unreferenced files, survival of pinned entries across **5× `disableExtension` / `enableExtension`** cycles, `Main.modalCount === 0`, and **zero WinClip warnings, criticals, or JS errors** in GNOME Shell logs.

### Linting & Packaging
- `make lint` (`eslint` + `prettier --check`): exit `0`
- `make build RELEASE=1`: builds clean stripped `dist/winclip@clipboard-history.dev.zip` (`188` files, debug blocks removed, sourcemaps excluded from release ZIP).

## 3. Implemented vs Pending / Known Limitations

### Implemented
- Complete vertical Windows 11 Fluent UI (Dark, Light, High Contrast, plus Copyous Default/Yaru/Custom/Auto themes), configurable accent color, font size, popup width/height, card density, thumbnail height, optional header drag.
- Full Copyous core: 8 item types, deduplication, pinning, 9 color tags, custom actions, D-Bus control, SQLite/JSON/Memory backends, orphan cache/image pruning.
- Reversible `Super+V` & `Super+.` conflict resolution + terminal-aware guarded auto-paste (`Ctrl+V` / `Ctrl+Shift+V`).
- Local compressed GResource pickers: 1,906 emojis (categories, 5 skin tones, recents), 964 kaomojis, 2,470 categorized symbols with ES/EN search.
- Reorganized 6-page GTK4/Libadwaita Preferences window.

### Pending / Future Enhancements & Limitations
- **Wayland sensitive-content MIME guarantee**: Wayland does not enforce a universal secret MIME flag across all third-party password managers; excluded apps rely on user-configurable `wmclass-exclusions` + lock-screen suspension.
- **Translation catalogs (`.po`)**: UI strings added for WinClip tabs/prefs/conflict dialogs are wrapped in `gettext` (`_()`) and compile cleanly in `en` fallback, while upstream `resources/po/*.po` files have not yet been translated for newly added WinClip strings.
- **Physical multi-DPI fractional scaling visual check**: Multi-monitor clamping was verified across `1280x900` + `1920x1080` virtual monitors in headless GNOME Shell 50.1; interactive human visual inspection on physical mixed-DPI displays (`125%`/`150%`) and optional `gir1.2-gda-5.0` SQLite runtime remain to be exercised on a live desktop session by the user after installing the ZIP.
- **GIF search**: Intentionally excluded from v1 per scope; structured cleanly to allow adding an optional future tab if needed.
