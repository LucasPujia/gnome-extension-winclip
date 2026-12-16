import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import { registerClass } from '../../common/gjs.js';
import type { PickerTabView } from '../clipboardDialog.js';
import { getIndexedKaomojis } from './pickerData.js';
import { CategoryOption, PaginatedPickerGrid, createCategoryStrip, createPickerFooter } from './pickerGrid.js';
import { IndexedRecord, KaomojiRecord, filterIndexedRecords } from './pickerSearch.js';

const KAOMOJI_COLUMNS = 2;
const KAOMOJI_PAGE_SIZE = 40;

@registerClass({
	Signals: {
		'item-picked': { param_types: [GObject.TYPE_STRING] },
	},
})
export class KaomojiPickerView extends St.BoxLayout implements PickerTabView {
	private readonly _records: IndexedRecord<KaomojiRecord>[];
	private readonly _grid: PaginatedPickerGrid<KaomojiRecord>;
	private readonly _setPreview: (char: string, name: string) => void;
	private readonly _setActiveCategory: (id: string) => void;

	private _category: string = 'all';
	private _query: string = '';

	constructor() {
		super({
			style_class: 'picker-view',
			orientation: Clutter.Orientation.VERTICAL,
			x_expand: true,
			y_expand: true,
		});

		this._records = getIndexedKaomojis();

		const uniqueCats = Array.from(new Set(this._records.map((r) => r.item.c)));
		const categories: CategoryOption[] = [
			{ id: 'all', label: _('All') },
			...uniqueCats.map((c) => ({ id: c, label: c })),
		];

		const strip = createCategoryStrip(categories, (id) => {
			this._category = id;
			this._setActiveCategory(id);
			this.refresh();
		});
		this._setActiveCategory = strip.setActive;
		this._setActiveCategory('all');
		this.add_child(strip.widget);

		this._grid = new PaginatedPickerGrid<KaomojiRecord>(KAOMOJI_COLUMNS, KAOMOJI_PAGE_SIZE, _('No kaomojis found'));
		this.add_child(this._grid);

		const footer = createPickerFooter(_('Select a kaomoji to paste'));
		this._setPreview = footer.setPreview;
		this.add_child(footer.widget);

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

	private refresh(): void {
		const categoryPredicate =
			this._category === 'all' ? undefined : (item: KaomojiRecord) => item.c === this._category;
		const filtered = filterIndexedRecords(this._records, this._query, categoryPredicate);

		this._grid.setItems(
			filtered,
			(item) => {
				const btn = new St.Button({
					style_class: 'picker-kaomoji-cell',
					label: item.t,
					can_focus: true,
					x_expand: true,
					accessible_name: item.n,
				});
				btn.connect('clicked', () => this.emit('item-picked', item.t));
				btn.connect('notify::hover', () => {
					if (btn.hover) this._setPreview(item.t, `${item.n} · ${item.c}`);
				});
				btn.connect('key-focus-in', () => this._setPreview(item.t, `${item.n} · ${item.c}`));
				return btn;
			},
			(item) => this.emit('item-picked', item.t),
		);
	}
}
