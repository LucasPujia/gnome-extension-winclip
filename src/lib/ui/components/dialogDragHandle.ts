import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import type CopyousExtension from '../../../extension.js';
import { registerClass } from '../../common/gjs.js';
import { Icon, loadIcon } from '../../common/icons.js';

const DRAG_POLL_INTERVAL_MS = 16;

@registerClass({
	Signals: {
		'close': {},
		'drag-move': { param_types: [GObject.TYPE_INT, GObject.TYPE_INT] },
		'drag-reset': {},
	},
})
export class DialogDragHandle extends St.BoxLayout {
	public readonly closeButton: St.Button;
	private _dragTimerId: number = -1;
	private _lastPointerX: number = 0;
	private _lastPointerY: number = 0;
	private _lastClickTime: number = 0;

	constructor(ext: CopyousExtension) {
		super({
			style_class: 'drag-bar',
			x_expand: true,
			reactive: false,
		});

		const leftSpacer = new St.Widget({ width: 24, height: 1 });
		this.add_child(leftSpacer);

		const pillBin = new St.Bin({
			x_expand: true,
			reactive: true,
			x_align: Clutter.ActorAlign.CENTER,
			y_align: Clutter.ActorAlign.CENTER,
			child: new St.Widget({ style_class: 'drag-pill' }),
		});
		this.add_child(pillBin);

		this.closeButton = new St.Button({
			style_class: 'drag-close',
			can_focus: true,
			accessible_name: _('Close'),
			child: new St.Icon({ gicon: loadIcon(ext, Icon.Close) }),
		});
		this.closeButton.connect('clicked', () => this.emit('close'));
		this.add_child(this.closeButton);

		pillBin.connect('button-press-event', (_actor, event: Clutter.Event) => {
			if (event.get_button() !== Clutter.BUTTON_PRIMARY) return Clutter.EVENT_PROPAGATE;

			const now = event.get_time();
			const doubleClickTime = Clutter.Settings.get_default()?.double_click_time ?? 400;
			if (now - this._lastClickTime < doubleClickTime) {
				this._lastClickTime = 0;
				this.stopDrag();
				this.emit('drag-reset');
				return Clutter.EVENT_STOP;
			}
			this._lastClickTime = now;

			const [px, py] = global.get_pointer();
			this._lastPointerX = px;
			this._lastPointerY = py;
			this.startDrag();
			return Clutter.EVENT_STOP;
		});

		pillBin.connect('button-release-event', () => {
			this.stopDrag();
			return Clutter.EVENT_PROPAGATE;
		});

		this.connect('hide', () => this.stopDrag());
	}

	private startDrag() {
		this.stopDrag();
		// GNOME 50 modal grabs do not reliably dispatch motion events to actors; poll pointer while button 1 is held.
		this._dragTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, DRAG_POLL_INTERVAL_MS, () => {
			const [px, py, mods] = global.get_pointer();
			if ((mods & Clutter.ModifierType.BUTTON1_MASK) === 0 || !this.mapped) {
				this._dragTimerId = -1;
				return GLib.SOURCE_REMOVE;
			}

			const dx = px - this._lastPointerX;
			const dy = py - this._lastPointerY;
			if (dx !== 0 || dy !== 0) {
				this._lastPointerX = px;
				this._lastPointerY = py;
				this.emit('drag-move', dx, dy);
			}
			return GLib.SOURCE_CONTINUE;
		});
	}

	public stopDrag() {
		if (this._dragTimerId >= 0) {
			GLib.source_remove(this._dragTimerId);
			this._dragTimerId = -1;
		}
	}

	override destroy() {
		this.stopDrag();
		super.destroy();
	}
}
