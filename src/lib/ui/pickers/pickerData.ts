import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import type CopyousExtension from '../../../extension.js';
import { getDataPath } from '../../common/constants.js';
import { getEffectiveEmojiLanguages, loadIbusEmojiDict } from '../../common/emojiLanguages.js';
import {
	EmojiRecord,
	IndexedRecord,
	KaomojiRecord,
	SymbolRecord,
	buildEmojiHaystack,
	buildKaomojiHaystack,
	buildSymbolHaystack,
	stripVS16,
} from './pickerSearch.js';

Gio._promisify(Gio.File.prototype, 'load_contents_async');
Gio._promisify(Gio.File.prototype, 'replace_contents_async');

const RESOURCE_PREFIX = '/org/gnome/Shell/Extensions/winclip/data';

function loadResourceJson<T>(filename: string): T {
	const bytes = Gio.resources_lookup_data(`${RESOURCE_PREFIX}/${filename}`, Gio.ResourceLookupFlags.NONE);
	const data = bytes.get_data();
	if (!data) throw new Error(`Empty resource data: ${filename}`);
	const text = new TextDecoder().decode(data);
	return JSON.parse(text) as T;
}

let cachedRawEmojis: EmojiRecord[] | null = null;
let cachedEmojis: IndexedRecord<EmojiRecord>[] | null = null;
let cachedEmojiLangKey: string | null = null;
let cachedKaomojis: IndexedRecord<KaomojiRecord>[] | null = null;
let cachedSymbols: IndexedRecord<SymbolRecord>[] | null = null;

export function getIndexedEmojis(configuredLanguages: readonly string[] = []): IndexedRecord<EmojiRecord>[] {
	const languages = getEffectiveEmojiLanguages(configuredLanguages);
	const langKey = languages.join(',');
	if (cachedEmojis && cachedEmojiLangKey === langKey) {
		return cachedEmojis;
	}

	if (!cachedRawEmojis) {
		cachedRawEmojis = loadResourceJson<EmojiRecord[]>('emoji.json');
	}

	const allowed = new Set(cachedRawEmojis.map((item) => stripVS16(item.e)));
	const dicts = languages
		.map((code) => loadIbusEmojiDict(code, allowed))
		.filter((dict): dict is NonNullable<typeof dict> => dict !== null);

	if (dicts.length === 0) {
		cachedEmojis = cachedRawEmojis.map((item) => ({ item, haystack: buildEmojiHaystack(item, true) }));
		cachedEmojiLangKey = langKey;
		return cachedEmojis;
	}

	cachedEmojis = cachedRawEmojis.map((base) => {
		const key = stripVS16(base.e);
		let localizedName = '';
		const keywords = new Set<string>();
		let matchedAny = false;

		for (const dict of dicts) {
			const info = dict.get(key);
			if (!info) continue;
			matchedAny = true;
			if (!localizedName && info.name) localizedName = info.name;
			if (info.name) keywords.add(info.name);
			for (const kw of info.keywords) keywords.add(kw);
		}

		if (!matchedAny) {
			return { item: base, haystack: buildEmojiHaystack(base, true) };
		}

		const item: EmojiRecord = {
			...base,
			n: localizedName || base.n,
			k: [...keywords],
		};
		return { item, haystack: buildEmojiHaystack(item, false) };
	});
	cachedEmojiLangKey = langKey;
	return cachedEmojis;
}

export function getIndexedKaomojis(): IndexedRecord<KaomojiRecord>[] {
	if (!cachedKaomojis) {
		const raw = loadResourceJson<KaomojiRecord[]>('kaomojis.json');
		cachedKaomojis = raw.map((item) => ({ item, haystack: buildKaomojiHaystack(item) }));
	}
	return cachedKaomojis;
}

export function getIndexedSymbols(): IndexedRecord<SymbolRecord>[] {
	if (!cachedSymbols) {
		const raw = loadResourceJson<SymbolRecord[]>('symbols.json');
		cachedSymbols = raw.map((item) => ({ item, haystack: buildSymbolHaystack(item) }));
	}
	return cachedSymbols;
}

export function clearPickerDataCache(): void {
	cachedRawEmojis = null;
	cachedEmojis = null;
	cachedEmojiLangKey = null;
	cachedKaomojis = null;
	cachedSymbols = null;
}

export class RecentPickerStore {
	private readonly _file: Gio.File;
	private _items: string[] = [];
	private _loaded: boolean = false;
	private _cancellable = new Gio.Cancellable();

	constructor(
		ext: CopyousExtension,
		filename: string,
		private readonly _maxItems: number = 16,
	) {
		this._file = getDataPath(ext).get_child(filename);
	}

	public get items(): readonly string[] {
		return this._items;
	}

	public async load(): Promise<readonly string[]> {
		if (this._loaded) return this._items;
		this._loaded = true;

		if (!this._file.query_exists(null)) return this._items;

		try {
			const [contents] = await this._file.load_contents_async(this._cancellable);
			const parsed = JSON.parse(new TextDecoder().decode(contents)) as unknown;
			if (Array.isArray(parsed)) {
				this._items = parsed.filter((v): v is string => typeof v === 'string').slice(0, this._maxItems);
			}
		} catch {
			// Ignore cancelled or corrupt recents
		}
		return this._items;
	}

	public async record(value: string): Promise<void> {
		const next = [value, ...this._items.filter((v) => v !== value)].slice(0, this._maxItems);
		this._items = next;

		try {
			const dir = this._file.get_parent();
			const dirPath = dir?.get_path();
			if (dirPath) GLib.mkdir_with_parents(dirPath, 0o700);
			const bytes = new TextEncoder().encode(JSON.stringify(next));
			await this._file.replace_contents_async(
				bytes,
				null,
				false,
				Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION,
				this._cancellable,
			);
		} catch {
			// Ignore cancelled or transient write error
		}
	}

	public destroy(): void {
		this._cancellable.cancel();
	}
}
