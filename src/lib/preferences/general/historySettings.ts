import Adw from 'gi://Adw';
import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import { gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import Preferences from '../../../prefs.js';
import { ItemTypes, getDefaultDatabaseFile } from '../../common/constants.js';
import { registerClass } from '../../common/gjs.js';
import { Icon } from '../../common/icons.js';
import { CopyousSettings, DatabaseBackend, bind_enum } from '../../common/settings.js';
import { makeResettable } from '../utils.js';

Gio._promisify(Gtk.FileDialog.prototype, 'open', 'open_finish');

@registerClass({
	Properties: {
		primary: GObject.ParamSpec.string('primary', null, null, GObject.ParamFlags.READWRITE, ''),
		secondary: GObject.ParamSpec.string('secondary', null, null, GObject.ParamFlags.READWRITE, ''),
	},
})
class DatabaseBackendItem extends GObject.Object {
	declare primary: string;
	declare secondary: string;

	constructor(primary: string, secondary: string = '') {
		super();

		this.primary = primary;
		this.secondary = secondary;
	}
}

@registerClass({
	Properties: {
		'database-location': GObject.ParamSpec.string(
			'database-location',
			null,
			null,
			GObject.ParamFlags.READWRITE,
			'',
		),
	},
})
export class HistorySettings extends Adw.PreferencesGroup {
	private readonly _settings: CopyousSettings;

	private _defaultDatabaseLocation: string;
	private readonly _databaseBackend: Adw.ComboRow;
	private readonly _databaseBackendButton: Gtk.Button;
	private readonly _databaseLocation: Adw.ActionRow;
	private readonly _clipboardHistory: Adw.ComboRow;

	constructor(
		private prefs: Preferences,
		window: Adw.PreferencesWindow,
	) {
		super({
			title: _('History'),
		});

		this._defaultDatabaseLocation = getDefaultDatabaseFile(prefs).get_path()!;

		const model = new Gio.ListStore({ item_type: DatabaseBackendItem.$gtype });
		model.append(new DatabaseBackendItem(_('JSON'), _('(recommended)')));
		model.append(new DatabaseBackendItem(_('Memory')));

		const factory = new Gtk.SignalListItemFactory();
		factory.connect('setup', (_factory, listItem: Gtk.ListItem) => (listItem.child = new Gtk.Label()));
		factory.connect(
			'bind',
			(_factory, listItem: Gtk.ListItem) =>
				((listItem.child as Gtk.Label).label = listItem.get_item<DatabaseBackendItem>().primary),
		);

		const listFactory = new Gtk.SignalListItemFactory();
		listFactory.connect('setup', (_factory, listItem: Gtk.ListItem) => {
			const box = new Gtk.Box({ spacing: 6 });
			box.append(new Gtk.Label());
			box.append(new Gtk.Label({ css_classes: ['dim-label'] }));
			listItem.child = box;
		});
		listFactory.connect('bind', (_factory, listItem: Gtk.ListItem) => {
			const item = listItem.get_item<DatabaseBackendItem>();
			const box = listItem.child as Gtk.Box;
			const primaryLabel = box.get_first_child()! as Gtk.Label;
			const secondaryLabel = primaryLabel.get_next_sibling()! as Gtk.Label;
			primaryLabel.label = item.primary;
			secondaryLabel.label = item.secondary;
		});

		this._databaseBackend = new Adw.ComboRow({
			title: _('Database'),
			subtitle: _('Select which database type to use for storing your clipboard'),
			factory,
			listFactory,
			model,
		});
		this.add(this._databaseBackend);

		const separator = new Gtk.Separator({
			orientation: Gtk.Orientation.VERTICAL,
			margin_top: 9,
			margin_bottom: 9,
			margin_start: 6,
		});
		this._databaseBackend.add_suffix(separator);

		this._databaseBackendButton = new Gtk.Button({
			icon_name: Icon.Undo,
			valign: Gtk.Align.CENTER,
			css_classes: ['flat'],
		});
		this._databaseBackend.add_suffix(this._databaseBackendButton);
		this._databaseBackendButton.connect('clicked', this.databaseBackendButtonClicked.bind(this));

		this._databaseLocation = new Adw.ActionRow({
			title: _('Database Location'),
			activatable: true,
			sensitive: false,
		});
		this._databaseLocation.connect('activated', () => this.openDatabaseLocation(window));
		this.add(this._databaseLocation);

		this._clipboardHistory = new Adw.ComboRow({
			title: _('Clipboard History'),
			subtitle: _(
				'Choose what to do with your clipboard history when you restart, log out, or shut down your system',
			),
			model: Gtk.StringList.new([_('Clear'), _('Keep Pinned'), _('Keep All')]),
			sensitive: false,
		});
		this.add(this._clipboardHistory);

		const historyLength = new Adw.SpinRow({
			title: _('History Length'),
			subtitle: _('Select how many items to keep in the clipboard history'),
			adjustment: new Gtk.Adjustment({ lower: 10, upper: 500, step_increment: 1, page_increment: 5, value: 50 }),
		});
		this.add(historyLength);

		const timeLimit = new Adw.SpinRow({
			title: _('History Time Limit'),
			subtitle: _(
				'Select how many minutes to keep items in the clipboard history. Set to 0 to disable the time limit',
			),
			adjustment: new Gtk.Adjustment({ lower: 0, upper: 1440, step_increment: 5, page_increment: 15, value: 0 }),
		});
		this.add(timeLimit);

		const enableDeduplication = new Adw.SwitchRow({
			title: _('Deduplicate Copied Items'),
			subtitle: _('Update existing entries instead of adding duplicates when the same content is copied'),
		});
		this.add(enableDeduplication);

		const maxImageSize = new Adw.SpinRow({
			title: _('Maximum Image Size (MiB)'),
			subtitle: _('Skip storing images larger than this size in clipboard history'),
			adjustment: new Gtk.Adjustment({ lower: 1, upper: 100, step_increment: 1, page_increment: 5, value: 10 }),
		});
		this.add(maxImageSize);

		const enabledContentTypes = new Adw.ExpanderRow({
			title: _('Enabled Content Types'),
			subtitle: _('Choose which detected clipboard formats are saved to history'),
		});
		this.add(enabledContentTypes);

		const contentTypeLabels: Record<string, string> = {
			Text: _('Plain Text'),
			Code: _('Code Snippets'),
			Image: _('Images'),
			File: _('Single File'),
			Files: _('Multiple Files'),
			Link: _('Links / URLs'),
			Character: _('Characters'),
			Color: _('Colors'),
		};

		this._settings = prefs.getSettings();

		let syncingContentTypes = false;
		const typeRows = new Map<string, Adw.SwitchRow>();
		const syncContentTypeSwitches = () => {
			syncingContentTypes = true;
			const enabled = new Set(this._settings.get_strv('enabled-content-types'));
			for (const [type, row] of typeRows) {
				row.active = enabled.has(type);
			}
			syncingContentTypes = false;
		};
		const onContentTypeToggled = () => {
			if (syncingContentTypes) return;
			const next = ItemTypes.filter((itemType) => typeRows.get(itemType)?.active);
			this._settings.set_strv('enabled-content-types', [...next]);
		};

		for (const type of ItemTypes) {
			const row = new Adw.SwitchRow({
				title: contentTypeLabels[type] ?? type,
			});
			enabledContentTypes.add_row(row);
			typeRows.set(type, row);
			row.connect('notify::active', onContentTypeToggled);
		}
		syncContentTypeSwitches();
		this._settings.connect('changed::enabled-content-types', syncContentTypeSwitches);

		// Bind properties
		this._settings.bind('database-location', this, 'database-location', Gio.SettingsBindFlags.DEFAULT);
		bind_enum(this._settings, 'clipboard-history', this._clipboardHistory, 'selected');
		this._settings.bind('history-length', historyLength, 'value', Gio.SettingsBindFlags.DEFAULT);
		this._settings.bind('history-time', timeLimit, 'value', Gio.SettingsBindFlags.DEFAULT);
		this._settings.bind('enable-deduplication', enableDeduplication, 'active', Gio.SettingsBindFlags.DEFAULT);
		this._settings.bind('max-image-size-mb', maxImageSize, 'value', Gio.SettingsBindFlags.DEFAULT);

		makeResettable(this._databaseLocation, this._settings, 'database-location');
		makeResettable(this._clipboardHistory, this._settings, 'clipboard-history');
		makeResettable(historyLength, this._settings, 'history-length');
		makeResettable(timeLimit, this._settings, 'history-time');
		makeResettable(maxImageSize, this._settings, 'max-image-size-mb');
		makeResettable(enabledContentTypes, this._settings, 'enabled-content-types');

		this.initializeDatabaseBackend();
	}

	get databaseLocation(): string {
		if (this._databaseLocation.subtitle === this._defaultDatabaseLocation) {
			return '';
		} else {
			return this._databaseLocation.subtitle ?? '';
		}
	}

	set databaseLocation(value: string) {
		if (value === '') {
			this._databaseLocation.subtitle = this._defaultDatabaseLocation;
		} else {
			this._databaseLocation.subtitle = value;
		}

		this.notify('database-location');
	}

	private initializeDatabaseBackend(): void {
		const backend = this._settings.get_enum('database-backend');
		const isMemory =
			backend === DatabaseBackend.Memory ||
			(backend === DatabaseBackend.Default && this._settings.get_boolean('in-memory-database'));

		this._databaseBackend.selected = isMemory ? 1 : 0;
		this._databaseBackend.connect('notify::selected', () => {
			this.updateDatabaseBackend(true);
		});
		this.updateDatabaseBackend(false);
	}

	private updateDatabaseBackend(update: boolean): void {
		const backend: DatabaseBackend =
			this._databaseBackend.selected === 1 ? DatabaseBackend.Memory : DatabaseBackend.Json;
		if (update) this._settings.set_enum('database-backend', backend);

		const isDefaultLocation = this.databaseLocation === '';
		this._defaultDatabaseLocation = getDefaultDatabaseFile(this.prefs).get_path()!;
		if (isDefaultLocation) this._databaseLocation.subtitle = this._defaultDatabaseLocation;
		this._databaseLocation.sensitive = backend !== DatabaseBackend.Memory;
		this._clipboardHistory.sensitive = backend !== DatabaseBackend.Memory;
		this._databaseBackendButton.sensitive = backend !== DatabaseBackend.Json;
	}

	private databaseBackendButtonClicked() {
		this._databaseBackend.selected = 0;
	}

	private async openDatabaseLocation(window: Adw.PreferencesWindow): Promise<void> {
		const patterns = this._databaseBackend.selected === 1 ? [] : ['*.json'];

		const dialog = new Gtk.FileDialog({
			initial_file: Gio.File.new_for_path(this.databaseLocation || this._defaultDatabaseLocation),
			default_filter: new Gtk.FileFilter({ patterns }),
		});

		try {
			const result = await dialog.open(window, null);
			const path = result?.get_path();
			if (path != null) {
				this.databaseLocation = path;
			}
		} catch {
			console.error('Failed to open database location');
		}
	}
}
