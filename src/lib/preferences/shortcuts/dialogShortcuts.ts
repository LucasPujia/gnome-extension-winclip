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
export class DialogShortcuts extends Adw.PreferencesGroup {
	constructor(prefs: Preferences) {
		super({
			title: _('Dialog'),
		});

		const openDialog = new ShortcutRow(_('Open Clipboard Dialog'), '', true);
		this.add(openDialog);

		const openEmojiPicker = new ShortcutRow(_('Open Emoji Picker'), '', true);
		this.add(openEmojiPicker);

		const toggleIncognito = new ShortcutRow(_('Toggle Incognito Mode'), '', true);
		this.add(toggleIncognito);

		const openDialogBehaviour = new Adw.ComboRow({
			title: _('Open Clipboard Dialog Behavior'),
			model: Gtk.StringList.new([_('Toggle Dialog'), _('Open / Select Next Item')]),
		});
		this.add(openDialogBehaviour);

		const resetConflictsRow = new Adw.ActionRow({
			title: _('Approved Shortcut Conflict Overrides'),
			subtitle: _('Reset previously approved temporary overrides of conflicting system shortcuts'),
		});
		const resetConflictsButton = new Gtk.Button({
			label: _('Reset'),
			valign: Gtk.Align.CENTER,
			css_classes: ['destructive-action'],
		});
		resetConflictsRow.add_suffix(resetConflictsButton);
		this.add(resetConflictsRow);

		// Bind properties
		const settings: CopyousSettings = prefs.getSettings();
		settings.bind('open-clipboard-dialog-shortcut', openDialog, 'shortcuts', Gio.SettingsBindFlags.DEFAULT);
		settings.bind('open-emoji-picker-shortcut', openEmojiPicker, 'shortcuts', Gio.SettingsBindFlags.DEFAULT);
		settings.bind('toggle-incognito-mode-shortcut', toggleIncognito, 'shortcuts', Gio.SettingsBindFlags.DEFAULT);
		bind_enum(settings, 'open-clipboard-dialog-behavior', openDialogBehaviour, 'selected');

		const updateResetButton = () => {
			resetConflictsButton.sensitive = settings.get_strv('shortcut-conflict-approvals').length > 0;
		};
		updateResetButton();
		settings.connect('changed::shortcut-conflict-approvals', updateResetButton);
		resetConflictsButton.connect('clicked', () => settings.set_strv('shortcut-conflict-approvals', []));

		makeResettable(openDialog, settings, 'open-clipboard-dialog-shortcut');
		makeResettable(openEmojiPicker, settings, 'open-emoji-picker-shortcut');
		makeResettable(toggleIncognito, settings, 'toggle-incognito-mode-shortcut');
		makeResettable(openDialogBehaviour, settings, 'open-clipboard-dialog-behavior');
	}
}
