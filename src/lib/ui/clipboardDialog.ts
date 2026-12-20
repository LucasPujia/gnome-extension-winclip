import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Shell from 'gi://Shell';
import St from 'gi://St';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as IBusManager from 'resource:///org/gnome/shell/misc/ibusManager.js';
import * as Layout from 'resource:///org/gnome/shell/ui/layout.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { EasingParamsWithProperties } from '@girs/gnome-shell/extensions/global';

import type CopyousExtension from '../../extension.js';
import { ItemType } from '../common/constants.js';
import { registerClass } from '../common/gjs.js';
import { Icon, loadIcon } from '../common/icons.js';
import { CardDensity, ClipboardHistory, OpenClipboardDialogBehavior, PopupPositionMode } from '../common/settings.js';
import { ClipboardEntry } from '../database/database.js';
import { VERSION } from '../misc/compatibility.js';
import { ClipboardScrollView } from './clipboardScrollView.js';
import { DialogDragHandle } from './components/dialogDragHandle.js';
import { DialogTab, DialogTabBar, IncognitoButton } from './components/dialogTabBar.js';
import { ConfirmClearHistoryDialog } from './indicator.js';
import { CharacterItem } from './items/characterItem.js';
import { CodeItem } from './items/codeItem.js';
import { ColorItem } from './items/colorItem.js';
import { FileItem } from './items/fileItem.js';
import { FilesItem } from './items/filesItem.js';
import { ImageItem } from './items/imageItem.js';
import { LinkItem } from './items/linkItem.js';
import { TextItem } from './items/textItem.js';
import { CenterBox, CollapsibleHeaderLayout, FitConstraint } from './layout.js';
import { SearchEntry, SearchQuery } from './searchEntry.js';

const ANIMATION_TIME = 120;
const PICKER_SEARCH_DEBOUNCE_MS = 45;

export interface PickerTabView extends St.Widget {
	setQuery(query: string): void;
	activateFirst(): boolean;
	focusFirst(): boolean;
}

@registerClass({
	Properties: {
		'header-visible': GObject.ParamSpec.boolean('header-visible', null, null, GObject.ParamFlags.READABLE, true),
	},
	Signals: {
		'open-settings': {},
		'clear-history': {},
	},
})
class ClipboardDialogHeader extends St.Widget {
	private readonly _headerLayout: CollapsibleHeaderLayout;
	private readonly _headerBox: CenterBox;
	private readonly _settingsButton: St.Button;
	private readonly _incognitoButton: St.Button;
	private readonly _clearButton: St.Button;

	public readonly searchEntry: SearchEntry;

	private _headerVisible: boolean = true;

	constructor(private ext: CopyousExtension) {
		super({
			style_class: 'dialog-header',
			clip_to_allocation: true,
			x_expand: true,
		});

		this._headerLayout = new CollapsibleHeaderLayout();
		this.layout_manager = this._headerLayout;

		this._headerBox = new CenterBox({ style_class: 'dialog-header-box', x_expand: true });
		this.add_child(this._headerBox);

		// Start
		this._settingsButton = new St.Button({
			style_class: 'dialog-header-icon-button',
			child: new St.Icon({ gicon: loadIcon(ext, Icon.Settings) }),
			can_focus: true,
		});
		this._settingsButton.connect('clicked', () => this.emit('open-settings'));
		this._headerBox.addPrefix(this._settingsButton);

		this._incognitoButton = new IncognitoButton(ext, { style_class: 'dialog-header-icon-button' });
		this._headerBox.addPrefix(this._incognitoButton);

		// Center
		this.searchEntry = new SearchEntry(ext);
		this.searchEntry.clutter_text.connect('key-focus-in', () => this.updateHeader(true));
		this._headerBox.centerWidget = this.searchEntry;

		// End
		this._clearButton = new St.Button({
			style_class: 'dialog-header-button',
			label: _('Clear'),
			can_focus: true,
		});
		this._clearButton.connect('clicked', () => this.emit('clear-history'));
		this._headerBox.addSuffix(this._clearButton);

		// Bind properties
		this.ext.settings.connectObject(
			'changed::auto-hide-search',
			() => this.updateHeader(!this.ext.settings.get_boolean('auto-hide-search'), false),
			this,
		);

		this.updateHeader(!this.ext.settings.get_boolean('auto-hide-search'), false);
	}

	override destroy() {
		this.ext.settings.disconnectObject(this);
		super.destroy();
	}

	get headerVisible() {
		return this._headerVisible;
	}

	set showButtons(show: boolean) {
		this._settingsButton.visible = show;
		this._incognitoButton.visible = show;
		this._clearButton.visible = show;
	}

	updateHeader(show: boolean, animate: boolean = true) {
		if (this.searchEntry.text.length > 0) show = true;

		this._headerLayout.enableCollapse = this.ext.settings.get_boolean('auto-hide-search');

		// Only notify on changes, since the dialog restyles all items when the header visibility changes
		if (this._headerVisible !== show) {
			this._headerVisible = show;
			this.notify('header-visible');
		}

		const value = Number(show);
		if (animate && this.ext.settings.get_boolean('enable-animations')) {
			this.ease_property('@layout.expansion', value, {
				mode: Clutter.AnimationMode.EASE_OUT_QUAD,
				duration: 150,
			});
		} else {
			this._headerLayout.expansion = value;
		}
	}

	override vfunc_navigate_focus(from: Clutter.Actor | null, direction: St.DirectionType): boolean {
		const res = super.vfunc_navigate_focus(from, direction);
		if (
			direction === St.DirectionType.UP ||
			direction === St.DirectionType.LEFT ||
			direction === St.DirectionType.RIGHT
		) {
			this.updateHeader(true);
		} else {
			this.updateHeader(res);
		}

		return res;
	}

	override vfunc_map() {
		super.vfunc_map();

		this.updateHeader(!this.ext.settings.get_boolean('auto-hide-search'), false);
	}
}

@registerClass({
	Signals: {
		'open-settings': {},
		'clear-history': {},
	},
})
class ClipboardDialogFooter extends St.BoxLayout {
	constructor(ext: CopyousExtension) {
		super({
			style_class: 'dialog-footer',
			y_align: Clutter.ActorAlign.END,
			x_expand: true,
			y_expand: false,
		});

		const settingsButton = new St.Button({
			style_class: 'dialog-footer-icon-button',
			child: new St.Icon({ gicon: loadIcon(ext, Icon.Settings) }),
			can_focus: true,
			x_align: Clutter.ActorAlign.START,
		});
		settingsButton.connect('clicked', () => this.emit('open-settings'));
		this.add_child(settingsButton);

		this.add_child(
			new IncognitoButton(ext, {
				style_class: 'dialog-footer-icon-button',
				x_align: Clutter.ActorAlign.START,
			}),
		);

		const clearButton = new St.Button({
			style_class: 'dialog-footer-button',
			label: _('Clear'),
			can_focus: true,
			x_align: Clutter.ActorAlign.END,
			x_expand: true,
		});
		clearButton.connect('clicked', () => this.emit('clear-history'));
		this.add_child(clearButton);
	}
}

@registerClass({
	Properties: {
		opened: GObject.ParamSpec.boolean('opened', null, null, GObject.ParamFlags.READABLE, false),
	},
	Signals: {
		'copy': { param_types: [GObject.TYPE_JSOBJECT] },
		'paste': { param_types: [GObject.TYPE_JSOBJECT] },
		'clear-history': { param_types: [GObject.TYPE_INT] },
	},
})
export class ClipboardDialog extends Clutter.Actor {
	private _grab: Clutter.Grab | null = null;
	private _open: boolean = false;
	private _closing: boolean = false;
	private _updateCursor: boolean = true;
	private _nextCursor: [number, number] | null = null;
	private _cursor: [number, number] | null = null;
	private _hasCustomDrag: boolean = false;
	private _pickerDebounceId: number = -1;

	private _orientation: Clutter.Orientation = Clutter.Orientation.VERTICAL;
	private _activeTab: DialogTab = DialogTab.Clipboard;
	private _itemCount: number = 0;

	private readonly _ibusManager: IBusManager.IBusManager;

	private readonly _monitorConstraint: Layout.MonitorConstraint;
	private readonly _fitConstraint: FitConstraint;
	private readonly _widthConstraint: Clutter.BindConstraint;

	private readonly _dialog: St.BoxLayout;
	private readonly _dragHandle: DialogDragHandle;
	private readonly _tabBar: DialogTabBar;
	private readonly _pauseBanner: St.BoxLayout;
	private readonly _pauseLabel: St.Label;
	private readonly _header: ClipboardDialogHeader;
	private readonly _scrollView: ClipboardScrollView;
	private readonly _pickerContainer: St.Bin;
	private readonly _footer: ClipboardDialogFooter;

	private readonly _pickerFactories = new Map<DialogTab, () => PickerTabView>();
	private readonly _pickerViews = new Map<DialogTab, PickerTabView>();

	constructor(private ext: CopyousExtension) {
		super({
			layout_manager: new Clutter.BinLayout(),
			x_align: Clutter.ActorAlign.FILL,
			y_align: Clutter.ActorAlign.FILL,
			x_expand: true,
			y_expand: true,
			visible: false,
			reactive: true,
		});

		this._monitorConstraint = new Layout.MonitorConstraint({ workArea: true });
		this.add_constraint(this._monitorConstraint);

		Main.layoutManager.modalDialogGroup.add_child(this);

		// Dialog
		this._dialog = new St.BoxLayout({
			orientation: Clutter.Orientation.VERTICAL,
			style_class: 'modal-dialog clipboard-dialog vertical',
			x_align: Clutter.ActorAlign.FILL,
			y_align: Clutter.ActorAlign.CENTER,
			x_expand: true,
			y_expand: true,
		});
		this.add_child(this._dialog);

		this._fitConstraint = new FitConstraint(this, false);
		this._dialog.add_constraint(this._fitConstraint);

		global.focus_manager.add_group(this._dialog);

		// Drag Handle (slim top pill strip)
		this._dragHandle = new DialogDragHandle();
		this._dialog.add_child(this._dragHandle);
		this._dragHandle.connect('drag-move', (_h, dx: number, dy: number) => this.moveBy(dx, dy));
		this._dragHandle.connect('drag-reset', () => {
			this._hasCustomDrag = false;
			this.updateFitConstraint();
		});

		// Unified Tab & Utility Bar
		this._tabBar = new DialogTabBar(ext);
		this._dialog.add_child(this._tabBar);
		this._tabBar.connect('tab-changed', (_bar, tab: string) => this.onTabChanged(tab as DialogTab));
		this._tabBar.connect('clear-history', this.confirmClearHistory.bind(this));
		this._tabBar.connect('open-settings', this.openSettings.bind(this));
		this._tabBar.connect('close', () => this.close());

		// Capture Paused / Incognito Banner
		this._pauseBanner = new St.BoxLayout({
			style_class: 'capture-banner',
			x_expand: true,
			visible: false,
		});
		this._dialog.add_child(this._pauseBanner);

		this._pauseLabel = new St.Label({
			style_class: 'banner-label',
			text: _('Incognito mode active — capture paused'),
			x_expand: true,
			y_align: Clutter.ActorAlign.CENTER,
		});
		this._pauseBanner.add_child(this._pauseLabel);

		const resumeButton = new St.Button({
			style_class: 'banner-btn',
			label: _('Resume'),
			can_focus: true,
		});
		resumeButton.connect('clicked', () => {
			this.ext.settings.set_boolean('incognito', false);
			this.ext.settings.set_boolean('capture-enabled', true);
		});
		this._pauseBanner.add_child(resumeButton);

		// Header / Search
		this._header = new ClipboardDialogHeader(ext);
		this._header.add_style_class_name('search-wrap');
		this._dialog.add_child(this._header);

		this._header.connect('open-settings', this.openSettings.bind(this));
		this._header.connect('clear-history', this.confirmClearHistory.bind(this));
		this._header.searchEntry.connect('search', (_entry, query: SearchQuery) => this.handleSearch(query));
		this._header.searchEntry.connect('activate', () => this.handleActivate());

		this._header.connect('notify::header-visible', () => {
			if (this._header.headerVisible) {
				this._dialog.add_style_class_name('show-header');
			} else {
				this._dialog.remove_style_class_name('show-header');
			}
		});

		// Scrollbox
		this._scrollView = new ClipboardScrollView(ext);
		this._scrollView.y_expand = true;
		this._dialog.add_child(this._scrollView);
		this._scrollView.connect('count-changed', (_sv, count: number) => this.updateSubCount(count));

		this._widthConstraint = new Clutter.BindConstraint({
			coordinate: Clutter.BindCoordinate.WIDTH,
			source: this._scrollView,
			enabled: false,
		});
		this._header.add_constraint(this._widthConstraint);

		// Picker Container
		this._pickerContainer = new St.Bin({
			x_expand: true,
			y_expand: true,
			x_align: Clutter.ActorAlign.FILL,
			y_align: Clutter.ActorAlign.FILL,
			visible: false,
		});
		this._dialog.add_child(this._pickerContainer);

		// Footer (kept only for horizontal mode)
		this._footer = new ClipboardDialogFooter(ext);
		this._dialog.add_child(this._footer);
		this._footer.connect('open-settings', this.openSettings.bind(this));
		this._footer.connect('clear-history', this.confirmClearHistory.bind(this));

		// Cursor position
		(Main.inputMethod as Clutter.InputMethod).connectObject(
			'cursor-location-changed',
			this.updateCursor.bind(this),
			this,
		);

		this._ibusManager = IBusManager.getIBusManager();
		this._ibusManager.connectObject(
			'focus-in',
			() => {
				if (!this._updateCursor) return;
				this._cursor = this._nextCursor;
				this._nextCursor = null;
			},
			'focus-out',
			() => (this._cursor = null),
			this,
		);

		// Bind properties
		// prettier-ignore
		this.ext.settings.connectObject(
			'changed::popup-position-mode', this.updatePosition.bind(this),
			'changed::show-at-pointer', this.updatePosition.bind(this),
			'changed::clipboard-orientation', this.updatePosition.bind(this),
			'changed::clipboard-position-vertical', this.updatePosition.bind(this),
			'changed::clipboard-position-horizontal', this.updatePosition.bind(this),
			'changed::popup-width', this.updatePosition.bind(this),
			'changed::clipboard-size', this.updatePosition.bind(this),
			'changed::card-density', this.updateDensity.bind(this),
			'changed::clipboard-margin-top', this.updateMargins.bind(this),
			'changed::clipboard-margin-bottom', this.updateMargins.bind(this),
			'changed::clipboard-margin-left', this.updateMargins.bind(this),
			'changed::clipboard-margin-right', this.updateMargins.bind(this),
			'changed::incognito', this.updatePauseBanner.bind(this),
			'changed::capture-enabled', this.updatePauseBanner.bind(this),
			'changed::visible-tabs', this.updateSearchFilterControls.bind(this),
			this);

		this.updatePosition();
		this.updateDensity();
		this.updateMargins();
		this.updatePauseBanner();
		this.updateSubCount(this._scrollView.visibleItemCount);
		this.updateSearchFilterControls();

		// Sync initial tab & search state (for exclude-pinned/exclude-tagged or hidden clipboard tab)
		if (this._tabBar.activeTab !== this._activeTab) {
			this.onTabChanged(this._tabBar.activeTab);
		} else {
			this.syncHistoryFilter();
		}
	}

	override destroy() {
		if (this._pickerDebounceId >= 0) {
			GLib.source_remove(this._pickerDebounceId);
			this._pickerDebounceId = -1;
		}
		this._dragHandle.stopDrag();
		(Main.inputMethod as Clutter.InputMethod).disconnectObject(this);
		this._ibusManager.disconnectObject(this);
		this.ext.settings.disconnectObject(this);

		for (const view of this._pickerViews.values()) {
			view.destroy();
		}
		this._pickerViews.clear();
		this._pickerFactories.clear();

		super.destroy();
	}

	get opened(): boolean {
		return this._open;
	}

	private set opened(value: boolean) {
		this._open = value;
		this.notify('opened');
	}

	public registerPickerView(tab: DialogTab, factory: () => PickerTabView): void {
		this._pickerFactories.set(tab, factory);
	}

	private isHistoryTab(tab: DialogTab = this._activeTab): boolean {
		return tab === DialogTab.Clipboard || tab === DialogTab.Pinned;
	}

	private getDefaultTab(): DialogTab {
		return this._tabBar.isTabVisible(DialogTab.Clipboard) ? DialogTab.Clipboard : this._tabBar.getFirstVisibleTab();
	}

	public openDefaultTab(): void {
		this._tabBar.activeTab = this.getDefaultTab();
		if (!this.opened) {
			this.open();
		} else {
			this.focusActiveTabContent();
		}
	}

	public openTab(tab: DialogTab): void {
		const targetTab = this._tabBar.isTabVisible(tab) ? tab : this._tabBar.getFirstVisibleTab();
		if (this.opened && this._activeTab === targetTab) {
			this.close();
			return;
		}

		this._tabBar.activeTab = targetTab;
		if (!this.opened) {
			this.open();
		} else {
			this.focusActiveTabContent();
		}
	}

	public toggle() {
		if (!this.opened) this.open();
		else this.close();
	}

	public open() {
		if (this.opened || this._closing) return;
		if ((Main.sessionMode as { isLocked?: boolean }).isLocked) return;

		if (!this._tabBar.isTabVisible(this._activeTab)) {
			this._tabBar.activeTab = this._tabBar.getFirstVisibleTab();
		}

		if (this.isHistoryTab()) {
			this.syncHistoryFilter();
		}

		this._updateCursor = false;
		this._nextCursor = this._cursor;
		this._hasCustomDrag = false;

		// Capture whether the focused application is a terminal
		this.ext.clipboardManager?.savePasteTarget();

		const grab = Main.pushModal(this, { actionMode: Shell.ActionMode.SYSTEM_MODAL }) as Clutter.Grab;
		// GNOME 50 (Mutter 18) removed get_seat_state()/GrabState in favor of is_revoked()
		const grabFailed =
			VERSION >= 50
				? (grab as Clutter.Grab & { is_revoked(): boolean }).is_revoked()
				: (grab as Clutter.Grab & { get_seat_state(): number }).get_seat_state() !== 3; // Clutter.GrabState.ALL
		if (grabFailed) {
			Main.popModal(grab);
			return;
		}

		this._grab = grab;
		const [tx, ty] = this.getTargetCoordinates();
		this._monitorConstraint.index = this.findMonitorForPoint(tx, ty);
		Main.layoutManager.emit('system-modal-opened');

		const animate = this.ext.settings.get_boolean('enable-animations');
		this.opened = true;
		global.compositor.disable_unredirect();

		if (!animate) {
			this._dialog.opacity = 255;
			this._dialog.translation_x = 0;
			this._dialog.translation_y = 0;
			this._dialog.scale_x = 1;
			this._dialog.scale_y = 1;
			this.show();
			return;
		}

		this._dialog.opacity = 0;
		this.show();

		const horizontal = this._orientation === Clutter.Orientation.HORIZONTAL;
		if (horizontal && this._dialog.y_align === Clutter.ActorAlign.START) {
			this._dialog.translation_y = -6;
			this._dialog.set_pivot_point(0.5, 0);
		} else if (horizontal && this._dialog.y_align === Clutter.ActorAlign.END) {
			this._dialog.translation_y = 6;
			this._dialog.set_pivot_point(0.5, 1);
		} else if (!horizontal && this._dialog.x_align === Clutter.ActorAlign.START) {
			this._dialog.translation_x = -6;
			this._dialog.set_pivot_point(0, 0.5);
		} else if (!horizontal && this._dialog.x_align === Clutter.ActorAlign.END) {
			this._dialog.translation_x = 6;
			this._dialog.set_pivot_point(1, 0.5);
		} else {
			this._dialog.translation_y = -6;
			this._dialog.set_pivot_point(0.5, 0);
		}

		let mode = Clutter.AnimationMode.LINEAR;
		if (VERSION >= 49) {
			mode = Clutter.AnimationMode.EASE_OUT_QUAD;
			this._dialog.scale_x = 0.96;
			this._dialog.scale_y = 0.96;
		}

		this._dialog.ease({
			opacity: 255,
			translationX: 0,
			translationY: 0,
			scaleX: 1,
			scaleY: 1,
			duration: ANIMATION_TIME,
			mode,
		});
	}

	public close(animate: boolean = true) {
		if (!this.opened) return;

		this._dragHandle.stopDrag();
		this._closing = true;
		this.opened = false;
		this._updateCursor = true;

		const focus = global.stage.get_key_focus();
		if (focus && (focus === this._dialog || this._dialog.contains(focus))) {
			global.stage.set_key_focus(null);
		}

		const finishClose = () => {
			if (this._grab) {
				Main.popModal(this._grab);
				this._grab = null;
			}
			this._closing = false;
			this.hide();
			global.compositor.enable_unredirect();
		};

		if (!animate || !this.ext.settings.get_boolean('enable-animations')) {
			finishClose();
			return;
		}

		let mode = Clutter.AnimationMode.LINEAR;
		let easeArgs: Partial<EasingParamsWithProperties> = {};
		if (VERSION >= 49) {
			mode = Clutter.AnimationMode.EASE_OUT_QUAD;
			easeArgs = {
				scaleX: 0.96,
				scaleY: 0.96,
			};

			const horizontal = this._orientation === Clutter.Orientation.HORIZONTAL;
			if (horizontal && this._dialog.y_align === Clutter.ActorAlign.START) {
				easeArgs.translationY = -6;
				this._dialog.set_pivot_point(0.5, 0);
			} else if (horizontal && this._dialog.y_align === Clutter.ActorAlign.END) {
				easeArgs.translationY = 6;
				this._dialog.set_pivot_point(0.5, 1);
			} else if (!horizontal && this._dialog.x_align === Clutter.ActorAlign.START) {
				easeArgs.translationX = -6;
				this._dialog.set_pivot_point(0, 0.5);
			} else if (!horizontal && this._dialog.x_align === Clutter.ActorAlign.END) {
				easeArgs.translationX = 6;
				this._dialog.set_pivot_point(1, 0.5);
			} else {
				easeArgs.translationY = -6;
				this._dialog.set_pivot_point(0.5, 0);
			}
		}

		this._dialog.ease({
			opacity: 0,
			...easeArgs,
			duration: ANIMATION_TIME,
			mode,
			onComplete: finishClose,
		});
	}

	public addEntry(entry: ClipboardEntry): void {
		let item;
		try {
			item = (() => {
				switch (entry.type) {
					case ItemType.Text:
						return new TextItem(this.ext, entry);
					case ItemType.Code:
						return new CodeItem(this.ext, entry);
					case ItemType.Image:
						return new ImageItem(this.ext, entry);
					case ItemType.File:
						return new FileItem(this.ext, entry);
					case ItemType.Files:
						return new FilesItem(this.ext, entry);
					case ItemType.Link:
						return new LinkItem(this.ext, entry);
					case ItemType.Character:
						return new CharacterItem(this.ext, entry);
					case ItemType.Color:
						return new ColorItem(this.ext, entry);
					default:
						return null;
				}
			})();

			if (!item) {
				this.ext.logger.error('Unknown item type', entry);
				return;
			}
		} catch (e) {
			this.ext.logger.error(e);
			return;
		}

		// Connect activation
		item.connectObject(
			'activate',
			() => {
				const swap = this.ext.settings.get_boolean('swap-copy-shortcut');
				this.emit(swap ? 'copy' : 'paste', entry);
				this.close();
			},
			'activate-shift',
			() => {
				const swap = this.ext.settings.get_boolean('swap-copy-shortcut');
				this.emit(swap ? 'paste' : 'copy', entry);
				this.close();
			},
			this,
		);

		this._scrollView.addItem(item);
	}

	public dialogShortcut() {
		const defaultTab = this.getDefaultTab();
		const behavior = this.ext.settings.get_enum('open-clipboard-dialog-behavior');
		if (behavior === OpenClipboardDialogBehavior.Toggle) {
			if (!this.opened) {
				this._tabBar.activeTab = defaultTab;
				this.open();
			} else if (this._activeTab !== defaultTab) {
				this._tabBar.activeTab = defaultTab;
				this.focusActiveTabContent();
			} else {
				this.close();
			}
		} else if (behavior === OpenClipboardDialogBehavior.OpenOrSelectNext) {
			if (!this.opened) {
				this._tabBar.activeTab = defaultTab;
				this.open();
			} else {
				this._scrollView.selectNextItem();
			}
		}
	}

	public clearEntries() {
		this._scrollView.clearItems();
	}

	private syncHistoryFilter() {
		this._scrollView.search(this._header.searchEntry.getCurrentQuery());
	}

	private onTabChanged(tab: DialogTab) {
		const wasHistoryTab = this.isHistoryTab();
		this._activeTab = tab;
		if (this._pickerDebounceId >= 0) {
			GLib.source_remove(this._pickerDebounceId);
			this._pickerDebounceId = -1;
		}

		const isHistoryTab = this.isHistoryTab(tab);
		if (wasHistoryTab !== isHistoryTab) {
			this._header.searchEntry.clearQuery(false);
		}

		this._tabBar.setClearVisible(isHistoryTab);
		this._scrollView.visible = isHistoryTab;
		this._pickerContainer.visible = !isHistoryTab;
		this.updatePauseBanner();

		this.updateSearchFilterControls();
		this._header.searchEntry.setForcePinned(tab === DialogTab.Pinned);

		if (isHistoryTab) {
			this.syncHistoryFilter();
			this._scrollView.vadjustment.value = 0;
			this.updateSearchHint();
		} else {
			const hints: Partial<Record<DialogTab, string>> = {
				[DialogTab.Emoji]: _('Search emojis...'),
				[DialogTab.Kaomoji]: _('Search kaomojis...'),
				[DialogTab.Symbols]: _('Search symbols...'),
			};
			this._header.searchEntry.setHintText(hints[tab] ?? _('Type to search'));

			let view = this._pickerViews.get(tab);
			if (!view) {
				const factory = this._pickerFactories.get(tab);
				if (factory) {
					view = factory();
					this._pickerViews.set(tab, view);
				}
			}

			if (view) {
				this._pickerContainer.set_child(view);
				view.setQuery(this._header.searchEntry.text);
			} else {
				this._pickerContainer.set_child(
					new St.Label({
						style_class: 'picker-empty',
						text: _('Loading...'),
						x_align: Clutter.ActorAlign.CENTER,
						y_align: Clutter.ActorAlign.CENTER,
					}),
				);
			}
		}

		if (this.opened) {
			this.focusActiveTabContent();
		}
	}

	private handleSearch(query: SearchQuery) {
		if (this.isHistoryTab()) {
			this._scrollView.search(query);
			return;
		}

		const view = this._pickerViews.get(this._activeTab);
		if (!view) return;

		if (this._pickerDebounceId >= 0) {
			GLib.source_remove(this._pickerDebounceId);
			this._pickerDebounceId = -1;
		}

		const text = query.query;
		if (text.length === 0) {
			view.setQuery('');
			return;
		}

		this._pickerDebounceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, PICKER_SEARCH_DEBOUNCE_MS, () => {
			this._pickerDebounceId = -1;
			view.setQuery(text);
			return GLib.SOURCE_REMOVE;
		});
	}

	private handleActivate() {
		if (this.isHistoryTab()) {
			this._scrollView.activateFirst();
			return;
		}

		const view = this._pickerViews.get(this._activeTab);
		view?.activateFirst();
	}

	private focusActiveTabContent() {
		if (this.isHistoryTab()) {
			if (!this._scrollView.navigate_focus(null, St.DirectionType.DOWN, false)) {
				this._header.updateHeader(true, false);
				this._header.searchEntry.grab_key_focus();
			}
			return;
		}

		const view = this._pickerViews.get(this._activeTab);
		if (!view?.focusFirst()) {
			this._header.updateHeader(true, false);
			this._header.searchEntry.grab_key_focus();
		}
	}

	private updatePauseBanner() {
		const isHistoryTab = this.isHistoryTab();
		const incognito = this.ext.settings.get_boolean('incognito');
		const captureEnabled = this.ext.settings.get_boolean('capture-enabled');

		this._pauseBanner.visible = isHistoryTab && (incognito || !captureEnabled);
		if (incognito) {
			this._pauseLabel.text = _('Incognito mode active — capture paused');
		} else if (!captureEnabled) {
			this._pauseLabel.text = _('Clipboard capture paused');
		}
	}

	private updateSearchFilterControls() {
		const isHistoryTab = this.isHistoryTab();
		const vertical = this._orientation === Clutter.Orientation.VERTICAL;
		const showPinInSearch = isHistoryTab && (!vertical || !this._tabBar.isTabVisible(DialogTab.Pinned));
		this._header.searchEntry.setFilterControlsVisible(isHistoryTab, showPinInSearch);
	}

	private updateSearchHint() {
		if (this._activeTab === DialogTab.Clipboard) {
			this._header.searchEntry.setHintText(
				this._itemCount > 0
					? _('Search %d items...').format(this._itemCount)
					: _('Search clipboard history...'),
			);
		} else if (this._activeTab === DialogTab.Pinned) {
			this._header.searchEntry.setHintText(
				this._itemCount > 0 ? _('Search %d pinned...').format(this._itemCount) : _('Search pinned items...'),
			);
		}
	}

	private updateSubCount(count: number) {
		this._itemCount = count;
		this._tabBar.setClearSensitive(count > 0);
		this.updateSearchHint();
	}

	private updateDensity() {
		const compact = this.ext.settings.get_enum('card-density') === CardDensity.Compact;
		if (compact) {
			this._dialog.add_style_class_name('compact');
		} else {
			this._dialog.remove_style_class_name('compact');
		}
	}

	private moveBy(dx: number, dy: number) {
		this._hasCustomDrag = true;
		const [sw, sh] = this.allocation.get_size();
		const [dw, dh] = this._dialog.allocation.get_size();
		this._fitConstraint.x = Math.clamp(this._fitConstraint.x + dx, 0, Math.max(0, sw - dw));
		this._fitConstraint.y = Math.clamp(this._fitConstraint.y + dy, 0, Math.max(0, sh - dh));
	}

	private openSettings() {
		this.close(false);
		this.ext.openOrFocusPreferences();
	}

	private confirmClearHistory() {
		if (!this.ext.settings.get_boolean('confirm-clear-history')) {
			this.emit('clear-history', ClipboardHistory.KeepPinnedAndTagged);
			return;
		}

		const dialog = new ConfirmClearHistoryDialog();
		dialog.connect('clear-history', (_dialog, history) => this.emit('clear-history', history));
		dialog.open();
	}

	private getTargetCoordinates(): [number, number] {
		const mode = this.ext.settings.get_enum('popup-position-mode');
		if (mode === PopupPositionMode.Cursor && this._cursor) {
			return this._cursor;
		}
		const [px, py] = global.get_pointer();
		return [px, py];
	}

	private findMonitorForPoint(x: number, y: number): number {
		const monitors = Main.layoutManager.monitors;
		for (let i = 0; i < monitors.length; i++) {
			const m = monitors[i]!;
			if (x >= m.x && x < m.x + m.width && y >= m.y && y < m.y + m.height) {
				return i;
			}
		}
		return global.display.get_current_monitor();
	}

	private updatePosition() {
		const mode = this.ext.settings.get_enum('popup-position-mode');
		const isFixed = mode === PopupPositionMode.Fixed;
		this._orientation = this.ext.settings.get_enum('clipboard-orientation');
		const positionVertical = this.ext.settings.get_enum('clipboard-position-vertical');
		const positionHorizontal = this.ext.settings.get_enum('clipboard-position-horizontal');
		const popupWidth = this.ext.settings.get_int('popup-width');
		const size = this.ext.settings.get_int('clipboard-size');

		this._scrollView.orientation = this._orientation;
		const vertical = this._orientation === Clutter.Orientation.VERTICAL;
		this._widthConstraint.enabled = false;
		this._fitConstraint.enabled = !isFixed;

		if (!isFixed) {
			this._dialog.x_align = Clutter.ActorAlign.CENTER;
			this._dialog.y_align = Clutter.ActorAlign.CENTER;
		} else {
			this._dialog.x_align = (positionHorizontal + 1) % 4;
			this._dialog.y_align = (positionVertical + 1) % 4;
		}

		if (!vertical) {
			this._dialog.add_style_class_name('horizontal');
			this._dialog.remove_style_class_name('vertical');

			this._dialog.width = size;
			this._dialog.height = -1;
		} else {
			this._dialog.remove_style_class_name('horizontal');
			this._dialog.add_style_class_name('vertical');

			this._dialog.width = popupWidth;
			this._dialog.height = size;
		}

		// Show compact Win11 chrome in vertical mode, preserve footer in horizontal mode
		this._dragHandle.visible = vertical;
		this._tabBar.visible = vertical;
		this._tabBar.setClearVisible(this.isHistoryTab());
		this._header.showButtons = !vertical;
		this._header.searchEntry.x_align = vertical ? Clutter.ActorAlign.FILL : Clutter.ActorAlign.CENTER;
		this.updateSearchFilterControls();
		this._footer.visible = !vertical;
	}

	private updateMargins() {
		const top = this.ext.settings.get_int('clipboard-margin-top');
		const right = this.ext.settings.get_int('clipboard-margin-right');
		const bottom = this.ext.settings.get_int('clipboard-margin-bottom');
		const left = this.ext.settings.get_int('clipboard-margin-left');

		this._dialog.set_style(`margin: ${top}px ${right}px ${bottom}px ${left}px;`);
	}

	private updateCursor(_source: Clutter.InputMethod, rect: Graphene.Rect) {
		if (isNaN(rect.get_x()) || isNaN(rect.get_y()) || !this._updateCursor) return;

		const p = rect.get_bottom_right();
		this._nextCursor = [p.x + 4, p.y + 4];
		this._cursor = [p.x + 4, p.y + 4];
	}

	private updateFitConstraint() {
		if (this._hasCustomDrag) return;
		const mode = this.ext.settings.get_enum('popup-position-mode');
		if (mode === PopupPositionMode.Fixed) return;

		const [tx, ty] = this.getTargetCoordinates();
		const monitorIdx = this.findMonitorForPoint(tx, ty);
		this._monitorConstraint.index = monitorIdx;

		const rect = Main.layoutManager.getWorkAreaForMonitor(monitorIdx);
		const node = this._dialog.get_theme_node();
		const [dw, dh] = this._dialog.get_preferred_size();
		const popupW = Math.max(dw, this._dialog.width);
		const popupH = Math.max(dh, this._dialog.height);

		if (mode === PopupPositionMode.Center) {
			this._fitConstraint.x = Math.max(8, Math.round((rect.width - popupW) / 2));
			this._fitConstraint.y = Math.max(8, Math.round((rect.height - popupH) / 2));
			return;
		}

		this._fitConstraint.x = Math.max(8, tx - rect.x - node.get_margin(St.Side.LEFT) + 1);
		this._fitConstraint.y = Math.max(8, ty - rect.y - node.get_margin(St.Side.TOP) + 1);
	}

	private shouldTriggerSearch(keysym: number) {
		if (keysym === Clutter.KEY_Multi_key) return true;
		if (keysym === Clutter.KEY_BackSpace) return true;

		const unicode = Clutter.keysym_to_unicode(keysym);
		if (unicode === 0) return false;

		return String.fromCharCode(unicode).trim().length > 0;
	}

	override vfunc_captured_event(event: Clutter.Event): boolean {
		if (event.type() === Clutter.EventType.KEY_PRESS) {
			const key = event.get_key_symbol();

			// Always switch visible tabs on Ctrl+Tab / Ctrl+Shift+Tab from any focused widget
			if (
				event.has_control_modifier() &&
				(key === Clutter.KEY_Tab || key === Clutter.KEY_KP_Tab || key === Clutter.KEY_ISO_Left_Tab)
			) {
				const backward = key === Clutter.KEY_ISO_Left_Tab || event.has_shift_modifier();
				if (this._tabBar.visible) {
					this._tabBar.cycleTab(backward ? -1 : 1);
					return Clutter.EVENT_STOP;
				}
			}

			// Allow Down arrow from the search entry to jump directly into the active tab's items
			if (
				(key === Clutter.KEY_Down || key === Clutter.KEY_KP_Down) &&
				global.stage.get_key_focus() === this._header.searchEntry.clutter_text
			) {
				if (this.isHistoryTab()) {
					if (this._scrollView.navigate_focus(this._header, St.DirectionType.DOWN, false)) {
						return Clutter.EVENT_STOP;
					}
				} else if (this._pickerViews.get(this._activeTab)?.focusFirst()) {
					return Clutter.EVENT_STOP;
				}
			}
		}

		return Clutter.EVENT_PROPAGATE;
	}

	override vfunc_key_press_event(event: Clutter.Event): boolean {
		const key = event.get_key_symbol();

		// Close on escape
		if (key === Clutter.KEY_Escape) {
			this.close();
			return Clutter.EVENT_STOP;
		}

		// Select item: ctrl + 0..9 (only on history tabs)
		const isNum = key >= Clutter.KEY_0 && key <= Clutter.KEY_9;
		if (
			this.isHistoryTab() &&
			event.has_control_modifier() &&
			(isNum || (key >= Clutter.KEY_KP_0 && key <= Clutter.KEY_KP_9))
		) {
			const i = isNum ? key - Clutter.KEY_1 : key - Clutter.KEY_KP_1;
			if (this._scrollView.selectItem((i + 10) % 10)) {
				this._header.updateHeader(false);
			}

			return Clutter.EVENT_STOP;
		}

		// Search on ctrl+f
		if (event.has_control_modifier() && key === Clutter.KEY_f) {
			this._header.updateHeader(true, false);
			this._header.searchEntry.grab_key_focus();
			return Clutter.EVENT_STOP;
		}

		// Trigger search
		if (!event.has_control_modifier() && this.shouldTriggerSearch(key)) {
			this._header.searchEntry.clutter_text.grab_key_focus();
			if (VERSION >= 51) {
				for (const action of this._header.searchEntry.clutter_text.get_actions()) {
					if (action instanceof Clutter.KeyController) {
						action.vfunc_handle_event(event);
					}
				}
				return Clutter.EVENT_STOP;
			}

			return this._header.searchEntry.clutter_text.event(event, false);
		}

		// Navigate
		if (VERSION < 51 && global.focus_manager.navigate_from_event) {
			if (global.focus_manager.navigate_from_event(event)) return Clutter.EVENT_STOP;
		} else {
			let direction: St.DirectionType | undefined;
			switch (key) {
				case Clutter.KEY_Up:
				case Clutter.KEY_KP_Up:
					direction = St.DirectionType.UP;
					break;
				case Clutter.KEY_Down:
				case Clutter.KEY_KP_Down:
					direction = St.DirectionType.DOWN;
					break;
				case Clutter.KEY_Left:
				case Clutter.KEY_KP_Left:
					direction = St.DirectionType.LEFT;
					break;
				case Clutter.KEY_Right:
				case Clutter.KEY_KP_Right:
					direction = St.DirectionType.RIGHT;
					break;
				case Clutter.KEY_Tab:
				case Clutter.KEY_KP_Tab:
					direction = event.has_shift_modifier()
						? St.DirectionType.TAB_BACKWARD
						: St.DirectionType.TAB_FORWARD;
					break;
				case Clutter.KEY_ISO_Left_Tab:
					direction = St.DirectionType.TAB_BACKWARD;
					break;
			}

			if (
				direction !== undefined &&
				this._dialog.navigate_focus(global.stage.get_key_focus(), direction, false)
			) {
				return Clutter.EVENT_STOP;
			}
		}

		return Clutter.EVENT_PROPAGATE;
	}

	override vfunc_button_press_event(event: Clutter.Event): boolean {
		const [x, y] = event.get_coords();
		if (this._dialog.get_transformed_extents().contains_point(new Graphene.Point({ x, y }))) {
			return Clutter.EVENT_PROPAGATE;
		}

		this.close();
		return Clutter.EVENT_STOP;
	}

	override vfunc_touch_event(event: Clutter.Event): boolean {
		if (event.type() !== Clutter.EventType.TOUCH_BEGIN) return Clutter.EVENT_PROPAGATE;

		const [x, y] = event.get_coords();
		if (this._dialog.get_transformed_extents().contains_point(new Graphene.Point({ x, y }))) {
			return Clutter.EVENT_PROPAGATE;
		}

		this.close();
		return Clutter.EVENT_STOP;
	}

	override vfunc_map(): void {
		super.vfunc_map();

		// Update fit constraint
		this.updateFitConstraint();

		// Navigate to active tab content
		this.focusActiveTabContent();
	}
}
