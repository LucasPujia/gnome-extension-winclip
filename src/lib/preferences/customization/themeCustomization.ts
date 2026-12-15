import Adw from 'gi://Adw';
import GObject from 'gi://GObject';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import Preferences from '../../../prefs.js';
import { DefaultColors } from '../../common/constants.js';
import { registerClass } from '../../common/gjs.js';
import { CopyousSettings, Theme, ThemeSettings, bind_enum } from '../../common/settings.js';
import { makeResettable } from '../utils.js';

@registerClass({
	Properties: {
		color: GObject.ParamSpec.string('color', null, null, GObject.ParamFlags.READWRITE, ''),
	},
})
class ColorRow extends Adw.ActionRow {
	private readonly _colorButton: Gtk.ColorDialogButton;

	constructor(props?: Partial<Adw.ActionRow.ConstructorProps>) {
		super(props);

		this._colorButton = new Gtk.ColorDialogButton({
			valign: Gtk.Align.CENTER,
			dialog: new Gtk.ColorDialog(),
		});
		this.add_suffix(this._colorButton);
		this.activatable_widget = this._colorButton;
		this._colorButton.connect('notify::rgba', () => this.notify('color'));
	}

	get color(): string {
		return this._colorButton.rgba.to_string();
	}

	set color(value: string) {
		const color = new Gdk.RGBA();
		if (color.parse(value)) {
			this._colorButton.rgba = color;
		}
	}
}

function bind_color(settings: ThemeSettings, key: keyof typeof DefaultColors, target: ColorRow) {
	function setColor() {
		const colorScheme = Math.min(settings.get_enum('custom-color-scheme'), DefaultColors[key].length - 1);
		const color = settings.get_string(key);
		target.color = color ? color : DefaultColors[key][colorScheme]!;
	}

	function getColor() {
		const colorScheme = Math.min(settings.get_enum('custom-color-scheme'), DefaultColors[key].length - 1);
		const color = target.color;
		settings.set_string(key, color === DefaultColors[key][colorScheme] ? '' : color);
	}

	setColor();
	settings.connect('changed::custom-color-scheme', setColor);
	settings.connect(`changed::${key}`, setColor);
	target.connect('notify::color', getColor);
}

@registerClass()
export class ThemeCustomization extends Adw.PreferencesGroup {
	constructor(prefs: Preferences) {
		super({
			title: _('Theme'),
		});

		const theme = new Adw.ComboRow({
			title: _('Theme'),
			subtitle: _('Set the preferred theme'),
			model: Gtk.StringList.new([_('Default'), _('Yaru'), _('Custom'), _('Automatic'), _('Win11')]),
		});
		this.add(theme);
		theme.connect('notify::selected', () => {
			const custom = theme.selected === Theme.Custom;
			const auto = theme.selected === Theme.Auto;
			colorScheme.sensitive = !auto;
			colorScheme.visible = !custom;
			customColorScheme.visible = custom;
			bgColor.sensitive = custom;
			fgColor.sensitive = custom;
			cardBgColor.sensitive = custom;
			searchBgColor.sensitive = custom;
		});

		const accentColor = new ColorRow({
			title: _('Accent Color'),
			subtitle: _('Custom accent color override (reset for system/theme default)'),
		});
		this.add(accentColor);

		const fontSize = new Adw.SpinRow({
			title: _('Font Size'),
			subtitle: _('Override popup font size in points (0 uses theme default)'),
			adjustment: new Gtk.Adjustment({ lower: 0, upper: 20, step_increment: 1, value: 0 }),
		});
		this.add(fontSize);

		const colorScheme = new Adw.ComboRow({
			title: _('Color Scheme'),
			subtitle: _('Set the color scheme of the theme'),
			model: Gtk.StringList.new([_('System'), _('Dark'), _('Light'), _('High Contrast')]),
		});
		this.add(colorScheme);

		const customColorScheme = new Adw.ComboRow({
			title: _('Color Scheme'),
			subtitle: _('Set the color scheme of the theme'),
			model: Gtk.StringList.new([_('Dark'), _('Light')]),
			visible: false,
		});
		this.add(customColorScheme);

		const bgColor = new ColorRow({
			title: _('Background Color'),
			subtitle: _('Set the background color of the clipboard dialog'),
			sensitive: false,
		});
		this.add(bgColor);

		const fgColor = new ColorRow({
			title: _('Text Color'),
			subtitle: _('Set the text color of the clipboard dialog'),
			sensitive: false,
		});
		this.add(fgColor);

		const cardBgColor = new ColorRow({
			title: _('Item Color'),
			subtitle: _('Set the background color of clipboard items'),
			sensitive: false,
		});
		this.add(cardBgColor);

		const searchBgColor = new ColorRow({
			title: _('Search Color'),
			subtitle: _('Set the background color of the search bar'),
			sensitive: false,
		});
		this.add(searchBgColor);

		// Bind properties
		const rootSettings = prefs.getSettings() as CopyousSettings;
		const settings = rootSettings.get_child('theme');

		let syncingAccent = false;
		const updateAccentRow = () => {
			syncingAccent = true;
			const value = settings.get_string('accent-color');
			accentColor.color = value || '#3584e4';
			syncingAccent = false;
		};
		updateAccentRow();
		settings.connect('changed::accent-color', updateAccentRow);
		accentColor.connect('notify::color', () => {
			if (syncingAccent) return;
			const value = accentColor.color;
			settings.set_string('accent-color', value);
		});
		makeResettable(accentColor, settings, 'accent-color');

		rootSettings.bind('font-size', fontSize, 'value', Gio.SettingsBindFlags.DEFAULT);
		makeResettable(fontSize, rootSettings, 'font-size');

		bind_enum(settings, 'theme', theme, 'selected');
		bind_enum(settings, 'color-scheme', colorScheme, 'selected');
		bind_enum(settings, 'custom-color-scheme', customColorScheme, 'selected');
		bind_color(settings, 'custom-bg-color', bgColor);
		bind_color(settings, 'custom-fg-color', fgColor);
		bind_color(settings, 'custom-card-bg-color', cardBgColor);
		bind_color(settings, 'custom-search-bg-color', searchBgColor);

		makeResettable(bgColor, settings, 'custom-bg-color');
		makeResettable(fgColor, settings, 'custom-fg-color');
		makeResettable(cardBgColor, settings, 'custom-card-bg-color');
		makeResettable(searchBgColor, settings, 'custom-search-bg-color');
	}
}
