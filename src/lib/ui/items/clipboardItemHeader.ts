import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import { Extension, gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';
import { formatTimeSpan } from 'resource:///org/gnome/shell/misc/dateUtils.js';

import { ActiveState } from '../../common/constants.js';
import { enumParamSpec, flagsParamSpec, registerClass } from '../../common/gjs.js';
import { Icon, loadIcon } from '../../common/icons.js';
import { HeaderControlsVisibility } from '../../common/settings.js';

export function formatCompactTimeSpan(datetime: GLib.DateTime): string {
	const now = GLib.DateTime.new_now_utc();
	const seconds = Math.max(0, now.to_unix() - datetime.to_unix());
	if (seconds < 60) return _('Now');
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h`;
	const days = Math.floor(hours / 24);
	if (days < 7) return `${days}d`;
	return datetime.to_local()?.format('%d %b') ?? '';
}

// https://gitlab.gnome.org/GNOME/gnome-shell/-/blob/main/js/ui/messageList.js#L277
@registerClass({
	Properties: {
		datetime: GObject.ParamSpec.boxed('datetime', null, null, GObject.ParamFlags.READWRITE, GLib.DateTime),
	},
})
export class TimeLabel extends St.Label {
	private _datetime: GLib.DateTime;
	private readonly _compact: boolean;

	constructor(compact: boolean = false) {
		super({
			style_class: compact ? 'card-time' : 'event-time',
			x_expand: compact,
			y_expand: true,
			x_align: compact ? Clutter.ActorAlign.END : Clutter.ActorAlign.START,
			y_align: Clutter.ActorAlign.END,
		});

		this._compact = compact;
		this.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;

		this._datetime = GLib.DateTime.new_now_utc();
	}

	get datetime() {
		return this._datetime;
	}

	set datetime(datetime) {
		if (!datetime || this._datetime.equal(datetime)) return;

		this._datetime = datetime;

		if (this.mapped) this._updateText();
		this.notify('datetime');
	}

	private _updateText() {
		this.text = this._compact ? formatCompactTimeSpan(this._datetime) : formatTimeSpan(this._datetime);
	}

	override vfunc_map() {
		this._updateText();

		super.vfunc_map();
	}
}

@registerClass({
	Properties: {
		'pinned': GObject.ParamSpec.boolean('pinned', null, null, GObject.ParamFlags.READWRITE, false),
		'datetime': GObject.ParamSpec.boxed('datetime', null, null, GObject.ParamFlags.READWRITE, GLib.DateTime),
		'force-delete': GObject.ParamSpec.boolean('force-delete', null, null, GObject.ParamFlags.READWRITE, true),
		'protect-pinned': GObject.ParamSpec.boolean('protect-pinned', null, null, GObject.ParamFlags.READWRITE, true),
		'header-visible': GObject.ParamSpec.boolean('header-visible', null, null, GObject.ParamFlags.READWRITE, true),
		'show-title': GObject.ParamSpec.boolean('show-title', null, null, GObject.ParamFlags.READWRITE, true),
		'controls-visibility': enumParamSpec(
			'controls-visibility',
			GObject.ParamFlags.READWRITE,
			HeaderControlsVisibility,
			HeaderControlsVisibility.Visible,
		),
		'active': flagsParamSpec('active', GObject.ParamFlags.READWRITE, ActiveState, ActiveState.None),
		'default-title': GObject.ParamSpec.string('default-title', null, null, GObject.ParamFlags.READWRITE, ''),
	},
	Signals: {
		delete: {},
	},
})
export class ClipboardItemHeader extends St.BoxLayout {
	private _forceDelete: boolean = false;
	private _protectPinned: boolean = true;
	private _headerVisible: boolean = true;
	private _controlsVisibility: HeaderControlsVisibility = HeaderControlsVisibility.Visible;
	private _active: ActiveState = ActiveState.None;
	private _defaultTitle: string = '';

	private readonly _headerIcon: St.Icon;
	private readonly _headerContent: St.BoxLayout;
	private readonly _headerTitle: St.Label;
	private readonly _timeLabel: TimeLabel;
	public buttons: St.BoxLayout;
	private readonly _deleteButton: St.Button;
	private readonly _pinButton: St.Button;
	private readonly _pinnedDot: St.Widget;

	constructor(ext: Extension, icon: Icon, title: string) {
		super({
			style_class: 'clipboard-item-header',
			y_align: Clutter.ActorAlign.START,
			x_expand: true,
			y_expand: false,
		});

		this._defaultTitle = title;

		this._headerIcon = new St.Icon({
			style_class: 'clipboard-item-header-icon',
			gicon: loadIcon(ext, icon),
			y_align: Clutter.ActorAlign.CENTER,
		});
		this.add_child(this._headerIcon);

		this._headerContent = new St.BoxLayout({
			style_class: 'clipboard-item-header-content',
			y_align: Clutter.ActorAlign.CENTER,
			x_expand: true,
		});
		this.add_child(this._headerContent);

		this._headerTitle = new St.Label({
			style_class: 'clipboard-item-title',
			text: title,
			y_align: Clutter.ActorAlign.END,
			min_width: 0,
		});
		this._headerTitle.clutter_text.ellipsize = Pango.EllipsizeMode.END;
		this._headerContent.add_child(this._headerTitle);

		this._timeLabel = new TimeLabel();
		this._headerContent.add_child(this._timeLabel);

		this.buttons = new St.BoxLayout({
			style_class: 'clipboard-item-header-buttons',
			x_align: Clutter.ActorAlign.END,
			y_align: Clutter.ActorAlign.CENTER,
			x_expand: true,
		});
		this.add_child(this.buttons);

		this._pinnedDot = new St.Widget({
			style_class: 'pinned-dot',
			y_align: Clutter.ActorAlign.CENTER,
			visible: false,
		});
		this.buttons.add_child(this._pinnedDot);

		this._deleteButton = new St.Button({
			style_class: 'clipboard-item-header-button',
			y_align: Clutter.ActorAlign.CENTER,
			child: new St.Icon({ gicon: loadIcon(ext, Icon.Delete) }),
		});
		this._deleteButton.connect('clicked', () => this.emit('delete'));
		this.buttons.add_child(this._deleteButton);

		this._pinButton = new St.Button({
			style_class: 'clipboard-item-header-button',
			y_align: Clutter.ActorAlign.CENTER,
			toggle_mode: true,
			child: new St.Icon({ gicon: loadIcon(ext, Icon.Pin) }),
		});
		this.buttons.add_child(this._pinButton);

		// Bind properties
		this.bind_property('pinned', this._pinButton, 'checked', GObject.BindingFlags.BIDIRECTIONAL);
	}

	get pinned() {
		return this._pinButton.checked;
	}

	set pinned(pinned) {
		this._pinButton.checked = pinned;
		this.updateHeaderControls();
		this.notify('pinned');
	}

	get datetime() {
		return this._timeLabel.datetime;
	}

	set datetime(datetime) {
		this._timeLabel.datetime = datetime;
		this.notify('datetime');
	}

	get forceDelete() {
		return this._forceDelete;
	}

	set forceDelete(forceDelete) {
		this._forceDelete = forceDelete;
		this.updateHeaderControls();
		this.notify('force-delete');
	}

	get protectPinned() {
		return this._protectPinned;
	}

	set protectPinned(protectPinned) {
		this._protectPinned = protectPinned;
		this.updateHeaderControls();
		this.notify('protect-pinned');
	}

	get headerVisible() {
		return this._headerVisible;
	}

	set headerVisible(headerVisible) {
		if (this._headerVisible === headerVisible) return;

		this._headerVisible = headerVisible;
		this.notify('header-visible');

		this.y_expand = !headerVisible;
		this._headerIcon.visible = headerVisible;
		this._headerContent.visible = headerVisible;
		this.updateHeaderControls();
	}

	get showTitle() {
		return this._headerTitle.visible;
	}

	set showTitle(showTitle) {
		this._headerTitle.visible = showTitle;
		this.notify('show-title');
	}

	get controlsVisibility() {
		return this._controlsVisibility;
	}

	set controlsVisibility(controlsVisibility) {
		this._controlsVisibility = controlsVisibility;
		this.updateHeaderControls();
		this.notify('controls-visibility');
	}

	get active() {
		return this._active;
	}

	set active(active) {
		this._active = active;
		this.updateHeaderControls();
		this.notify('active');
	}

	get defaultTitle() {
		return this._defaultTitle;
	}

	set defaultTitle(defaultTitle) {
		if (this._defaultTitle === defaultTitle) return;

		this._defaultTitle = defaultTitle;
		this._headerTitle.text = defaultTitle;
		this.notify('default-title');
	}

	get controlsVisible(): boolean {
		return this._pinButton.visible || this._deleteButton.visible;
	}

	private updateHeaderControls() {
		let visible = true;
		if (this._controlsVisibility === HeaderControlsVisibility.VisibleOnHover) {
			visible = this.active !== ActiveState.None;
		} else if (this._controlsVisibility === HeaderControlsVisibility.Hidden) {
			visible = false;
		}

		let deleteVisible = true;
		if (this._protectPinned && this.pinned && !this._forceDelete) {
			deleteVisible = false;
		}

		const showPinButton = visible || (this.pinned && this._headerVisible);
		this._pinButton.visible = showPinButton;
		this._pinnedDot.visible = this.pinned && !showPinButton;
		this._deleteButton.visible = visible && deleteVisible;
	}
}
