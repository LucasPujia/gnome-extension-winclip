// Headless GNOME Shell 50.1 integration test runner (winclip-test@local).
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Config from 'resource:///org/gnome/shell/misc/config.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { DialogTab } from '../winclip@clipboard-history.dev/lib/ui/components/dialogTabBar.js';
import {
	KeybindConflictResolver,
	acceleratorId,
	formatAccelerator,
} from '../winclip@clipboard-history.dev/lib/misc/keybindConflict.js';

const UUID = 'winclip@clipboard-history.dev';
const DBUS_NAME = 'org.gnome.Shell.Extensions.WinClip';
const DBUS_PATH = '/org/gnome/Shell/Extensions/WinClip';

const root = GLib.getenv('WINCLIP_TEST_ROOT');
let sequence = 0;

function check(condition, message) {
	if (!condition) throw new Error(message);
}

const wait = (ms) =>
	new Promise((resolve) =>
		GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
			resolve();
			return GLib.SOURCE_REMOVE;
		}),
	);

async function waitUntil(predicate, timeoutMs = 5000, message = 'Timed out waiting for condition') {
	const deadline = GLib.get_monotonic_time() + timeoutMs * 1000;
	while (GLib.get_monotonic_time() < deadline) {
		const res = predicate();
		if (res) return res;
		await wait(25);
	}
	const finalRes = predicate();
	if (!finalRes) throw new Error(message);
	return finalRes;
}

function readJson(path) {
	const [, bytes] = GLib.file_get_contents(path);
	return JSON.parse(new TextDecoder().decode(bytes));
}

async function targetCommand(action, fields = {}) {
	const id = ++sequence;
	GLib.file_set_contents(`${root}/command.json`, JSON.stringify({ id, action, ...fields }));
	await waitUntil(() => {
		const file = Gio.File.new_for_path(`${root}/target.json`);
		return file.query_exists(null) && readJson(`${root}/target.json`).ack === id;
	}, 5000, `GTK target did not ack ${action}`);
}

async function dbusCall(method, params = null) {
	return await new Promise((resolve, reject) => {
		Gio.DBus.session.call(
			DBUS_NAME,
			DBUS_PATH,
			DBUS_NAME,
			method,
			params,
			null,
			Gio.DBusCallFlags.NONE,
			2000,
			null,
			(conn, res) => {
				try {
					conn.call_finish(res);
					resolve();
				} catch (err) {
					reject(err);
				}
			},
		);
	});
}

async function runPrefsCheck(extPath) {
	const argv = ['gjs', '-m', `${root}/prefs-check.js`, extPath];
	const launcher = new Gio.SubprocessLauncher({
		flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE,
	});
	const privateLibDirs = ['/usr/lib64/gnome-shell', '/usr/lib/gnome-shell'].filter((p) =>
		GLib.file_test(p, GLib.FileTest.IS_DIR),
	);
	launcher.setenv(
		'GI_TYPELIB_PATH',
		[...privateLibDirs.map((p) => `${p}/girepository-1.0`), GLib.getenv('GI_TYPELIB_PATH')].filter(Boolean).join(':'),
		true,
	);
	launcher.setenv(
		'LD_LIBRARY_PATH',
		[...privateLibDirs, GLib.getenv('LD_LIBRARY_PATH')].filter(Boolean).join(':'),
		true,
	);
	const proc = launcher.spawnv(argv);
	const [stdout, stderr] = await new Promise((resolve, reject) => {
		proc.communicate_utf8_async(null, null, (obj, res) => {
			try {
				const [, out, err] = obj.communicate_utf8_finish(res);
				resolve([out ?? '', err ?? '']);
			} catch (err) {
				reject(err);
			}
		});
	});
	check(proc.get_exit_status() === 0, `prefs-check failed: ${stdout}\n${stderr}`);
	log(`WINCLIP-TEST: ${stdout.trim()}`);
}

function getEntries(tracker) {
	return tracker?._entries ? Array.from(tracker._entries.values()) : [];
}

function getExt() {
	return Main.extensionManager.lookup(UUID);
}

function quitShell() {
	if (typeof global?.context?.terminate === 'function') {
		global.context.terminate();
	} else {
		Meta.quit?.(0);
	}
}

export default class WinClipTestRunner extends Extension {
	enable() {
		if (this._started) return;
		this._started = true;
		this._stopped = false;
		this._idleId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
			this._idleId = 0;
			this.runTests().catch((err) => {
				logError(err, 'WINCLIP-TEST FAIL');
				GLib.file_set_contents(`${root}/FAIL`, `${err?.message ?? err}\n${err?.stack ?? ''}`);
				quitShell();
			});
			return GLib.SOURCE_REMOVE;
		});
	}

	disable() {
		this._stopped = true;
		if (this._idleId) {
			GLib.source_remove(this._idleId);
			this._idleId = 0;
		}
	}

	async runTests() {
		// 1. Wait for extension activation
		const extObj = await waitUntil(() => {
			const e = getExt();
			return e && e.stateObj?.clipboardDialog ? e : null;
		}, 6000, 'WinClip extension did not activate');
		const winclip = extObj.stateObj;
		const tracker = winclip.entryTracker;
		const dialog = winclip.clipboardDialog;
		check(tracker && dialog, 'WinClip services missing');
		log(`WINCLIP-TEST: GNOME Shell ${Config.PACKAGE_VERSION} active with ${Main.layoutManager.monitors.length} monitor(s)`);

		// Wait for startup animation & dismiss Overview first so modals/focus behave normally
		await waitUntil(() => !Main.layoutManager._startingUp, 6000, 'GNOME Shell startup did not complete');
		Main.overview.hide();
		await waitUntil(() => !Main.overview.visible, 4000, 'Overview did not hide');
		await wait(150);

		// 2. Verify GTK4/Libadwaita prefs window + 6 pages
		await runPrefsCheck(extObj.path);

		// 3. Verify startup ConflictDialog for native Super+V, approve override, and test KeybindConflictResolver
		const startupConflictDlg = await waitUntil(
			() => winclip.shortcutsManager?._conflictDialog,
			5000,
			'Startup ConflictDialog did not appear for native Super+V',
		);
		const okBtn = startupConflictDlg.buttonLayout.get_last_child();
		check(okBtn, 'ConflictDialog approve button missing');
		okBtn.emit('clicked', 1);
		await waitUntil(() => !winclip.shortcutsManager?._conflictDialog && Main.modalCount === 0, 4000, 'ConflictDialog did not close cleanly');
		check(winclip.settings.get_strv('shortcut-conflict-approvals').length > 0, 'Approving ConflictDialog did not persist approvals');

		check(acceleratorId('<Mod4>v') === acceleratorId('<Super>v'), 'acceleratorId Mod4/Super normalization failed');
		check(acceleratorId('<Super><Shift>>') === 'shift+super:period', 'acceleratorId shift+> normalization failed');
		check(formatAccelerator('<Super>period') === 'Super+.', 'formatAccelerator failed');

		const shellKeys = new Gio.Settings({ schema_id: 'org.gnome.shell.keybindings' });
		const trayAfterApprove = shellKeys.get_strv('toggle-message-tray');
		check(!trayAfterApprove.includes('<Super>v') && trayAfterApprove.includes('<Super>m'), `Expected Super+V removed and Super+M kept, got ${JSON.stringify(trayAfterApprove)}`);

		const origTray = shellKeys.get_strv('toggle-message-tray');
		try {
			// Test KeybindConflictResolver detection, temporary override, and restore on a test accelerator
			shellKeys.set_strv('toggle-message-tray', ['<Super>F12', ...origTray]);
			const conflictMgr = new KeybindConflictResolver();
			const detected = conflictMgr.findConflicts(['<Super>F12']);
			const trayConflict = detected.find((c) => c.id === 'org.gnome.shell.keybindings||toggle-message-tray|super:f12');
			check(
				trayConflict != null,
				`Expected Super+F12 conflict with toggle-message-tray, got ${JSON.stringify(detected)}`,
			);
			// Apply override, verify removed while preserving other bindings, then destroy() restores original
			conflictMgr.sync(['<Super>F12'], new Set([trayConflict.id]));
			const afterSync = shellKeys.get_strv('toggle-message-tray');
			check(!afterSync.includes('<Super>F12') && afterSync.includes('<Super>m'), `Unexpected bindings after sync: ${JSON.stringify(afterSync)}`);
			conflictMgr.destroy();
			check(shellKeys.get_strv('toggle-message-tray').includes('<Super>F12'), 'Conflict destroy did not restore original binding');
		} finally {
			shellKeys.set_strv('toggle-message-tray', origTray);
		}
		log('WINCLIP-TEST: PASS startup conflict approval, detection & reversible restore');

		// 4. Launch real GTK4/Wayland target app for clipboard & auto-paste tests
		await wait(150);
		const targetProc = new Gio.SubprocessLauncher({
			flags: Gio.SubprocessFlags.NONE,
		}).spawnv(['python3', `${root}/clipboard-target.py`, root]);

		try {
			const targetWin = await waitUntil(
				() => global.display.list_all_windows().find((w) => w.get_title()?.includes('WinClip integration target')),
				6000,
				'GTK4 target window never appeared',
			);
			Main.activateWindow(targetWin);
			await waitUntil(() => global.display.focus_window === targetWin, 5000, 'GTK4 window did not gain focus');
			await wait(150);

			// 5. Capture different types + deduplication
			await targetCommand('copy', { text: 'Hello WinClip World' });
			await waitUntil(() => getEntries(tracker).some((e) => e.content === 'Hello WinClip World'), 4000, 'Text capture failed');

			await targetCommand('copy', { text: 'function sum(a, b) {\n  return a + b;\n}' });
			await waitUntil(() => getEntries(tracker).some((e) => e.content.includes('function sum')), 4000, 'Code capture failed');

			await targetCommand('copy', { text: 'https://example.com/winclip-test' });
			await waitUntil(() => getEntries(tracker).some((e) => e.content === 'https://example.com/winclip-test'), 4000, 'Link capture failed');

			await targetCommand('copy', { text: '#0078d4' });
			await waitUntil(() => getEntries(tracker).some((e) => e.content === '#0078d4'), 4000, 'Color capture failed');

			await targetCommand('image');
			await waitUntil(() => getEntries(tracker).some((e) => e.type === 'Image'), 4000, 'Image capture failed');

			const sampleFile = `${root}/sample-clip.txt`;
			await targetCommand('file', { path: sampleFile });
			await waitUntil(() => getEntries(tracker).some((e) => e.content.includes('sample-clip.txt')), 4000, 'File URI capture failed');

			const countBeforeDedup = getEntries(tracker).length;
			await targetCommand('copy', { text: 'Hello WinClip World' });
			await wait(250);
			check(getEntries(tracker).length === countBeforeDedup, `Deduplication created duplicate (${getEntries(tracker).length} vs ${countBeforeDedup})`);

			// 6. Incognito mode skips capture
			winclip.settings.set_boolean('incognito', true);
			await targetCommand('copy', { text: 'Secret Incognito Text' });
			await wait(250);
			check(!getEntries(tracker).some((e) => e.content === 'Secret Incognito Text'), 'Incognito mode recorded secret text');
			winclip.settings.set_boolean('incognito', false);
			log('WINCLIP-TEST: PASS capture (text, code, link, color, image, file), dedup, incognito');

			// 7. Pinning + ClearHistory via D-Bus keeps pinned items
			const helloEntry = getEntries(tracker).find((e) => e.content === 'Hello WinClip World');
			check(helloEntry, 'Missing Hello WinClip World entry');
			helloEntry.pinned = true;
			await wait(150);

			await dbusCall('ClearHistory', new GLib.Variant('(b)', [false]));
			await wait(200);
			check(getEntries(tracker).some((e) => e.content === 'Hello WinClip World'), 'ClearHistory(false) deleted pinned item');
			check(!getEntries(tracker).some((e) => e.content === '#0078d4'), 'ClearHistory(false) kept unpinned color item');

			// 8. Guarded auto-paste & focus restoration into GTK4 target window
			await targetCommand('copy', { text: 'AutoPaste Verified Text' });
			await waitUntil(() => getEntries(tracker).some((e) => e.content === 'AutoPaste Verified Text'), 4000, 'Copy for autopaste failed');

			await targetCommand('reset');
			Main.activateWindow(targetWin);
			await waitUntil(() => global.display.focus_window === targetWin, 3000, 'Target window did not regain focus');

			await dbusCall('Show');
			await waitUntil(() => dialog.opened, 3000, 'Dialog did not open via D-Bus Show');

			// Verify popup fits completely within monitor workarea
			const monitorIdx = Main.layoutManager.monitors.findIndex((m) => {
				const [px, py] = dialog._dialog.get_transformed_position();
				return px >= m.x && py >= m.y && px + dialog._dialog.width <= m.x + m.width && py + dialog._dialog.height <= m.y + m.height;
			});
			check(monitorIdx >= 0, 'Popup exceeded monitor boundaries');

			// Select top item and trigger Return key (paste!)
			const pasteEntry = getEntries(tracker).find((e) => e.content === 'AutoPaste Verified Text');
			check(pasteEntry, 'AutoPaste entry missing');
			dialog.emit('paste', pasteEntry);
			dialog.close();

			await waitUntil(
				() => readJson(`${root}/target.json`).text === 'AutoPaste Verified Text',
				5000,
				`Auto-paste into GTK4 target failed; got "${readJson(`${root}/target.json`).text}"`,
			);
			check(global.display.focus_window === targetWin, 'Focus was not restored to GTK4 target window');
			log('WINCLIP-TEST: PASS pinning, clear-unpinned, monitor bounds, guarded auto-paste & focus restore');

			// 9. Picker views (Emoji ES/EN search, Kaomoji, Symbols)
			dialog.openTab(DialogTab.Emoji);
			await waitUntil(() => dialog.opened, 2000, 'Emoji tab did not open');
			await wait(120);
			dialog._header.searchEntry.text = 'corazon';
			await wait(180);
			const emojiView = dialog._pickerViews.get(DialogTab.Emoji);
			let pickedEmoji = null;
			const pickSigId = emojiView.connect('item-picked', (_v, t) => {
				pickedEmoji = t;
			});
			check(emojiView && emojiView.activateFirst(), 'Spanish emoji search "corazon" yielded no pickable emoji');
			emojiView.disconnect(pickSigId);
			check(pickedEmoji !== null, `activateFirst returned true (buttons=${emojiView._grid.buttons.length}, label=${emojiView._grid.buttons[0]?.label}) but item-picked signal never emitted`);
			await waitUntil(() => !dialog.opened, 2000, 'Dialog did not close after picking emoji');
			await waitUntil(
				() => readJson(`${root}/target.json`).text.length > 'AutoPaste Verified Text'.length,
				4000,
				'Emoji transient auto-paste did not insert into GTK4 target',
			);

			dialog.openTab(DialogTab.Kaomoji);
			await wait(120);
			const kaomojiView = dialog._pickerViews.get(DialogTab.Kaomoji);
			check(kaomojiView != null, 'Kaomoji view not initialized');
			const kaomojiCatBox = kaomojiView.get_first_child()?.get_child?.();
			const firstCatBtn = kaomojiCatBox?.get_first_child?.();
			check(
				firstCatBtn && firstCatBtn.child && firstCatBtn.child.get_width() > 10,
				`Kaomoji category label collapsed (btnW=${firstCatBtn?.get_width?.()}, labelW=${firstCatBtn?.child?.get_width?.()})`,
			);
			const dialogWidth = dialog._dialog.get_width();
			const searchWidth = dialog._header.searchEntry.get_width();
			check(
				searchWidth >= dialogWidth - 36,
				`Search entry did not expand edge-to-edge (searchWidth=${searchWidth}, dialogWidth=${dialogWidth})`,
			);

			dialog.openTab(DialogTab.Symbols);
			await wait(120);
			const symbolView = dialog._pickerViews.get(DialogTab.Symbols);
			check(symbolView != null, 'Symbol view not initialized');
			check(
				emojiView._recentsSection.get_parent() === emojiView._grid._scrollBox &&
					symbolView._recentsSection.get_parent() === symbolView._grid._scrollBox,
				'Recently used sections must live inside the scrollable grid container',
			);
			dialog.close();
			await waitUntil(() => !dialog.opened, 2000, 'Dialog did not close cleanly');
			log('WINCLIP-TEST: PASS Emoji/Kaomoji/Symbols lazy views & ES search transient paste');

			// 9b. Verify default pointer positioning, dedicated non-overlay scrollbars, skin tone dots, visible-tabs & close button click
			check(winclip.settings.get_enum('popup-position-mode') === 1, 'Default popup-position-mode must be Pointer (1)');
			check(dialog._scrollView.overlay_scrollbars === false, 'ClipboardScrollView must disable overlay_scrollbars');
			check(emojiView._grid.overlay_scrollbars === false, 'Picker grid must disable overlay_scrollbars');
			check(
				emojiView._toneButtons.length === 6 &&
					emojiView._toneButtons.every((b, idx) => b.child?.has_style_class_name?.(`tone-${idx}`)),
				'Emoji skin tone swatches must use styled .picker-tone-dot widgets',
			);

			// Test visible-tabs configuration hides disabled tabs and auto-switches away from hidden active tab
			dialog.openTab(DialogTab.Symbols);
			await wait(60);
			winclip.settings.set_strv('visible-tabs', ['clipboard', 'emoji']);
			await wait(60);
			check(dialog._tabBar._buttons.get(DialogTab.Pinned).visible === false, 'Hidden Pinned tab button still visible');
			check(dialog._tabBar._buttons.get(DialogTab.Symbols).visible === false, 'Hidden Symbols tab button still visible');
			check(dialog._tabBar.activeTab === DialogTab.Clipboard, `Expected activeTab fallback to clipboard, got ${dialog._tabBar.activeTab}`);
			winclip.settings.reset('visible-tabs');
			await wait(60);
			check(dialog._tabBar._buttons.get(DialogTab.Symbols).visible === true, 'Resetting visible-tabs did not restore Symbols tab');
			dialog.close();
			await waitUntil(() => !dialog.opened, 2000, 'Dialog did not close after visible-tabs test');

			// Verify openOrFocusPreferences focuses an existing prefs window instead of silently failing
			winclip.openOrFocusPreferences();
			const prefsWin = await waitUntil(
				() =>
					global.display
						.list_all_windows()
						.find((w) => w.get_title() === 'WinClip' && w !== targetWin),
				8000,
				'Preferences window did not open',
			);
			await waitUntil(() => global.display.focus_window === prefsWin, 4000, 'Preferences window did not take initial focus');
			await wait(120);
			Main.activateWindow(targetWin);
			await waitUntil(() => global.display.focus_window === targetWin, 3000, 'Target did not take focus before prefs refocus test');
			await dbusCall('Show');
			await waitUntil(() => dialog.opened, 2000, 'Dialog did not open before prefs refocus test');
			dialog._tabBar.emit('open-settings');
			await waitUntil(() => global.display.focus_window === prefsWin, 4000, 'Clicking Settings did not focus existing Preferences window');
			prefsWin.delete(global.display.get_current_time_roundtrip());
			await wait(120);

			await dbusCall('Show');
			await waitUntil(() => dialog.opened, 2000, 'Dialog did not reopen for close button click test');
			await wait(80);
			const closeBtn = dialog._dragHandle.closeButton;
			const [bx, by] = closeBtn.get_transformed_position();
			const [bw, bh] = closeBtn.get_transformed_size();
			const px = bx + bw / 2;
			const py = by + bh / 2;
			const backend = global.stage.context?.get_backend() ?? Clutter.get_default_backend();
			const pointer = backend.get_default_seat().create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
			try {
				for (let attempt = 0; attempt < 4; attempt++) {
					const [cx, cy] = global.get_pointer();
					if (Math.abs(px - cx) < 2 && Math.abs(py - cy) < 2) break;
					pointer.notify_relative_motion(GLib.get_monotonic_time(), px - cx, py - cy);
					await wait(60);
				}
				pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
				await wait(40);
				pointer.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
				await waitUntil(() => !dialog.opened, 2000, 'Clicking DialogDragHandle closeButton did not close popup');
			} finally {
				pointer.run_dispose();
			}
			log('WINCLIP-TEST: PASS pointer position default, dedicated scrollbars & close button click');

			// 10. Search, Pinned filter & 100% consistent history visibility across tabs/reopen
			await dbusCall('Show');
			await waitUntil(() => dialog.opened, 2000, 'Re-open dialog failed');
			const baselineVisible = dialog._scrollView.visibleItemCount;
			check(baselineVisible >= 2, `Expected >=2 clipboard items on open, got ${baselineVisible}`);
			dialog.openTab(DialogTab.Pinned);
			await wait(100);
			check(dialog._scrollView.visibleItemCount >= 1, 'Pinned tab did not show pinned item');
			// Reproduce stale-filter bug: Pinned -> Emoji -> close -> copy new text -> open -> Clipboard
			dialog.openTab(DialogTab.Emoji);
			await wait(80);
			dialog.close(false);
			await waitUntil(() => !dialog.opened && Main.modalCount === 0, 2000, 'Close from Emoji tab failed');
			Main.activateWindow(targetWin);
			await waitUntil(() => global.display.focus_window === targetWin, 3000, 'Target did not focus before copy');
			await wait(120);
			await targetCommand('copy', { text: 'Copied After Emoji' });
			await waitUntil(
				() => getEntries(tracker).some((e) => e.content === 'Copied After Emoji'),
				3000,
				'Copy after Emoji tab not captured',
			);
			await dbusCall('Show');
			await waitUntil(() => dialog.opened, 2000, 'Re-open dialog on Emoji failed');
			dialog.openTab(DialogTab.Clipboard);
			await wait(100);
			check(
				dialog._scrollView.visibleItemCount >= baselineVisible + 1,
				`Clipboard tab had stale filter after Pinned->Emoji->Clipboard (visible=${dialog._scrollView.visibleItemCount}, expected>=${baselineVisible + 1})`,
			);
			// Reproduce stale search bug: search 0-matches -> switch to Emoji -> close -> reopen via dialogShortcut
			dialog._header.searchEntry.text = 'no-match-consistency-xyz';
			await wait(80);
			check(dialog._scrollView.visibleItemCount === 0, 'Non-matching query should hide items');
			dialog.openTab(DialogTab.Emoji);
			await wait(60);
			dialog.close(false);
			await waitUntil(() => !dialog.opened && Main.modalCount === 0, 2000, 'Close after search->Emoji failed');
			dialog.dialogShortcut();
			await waitUntil(() => dialog.opened, 2000, 'dialogShortcut reopen failed');
			await wait(80);
			check(dialog._tabBar.activeTab === DialogTab.Clipboard, `dialogShortcut reopened on wrong tab: ${dialog._tabBar.activeTab}`);
			check(dialog._header.searchEntry.text === '', `Search entry not cleared on reopen: "${dialog._header.searchEntry.text}"`);
			check(
				dialog._scrollView.visibleItemCount >= baselineVisible + 1,
				`Clipboard items missing after reopen from Emoji tab (visible=${dialog._scrollView.visibleItemCount})`,
			);
			// Indicator openDefaultTab from Pinned tab returns to Clipboard with full list
			dialog.openTab(DialogTab.Pinned);
			await wait(60);
			dialog.close(false);
			await waitUntil(() => !dialog.opened && Main.modalCount === 0, 2000, 'Close from Pinned failed');
			dialog.openDefaultTab();
			await waitUntil(() => dialog.opened, 2000, 'openDefaultTab failed');
			await wait(80);
			check(dialog._tabBar.activeTab === DialogTab.Clipboard, `openDefaultTab opened wrong tab: ${dialog._tabBar.activeTab}`);
			check(
				dialog._scrollView.visibleItemCount >= baselineVisible + 1,
				`openDefaultTab did not show all items (visible=${dialog._scrollView.visibleItemCount})`,
			);
			dialog._header.searchEntry.text = 'AutoPaste';
			await wait(100);
			check(dialog._scrollView.visibleItemCount >= 1, 'Search query did not match AutoPaste entry');
			dialog._header.searchEntry.text = '';
			dialog.close();
			await waitUntil(() => !dialog.opened, 2000, 'Close after search failed');

			// 11. Orphan cleanup + Persistence across Disable/Enable + 5x Enable/Disable lifecycle check
			const imagesDir = `${GLib.get_user_data_dir()}/${UUID}/images`;
			GLib.mkdir_with_parents(imagesDir, 0o700);
			const orphanPath = `${imagesDir}/orphan-check.png`;
			GLib.file_set_contents(orphanPath, 'orphan');
			const removedOrphans = tracker.cleanOrphanFiles();
			check(removedOrphans >= 1 && !GLib.file_test(orphanPath, GLib.FileTest.EXISTS), 'cleanOrphanFiles did not delete orphan');

			for (let cycle = 0; cycle < 5; cycle++) {
				Main.extensionManager.disableExtension(UUID);
				await wait(80);
				check(Main.modalCount === 0, `modalCount non-zero after disable cycle ${cycle}: ${Main.modalCount}`);
				Main.extensionManager.enableExtension(UUID);
				await waitUntil(() => getEntries(getExt()?.stateObj?.entryTracker).length >= 1, 5000, `Persistence/re-enable failed at cycle ${cycle}`);
			}
			const persisted = getEntries(getExt().stateObj.entryTracker).some((e) => e.content === 'Hello WinClip World');
			check(persisted, 'Pinned item did not persist across 5x disable/enable');
			log('WINCLIP-TEST: PASS orphan cleanup, search, persistence & 5x enable/disable lifecycle');
		} finally {
			try {
				await targetCommand('quit');
			} catch {
				targetProc.force_exit();
			}
		}

		GLib.file_set_contents(`${root}/PASS`, 'OK\n');
		log('WINCLIP-TEST: ALL HEADLESS INTEGRATION TESTS PASSED');
		quitShell();
	}
}
