import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import type CopyousExtension from '../../../extension.js';
import { ActiveState } from '../../common/constants.js';
import { flagsParamSpec, registerClass } from '../../common/gjs.js';
import { Icon } from '../../common/icons.js';
import { CardDensity, MiddleClickAction, Orientation } from '../../common/settings.js';
import { ClipboardEntry } from '../../database/database.js';
import { ButtonMask } from '../../misc/compatibility.js';
import { Shortcut } from '../../misc/shortcuts.js';
import { HoleEffect } from '../effects/holeEffect.js';
import { SearchQuery } from '../searchEntry.js';
import { ClipboardItemHeader, TimeLabel } from './clipboardItemHeader.js';

@registerClass({
	Properties: {
		entry: GObject.ParamSpec.object('entry', null, null, GObject.ParamFlags.READABLE, ClipboardEntry),
		active: flagsParamSpec('active', GObject.ParamFlags.READABLE, ActiveState, ActiveState.None),
	},
	Signals: {
		'activate': {},
		'activate-shift': {},
	},
})
export class ClipboardItem extends St.Button {
	private _protectPinned: boolean = true;
	private _middleClickAction: MiddleClickAction = MiddleClickAction.None;

	private readonly _box: St.Widget;
	private readonly _header: ClipboardItemHeader;
	private readonly _cornerTime: TimeLabel;
	protected _content: St.BoxLayout;

	constructor(
		protected ext: CopyousExtension,
		readonly entry: ClipboardEntry,
		icon: Icon,
		title: string,
	) {
		super({
			style_class: 'clipboard-item',
			button_mask: ButtonMask.PRIMARY,
			x_expand: false,
			y_expand: false,
			track_hover: true,
			can_focus: true,
			width: 300,
			height: 200,
		});

		this._box = new St.Widget({
			style_class: 'clipboard-item-box',
			x_expand: true,
			y_expand: true,
			layout_manager: new Clutter.BoxLayout({ orientation: Clutter.Orientation.VERTICAL }),
		});
		this.set_child(this._box);

		this._header = new ClipboardItemHeader(ext, icon, title);
		this._box.add_child(this._header);

		this._content = new St.BoxLayout({
			style_class: 'clipboard-item-content',
			orientation: Clutter.Orientation.VERTICAL,
			x_expand: true,
			y_expand: true,
			clip_to_allocation: true,
			effect: new HoleEffect(this._header.buttons),
		});
		this._box.add_child(this._content);

		this._cornerTime = new TimeLabel(true);
		this._box.add_child(this._cornerTime);

		// Bind properties
		entry.bind_property(
			'pinned',
			this._header,
			'pinned',
			GObject.BindingFlags.BIDIRECTIONAL | GObject.BindingFlags.SYNC_CREATE,
		);
		entry.bind_property('datetime', this._header, 'datetime', GObject.BindingFlags.SYNC_CREATE);
		entry.bind_property('datetime', this._cornerTime, 'datetime', GObject.BindingFlags.SYNC_CREATE);

		// prettier-ignore
		this.ext.settings.connectObject(
			'changed::item-width', this.updateSize.bind(this),
			'changed::item-height', this.updateSize.bind(this),
			'changed::popup-width', this.updateSize.bind(this),
			'changed::card-density', this.updateSize.bind(this),
			'changed::dynamic-item-height', this.updateSize.bind(this),
			'changed::clipboard-orientation', this.updateSize.bind(this),
			'changed::protect-pinned', this.updateProtection.bind(this),
			'changed::middle-click-action', this.updateMiddleClickAction.bind(this),
			'changed::show-header', this.updateHeader.bind(this),
			'changed::show-item-title', this.updateHeader.bind(this),
			'changed::header-controls-visibility', this.updateHeader.bind(this),
			this);

		entry.connectObject('notify::pinned', this.updatePinnedStyle.bind(this), this);
		this.updatePinnedStyle();

		this.bind_property('active', this._header, 'active', GObject.BindingFlags.SYNC_CREATE);
		this.ext.shortcutsManager?.bind_property(
			'shift',
			this._header,
			'force-delete',
			GObject.BindingFlags.SYNC_CREATE,
		);

		this.updateSize();
		this.updateProtection();
		this.updateMiddleClickAction();
		this.updateHeader();

		// Connect signals
		this.connect('notify::hover', () => this.onActiveChanged());
		this.connect('style-changed', () => this.onActiveChanged());
		this._header.connect('delete', () => this.forceDelete());
	}

	get active(): ActiveState {
		this.sync_hover();
		const focus = +this.has_key_focus() * ActiveState.Focus;
		const hover = +this.hover * ActiveState.Hover;
		const active = +(this.get_style_pseudo_class()?.includes('active') ?? false) * ActiveState.Active;
		return (focus | hover | active) as ActiveState;
	}

	public search(query: SearchQuery) {
		this.visible = query.matchesEntry(this.visible, this.entry, this.entry.content);
	}

	private updatePinnedStyle() {
		if (this.entry.pinned) {
			this.add_style_class_name('pinned');
		} else {
			this.remove_style_class_name('pinned');
		}
	}

	private updateSize() {
		const orientation = this.ext.settings.get_enum('clipboard-orientation');
		const popupWidth = this.ext.settings.get_int('popup-width');
		const width =
			orientation === Orientation.Vertical
				? Math.max(200, popupWidth - 24)
				: this.ext.settings.get_int('item-width');
		const density = this.ext.settings.get_enum('card-density');
		const height =
			density === CardDensity.Compact
				? Math.min(54, this.ext.settings.get_int('item-height'))
				: this.ext.settings.get_int('item-height');
		this.set_size(width, height);

		const dynamicHeight = this.ext.settings.get_boolean('dynamic-item-height');
		if ((dynamicHeight || density === CardDensity.Compact) && orientation === Orientation.Vertical) {
			this.set_height(-1);
			this.style = `max-height: ${height}px`;
		} else {
			this.style = '';
		}
	}

	private updateProtection() {
		this._protectPinned = this.ext.settings.get_boolean('protect-pinned');
		this._header.protectPinned = this._protectPinned;
	}

	private updateMiddleClickAction() {
		this._middleClickAction = this.ext.settings.get_enum('middle-click-action');
		if (this._middleClickAction === MiddleClickAction.None) {
			this.button_mask &= ~ButtonMask.MIDDLE;
		} else {
			this.button_mask |= ButtonMask.MIDDLE;
		}
	}

	private onActiveChanged() {
		this.notify('active');
		this.updateCornerTimeVisibility();
	}

	private updateCornerTimeVisibility() {
		const showHeader = this.ext.settings.get_boolean('show-header');
		this._cornerTime.visible = !showHeader;
		this._cornerTime.opacity = this._header.controlsVisible ? 0 : 255;
	}

	private updateHeader() {
		const show = this.ext.settings.get_boolean('show-header');
		this._header.headerVisible = show;
		this._header.showTitle = this.ext.settings.get_boolean('show-item-title');
		this._header.controlsVisibility = this.ext.settings.get_enum('header-controls-visibility');

		if (show) {
			this.remove_style_class_name('no-header');
			this._box.set_child_above_sibling(this._content, this._header);
			this._box.layout_manager = new Clutter.BoxLayout({ orientation: Clutter.Orientation.VERTICAL });
		} else {
			this.add_style_class_name('no-header');
			this._box.set_child_above_sibling(this._cornerTime, this._content);
			this._box.set_child_above_sibling(this._header, this._cornerTime);
			this._box.layout_manager = new Clutter.BinLayout();
		}
		this.updateCornerTimeVisibility();
	}

	private delete() {
		if (!(this._protectPinned && this.entry.pinned)) {
			this.entry.emit('delete');
		}
	}

	private forceDelete() {
		this.entry.emit('delete');
	}

	override vfunc_clicked(clicked_button: number): void {
		if (clicked_button === 1) {
			const event = Clutter.get_current_event();
			if (event.has_shift_modifier()) {
				this.emit('activate-shift');
			} else {
				this.emit('activate');
			}
		} else if (clicked_button === 2) {
			if (this._middleClickAction === MiddleClickAction.Pin) {
				this.entry.pinned = !this.entry.pinned;
			} else if (this._middleClickAction === MiddleClickAction.Delete) {
				const event = Clutter.get_current_event();
				if (event.has_shift_modifier()) {
					this.forceDelete();
				} else {
					this.delete();
				}
			}
		}
	}

	override vfunc_key_focus_in(): void {
		super.vfunc_key_focus_in();
		this.onActiveChanged();
	}

	override vfunc_key_focus_out(): void {
		super.vfunc_key_focus_out();
		this.onActiveChanged();
	}

	override vfunc_key_press_event(event: Clutter.Event): boolean {
		const key = event.get_key_symbol();
		const action = this.ext.shortcutsManager?.getShortcutForKeyBinding(key, event.get_state());

		const shiftState = event.get_state() & ~Clutter.ModifierType.SHIFT_MASK;
		const shiftAction = this.ext.shortcutsManager?.getShortcutForKeyBinding(key, shiftState);

		// Pin
		if (action === Shortcut.Pin) {
			this.entry.pinned = !this.entry.pinned;
			return Clutter.EVENT_STOP;
		}

		// Delete
		if (action === Shortcut.Delete) {
			this.delete();
			return Clutter.EVENT_STOP;
		}

		// Force Delete
		if (shiftAction === Shortcut.Delete) {
			this.forceDelete();
			return Clutter.EVENT_STOP;
		}

		return super.vfunc_key_press_event(event);
	}

	override vfunc_get_preferred_height(for_width: number): [number, number] {
		const theme = this.get_theme_node();
		const border = theme.get_border_width(St.Side.TOP) + theme.get_border_width(St.Side.BOTTOM);
		const maxHeight = theme.get_max_height();

		const [, nat] = this._box.get_preferred_height(for_width);
		const height = Math.min(nat + border, maxHeight);
		return [height, height];
	}

	override destroy() {
		this.ext.settings.disconnectObject(this);
		this.entry.disconnectObject(this);

		super.destroy();
	}
}
