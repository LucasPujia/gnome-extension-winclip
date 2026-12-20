import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import Preferences from '../../../prefs.js';
import {
	formatEmojiLanguageName,
	getDetectedSystemEmojiLanguage,
	getEffectiveEmojiLanguages,
	listAvailableEmojiLanguages,
	orderSelectedEmojiLanguages,
} from '../../common/emojiLanguages.js';
import { registerClass } from '../../common/gjs.js';
import { Icon } from '../../common/icons.js';
import { CopyousSettings } from '../../common/settings.js';
import { normalizeSearch } from '../../ui/pickers/pickerSearch.js';

const PRIORITY_LANGUAGES = ['en', 'es', 'pt', 'fr', 'de', 'it', 'nl', 'pl', 'ru', 'ja', 'ko', 'zh', 'ar', 'hi'];

@registerClass()
class EmojiLanguagesPage extends Adw.NavigationPage {
	constructor(settings: CopyousSettings, window: Adw.PreferencesWindow) {
		super({
			title: _('Emoji Search Languages'),
		});

		const toolbarView = new Adw.ToolbarView();
		const headerBar = new Adw.HeaderBar();
		const resetButton = new Gtk.Button({
			icon_name: Icon.Undo,
			tooltip_text: _('Reset to System + English'),
		});
		headerBar.pack_end(resetButton);
		toolbarView.add_top_bar(headerBar);
		this.set_child(toolbarView);

		const page = new Adw.PreferencesPage();
		toolbarView.content = page;

		const searchGroup = new Adw.PreferencesGroup();
		const searchEntry = new Gtk.SearchEntry({
			placeholder_text: _('Filter languages...'),
			hexpand: true,
		});
		searchGroup.add(searchEntry);
		page.add(searchGroup);

		const languagesGroup = new Adw.PreferencesGroup({
			title: _('Search Languages'),
			description: _(
				'Select the languages used to search emojis. The first active language is used for emoji names.',
			),
		});
		page.add(languagesGroup);

		const available = listAvailableEmojiLanguages();
		const systemLang = getDetectedSystemEmojiLanguage();
		const entries = available.map((code) => ({
			code,
			name: formatEmojiLanguageName(code),
			searchKey: normalizeSearch(`${formatEmojiLanguageName(code)} ${code}`),
		}));

		// Order once: system language, common languages, then remaining alphabetically
		entries.sort((a, b) => {
			if (a.code === systemLang && b.code !== systemLang) return -1;
			if (b.code === systemLang && a.code !== systemLang) return 1;
			const pa = PRIORITY_LANGUAGES.indexOf(a.code);
			const pb = PRIORITY_LANGUAGES.indexOf(b.code);
			if (pa !== -1 && pb !== -1) return pa - pb;
			if (pa !== -1) return -1;
			if (pb !== -1) return 1;
			return a.name.localeCompare(b.name);
		});

		let updating = false;
		const rows = new Map<string, Adw.SwitchRow>();

		const syncRows = () => {
			updating = true;
			const configured = settings.get_strv('emoji-search-languages');
			const active = getEffectiveEmojiLanguages(configured);
			resetButton.sensitive = configured.length > 0;
			for (const [code, row] of rows) {
				const isActive = active.includes(code);
				row.active = isActive;
				row.sensitive = !(isActive && active.length <= 1);
			}
			updating = false;
		};

		const onToggle = (code: string, active: boolean) => {
			if (updating) return;
			const current = new Set(getEffectiveEmojiLanguages(settings.get_strv('emoji-search-languages')));
			if (active) {
				current.add(code);
			} else if (current.size > 1) {
				current.delete(code);
			} else {
				syncRows();
				return;
			}
			settings.set_strv('emoji-search-languages', orderSelectedEmojiLanguages([...current], systemLang));
		};

		for (const { code, name } of entries) {
			const row = new Adw.SwitchRow({
				title: name,
				subtitle: code === systemLang ? `${code} · ${_('System')}` : code,
			});
			row.connect('notify::active', () => onToggle(code, row.active));
			rows.set(code, row);
			languagesGroup.add(row);
		}

		searchEntry.connect('search-changed', () => {
			const query = normalizeSearch(searchEntry.text);
			for (const { code, searchKey } of entries) {
				const row = rows.get(code);
				if (row) row.visible = !query || searchKey.includes(query);
			}
		});

		resetButton.connect('clicked', () => settings.reset('emoji-search-languages'));

		syncRows();
		const sigId = settings.connect('changed::emoji-search-languages', syncRows);
		window.connect('close-request', () => {
			settings.disconnect(sigId);
			return false;
		});
	}
}

@registerClass()
export class BehaviorSettings extends Adw.PreferencesGroup {
	constructor(prefs: Preferences, window: Adw.PreferencesWindow) {
		super({
			title: _('Behavior'),
		});

		const captureEnabled = new Adw.SwitchRow({
			title: _('Enable Clipboard Capture'),
			subtitle: _('Automatically record newly copied items to clipboard history'),
		});
		this.add(captureEnabled);

		const pasteOnCopy = new Adw.SwitchRow({
			title: _('Paste on Copy'),
			subtitle: _('Automatically paste clipboard items when selected from clipboard history'),
		});
		this.add(pasteOnCopy);

		const rememberSearch = new Adw.SwitchRow({
			title: _('Remember Search Query'),
			subtitle: _('Remember the search query when closing and reopening the clipboard dialog'),
		});
		this.add(rememberSearch);

		const excludePinned = new Adw.SwitchRow({
			title: _('Exclude Pinned Items from Main View'),
			subtitle: _('Pinned items appear only when searching for pinned items'),
		});
		this.add(excludePinned);

		const protectPinned = new Adw.SwitchRow({
			title: _('Protect Pinned Items'),
			subtitle: _('Prevents pinned clipboard items from being deleted'),
		});
		this.add(protectPinned);

		const syncPrimary = new Adw.SwitchRow({
			title: _('Sync Primary Clipboard'),
			subtitle: _('Also copy clipboard items to the primary clipboard'),
		});
		this.add(syncPrimary);

		const updateDateOnCopy = new Adw.SwitchRow({
			title: _('Update Date on Copy'),
			subtitle: _('Update the copied date of clipboard items when selected from clipboard history'),
		});
		this.add(updateDateOnCopy);

		const settings: CopyousSettings = prefs.getSettings();

		const emojiLanguagesPage = new EmojiLanguagesPage(settings, window);
		const emojiLanguagesRow = new Adw.ActionRow({
			title: _('Emoji Search Languages'),
			activatable: true,
		});
		emojiLanguagesRow.add_suffix(new Gtk.Image({ icon_name: Icon.Next }));
		this.add(emojiLanguagesRow);
		emojiLanguagesRow.connect('activated', () => window.push_subpage(emojiLanguagesPage));

		const updateLanguagesSubtitle = () => {
			const configured = settings.get_strv('emoji-search-languages');
			const active = getEffectiveEmojiLanguages(configured);
			const names = active.map(formatEmojiLanguageName).join(', ');
			emojiLanguagesRow.subtitle = configured.length === 0 ? `${names} (${_('Default')})` : names;
		};
		updateLanguagesSubtitle();
		const langSigId = settings.connect('changed::emoji-search-languages', updateLanguagesSubtitle);
		window.connect('close-request', () => {
			settings.disconnect(langSigId);
			return false;
		});

		// Bind properties
		settings.bind('capture-enabled', captureEnabled, 'active', Gio.SettingsBindFlags.DEFAULT);
		settings.bind('paste-on-copy', pasteOnCopy, 'active', Gio.SettingsBindFlags.DEFAULT);
		settings.bind('remember-search', rememberSearch, 'active', Gio.SettingsBindFlags.DEFAULT);
		settings.bind('exclude-pinned', excludePinned, 'active', Gio.SettingsBindFlags.DEFAULT);
		settings.bind('protect-pinned', protectPinned, 'active', Gio.SettingsBindFlags.DEFAULT);
		settings.bind('sync-primary', syncPrimary, 'active', Gio.SettingsBindFlags.DEFAULT);
		settings.bind('update-date-on-copy', updateDateOnCopy, 'active', Gio.SettingsBindFlags.DEFAULT);
	}
}
