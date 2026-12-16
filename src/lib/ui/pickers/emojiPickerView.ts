import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import type CopyousExtension from '../../../extension.js';
import { registerClass } from '../../common/gjs.js';
import { Icon, loadIcon } from '../../common/icons.js';
import type { PickerTabView } from '../clipboardDialog.js';
import { RecentPickerStore, getIndexedEmojis } from './pickerData.js';
import {
	CategoryOption,
	PaginatedPickerGrid,
	PickerRecentsSection,
	createCategoryStrip,
	createPickerFooter,
} from './pickerGrid.js';
import { EmojiRecord, IndexedRecord, filterIndexedRecords, resolveEmoji } from './pickerSearch.js';

const EMOJI_COLUMNS = 7;
const EMOJI_PAGE_SIZE = 70;
const SKIN_TONE_LABELS = ['Default', 'Light', 'Medium-Light', 'Medium', 'Medium-Dark', 'Dark'] as const;

@registerClass({
	Signals: {
		'item-picked': { param_types: [GObject.TYPE_STRING] },
	},
})
export class EmojiPickerView extends St.BoxLayout implements PickerTabView {
	private readonly _records: IndexedRecord<EmojiRecord>[];
	private readonly _recentsStore: RecentPickerStore;
	private readonly _recentsSection: PickerRecentsSection;
	private readonly _grid: PaginatedPickerGrid<EmojiRecord>;
	private readonly _setPreview: (char: string, name: string) => void;
	private readonly _toneButtons: St.Button[] = [];
	private readonly _setActiveCategory: (id: string) => void;

	private _category: string = 'all';
	private _query: string = '';
	private _skinTone: number = 0;
	private _renderedItems: EmojiRecord[] = [];

	constructor(private ext: CopyousExtension) {
		super({
			style_class: 'picker-view',
			orientation: Clutter.Orientation.VERTICAL,
			x_expand: true,
			y_expand: true,
		});

		this._records = getIndexedEmojis();
		this._skinTone = this.ext.settings.get_int('emoji-skin-tone');
		this._recentsStore = new RecentPickerStore(ext, 'recent-emojis.json', 14);

		// Category bar
		const categories: CategoryOption[] = [
			{ id: 'all', label: _('All'), icon: new St.Icon({ gicon: loadIcon(ext, Icon.Grid) }) },
			{ id: 'smileys', label: _('Smileys'), icon: new St.Icon({ gicon: loadIcon(ext, Icon.Smile) }) },
			{ id: 'people', label: _('People'), icon: new St.Icon({ gicon: loadIcon(ext, Icon.Heart) }) },
			{ id: 'animals', label: _('Animals'), icon: new St.Icon({ gicon: loadIcon(ext, Icon.Paw) }) },
			{ id: 'food', label: _('Food'), icon: new St.Icon({ gicon: loadIcon(ext, Icon.Cup) }) },
			{ id: 'travel', label: _('Travel'), icon: new St.Icon({ gicon: loadIcon(ext, Icon.Plane) }) },
			{ id: 'activities', label: _('Activities'), icon: new St.Icon({ gicon: loadIcon(ext, Icon.Court) }) },
			{ id: 'objects', label: _('Objects'), icon: new St.Icon({ gicon: loadIcon(ext, Icon.Bulb) }) },
			{ id: 'symbols', label: _('Symbols'), icon: new St.Icon({ gicon: loadIcon(ext, Icon.Asterisk) }) },
			{ id: 'flags', label: _('Flags'), icon: new St.Icon({ gicon: loadIcon(ext, Icon.Flag) }) },
		];
		const strip = createCategoryStrip(categories, (id) => {
			this._category = id;
			this._setActiveCategory(id);
			this.refresh();
		});
		this._setActiveCategory = strip.setActive;
		this._setActiveCategory('all');
		this.add_child(strip.widget);

		// Skin tone bar
		const tonesBox = new St.BoxLayout({ style_class: 'picker-tones', x_expand: true });
		SKIN_TONE_LABELS.forEach((label, index) => {
			const dot = new St.Widget({
				style_class: `picker-tone-dot tone-${index}`,
				x_align: Clutter.ActorAlign.CENTER,
				y_align: Clutter.ActorAlign.CENTER,
			});
			const btn = new St.Button({
				style_class: 'picker-tone-btn',
				child: dot,
				can_focus: true,
				accessible_name: _('Skin tone: %s').format(_(label)),
			});
			btn.connect('clicked', () => {
				this.ext.settings.set_int('emoji-skin-tone', index);
			});
			this._toneButtons.push(btn);
			tonesBox.add_child(btn);
		});
		this.add_child(tonesBox);
		this.updateToneButtons();

		// Grid (recents live inside the scrollable container above the main grid)
		this._grid = new PaginatedPickerGrid<EmojiRecord>(EMOJI_COLUMNS, EMOJI_PAGE_SIZE, _('No emojis found'));
		this.add_child(this._grid);

		this._recentsSection = new PickerRecentsSection(EMOJI_COLUMNS, _('Recently used'), _('All emojis'));
		this._grid.setHeaderWidget(this._recentsSection);

		// Footer preview
		const footer = createPickerFooter(_('Select an emoji to paste'));
		this._setPreview = footer.setPreview;
		this.add_child(footer.widget);

		this.ext.settings.connectObject('changed::emoji-skin-tone', this.onSkinToneChanged.bind(this), this);

		this._recentsStore
			.load()
			.then(() => this.updateRecentsRow())
			.catch(() => {});

		this.refresh();
	}

	public setQuery(query: string): void {
		if (this._query === query) return;
		this._query = query;
		this.refresh();
	}

	public focusFirst(): boolean {
		return this._grid.focusFirst();
	}

	public activateFirst(): boolean {
		return this._grid.activateFirst();
	}

	private onSkinToneChanged(): void {
		this._skinTone = this.ext.settings.get_int('emoji-skin-tone');
		this.updateToneButtons();
		const buttons = this._grid.buttons;
		for (let i = 0; i < buttons.length && i < this._renderedItems.length; i++) {
			const btn = buttons[i]!;
			const item = this._renderedItems[i]!;
			btn.label = resolveEmoji(item, this._skinTone);
		}
	}

	private updateToneButtons(): void {
		this._toneButtons.forEach((btn, idx) => {
			if (idx === this._skinTone) btn.add_style_class_name('active');
			else btn.remove_style_class_name('active');
		});
	}

	private updateRecentsRow(): void {
		const show = this._query.trim().length === 0 && this._category === 'all';
		this._recentsSection.update(show, this._recentsStore.items, (char) => {
			const btn = new St.Button({
				style_class: 'picker-cell',
				label: char,
				can_focus: true,
			});
			btn.connect('clicked', () => this.selectEmoji(char));
			btn.connect('notify::hover', () => {
				if (btn.hover) this._setPreview(char, _('Recent emoji'));
			});
			btn.connect('key-focus-in', () => this._setPreview(char, _('Recent emoji')));
			return btn;
		});
	}

	private refresh(): void {
		this.updateRecentsRow();
		const categoryPredicate =
			this._category === 'all' ? undefined : (item: EmojiRecord) => item.c === this._category;
		this._renderedItems = filterIndexedRecords(this._records, this._query, categoryPredicate);

		this._grid.setItems(
			this._renderedItems,
			(item) => {
				const resolved = resolveEmoji(item, this._skinTone);
				const btn = new St.Button({
					style_class: 'picker-cell',
					label: resolved,
					can_focus: true,
					accessible_name: item.n,
				});
				btn.connect('clicked', () => this.selectEmoji(resolveEmoji(item, this._skinTone)));
				btn.connect('notify::hover', () => {
					if (btn.hover) this._setPreview(resolveEmoji(item, this._skinTone), item.n);
				});
				btn.connect('key-focus-in', () => this._setPreview(resolveEmoji(item, this._skinTone), item.n));
				return btn;
			},
			(item) => this.selectEmoji(resolveEmoji(item, this._skinTone)),
		);
	}

	private selectEmoji(char: string): void {
		this._recentsStore.record(char).catch(() => {});
		this.updateRecentsRow();
		this.emit('item-picked', char);
	}

	override destroy(): void {
		this.ext.settings.disconnectObject(this);
		this._recentsStore.destroy();
		super.destroy();
	}
}
