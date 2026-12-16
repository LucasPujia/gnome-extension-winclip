import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import { registerClass } from '../../common/gjs.js';

export interface CategoryOption {
	id: string;
	label: string;
	icon?: St.Icon;
}

export function createCategoryStrip(
	categories: CategoryOption[],
	onSelect: (id: string) => void,
): { widget: St.ScrollView; setActive: (id: string) => void } {
	const box = new St.BoxLayout({ style_class: 'picker-cats' });
	const buttons = new Map<string, St.Button>();

	for (const cat of categories) {
		const btn = new St.Button({
			style_class: 'picker-cat-btn',
			can_focus: true,
			accessible_name: cat.label,
		});
		if (cat.icon) {
			btn.set_child(cat.icon);
		} else {
			const label = new St.Label({
				text: cat.label,
				y_align: Clutter.ActorAlign.CENTER,
			});
			label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
			btn.set_child(label);
		}
		btn.connect('clicked', () => onSelect(cat.id));
		buttons.set(cat.id, btn);
		box.add_child(btn);
	}

	const scroll = new St.ScrollView({
		style_class: 'picker-cats-scroll',
		hscrollbar_policy: St.PolicyType.AUTOMATIC,
		vscrollbar_policy: St.PolicyType.NEVER,
		overlay_scrollbars: false,
		x_expand: true,
	});
	scroll.set_child(box);

	const setActive = (activeId: string) => {
		for (const [id, btn] of buttons) {
			if (id === activeId) btn.add_style_class_name('active');
			else btn.remove_style_class_name('active');
		}
	};

	return { widget: scroll, setActive };
}

export function createPickerFooter(placeholder: string): {
	widget: St.BoxLayout;
	setPreview: (char: string, name: string) => void;
} {
	const widget = new St.BoxLayout({ style_class: 'picker-footer', x_expand: true });
	const previewChar = new St.Label({ style_class: 'picker-preview-char', text: '' });
	const previewName = new St.Label({
		style_class: 'picker-preview-name',
		text: placeholder,
		y_align: Clutter.ActorAlign.CENTER,
		x_expand: true,
	});
	widget.add_child(previewChar);
	widget.add_child(previewName);

	return {
		widget,
		setPreview: (char: string, name: string) => {
			previewChar.text = char;
			previewName.text = name;
		},
	};
}

@registerClass()
export class PickerRecentsSection extends St.BoxLayout {
	private readonly _gridLayout: Clutter.GridLayout;
	private readonly _gridWidget: St.Widget;

	constructor(
		private readonly _columns: number,
		recentsTitle: string,
		allTitle: string,
	) {
		super({
			style_class: 'picker-recents',
			orientation: Clutter.Orientation.VERTICAL,
			x_expand: true,
			visible: false,
		});

		this.add_child(new St.Label({ style_class: 'picker-recents-label', text: recentsTitle }));

		this._gridLayout = new Clutter.GridLayout({
			column_spacing: 4,
			row_spacing: 4,
			column_homogeneous: true,
		});
		this._gridWidget = new St.Widget({
			style_class: 'picker-recents-grid',
			layout_manager: this._gridLayout,
			x_expand: true,
		});
		this.add_child(this._gridWidget);
		this.add_child(new St.Label({ style_class: 'picker-group-title', text: allTitle }));
	}

	public update(show: boolean, items: readonly string[], createButton: (char: string) => St.Button): void {
		this.visible = show && items.length > 0;
		if (!this.visible) return;

		this._gridWidget.destroy_all_children();
		items.forEach((char, idx) => {
			const btn = createButton(char);
			this._gridLayout.attach(btn, idx % this._columns, Math.floor(idx / this._columns), 1, 1);
		});
	}
}

@registerClass()
export class PaginatedPickerGrid<T> extends St.ScrollView {
	private readonly _scrollBox: St.BoxLayout;
	private _headerWidget: Clutter.Actor | null = null;
	private readonly _container: St.Widget;
	private readonly _grid: Clutter.GridLayout;
	private _items: T[] = [];
	private _renderedCount: number = 0;
	private _buttons: St.Button[] = [];
	private _createCell: ((item: T, index: number) => St.Button) | null = null;
	private _onActivate: ((item: T, index: number) => void) | null = null;
	private _emptyLabel: St.Label;

	constructor(
		private readonly _columns: number,
		private readonly _pageSize: number,
		private readonly _emptyText: string,
	) {
		super({
			style_class: 'picker-scroll',
			hscrollbar_policy: St.PolicyType.NEVER,
			vscrollbar_policy: St.PolicyType.AUTOMATIC,
			overlay_scrollbars: false,
			x_expand: true,
			y_expand: true,
		});

		this._grid = new Clutter.GridLayout({
			column_spacing: 4,
			row_spacing: 4,
			column_homogeneous: true,
		});

		this._container = new St.Widget({
			style_class: 'picker-grid',
			layout_manager: this._grid,
			x_expand: true,
		});
		this._scrollBox = new St.BoxLayout({
			orientation: Clutter.Orientation.VERTICAL,
			x_expand: true,
		});
		this._scrollBox.add_child(this._container);
		this.set_child(this._scrollBox);

		this._emptyLabel = new St.Label({
			style_class: 'picker-empty',
			text: this._emptyText,
			x_align: Clutter.ActorAlign.CENTER,
			y_align: Clutter.ActorAlign.CENTER,
			x_expand: true,
		});

		this.vadjustment.connect('notify::value', () => this.maybeLoadMore());
	}

	public get buttons(): readonly St.Button[] {
		return this._buttons;
	}

	public setHeaderWidget(widget: Clutter.Actor | null): void {
		if (this._headerWidget === widget) return;
		if (this._headerWidget && this._headerWidget.get_parent() === this._scrollBox) {
			this._scrollBox.remove_child(this._headerWidget);
		}
		this._headerWidget = widget;
		if (widget) {
			this._scrollBox.insert_child_at_index(widget, 0);
		}
	}

	public setItems(
		items: T[],
		createCell: (item: T, index: number) => St.Button,
		onActivate?: (item: T, index: number) => void,
	): void {
		this._items = items;
		this._createCell = createCell;
		this._onActivate = onActivate ?? null;
		this._renderedCount = 0;
		this._buttons = [];

		if (this._emptyLabel.get_parent() === this._container) {
			this._container.remove_child(this._emptyLabel);
		}
		this._container.destroy_all_children();
		this.vadjustment.value = 0;

		if (items.length === 0) {
			this._grid.attach(this._emptyLabel, 0, 0, this._columns, 1);
			return;
		}

		this.appendPage();
	}

	public appendPage(): boolean {
		if (!this._createCell || this._renderedCount >= this._items.length) return false;

		const end = Math.min(this._items.length, this._renderedCount + this._pageSize);
		for (let i = this._renderedCount; i < end; i++) {
			const item = this._items[i]!;
			const btn = this._createCell(item, i);
			const col = i % this._columns;
			const row = Math.floor(i / this._columns);
			btn.connect('key-press-event', (_actor, event: Clutter.Event) => this.handleCellKey(i, event));
			this._grid.attach(btn, col, row, 1, 1);
			this._buttons.push(btn);
		}
		this._renderedCount = end;
		return true;
	}

	private maybeLoadMore(): void {
		if (this._renderedCount >= this._items.length) return;
		const adj = this.vadjustment;
		if (adj.value + adj.page_size >= adj.upper - 80) {
			this.appendPage();
		}
	}

	public focusFirst(): boolean {
		const first = this._buttons[0];
		if (!first) return false;
		first.grab_key_focus();
		return true;
	}

	public activateFirst(): boolean {
		const firstItem = this._items[0];
		if (!firstItem) return false;
		if (this._onActivate) {
			this._onActivate(firstItem, 0);
			return true;
		}
		const first = this._buttons[0];
		if (!first) return false;
		first.emit('clicked', 1);
		return true;
	}

	private handleCellKey(index: number, event: Clutter.Event): boolean {
		const key = event.get_key_symbol();
		let nextIndex: number;

		switch (key) {
			case Clutter.KEY_Right:
			case Clutter.KEY_KP_Right:
				nextIndex = index + 1;
				break;
			case Clutter.KEY_Left:
			case Clutter.KEY_KP_Left:
				nextIndex = index - 1;
				break;
			case Clutter.KEY_Down:
			case Clutter.KEY_KP_Down:
				nextIndex = index + this._columns;
				break;
			case Clutter.KEY_Up:
			case Clutter.KEY_KP_Up:
				if (index < this._columns) return Clutter.EVENT_PROPAGATE;
				nextIndex = index - this._columns;
				break;
			case Clutter.KEY_Home:
				nextIndex = 0;
				break;
			case Clutter.KEY_End:
				nextIndex = this._buttons.length - 1;
				break;
			case Clutter.KEY_Return:
			case Clutter.KEY_KP_Enter:
			case Clutter.KEY_space:
				if (this._onActivate && this._items[index]) {
					this._onActivate(this._items[index], index);
				} else {
					this._buttons[index]?.emit('clicked', 1);
				}
				return Clutter.EVENT_STOP;
			default:
				return Clutter.EVENT_PROPAGATE;
		}

		if (nextIndex < 0) return Clutter.EVENT_PROPAGATE;
		while (nextIndex >= this._buttons.length && this.appendPage()) {
			// Load additional page if arrowing downward near page boundary
		}
		const target = this._buttons[Math.min(nextIndex, this._buttons.length - 1)];
		if (target) {
			target.grab_key_focus();
			this.scrollToButton(target);
			return Clutter.EVENT_STOP;
		}
		return Clutter.EVENT_PROPAGATE;
	}

	private scrollToButton(btn: St.Button): void {
		const box = btn.get_allocation_box();
		const yOffset = btn.get_parent() === this._container ? this._container.get_allocation_box().y1 : 0;
		const top = box.y1 + yOffset;
		const bottom = box.y2 + yOffset;
		const adj = this.vadjustment;
		if (top < adj.value) {
			adj.value = top;
		} else if (bottom > adj.value + adj.page_size) {
			adj.value = bottom - adj.page_size;
		}
	}

	override destroy(): void {
		if (this._emptyLabel.get_parent() === null) {
			this._emptyLabel.destroy();
		}
		super.destroy();
	}
}
