import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import type CopyousExtension from '../../../extension.js';
import { registerClass } from '../../common/gjs.js';
import type { PickerTabView } from '../clipboardDialog.js';
import { RecentPickerStore, getIndexedSymbols } from './pickerData.js';
import {
	CategoryOption,
	PaginatedPickerGrid,
	PickerRecentsSection,
	createCategoryStrip,
	createPickerFooter,
} from './pickerGrid.js';
import { IndexedRecord, SymbolRecord, filterIndexedRecords } from './pickerSearch.js';

const SYMBOL_COLUMNS = 7;
const SYMBOL_PAGE_SIZE = 70;

@registerClass({
	Signals: {
		'item-picked': { param_types: [GObject.TYPE_STRING] },
	},
})
export class SymbolPickerView extends St.BoxLayout implements PickerTabView {
	private readonly _records: IndexedRecord<SymbolRecord>[];
	private readonly _recentsStore: RecentPickerStore;
	private readonly _recentsSection: PickerRecentsSection;
	private readonly _grid: PaginatedPickerGrid<SymbolRecord>;
	private readonly _setPreview: (char: string, name: string) => void;
	private readonly _setActiveCategory: (id: string) => void;

	private _category: string = 'all';
	private _query: string = '';

	constructor(ext: CopyousExtension) {
		super({
			style_class: 'picker-view',
			orientation: Clutter.Orientation.VERTICAL,
			x_expand: true,
			y_expand: true,
		});

		this._records = getIndexedSymbols();
		this._recentsStore = new RecentPickerStore(ext, 'recent-symbols.json', 14);

		const categories: CategoryOption[] = [
			{ id: 'all', label: _('All') },
			{ id: 'math', label: _('Math') },
			{ id: 'currency', label: _('Currency') },
			{ id: 'arrows', label: _('Arrows') },
			{ id: 'punctuation', label: _('Punctuation') },
			{ id: 'shapes', label: _('Shapes') },
			{ id: 'greek', label: _('Greek') },
			{ id: 'latin', label: _('Latin') },
		];
		const strip = createCategoryStrip(categories, (id) => {
			this._category = id;
			this._setActiveCategory(id);
			this.refresh();
		});
		this._setActiveCategory = strip.setActive;
		this._setActiveCategory('all');
		this.add_child(strip.widget);

		this._grid = new PaginatedPickerGrid<SymbolRecord>(SYMBOL_COLUMNS, SYMBOL_PAGE_SIZE, _('No symbols found'));
		this.add_child(this._grid);

		this._recentsSection = new PickerRecentsSection(SYMBOL_COLUMNS, _('Recently used'), _('All symbols'));
		this._grid.setHeaderWidget(this._recentsSection);

		const footer = createPickerFooter(_('Select a symbol to paste'));
		this._setPreview = footer.setPreview;
		this.add_child(footer.widget);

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

	private updateRecentsRow(): void {
		const show = this._query.trim().length === 0 && this._category === 'all';
		this._recentsSection.update(show, this._recentsStore.items, (char) => {
			const btn = new St.Button({
				style_class: 'picker-cell picker-symbol-cell',
				label: char,
				can_focus: true,
			});
			btn.connect('clicked', () => this.selectSymbol(char));
			btn.connect('notify::hover', () => {
				if (btn.hover) this._setPreview(char, _('Recent symbol'));
			});
			btn.connect('key-focus-in', () => this._setPreview(char, _('Recent symbol')));
			return btn;
		});
	}

	private refresh(): void {
		this.updateRecentsRow();
		const categoryPredicate =
			this._category === 'all' ? undefined : (item: SymbolRecord) => item.c === this._category;
		const filtered = filterIndexedRecords(this._records, this._query, categoryPredicate);

		this._grid.setItems(
			filtered,
			(item) => {
				const btn = new St.Button({
					style_class: 'picker-cell picker-symbol-cell',
					label: item.ch,
					can_focus: true,
					accessible_name: item.n,
				});
				btn.connect('clicked', () => this.selectSymbol(item.ch));
				btn.connect('notify::hover', () => {
					if (btn.hover) this._setPreview(item.ch, item.n);
				});
				btn.connect('key-focus-in', () => this._setPreview(item.ch, item.n));
				return btn;
			},
			(item) => this.selectSymbol(item.ch),
		);
	}

	private selectSymbol(char: string): void {
		this._recentsStore.record(char).catch(() => {});
		this.updateRecentsRow();
		this.emit('item-picked', char);
	}

	override destroy(): void {
		this._recentsStore.destroy();
		super.destroy();
	}
}
