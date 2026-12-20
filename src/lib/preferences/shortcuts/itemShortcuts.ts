import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import Preferences from '../../../prefs.js';
import { registerClass } from '../../common/gjs.js';
import { CopyousSettings, bind_enum } from '../../common/settings.js';
import { makeResettable } from '../utils.js';
import { ShortcutRow } from './shortcutRow.js';

@registerClass()
class KeycapRow extends Adw.ActionRow {
	constructor(title: string, subtitle: string, keycaps: string[]) {
		super({ title, subtitle });

		const box = new Gtk.Box({ css_name: 'shortcut-label', valign: Gtk.Align.CENTER, spacing: 4 });
		keycaps.forEach((cap, index) => {
			if (index > 0) box.append(new Gtk.Label({ label: '+' }));
			box.append(new Gtk.Label({ css_classes: ['keycap'], label: cap }));
		});
		this.add_suffix(box);
	}
}

@registerClass()
export class ItemShortcuts extends Adw.PreferencesGroup {
	constructor(prefs: Preferences) {
		super({
			title: _('Item'),
		});

		const pinItem = new ShortcutRow(_('Pin Item'), '', true);
		this.add(pinItem);

		const deleteItem = new ShortcutRow(_('Delete Item'), 'Delete', true);
		deleteItem.subtitle = _('Holding shift force deletes');
		this.add(deleteItem);

		const middleClickAction = new Adw.ComboRow({
			title: _('Middle Click Action'),
			model: Gtk.StringList.new([_('None'), _('Pin Item'), _('Delete Item')]),
		});
		this.add(middleClickAction);

		// Bind properties
		const settings: CopyousSettings = prefs.getSettings();
		settings.bind('pin-item-shortcut', pinItem, 'shortcuts', Gio.SettingsBindFlags.DEFAULT);
		settings.bind('delete-item-shortcut', deleteItem, 'shortcuts', Gio.SettingsBindFlags.DEFAULT);
		bind_enum(settings, 'middle-click-action', middleClickAction, 'selected');

		makeResettable(pinItem, settings, 'pin-item-shortcut');
		makeResettable(deleteItem, settings, 'delete-item-shortcut');
		makeResettable(middleClickAction, settings, 'middle-click-action');
	}
}

@registerClass()
export class ItemActivationShortcuts extends Adw.PreferencesGroup {
	private readonly _settings: CopyousSettings;

	private readonly _swapCopyPasteRow: Adw.SwitchRow;
	private readonly _pasteRow: ShortcutRow;
	private readonly _copyRow: ShortcutRow;
	private readonly _shiftClickRow: KeycapRow;

	constructor(prefs: Preferences) {
		super();

		this._swapCopyPasteRow = new Adw.SwitchRow({
			title: _('Swap Copy Shortcut'),
			subtitle: _('Swap copy and paste shortcuts'),
		});
		this.add(this._swapCopyPasteRow);
		this._swapCopyPasteRow.connect('notify::active', this.updateShortcuts.bind(this));

		this._pasteRow = new ShortcutRow(_('Paste Item'), 'Return space');
		this.add(this._pasteRow);
		this._copyRow = new ShortcutRow(_('Copy Item'), '<Shift>Return space');
		this.add(this._copyRow);
		this._shiftClickRow = new KeycapRow(_('Copy Item'), _('Alternative click action'), [_('Shift'), _('Click')]);
		this.add(this._shiftClickRow);

		this._settings = prefs.getSettings();
		this._settings.bind('swap-copy-shortcut', this._swapCopyPasteRow, 'active', null);
		this._settings.connect('changed::paste-on-copy', this.updateShortcuts.bind(this));

		this.updateShortcuts();
	}

	private updateShortcuts() {
		const pasteOnCopy = this._settings.get_boolean('paste-on-copy');
		this._swapCopyPasteRow.sensitive = pasteOnCopy;
		if (!pasteOnCopy) {
			this._pasteRow.shortcuts = [];
			this._copyRow.shortcuts = ['Return space'];
			this._shiftClickRow.title = _('Copy Item');
			this._shiftClickRow.sensitive = false;
		} else if (this._swapCopyPasteRow.active) {
			this._pasteRow.shortcuts = ['<Shift>Return space'];
			this._copyRow.shortcuts = ['Return space'];
			this._shiftClickRow.title = _('Paste Item');
			this._shiftClickRow.sensitive = true;
		} else {
			this._pasteRow.shortcuts = ['Return space'];
			this._copyRow.shortcuts = ['<Shift>Return space'];
			this._shiftClickRow.title = _('Copy Item');
			this._shiftClickRow.sensitive = true;
		}
	}
}
