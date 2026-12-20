import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { registerClass } from '../../common/gjs.js';
import { ShortcutRow } from './shortcutRow.js';

@registerClass()
class ScrollShortcutRow extends Adw.ActionRow {
	constructor(title: string) {
		super({ title });

		const scrollLabel = new Gtk.Box({ css_name: 'shortcut-label', valign: Gtk.Align.CENTER });
		this.add_suffix(scrollLabel);
		const scrollKeycap = new Gtk.Label({ css_classes: ['keycap'], label: _('Scroll') });
		scrollLabel.append(scrollKeycap);
	}
}

@registerClass()
export class SearchShortcuts extends Adw.PreferencesGroup {
	constructor() {
		super({ title: _('Search') });

		this.add(new ShortcutRow(_('Clear Item Type Filter'), 'Back'));
		this.add(new ShortcutRow(_('Activate First Item'), 'Return'));
		this.add(new ScrollShortcutRow(_('Cycle Item Type')));
	}
}
