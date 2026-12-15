import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';

import { registerClass } from '../../common/gjs.js';

@registerClass()
export class ConflictDialog extends ModalDialog.ModalDialog {
	private readonly _descLabel: St.Label;
	private readonly _descScroll: St.ScrollView;
	private _responded: boolean = false;

	constructor(
		title: string,
		desc: string,
		okLabel: string,
		cancelLabel: string,
		onApprove: () => void,
		onDecline?: () => void,
	) {
		super({ styleClass: 'winclip-conflict-dialog' });

		const messageBox = new St.BoxLayout({
			orientation: Clutter.Orientation.VERTICAL,
			x_expand: true,
			y_expand: true,
		});
		messageBox.style = 'spacing: 12px;';
		this.contentLayout.add_child(messageBox);

		const titleLabel = new St.Label({
			x_align: Clutter.ActorAlign.FILL,
			x_expand: true,
			text: title,
		});
		titleLabel.style = 'font-weight: 700; font-size: 13pt;';
		titleLabel.clutter_text.line_wrap = true;
		titleLabel.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
		titleLabel.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
		messageBox.add_child(titleLabel);

		this._descScroll = new St.ScrollView({
			overlay_scrollbars: true,
			hscrollbar_policy: St.PolicyType.NEVER,
			vscrollbar_policy: St.PolicyType.AUTOMATIC,
			x_expand: true,
			y_expand: true,
		});
		this._descScroll.style = 'max-height: 220px;';

		const descBox = new St.BoxLayout({
			orientation: Clutter.Orientation.VERTICAL,
			x_expand: true,
		});
		this._descLabel = new St.Label({
			x_align: Clutter.ActorAlign.FILL,
			x_expand: true,
			text: desc,
		});
		this._descLabel.clutter_text.line_wrap = true;
		this._descLabel.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
		this._descLabel.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
		descBox.add_child(this._descLabel);
		this._descScroll.set_child(descBox);
		messageBox.add_child(this._descScroll);

		this.setButtons([
			{
				label: cancelLabel,
				action: () => {
					if (this._responded) return;
					this._responded = true;
					this.close();
					onDecline?.();
				},
				key: Clutter.KEY_Escape,
			},
			{
				label: okLabel,
				action: () => {
					if (this._responded) return;
					this._responded = true;
					this.close();
					onApprove();
				},
			},
		]);
	}

	public setDescription(desc: string): void {
		if (this._descLabel.text === desc) return;
		this._descLabel.set_text(desc);
		this._descLabel.queue_relayout();
		this._descScroll.queue_relayout();
		this.contentLayout.queue_relayout();
	}
}
