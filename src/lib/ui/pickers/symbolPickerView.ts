import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import type CopyousExtension from '../../../extension.js';
import { registerClass } from '../../common/gjs.js';
import type { PickerTabView } from '../clipboardDialog.js';
import { RecentPickerStore, getIndexedSymbols } from './pickerData.js';
import { CategoryOption, PaginatedPickerGrid, createCategoryStrip } from './pickerGrid.js';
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
	private readonly _recentsSection: St.BoxLayout;
	private readonly _recentsRow: St.BoxLayout;
	private readonly _grid: PaginatedPickerGrid<SymbolRecord>;
	private readonly _previewChar: St.Label;
	private readonly _previewName: St.Label;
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
		this._recentsStore = new RecentPickerStore(ext, 'recent-symbols.json', 16);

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

		// Recents row
		this._recentsSection = new St.BoxLayout({
			style_class: 'picker-recents',
			orientation: Clutter.Orientation.VERTICAL,
			x_expand: true,
			visible: false,
		});
		this._recentsSection.add_child(new St.Label({ style_class: 'picker-recents-label', text: _('Recently used') }));
		this._recentsRow = new St.BoxLayout({ style_class: 'picker-recents-row' });
		const recentsScroll = new St.ScrollView({
			hscrollbar_policy: St.PolicyType.AUTOMATIC,
			vscrollbar_policy: St.PolicyType.NEVER,
			overlay_scrollbars: true,
			x_expand: true,
		});
		recentsScroll.set_child(this._recentsRow);
		this._recentsSection.add_child(recentsScroll);
		this.add_child(this._recentsSection);

		this._grid = new PaginatedPickerGrid<SymbolRecord>(SYMBOL_COLUMNS, SYMBOL_PAGE_SIZE, _('No symbols found'));
		this.add_child(this._grid);

		const footer = new St.BoxLayout({ style_class: 'picker-footer', x_expand: true });
		this._previewChar = new St.Label({ style_class: 'picker-preview-char', text: '' });
		this._previewName = new St.Label({
			style_class: 'picker-preview-name',
			text: _('Select a symbol to paste'),
			y_align: Clutter.ActorAlign.CENTER,
			x_expand: true,
		});
		footer.add_child(this._previewChar);
		footer.add_child(this._previewName);
		this.add_child(footer);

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
		const show = this._query.trim().length === 0 && this._category === 'all' && this._recentsStore.items.length > 0;
		this._recentsSection.visible = show;
		if (!show) return;

		this._recentsRow.destroy_all_children();
		for (const char of this._recentsStore.items) {
			const btn = new St.Button({
				style_class: 'picker-cell picker-symbol-cell',
				label: char,
				can_focus: true,
			});
			btn.connect('clicked', () => this.selectSymbol(char));
			btn.connect('notify::hover', () => {
				if (btn.hover) this.setPreview(char, _('Recent symbol'));
			});
			this._recentsRow.add_child(btn);
		}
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
					if (btn.hover) this.setPreview(item.ch, item.n);
				});
				btn.connect('key-focus-in', () => this.setPreview(item.ch, item.n));
				return btn;
			},
			(item) => this.selectSymbol(item.ch),
		);
	}

	private setPreview(char: string, name: string): void {
		this._previewChar.text = char;
		this._previewName.text = name;
	}

	private selectSymbol(char: string): void {
		this._recentsStore.record(char).catch(() => {});
		this.emit('item-picked', char);
	}

	override destroy(): void {
		this._recentsStore.destroy();
		super.destroy();
	}
}
