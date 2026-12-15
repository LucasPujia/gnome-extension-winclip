// Resolves keybinding collisions between WinClip shortcuts and system bindings
// (GNOME Shell, WM/Mutter, media-keys including custom shortcuts, and IBus).
//
// Strategy: snapshot each target binding's original accelerators on first touch,
// strip only accelerators approved by the user, and restore exact original values
// on disable while preserving any external user edits made in GNOME Settings.
import Gio from 'gi://Gio';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

const SHELL_KEYBINDINGS_SCHEMA = 'org.gnome.shell.keybindings';
const MESSAGE_TRAY_KEY = 'toggle-message-tray';
const IBUS_EMOJI_SCHEMA = 'org.freedesktop.ibus.panel.emoji';
const IBUS_EMOJI_KEY = 'hotkey';

const SYSTEM_KEYBINDING_SCHEMAS = [
	SHELL_KEYBINDINGS_SCHEMA,
	'org.gnome.desktop.wm.keybindings',
	'org.gnome.mutter.keybindings',
	'org.gnome.mutter.wayland.keybindings',
	'org.gnome.settings-daemon.plugins.media-keys',
];

const CUSTOM_BINDING_PATH_REGEX =
	/^\/org\/gnome\/settings-daemon\/plugins\/media-keys\/custom-keybindings\/[A-Za-z0-9_./-]+\/$/;

const MOD_ALIASES: Record<string, string> = {
	primary: 'ctrl',
	control: 'ctrl',
	mod4: 'super',
	mod1: 'alt',
};

const KEY_ALIASES: Record<string, string> = {
	'.': 'period',
	',': 'comma',
	';': 'semicolon',
	'>': 'greater',
	'<': 'less',
	':': 'colon',
	'/': 'slash',
	' ': 'space',
};

const DISPLAY_KEY_MAP: Record<string, string> = {
	period: '.',
	comma: ',',
	semicolon: ';',
	greater: '>',
	less: '<',
	colon: ':',
	slash: '/',
	minus: '-',
	equal: '=',
	plus: '+',
};

export interface KeybindConflict {
	id: string;
	label: string;
	accel: string;
}

export function acceleratorId(accel: string): string {
	if (!accel || typeof accel !== 'string') return '';

	const modifiers = [
		...new Set(
			(accel.match(/<[^>]+>/g) ?? []).map((value) => {
				const name = value.slice(1, -1).toLowerCase();
				return MOD_ALIASES[name] ?? name;
			}),
		),
	].sort();

	let key = accel.replace(/<[^>]+>/g, '').toLowerCase();
	key = KEY_ALIASES[key] ?? key;
	if (modifiers.includes('shift') && key === 'greater') {
		key = 'period';
	}

	return `${modifiers.join('+')}:${key}`;
}

export function formatAccelerator(accel: string): string {
	if (!accel || typeof accel !== 'string') return '';

	const mods = (accel.match(/<[^>]+>/g) ?? []).map((value) => {
		const raw = value.slice(1, -1);
		const lower = raw.toLowerCase();
		if (lower === 'primary' || lower === 'control' || lower === 'ctrl') return 'Ctrl';
		if (lower === 'mod4' || lower === 'super') return 'Super';
		if (lower === 'mod1' || lower === 'alt') return 'Alt';
		if (lower === 'shift') return 'Shift';
		return raw.charAt(0).toUpperCase() + raw.slice(1);
	});

	let key = accel.replace(/<[^>]+>/g, '');
	const lowerKey = key.toLowerCase();
	if (lowerKey === 'space') {
		key = _('Space');
	} else {
		key = DISPLAY_KEY_MAP[lowerKey] ?? (key.length === 1 ? key.toUpperCase() : key);
	}

	return [...mods, key].filter(Boolean).join('+');
}

interface TargetOptions {
	settings?: Gio.Settings;
	schema?: Gio.SettingsSchema;
	path?: string;
	label?: string;
}

class Target {
	public readonly schemaId: string;
	public readonly key: string;
	public readonly path: string | null;
	public readonly settings: Gio.Settings | null;
	public readonly ownsSettings: boolean;
	public readonly single: boolean;
	public label: string;
	public active: boolean = true;
	public original: string[] | null = null;
	public effective: string[] | null = null;
	public changedId: number = 0;

	constructor(schemaId: string, key: string, options: TargetOptions = {}) {
		this.schemaId = schemaId;
		this.key = key;
		this.path = options.path ?? null;

		const resolvedSchema = options.schema ?? Gio.SettingsSchemaSource.get_default()?.lookup(schemaId, true) ?? null;
		const pathValid = resolvedSchema
			? this.path
				? resolvedSchema.get_path() === null
				: resolvedSchema.get_path() !== null
			: false;
		const valueType =
			resolvedSchema && pathValid && resolvedSchema.has_key(key)
				? resolvedSchema.get_key(key).get_value_type().dup_string()
				: null;
		const hasKey = valueType === 's' || valueType === 'as';

		if (hasKey && resolvedSchema) {
			this.settings =
				options.settings ??
				new Gio.Settings(
					this.path
						? { settings_schema: resolvedSchema, path: this.path }
						: { settings_schema: resolvedSchema },
				);
		} else {
			this.settings = null;
		}

		this.ownsSettings = Boolean(this.settings && !options.settings);
		this.single = valueType === 's';
		this.label =
			options.label || (hasKey && resolvedSchema ? resolvedSchema.get_key(key).get_summary() : '') || key;
	}

	get available(): boolean {
		return this.settings !== null;
	}

	read(): string[] {
		if (!this.settings) return [];
		return this.single
			? [this.settings.get_string(this.key)].filter((v): v is string => Boolean(v))
			: this.settings.get_strv(this.key);
	}

	write(values: string[]): void {
		if (!this.settings) return;
		if (this.single) this.settings.set_string(this.key, values[0] ?? '');
		else this.settings.set_strv(this.key, values);
	}

	conflictId(accel: string): string {
		return `${this.schemaId}|${this.path ?? ''}|${this.key}|${acceleratorId(accel)}`;
	}

	snapshot(): void {
		this.original = this.read();
	}

	refresh(): void {
		if (!this.original) this.snapshot();
		if (!this.effective || !this.original) return;

		const current = this.read();
		if (JSON.stringify(current) !== JSON.stringify(this.effective)) {
			if (this.single && current.length > 0) {
				this.original = current;
			} else {
				const effectiveIds = new Set(this.effective.map(acceleratorId));
				const currentIds = new Set(current.map(acceleratorId));
				const removed = this.original.filter((a) => !effectiveIds.has(acceleratorId(a)));
				this.original = [...current, ...removed.filter((a) => !currentIds.has(acceleratorId(a)))];
			}
		}
	}

	apply(claimed: Set<string>): void {
		this.refresh();
		if (!this.original) return;

		const effective = this.original.filter((a) => !claimed.has(acceleratorId(a)));
		if (JSON.stringify(this.read()) !== JSON.stringify(effective)) {
			this.write(effective);
		}
		this.effective = effective;
	}

	restore(): void {
		if (!this.original) return;

		const current = this.read();
		const unchanged = JSON.stringify(current) === JSON.stringify(this.effective);
		let next: string[];
		if (unchanged) {
			next = this.original;
		} else if (this.single && current.length > 0) {
			next = current;
		} else {
			const effectiveIds = new Set((this.effective ?? []).map(acceleratorId));
			const currentIds = new Set(current.map(acceleratorId));
			const removed = this.original.filter((a) => !effectiveIds.has(acceleratorId(a)));
			next = [...current, ...removed.filter((a) => !currentIds.has(acceleratorId(a)))];
		}

		if (JSON.stringify(current) !== JSON.stringify(next)) {
			this.write(next);
		}
		this.original = null;
		this.effective = null;
	}
}

export class KeybindConflictResolver {
	private _targets: Target[] = [];
	private _schemaSettings: { settings: Gio.Settings; changedId: number }[] = [];
	private _media: Gio.Settings | null = null;
	private _applying: boolean = false;
	private _onChange: (() => void) | null = null;

	constructor() {
		const source = Gio.SettingsSchemaSource.get_default();
		if (!source) return;

		for (const schemaId of SYSTEM_KEYBINDING_SCHEMAS) {
			const schema = source.lookup(schemaId, true);
			if (!schema) continue;

			const settings = new Gio.Settings({ settings_schema: schema });
			this._schemaSettings.push({ settings, changedId: 0 });
			if (
				schemaId === 'org.gnome.settings-daemon.plugins.media-keys' &&
				schema.has_key('custom-keybindings') &&
				schema.get_key('custom-keybindings').get_value_type().dup_string() === 'as'
			) {
				this._media = settings;
			}

			for (const key of schema.list_keys()) {
				if (key === 'custom-keybindings' || key.endsWith('-static')) continue;
				if (schema.get_key(key).get_value_type().dup_string() !== 'as') continue;

				const summary = schema.get_key(key).get_summary() || key;
				const label =
					schemaId === SHELL_KEYBINDINGS_SCHEMA && key === MESSAGE_TRAY_KEY
						? _('GNOME Notifications')
						: _('GNOME: %s').format(summary);
				this._targets.push(new Target(schemaId, key, { settings, schema, label }));
			}
		}

		const ibusSchema = source.lookup(IBUS_EMOJI_SCHEMA, true);
		if (ibusSchema) {
			const ibusSettings = new Gio.Settings({ settings_schema: ibusSchema });
			this._schemaSettings.push({ settings: ibusSettings, changedId: 0 });

			const ibusKeys: [string, string][] = [
				[IBUS_EMOJI_KEY, _('IBus Emoji Picker')],
				['unicode-hotkey', _('IBus Unicode Input')],
			];
			for (const [key, label] of ibusKeys) {
				if (!ibusSchema.has_key(key)) continue;
				const target = new Target(IBUS_EMOJI_SCHEMA, key, {
					settings: ibusSettings,
					schema: ibusSchema,
					label,
				});
				if (target.available) this._targets.push(target);
			}
		}

		this.discoverCustomTargets();
	}

	private readCustomLabel(target: Target): string {
		const customSchema = target.settings?.settings_schema;
		const name =
			customSchema?.has_key('name') && customSchema.get_key('name').get_value_type().dup_string() === 's'
				? target.settings?.get_string('name')
				: '';
		return name || _('Custom shortcut');
	}

	private discoverCustomTargets(): void {
		const paths = this._media ? this._media.get_strv('custom-keybindings') : [];
		for (const target of this._targets) {
			if (target.path) target.active = paths.includes(target.path);
		}

		for (const path of paths) {
			if (
				!CUSTOM_BINDING_PATH_REGEX.test(path) ||
				path.includes('//') ||
				path.split('/').some((seg) => seg === '.' || seg === '..')
			) {
				continue;
			}
			if (this._targets.some((target) => target.path === path)) continue;

			const target = new Target('org.gnome.settings-daemon.plugins.media-keys.custom-keybinding', 'binding', {
				path,
			});
			if (!target.available) continue;

			target.label = this.readCustomLabel(target);
			this._targets.push(target);
			this.watchCustomTarget(target);
		}
	}

	public findConflicts(accels: string[]): KeybindConflict[] {
		this.discoverCustomTargets();

		const uniqueAccels: string[] = [];
		const seenIds = new Set<string>();
		for (const accel of accels) {
			if (!accel) continue;
			const id = acceleratorId(accel);
			if (!id || seenIds.has(id)) continue;
			seenIds.add(id);
			uniqueAccels.push(accel);
		}

		const conflicts: KeybindConflict[] = [];
		for (const target of this._targets) {
			if (!target.available || !target.active) continue;
			target.refresh();
			if (target.path) target.label = this.readCustomLabel(target);

			for (const accel of uniqueAccels) {
				if (target.original?.some((value) => acceleratorId(value) === acceleratorId(accel))) {
					conflicts.push({ id: target.conflictId(accel), label: target.label, accel });
				}
			}
		}

		return conflicts;
	}

	public sync(accels: string[], approvals: Set<string> = new Set()): void {
		const desired = new Set(accels.filter(Boolean).map(acceleratorId));
		this.discoverCustomTargets();
		this._applying = true;
		try {
			for (const target of this._targets) {
				if (!target.available) continue;
				if (!target.active) {
					target.restore();
					continue;
				}
				target.refresh();
				const allowed = new Set(
					(target.original ?? [])
						.filter((accel) => desired.has(acceleratorId(accel)) && approvals.has(target.conflictId(accel)))
						.map(acceleratorId),
				);
				target.apply(allowed);
			}
		} finally {
			this._applying = false;
		}
	}

	public releaseAll(): void {
		this._applying = true;
		try {
			for (const target of this._targets) {
				if (target.available) target.restore();
			}
		} finally {
			this._applying = false;
		}
	}

	private notifyChange(): void {
		if (!this._applying && this._onChange) this._onChange();
	}

	private watchCustomTarget(target: Target): void {
		if (target.available && target.ownsSettings && target.settings && this._onChange && !target.changedId) {
			target.changedId = target.settings.connect('changed', (_s, key: string) => {
				if (key === target.key || key === 'name') this.notifyChange();
			});
		}
	}

	public watch(callback: () => void): void {
		this._onChange = callback;
		for (const entry of this._schemaSettings) {
			if (entry.changedId) continue;
			entry.changedId = entry.settings.connect('changed', (_s, key: string) => {
				if (entry.settings === this._media) {
					if (key === 'custom-keybindings') {
						this.discoverCustomTargets();
						this.notifyChange();
						return;
					}
					const schema = entry.settings.settings_schema;
					if (!schema?.has_key(key) || schema.get_key(key).get_value_type().dup_string() !== 'as') {
						return;
					}
				}
				this.notifyChange();
			});
		}
		for (const target of this._targets) this.watchCustomTarget(target);
	}

	public destroy(): void {
		for (const entry of this._schemaSettings) {
			if (entry.changedId) {
				entry.settings.disconnect(entry.changedId);
				entry.changedId = 0;
			}
		}
		for (const target of this._targets) {
			if (target.changedId && target.settings) {
				target.settings.disconnect(target.changedId);
				target.changedId = 0;
			}
		}
		this._onChange = null;
		this.releaseAll();
		this._targets = [];
		this._schemaSettings = [];
		this._media = null;
	}
}
