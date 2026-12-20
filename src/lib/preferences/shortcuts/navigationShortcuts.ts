import Adw from 'gi://Adw';

import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import { registerClass } from '../../common/gjs.js';
import { ShortcutRow } from './shortcutRow.js';

@registerClass()
export class NavigationShortcuts extends Adw.PreferencesGroup {
	constructor() {
		super({
			title: _('Navigation'),
		});

		this.add(new ShortcutRow(_('Close Dialog'), 'Escape'));
		this.add(new ShortcutRow(_('Next Tab'), '<Ctrl>Tab'));
		this.add(new ShortcutRow(_('Previous Tab'), '<Ctrl><Shift>Tab'));
		this.add(new ShortcutRow(_('Navigate Items'), 'Up Down Left Right'));
		this.add(new ShortcutRow(_('Navigate Controls'), 'Tab <Shift>Tab'));
		this.add(new ShortcutRow(_('Jump to Item'), '<Ctrl>0...9'));
		this.add(new ShortcutRow(_('Jump to Start'), 'Home'));
		this.add(new ShortcutRow(_('Jump to End'), 'End'));
		this.add(new ShortcutRow(_('Jump to Search'), '<Ctrl>F'));
	}
}
