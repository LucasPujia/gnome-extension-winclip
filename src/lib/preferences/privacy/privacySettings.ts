import Adw from 'gi://Adw';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import Preferences from '../../../prefs.js';
import { getCachePath } from '../../common/constants.js';
import { registerClass } from '../../common/gjs.js';
import { CopyousSettings } from '../../common/settings.js';

function callClearHistory(all: boolean): Promise<boolean> {
	return new Promise((resolve) => {
		try {
			Gio.DBus.session.call(
				'org.gnome.Shell.Extensions.WinClip',
				'/org/gnome/Shell/Extensions/WinClip',
				'org.gnome.Shell.Extensions.WinClip',
				'ClearHistory',
				new GLib.Variant('(b)', [all]),
				null,
				Gio.DBusCallFlags.NO_AUTO_START,
				2000,
				null,
				(conn, res) => {
					try {
						conn?.call_finish(res);
						resolve(true);
					} catch {
						resolve(false);
					}
				},
			);
		} catch {
			resolve(false);
		}
	});
}

function cleanPreviewCacheDir(cacheDir: Gio.File): number {
	const previewsDir = cacheDir.get_child('previews');
	if (!previewsDir.query_exists(null)) return 0;

	let removed = 0;
	let enumerator: Gio.FileEnumerator | null = null;
	try {
		enumerator = previewsDir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
		let info: Gio.FileInfo | null;
		while ((info = enumerator.next_file(null)) !== null) {
			try {
				const child = previewsDir.get_child(info.get_name());
				if (child.delete(null)) removed++;
			} catch {
				// Skip individual locked/missing entries
			}
		}
	} catch {
		return removed;
	} finally {
		try {
			enumerator?.close(null);
		} catch {
			// Ignore close error
		}
	}
	return removed;
}

@registerClass()
export class PrivacySettings extends Adw.PreferencesGroup {
	constructor(prefs: Preferences) {
		super({
			title: GLib.markup_escape_text(_('Privacy & Security'), -1),
		});

		const incognito = new Adw.SwitchRow({
			title: _('Incognito Mode'),
			subtitle: _('Temporarily pause recording new clipboard entries'),
		});
		this.add(incognito);

		const sensitiveNote = new Adw.ActionRow({
			title: _('Sensitive Content Detection'),
			subtitle: _(
				'Wayland does not guarantee a universal secret-MIME flag across all apps. WinClip excludes known password managers by WM_CLASS, pauses capture while locked, and stores data with private (0700/0600) permissions.',
			),
			activatable: false,
		});
		this.add(sensitiveNote);

		const settings: CopyousSettings = prefs.getSettings();
		settings.bind('incognito', incognito, 'active', Gio.SettingsBindFlags.DEFAULT);
	}
}

@registerClass()
export class StorageManagementGroup extends Adw.PreferencesGroup {
	constructor(prefs: Preferences, window: Adw.PreferencesWindow) {
		super({
			title: GLib.markup_escape_text(_('Storage & Cleanup'), -1),
		});

		const clearUnpinnedRow = new Adw.ActionRow({
			title: _('Clear Unpinned History'),
			subtitle: _('Remove regular clipboard items while keeping pinned and tagged entries'),
		});
		const clearUnpinnedButton = new Gtk.Button({
			label: _('Clear'),
			valign: Gtk.Align.CENTER,
		});
		clearUnpinnedRow.add_suffix(clearUnpinnedButton);
		this.add(clearUnpinnedRow);

		clearUnpinnedButton.connect('clicked', async () => {
			const ok = await callClearHistory(false);
			window.add_toast(
				new Adw.Toast({
					title: ok
						? _('Cleared unpinned clipboard items')
						: _('Enable the WinClip extension to clear active history'),
				}),
			);
		});

		const clearAllRow = new Adw.ActionRow({
			title: _('Clear All History'),
			subtitle: _('Delete every clipboard entry including pinned and tagged items'),
		});
		const clearAllButton = new Gtk.Button({
			label: _('Clear All'),
			valign: Gtk.Align.CENTER,
			css_classes: ['destructive-action'],
		});
		clearAllRow.add_suffix(clearAllButton);
		this.add(clearAllRow);

		clearAllButton.connect('clicked', () => {
			const dialog = new Adw.AlertDialog({
				heading: _('Clear All Clipboard History?'),
				body: _('This permanently deletes all saved items, including pinned and tagged items.'),
				default_response: 'cancel',
				close_response: 'cancel',
			});
			dialog.add_response('cancel', _('Cancel'));
			dialog.add_response('clear', _('Clear All'));
			dialog.set_response_appearance('clear', Adw.ResponseAppearance.DESTRUCTIVE);
			dialog.choose(window, null, async (_dlg, res) => {
				try {
					const response = dialog.choose_finish(res);
					if (response !== 'clear') return;
					const ok = await callClearHistory(true);
					window.add_toast(
						new Adw.Toast({
							title: ok
								? _('Cleared all clipboard history')
								: _('Enable the WinClip extension to clear active history'),
						}),
					);
				} catch {
					// Dialog dismissed
				}
			});
		});

		const cleanCacheRow = new Adw.ActionRow({
			title: _('Clean Cached Previews'),
			subtitle: _('Remove temporary cached thumbnails and preview files from disk'),
		});
		const cleanCacheButton = new Gtk.Button({
			label: _('Clean'),
			valign: Gtk.Align.CENTER,
		});
		cleanCacheRow.add_suffix(cleanCacheButton);
		this.add(cleanCacheRow);

		const cacheDir = getCachePath(prefs);
		cleanCacheButton.connect('clicked', () => {
			const removed = cleanPreviewCacheDir(cacheDir);
			window.add_toast(
				new Adw.Toast({
					title:
						removed > 0
							? _('Removed %d cached preview files').format(removed)
							: _('No cached previews to clean'),
				}),
			);
		});
	}
}
