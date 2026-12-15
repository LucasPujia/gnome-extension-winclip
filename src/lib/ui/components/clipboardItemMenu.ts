import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import type CopyousExtension from '../../../extension.js';
import { ItemType, Tags } from '../../common/constants.js';
import { registerClass } from '../../common/gjs.js';
import { ClipboardEntry } from '../../database/database.js';
import { Shortcut } from '../../misc/shortcuts.js';
import { ActionPopupMenuSection, ActionPopupMenuSectionSignals } from './actionMenu.js';
import { EditDialog } from './editDialog.js';
import { ShortcutLabel } from './shortcutLabel.js';
import { TagsItem } from './tagsItem.js';

function canEdit(entry: ClipboardEntry): boolean {
	return entry.type === ItemType.Text || entry.type === ItemType.Code;
}

function canPastePlainText(entry: ClipboardEntry): boolean {
	return (
		entry.type === ItemType.Text ||
		entry.type === ItemType.Code ||
		entry.type === ItemType.Link ||
		entry.type === ItemType.Character ||
		entry.type === ItemType.Color
	);
}

function getFileParentUri(entry: ClipboardEntry): string | null {
	if (entry.type !== ItemType.File && entry.type !== ItemType.Files && entry.type !== ItemType.Image) {
		return null;
	}
	const firstUri = entry.content.split('\n')[0]?.trim();
	if (!firstUri) return null;
	try {
		return Gio.File.new_for_uri(firstUri).get_parent()?.get_uri() ?? null;
	} catch {
		return null;
	}
}

@registerClass()
class PopupMenuShortcutItem extends PopupMenu.PopupBaseMenuItem {
	private readonly _shortcutLabel: ShortcutLabel;

	constructor(
		private ext: CopyousExtension,
		text: string,
		shortcut: Shortcut,
	) {
		super();

		const label = new St.Label({
			text,
			y_expand: true,
			y_align: Clutter.ActorAlign.CENTER,
		});
		this.add_child(label);

		this._shortcutLabel = new ShortcutLabel(this.ext.settings.get_strv(shortcut)[0] ?? '', {
			x_expand: true,
			y_expand: true,
			x_align: Clutter.ActorAlign.END,
			y_align: Clutter.ActorAlign.CENTER,
			opacity: 180,
		});
		this.add_child(this._shortcutLabel);

		this.ext.settings.connectObject(
			`changed::${shortcut}`,
			() => (this._shortcutLabel.shortcut = this.ext.settings.get_strv(shortcut)[0] ?? ''),
			this,
		);
	}

	override destroy() {
		this.ext.settings.disconnectObject(this);

		super.destroy();
	}
}

export class ClipboardItemMenu extends PopupMenu.PopupMenu<ActionPopupMenuSectionSignals> {
	declare private _arrowAlignment: number;
	private _entry: ClipboardEntry | null = null;

	private readonly _tagsItem: TagsItem;
	private readonly _editSection: PopupMenu.PopupMenuSection;
	private readonly _pastePlainItem: PopupMenu.PopupMenuItem;
	private readonly _openLocationItem: PopupMenu.PopupMenuItem;
	private readonly _actionMenuSection: ActionPopupMenuSection;

	constructor(private ext: CopyousExtension) {
		super(Main.layoutManager.dummyCursor, 0, St.Side.TOP);

		this.actor.add_style_class_name('clipboard-item-menu');

		// Tags
		this._tagsItem = new TagsItem();
		this.addMenuItem(this._tagsItem);

		this._tagsItem.connect('tag-changed', () => this.close(BoxPointer.PopupAnimation.FADE));
		this._tagsItem.connect('notify::tag', () => {
			if (this._entry) {
				this._entry.tag = this._tagsItem.tag;
			}
		});

		this.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

		// Edit
		this._editSection = new PopupMenu.PopupMenuSection();
		this.addMenuItem(this._editSection);

		const menuItem = new PopupMenuShortcutItem(ext, _('Edit'), Shortcut.Edit);
		menuItem.connect('activate', () => {
			if (this._entry) this.edit(this._entry);
		});
		this._editSection.addMenuItem(menuItem);

		this._pastePlainItem = new PopupMenu.PopupMenuItem(_('Paste as Plain Text'));
		this._pastePlainItem.connect('activate', () => {
			if (this._entry) {
				this.emit('paste', this._entry.content);
				this.emit('activate', Clutter.get_current_event());
			}
		});
		this.addMenuItem(this._pastePlainItem);

		this._openLocationItem = new PopupMenu.PopupMenuItem(_('Open File Location'));
		this._openLocationItem.connect('activate', () => {
			const parentUri = this._entry ? getFileParentUri(this._entry) : null;
			if (parentUri) {
				Gio.AppInfo.launch_default_for_uri_async(parentUri, null, null, null);
				this.emit('activate', Clutter.get_current_event());
			}
		});
		this.addMenuItem(this._openLocationItem);

		// Action menu
		this._actionMenuSection = new ActionPopupMenuSection(ext);
		this.addMenuItem(this._actionMenuSection);

		this._actionMenuSection.connectObject(
			'activate',
			(_menu: unknown, e: Clutter.Event) => this.emit('activate', e),
			'copy',
			(_menu: unknown, s: string) => this.emit('copy', s),
			'paste',
			(_menu: unknown, s: string) => this.emit('paste', s),
			this,
		);

		// Add to ui
		Main.layoutManager.uiGroup.add_child(this.actor);
		this.actor.hide();

		this.actor.connect('captured-event', (_actor, event: Clutter.Event) => {
			if (event.type() === Clutter.EventType.KEY_PRESS) {
				const key = event.get_key_symbol();

				// Select tag with number
				if (key === Clutter.KEY_0) {
					this._tagsItem.tag = null;
					this.close(BoxPointer.PopupAnimation.FADE);
					return;
				}

				if (key >= Clutter.KEY_1 && key <= Clutter.KEY_9) {
					let tag = Tags[key - Clutter.KEY_1] ?? null;
					tag = this._tagsItem.tag === tag ? null : tag;
					this._tagsItem.tag = tag;
					this.close(BoxPointer.PopupAnimation.FADE);
					return;
				}

				// Allow action menu to be closed with the action menu shortcut
				const action = ext.shortcutsManager?.getShortcutForKeyBinding(key, event.get_state());

				if (action === Shortcut.Menu) {
					this.close(BoxPointer.PopupAnimation.FADE);
				}
			}
		});
	}

	set arrowAlignment(alignment: number) {
		this._arrowAlignment = alignment;
	}

	set entry(entry: ClipboardEntry) {
		this._entry = entry;
		this._actionMenuSection.entry = entry;

		this._tagsItem.tag = entry.tag;
		this._editSection.actor.visible = canEdit(entry);
		this._pastePlainItem.visible = canPastePlainText(entry);
		this._openLocationItem.visible = getFileParentUri(entry) !== null;
	}

	public edit(entry: ClipboardEntry) {
		if (canEdit(entry)) {
			const editDialog = new EditDialog(this.ext, entry);
			editDialog.open();
		}
	}

	public activateDefaultAction(entry: ClipboardEntry): boolean {
		return this._actionMenuSection.activateDefaultAction(entry);
	}

	public activateAction(entry: ClipboardEntry, id: string): boolean {
		return this._actionMenuSection.activateAction(entry, id);
	}
}
