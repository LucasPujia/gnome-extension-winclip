# Reference Project Analysis & Feature Matrix

## 1. Reference Repositories Evaluated

| Project | Inspected Commit | License | Architecture | Primary Role in WinClip |
|---|---|---|---|---|
| **Copyous** | `d31a4c7` | GPL-3.0-or-later | Native GNOME Shell TS/GJS (St + Clutter + GTK4/Adw) | **Base fork**: capture, persistence, item types, search/tags, actions, D-Bus, prefs, build |
| **Win11 Clipboard History for Linux** | `107c8f6` | MIT | Tauri + React + WebKitGTK + Rust | **Visual & UX spec**: compact vertical popup, tab bar, card proportions, Fluent dark/light tokens |
| **WinV** | `249a776` | GPL-3.0-or-later | Native GNOME Shell JS + GTK4 prefs | **Native GNOME 50 integration**: reversible shortcut conflict solver, guarded auto-paste, SVG icons, headless test harness |
| **Glyphous** | `f4917bc` | GPL-3.0-or-later | Copyous fork in TS/GJS | **Picker integration pattern**: skin tones, recents, paginated St grid |
| **Strata** | `db36e37` | GPL-3.0 | Rust daemon + GTK4/Adw | **Performance reference**: avoid main-thread blocking on large images & heavy rendering |
| **Clipboard History** | `806d852` | MIT | GNOME Shell JS | **Simplicity reference**: minimal shutdown cleanup & cache hygiene |
| **Pano** | `1bb7d22` | GPL-2.0 | GNOME Shell TS (legacy) | **Historical context** for Copyous's origin |

## 2. Feature & Architecture Matrix

| Capability | Win11 App | Copyous (`d31a4c7`) | WinV (`249a776`) | Glyphous (`f4917bc`) | **WinClip (Result)** |
|---|---|---|---|---|---|
| Vertical compact Windows 11 UI | Yes (WebView) | Horizontal default | Yes (Native St) | Horizontal Copyous | **Yes (Native St `360×480`, Fluent dark/light/HC)** |
| Wayland GNOME Shell 50.1 native | No (Tauri window + helper) | Partial (`grab` API fix needed in some paths) | **Verified on 50** | Legacy 45–48 | **Verified on 50.1 (`is_revoked`, polling drag)** |
| Rich content types (Text, Code, Image, Files, Link, Color, Char) | Text/Image/HTML/RTF | **Full 8 types + metadata** | Text/Image | Full Copyous | **Inherited full Copyous engine** |
| Tags, search filters, custom actions | Favorites/pins | **Full search + 9 tags + actions** | Favorites only | Full Copyous | **Inherited + integrated compact search bar** |
| Default `Super+V` & conflict resolution | Global hotkey config | Static `<Super><Shift>v` | **Reversible snapshot/restore + dialog** | Static | **Adopted WinV reversible conflict resolver** |
| Guarded auto-paste (`Ctrl+V` / `Ctrl+Shift+V`) | Yes | Basic timeout (`50ms`, no target check) | **Target focus + modal + modifier guards** | Basic | **Upgraded with target window + modal + modifier guards** |
| Emoji picker (categories + search + recents + skin tones) | Yes (+ kaomoji/symbols) | Character items only | **5 tabs, ES/EN search, recents** | **Skin tones + paginated grid** | **Lazy paginated ES/EN search + skin tones + recents** |
| Kaomojis & categorized Unicode symbols | Yes | No | Yes | Symbols | **Yes (`964` kaomojis, `2,470` symbols in GResource)** |
| Persistent storage (SQLite / JSON) | SQLite | **Gda SQLite + JSON + Memory** | JSON + thumbnail cache | Gda SQLite + JSON | **Gda SQLite / JSON / Memory with `0700`/`0600` perms** |
| Privacy (incognito, exclusions, lock-screen guard, cleanup) | Exclusions + incognito | Incognito + WMClass exclusions | Basic | Copyous | **Added capture toggle, default password-app exclusions, lock guard, image cap, orphan pruning** |
| Idle Memory Footprint (PSS) | ~430.9 MiB (7 processes) | ~6.8 MiB incremental | Low (single GJS context) | Similar to Copyous | **~15.6 MiB incremental over empty GNOME Shell** |

## 3. Architectural Decisions

1. **Emoji/Kaomoji/Symbols implementation choice**: Combined Glyphous's lazy paginated `St.Widget`/`Clutter.GridLayout` + skin-tone architecture with WinV's compressed offline dataset structure + ES/EN keyword normalization and symbolic category icons. Datasets stay compressed inside `resources.gresource` (`resources/data/*.json`) and are parsed/rendered only when a picker tab is opened for the first time.
2. **Popup lifecycle vs memory tradeoff**: Keeping Copyous's persistent dialog actor tree lazily populating picker views only on first switch yields ~20 ms popup open latency while adding only ~8.9 MiB PSS over Copyous and showing `-5.2 MiB` PSS delta after 20 open/close cycles (no leaks).
3. **Avoided unnecessary daemons**: Consistent with measured CPU (`2%` in headless idle window) and sub-20 ms latency, no external Rust daemon was added. Thumbnail generation uses Copyous's async subprocess `mediaProbeWorker` and disk cache under `XDG_CACHE_HOME/winclip@clipboard-history.dev/`.
