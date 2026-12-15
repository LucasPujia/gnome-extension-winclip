import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type CopyousExtension from '../../extension.js';
import { instanceofAction, instanceofActionSubmenu, loadConfig } from '../common/actions.js';
import { getActionsConfigPath } from '../common/constants.js';
import { registerClass } from '../common/gjs.js';
import type { SignalMethods } from '../common/gjs.js';
import { ConflictDialog } from '../ui/components/conflictDialog.js';
import { KeybindConflict, KeybindConflictResolver, acceleratorId, formatAccelerator } from './keybindConflict.js';

const FALLBACK_CLIPBOARD_ACCEL = '<Super><Shift>v';
const FALLBACK_EMOJI_ACCEL = '<Super><Shift>period';
const MAX_GRAB_RETRIES = 10;
const GRAB_RETRY_MS = 100;

export const Shortcut = {
	Open: 'open-clipboard-dialog-shortcut',
	OpenEmoji: 'open-emoji-picker-shortcut',
	Incognito: 'toggle-incognito-mode-shortcut',

	Pin: 'pin-item-shortcut',
	Delete: 'delete-item-shortcut',
	Edit: 'edit-item-shortcut',
	EditTitle: 'edit-title-shortcut',
	Menu: 'open-menu-shortcut',
	TogglePinnedSearch: 'toggle-pinned-search-shortcut',
} as const;

export type Shortcut = (typeof Shortcut)[keyof typeof Shortcut];

@registerClass({
	Properties: {
		shortcuts: GObject.ParamSpec.boxed('shortcuts', null, null, GObject.ParamFlags.READWRITE, GLib.strv_get_type()),
	},
})
class ShortcutBinding extends GObject.Object {
	private _shortcuts: string[] = [];

	constructor(settings: Gio.Settings, key: Shortcut) {
		super();

		settings.bind(key, this, 'shortcuts', Gio.SettingsBindFlags.DEFAULT);
	}

	public get shortcuts(): string[] {
		return this._shortcuts;
	}

	public set shortcuts(value: string[]) {
		this._shortcuts = value;
		this.notify('shortcuts');
	}
}

const ShortcutManagerSignals = {
	'open-clipboard-dialog': {},
	'open-emoji-picker': {},
	'toggle-incognito-mode': {},
} as const;

type GlobalShortcutKey = typeof Shortcut.Open | typeof Shortcut.OpenEmoji | typeof Shortcut.Incognito;

interface GrabbedAction {
	actionId: number;
	signal: keyof typeof ShortcutManagerSignals;
}

@registerClass({
	Properties: {
		shift: GObject.ParamSpec.boolean('shift', null, null, GObject.ParamFlags.READABLE, false),
	},
	Signals: ShortcutManagerSignals,
})
export class ShortcutManager extends GObject.Object {
	declare emit: SignalMethods<this, typeof ShortcutManagerSignals>['emit'];

	private _actor: Clutter.Actor | null;

	private _shortcuts: { [shortcut in Shortcut]?: ShortcutBinding } = {};
	private _actions: { [shortcut in string]: string } = {};
	private _shiftL: boolean = false;
	private _shiftR: boolean = false;

	private _monitor: Gio.FileMonitor;

	private _conflictResolver: KeybindConflictResolver;
	private _grabbed = new Map<string, GrabbedAction>();
	private _actionHandlers = new Map<number, keyof typeof ShortcutManagerSignals>();
	private _accelSignalId: number = 0;
	private _retryTimerId: number = -1;
	private _retryCount: number = 0;
	private _startupCompleteId: number = 0;
	private _conflictDialog: ConflictDialog | null = null;
	private _declinedConflicts = new Set<string>();
	private _destroyed: boolean = false;

	constructor(
		private ext: CopyousExtension,
		actor: Clutter.Actor,
	) {
		super();

		this._conflictResolver = new KeybindConflictResolver();
		this._conflictResolver.watch(() => this.syncGlobalShortcuts());

		this._accelSignalId = global.display.connect('accelerator-activated', (_display, action: number) => {
			const signal = this._actionHandlers.get(action);
			if (signal) this.emit(signal);
		});

		this.registerShortcut(Shortcut.Pin);
		this.registerShortcut(Shortcut.Delete);
		this.registerShortcut(Shortcut.Edit);
		this.registerShortcut(Shortcut.EditTitle);
		this.registerShortcut(Shortcut.Menu);
		this.registerShortcut(Shortcut.TogglePinnedSearch);

		this.ext.settings.connectObject(
			`changed::${Shortcut.Open}`,
			this.syncGlobalShortcuts.bind(this),
			`changed::${Shortcut.OpenEmoji}`,
			this.syncGlobalShortcuts.bind(this),
			`changed::${Shortcut.Incognito}`,
			this.syncGlobalShortcuts.bind(this),
			'changed::shortcut-conflict-approvals',
			this.syncGlobalShortcuts.bind(this),
			this,
		);

		this._actor = actor;
		actor.connectObject(
			'key-press-event',
			this.keyPressEvent.bind(this),
			'key-release-event',
			this.keyReleaseEvent.bind(this),
			'hide',
			this.hideEvent.bind(this),
			'destroy',
			() => (this._actor = null),
			this,
		);

		this._monitor = getActionsConfigPath(ext).monitor(Gio.FileMonitorFlags.NONE, null);
		this._monitor.connectObject(
			'changed',
			async (_source: unknown, _file: unknown, _otherFile: unknown, eventType: Gio.FileMonitorEvent) => {
				if (eventType === Gio.FileMonitorEvent.CHANGES_DONE_HINT) {
					await this.updateActions();
				}
			},
			this,
		);
		this.updateActions(true).catch(() => {});

		this.syncGlobalShortcuts();
	}

	private getGlobalShortcuts(): { key: GlobalShortcutKey; signal: keyof typeof ShortcutManagerSignals }[] {
		return [
			{ key: Shortcut.Open, signal: 'open-clipboard-dialog' },
			{ key: Shortcut.OpenEmoji, signal: 'open-emoji-picker' },
			{ key: Shortcut.Incognito, signal: 'toggle-incognito-mode' },
		];
	}

	public getConflicts(): KeybindConflict[] {
		const accels = this.getGlobalShortcuts().flatMap(({ key }) => this.ext.settings.get_strv(key));
		return this._conflictResolver.findConflicts(accels);
	}

	private syncGlobalShortcuts(): void {
		if (this._destroyed) return;

		const entries: { key: GlobalShortcutKey; signal: keyof typeof ShortcutManagerSignals; accel: string }[] = [];
		const seenIds = new Set<string>();
		for (const { key, signal } of this.getGlobalShortcuts()) {
			for (const accel of this.ext.settings.get_strv(key)) {
				const id = acceleratorId(accel);
				if (!id || seenIds.has(id)) continue;
				seenIds.add(id);
				entries.push({ key, signal, accel });
			}
		}

		const accels = entries.map((e) => e.accel);
		const conflicts = this._conflictResolver.findConflicts(accels);
		const approvals = new Set(this.ext.settings.get_strv('shortcut-conflict-approvals'));
		const unapproved = conflicts.filter((c) => !approvals.has(c.id));
		const blockedIds = new Set(unapproved.map((c) => acceleratorId(c.accel)));

		this._conflictResolver.sync(accels, approvals);

		const desiredMap = new Map<string, { accel: string; signal: keyof typeof ShortcutManagerSignals }>();
		for (const entry of entries) {
			const id = acceleratorId(entry.accel);
			if (!blockedIds.has(id)) {
				desiredMap.set(id, { accel: entry.accel, signal: entry.signal });
			}
		}

		// Ungrab removed or changed accelerators
		for (const [id, grabbed] of this._grabbed) {
			const next = desiredMap.get(id);
			if (!next || next.signal !== grabbed.signal) {
				global.display.ungrab_accelerator(grabbed.actionId);
				this._actionHandlers.delete(grabbed.actionId);
				this._grabbed.delete(id);
			}
		}

		// Grab missing non-blocked accelerators
		let needsRetry = false;
		for (const [id, desired] of desiredMap) {
			if (this._grabbed.has(id)) continue;
			const actionId = global.display.grab_accelerator(desired.accel, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT);
			if (actionId === Number(Meta.KeyBindingAction.NONE)) {
				needsRetry = true;
				continue;
			}
			const name = Meta.external_binding_name_for_action(actionId);
			Main.wm.allowKeybinding(name, Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP);
			this._grabbed.set(id, { actionId, signal: desired.signal });
			this._actionHandlers.set(actionId, desired.signal);
		}

		if (needsRetry && this._retryCount < MAX_GRAB_RETRIES) {
			this.scheduleGrabRetry();
		} else if (!needsRetry) {
			this.clearRetryTimer();
			this._retryCount = 0;
		}

		const pending = unapproved.filter((c) => !this._declinedConflicts.has(c.id));
		if (pending.length > 0) {
			this.promptConflicts(pending);
		} else if (this._conflictDialog) {
			this._conflictDialog.close();
		}
	}

	private scheduleGrabRetry(): void {
		if (this._retryTimerId >= 0 || this._destroyed) return;
		this._retryTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, GRAB_RETRY_MS, () => {
			this._retryTimerId = -1;
			this._retryCount++;
			this.syncGlobalShortcuts();
			return GLib.SOURCE_REMOVE;
		});
	}

	private clearRetryTimer(): void {
		if (this._retryTimerId >= 0) {
			GLib.source_remove(this._retryTimerId);
			this._retryTimerId = -1;
		}
	}

	private promptConflicts(conflicts: KeybindConflict[]): void {
		const lm = Main.layoutManager as unknown as {
			_startingUp?: boolean;
			connect: (s: string, cb: () => void) => number;
			disconnect: (id: number) => void;
		};
		if (lm._startingUp) {
			if (this._startupCompleteId === 0) {
				this._startupCompleteId = lm.connect('startup-complete', () => {
					if (this._startupCompleteId > 0) {
						lm.disconnect(this._startupCompleteId);
						this._startupCompleteId = 0;
					}
					this.syncGlobalShortcuts();
				});
			}
			return;
		}

		const lines = conflicts.map((c) => `• ${formatAccelerator(c.accel)} → ${c.label}`);
		const desc = _(
			'The following system shortcuts conflict with WinClip:\n\n%s\n\nWinClip can temporarily override them and restore your original system shortcuts automatically when disabled.',
		).format(lines.join('\n'));

		if (this._conflictDialog) {
			this._conflictDialog.setDescription(desc);
			return;
		}

		const dlg = new ConflictDialog(
			_('WinClip Shortcut Conflict'),
			desc,
			_('Use WinClip Shortcuts'),
			_('Keep System Shortcuts'),
			() => {
				const existing = new Set(this.ext.settings.get_strv('shortcut-conflict-approvals'));
				for (const c of conflicts) existing.add(c.id);
				this.ext.settings.set_strv('shortcut-conflict-approvals', [...existing]);
			},
			() => this.declineConflicts(conflicts),
		);

		this._conflictDialog = dlg;
		dlg.connect('closed', () => {
			if (this._conflictDialog === dlg) {
				this._conflictDialog = null;
			}
		});

		if (!dlg.open()) {
			if (this._conflictDialog === dlg) this._conflictDialog = null;
			dlg.destroy();
		}
	}

	private declineConflicts(conflicts: KeybindConflict[]): void {
		const conflictAccelIds = new Set(conflicts.map((c) => acceleratorId(c.accel)));
		let changedFallback = false;

		const clipboardAccels = this.ext.settings.get_strv(Shortcut.Open);
		if (
			clipboardAccels.some((a) => conflictAccelIds.has(acceleratorId(a))) &&
			!clipboardAccels.includes(FALLBACK_CLIPBOARD_ACCEL) &&
			this.ext.settings.is_writable(Shortcut.Open)
		) {
			this.ext.settings.set_strv(Shortcut.Open, [FALLBACK_CLIPBOARD_ACCEL]);
			changedFallback = true;
		}

		const emojiAccels = this.ext.settings.get_strv(Shortcut.OpenEmoji);
		if (
			emojiAccels.some((a) => conflictAccelIds.has(acceleratorId(a))) &&
			!emojiAccels.includes(FALLBACK_EMOJI_ACCEL) &&
			this.ext.settings.is_writable(Shortcut.OpenEmoji)
		) {
			this.ext.settings.set_strv(Shortcut.OpenEmoji, [FALLBACK_EMOJI_ACCEL]);
			changedFallback = true;
		}

		if (!changedFallback) {
			for (const c of conflicts) {
				this._declinedConflicts.add(c.id);
			}
		}

		Main.notify(
			_('WinClip'),
			changedFallback
				? _('System shortcuts were kept. WinClip switched conflicting shortcuts to Shift+Super fallback.')
				: _('System shortcuts were kept. You can customize WinClip shortcuts in Preferences.'),
		);

		this.syncGlobalShortcuts();
	}

	private registerShortcut(key: Shortcut) {
		this._shortcuts[key] = new ShortcutBinding(this.ext.settings as Gio.Settings, key);
	}

	private keyPressEvent(_actor: Clutter.Actor, event: Clutter.Event) {
		const key = event.get_key_symbol();
		if (key === Clutter.KEY_Shift_L) {
			this._shiftL = true;
			this.notify('shift');
		} else if (key === Clutter.KEY_Shift_R) {
			this._shiftR = true;
			this.notify('shift');
		}
	}

	private keyReleaseEvent(_actor: Clutter.Actor, event: Clutter.Event) {
		const key = event.get_key_symbol();
		if (key === Clutter.KEY_Shift_L) {
			this._shiftL = false;
			this.notify('shift');
		} else if (key === Clutter.KEY_Shift_R) {
			this._shiftR = false;
			this.notify('shift');
		}
	}

	private hideEvent(_actor: Clutter.Actor) {
		this._shiftL = false;
		this._shiftR = false;
		this.notify('shift');
	}

	private async updateActions(save: boolean = false) {
		this._actions = {};

		const actions = await loadConfig(this.ext, save);
		for (const action of actions.actions) {
			if (instanceofActionSubmenu(action)) {
				for (const subAction of action.actions) {
					for (const shortcut of subAction.shortcut ?? []) {
						this._actions[shortcut] = subAction.id;
					}
				}
			} else if (instanceofAction(action)) {
				for (const shortcut of action.shortcut ?? []) {
					this._actions[shortcut] = action.id;
				}
			}
		}
	}

	get shift(): boolean {
		return this._shiftL || this._shiftR;
	}

	public getShortcutForKeyBinding(keyval: number, mask: Clutter.ModifierType): Shortcut | null {
		const accelerator = ShortcutManager.acceleratorName(mask, keyval);
		for (const [key, binding] of Object.entries(this._shortcuts)) {
			if (binding.shortcuts.includes(accelerator)) return key as Shortcut;
		}
		return null;
	}

	public getActionForKeyBinding(keyval: number, mask: Clutter.ModifierType): string | null {
		const accelerator = ShortcutManager.acceleratorName(mask, keyval);
		return this._actions[accelerator] ?? null;
	}

	public destroy(): void {
		this._destroyed = true;
		this.clearRetryTimer();

		if (this._startupCompleteId > 0) {
			(Main.layoutManager as unknown as { disconnect: (id: number) => void }).disconnect(this._startupCompleteId);
			this._startupCompleteId = 0;
		}

		if (this._conflictDialog) {
			const dlg = this._conflictDialog;
			this._conflictDialog = null;
			dlg.destroy();
		}

		if (this._accelSignalId > 0) {
			global.display.disconnect(this._accelSignalId);
			this._accelSignalId = 0;
		}

		for (const grabbed of this._grabbed.values()) {
			global.display.ungrab_accelerator(grabbed.actionId);
		}
		this._grabbed.clear();
		this._actionHandlers.clear();

		this._conflictResolver.destroy();

		this.ext.settings.disconnectObject(this);
		this._shortcuts = {};
		this._actor?.disconnectObject(this);
		this._monitor?.disconnectObject(this);
		this._monitor.cancel();
	}

	private static acceleratorName(mask: Clutter.ModifierType, keyval: number): string {
		const accelerator = Meta.accelerator_name(mask, keyval);
		return accelerator.replace(/Alt_[LR]|ISO_Level3_Shift$/g, 'Alt');
	}
}
