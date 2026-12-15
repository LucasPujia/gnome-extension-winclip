# Upstream Comparison & Synchronization Guide

WinClip is branched cleanly from Copyous commit `d31a4c7fc405abf1fe339b304a0527ceaaea01fc` (`upstream/main`), preserving full Git history in structured stage commits.

## Commit History vs `upstream/main`

1. `a5c7648` — **Identity & Fork Setup**: Renamed extension UUID (`winclip@clipboard-history.dev`), GSettings domain (`org.gnome.shell.extensions.winclip`), D-Bus (`org.gnome.Shell.Extensions.WinClip`), GResource prefixes, and metadata (`shell-version: ["48", "49", "50", "51"]`). Updated `tests/run-tests.sh` (`SHELL_DEBUG=backtrace-warnings`, removed shell `sleep`).
2. `df45287` — **Win11 Fluent UI**: Added `resources/css/themes/win11/` (`_win11-tokens.scss`, `_win11-overrides.scss`, dark/light/HC), `_winclip-chrome.scss`, `_pickers.scss`, 13 symbolic SVGs in `resources/icons/hicolor/scalable/actions/`, `dialogDragHandle.ts`, `dialogTabBar.ts`, vertical card layout tweaks, and dynamic `accent-color` + `font-size` theme overrides.
3. `1f68584` — **Native Integration, Auto-Paste & Privacy**: Added `keybindConflict.ts`, `conflictDialog.ts`, reversible `Super+V` / `Super+.` registration with `allowKeybinding(NORMAL | OVERVIEW | POPUP)` & fallback (`<Super><Shift>v` / `<Super><Shift>period`), guarded `Ctrl+V` / `Ctrl+Shift+V` auto-paste (`savePasteTarget()`), `pasteTextTransient()`, multi-monitor work-area clamping (`FitConstraint`, `findMonitorForPoint`), lock-screen suppression, `max-image-size-mb`, `capture-enabled`, `enable-deduplication`, `enabled-content-types`, `0o700`/`0o600` JSON permissions, `cleanOrphanFiles()`, and "Paste as Plain Text" / "Open File Location" menu items.
4. `d53a0d4` — **Emoji, Kaomoji & Symbols Pickers**: Added `scripts/data/build-datasets.ts` generating compressed GResource datasets (`resources/data/{emoji,kaomojis,symbols}.json`), `pickerSearch.ts`, `pickerData.ts`, `pickerGrid.ts`, `emojiPickerView.ts`, `kaomojiPickerView.ts`, `symbolPickerView.ts`, and `emoji-skin-tone` setting.
5. `2bd8951` — **GTK4 / Libadwaita Prefs Reorganization**: Reorganized `src/prefs.ts` into 6 pages (**General**, **History**, **Appearance**, **Shortcuts**, **Privacy**, **Actions**), added `src/lib/preferences/privacy/privacySettings.ts`, exposed new settings across existing preference groups, and added `tests/prefs-check.js`.
6. `24ae869` (+ Stage 8 fixes) — **Tests, GNOME 50.1 Fixes & Benchmarks**: Fixed `SearchEntry` teardown disposal guard, `compute_checksum_for_string(..., -1)` UTF-8 hashing, `PaginatedPickerGrid` activation, renamed picker signal `'pick'` -> `'item-picked'` (`Clutter.Actor::pick` collision fix), downgraded offline link metadata & missing-Gda fallback logs from `error` (`GNOME Shell-CRITICAL`) to `debug`/`log`, and added unit, headless GNOME 50.1, and benchmark suites.

## Syncing Future Changes from Copyous (`upstream`)

```bash
# 1. Fetch upstream Copyous updates
git fetch upstream

# 2. Create an integration branch before merging
git checkout -b sync/copyous-$(date +%Y%m%d)

# 3. Merge upstream/main (prefer merge or cherry-pick over force-rewriting published branches)
git merge upstream/main
```

### Expected Conflict Hotspots During Upstream Merges
- `resources/schemas/org.gnome.shell.extensions.winclip.gschema.xml` vs Copyous's schema path — review newly added keys upstream and mirror them under `org.gnome.shell.extensions.winclip`.
- `src/lib/ui/clipboardDialog.ts` & `resources/css/themes/default/_widgets.scss` — WinClip inserts the top drag handle, tab bar, sub-header, and picker container while preserving Copyous's horizontal mode widgets.
- `src/lib/misc/shortcuts.ts` — Copyous's simple `addKeybinding` was replaced by `grab_accelerator` + `KeybindConflictResolver`; inspect any upstream shortcut changes manually before accepting hunks.
- `src/prefs.ts` — Copyous uses 4 pages; WinClip arranges the same groups + `PrivacySettings`/`StorageManagementGroup` across 6 pages.

After resolving conflicts, always validate with:

```bash
make clean build
make lint
./node_modules/.bin/tsx tests/unit/run-unit-tests.ts
bash tests/run-headless-tests.sh
```
