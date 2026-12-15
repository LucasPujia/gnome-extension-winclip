# Third-Party Notices & Attributions

WinClip is licensed under the **GNU General Public License v3.0 or later (`GPL-3.0-or-later`)**; see [LICENSE](LICENSE).

## Upstream & Reference Projects

1. **Copyous** (`https://github.com/boerdereinar/copyous`, baseline commit `d31a4c7fc405abf1fe339b304a0527ceaaea01fc`)
   - **License**: `GPL-3.0-or-later`
   - **Usage**: Primary fork base for clipboard capture, database backends (SQLite/Gda, JSON, Memory), item renderers, search/tagging, actions framework, preferences architecture, D-Bus service, and build infrastructure.

2. **WinV** (`https://github.com/Peterson047/winv`, commit `249a7768a181048caf171f1179594f4521658a75`)
   - **License**: `GPL-3.0-or-later`
   - **Usage**: Adapted reversible keybinding conflict resolution logic (`keybindConflict.ts`, `conflictDialog.ts`), symbolic picker icons (`resources/icons/hicolor/scalable/actions/`), guarded auto-paste / target-window safety pattern, GTK4 preferences smoke check structure, and headless GNOME 50 Wayland testing architecture.

3. **Glyphous** (`https://github.com/supSugam/glyphous`, commit `f4917bcc5ad28bd03661941135e3febfbeaf219f`)
   - **License**: `GPL-3.0-or-later` (fork of Copyous)
   - **Usage**: Architectural design inspiration for integrating emoji/kaomoji/symbol tabs, skin-tone variants, and lazy paginated grids into Copyous's St dialog.

4. **Windows 11 Clipboard History for Linux** (`https://github.com/gustavosett/Windows-11-Clipboard-History-For-Linux`, commit `107c8f605e9bec52aea2742f85f1f3347662b53e`)
   - **License**: `MIT`
   - **Usage**: Visual design and UX reference (compact vertical Fluent layout, segmented top tab bar, card proportions, color tokens, clear/pin affordances). No Tauri/React/WebView code was reused.

5. **Unicode / CLDR & NPM Dataset Dependencies (build-time dataset generation)**
   - `emojibase-data` / `unicode-emoji-json` and Unicode character tables processed at build time via `scripts/data/build-datasets.ts` into `resources/data/{emoji,kaomojis,symbols}.json`.

## Studied (No Code Copied Directly)

- **Strata** (`https://github.com/Edu4rdSHL/Strata`, `db36e37`, `GPL-3.0`): Reference for avoiding UI-thread decoding bottlenecks, thumbnailing, SQLite FTS considerations, and disk-backed heavy assets.
- **Clipboard History** (`https://github.com/SUPERCILEX/gnome-clipboard-history`, `806d852`, `MIT`): Reference for indicator/cache lifecycle hygiene.
- **Pano** (`https://github.com/oae/gnome-shell-pano`, `1bb7d22`, `GPL-2.0`): Historical reference for Copyous's clipboard origins.
