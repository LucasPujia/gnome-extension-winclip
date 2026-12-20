import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {
	getSystemEmojiLanguage,
	orderSelectedEmojiLanguages,
	resolveEmojiSearchLanguages,
	stripVS16,
} from '../ui/pickers/pickerSearch.js';

export { getSystemEmojiLanguage, orderSelectedEmojiLanguages, resolveEmojiSearchLanguages };

const IBUS_DICT_DIRS = ['/usr/share/ibus/dicts', '/usr/local/share/ibus/dicts'];
const DISTINCT_SCRIPT_CODES = new Set(['zh_Hant', 'sr_Latn', 'yue_Hans']);
const FALLBACK_LANGUAGES = ['en', 'es'];

export interface LocalizedEmojiInfo {
	name: string;
	keywords: string[];
}

let cachedAvailableLanguages: string[] | null = null;

function findDictFile(code: string, dictDirs: readonly string[] = IBUS_DICT_DIRS): Gio.File | null {
	for (const dir of dictDirs) {
		const file = Gio.File.new_for_path(`${dir}/emoji-${code}.dict`);
		if (file.query_exists(null)) return file;
	}
	return null;
}

export function listAvailableEmojiLanguages(dictDirs: readonly string[] = IBUS_DICT_DIRS): string[] {
	if (dictDirs === IBUS_DICT_DIRS && cachedAvailableLanguages) {
		return cachedAvailableLanguages;
	}

	const codes = new Set<string>();
	for (const dirPath of dictDirs) {
		const dir = Gio.File.new_for_path(dirPath);
		if (!dir.query_exists(null)) continue;

		try {
			const enumerator = dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
			let info: Gio.FileInfo | null;
			while ((info = enumerator.next_file(null)) !== null) {
				const name = info.get_name();
				if (!name.startsWith('emoji-') || !name.endsWith('.dict')) continue;
				const code = name.slice('emoji-'.length, -'.dict'.length);
				if (!code) continue;
				if (!code.includes('_') || DISTINCT_SCRIPT_CODES.has(code)) {
					codes.add(code);
				}
			}
			enumerator.close(null);
		} catch {
			// Ignore unreadable directory
		}
	}

	const list = codes.size > 0 ? [...codes].sort() : [...FALLBACK_LANGUAGES];
	if (dictDirs === IBUS_DICT_DIRS) cachedAvailableLanguages = list;
	return list;
}

export function getEffectiveEmojiLanguages(configured: readonly string[]): string[] {
	const available = listAvailableEmojiLanguages();
	return resolveEmojiSearchLanguages(configured, available, GLib.get_language_names());
}

export function getDetectedSystemEmojiLanguage(): string | null {
	return getSystemEmojiLanguage(listAvailableEmojiLanguages(), GLib.get_language_names());
}

export function formatEmojiLanguageName(code: string): string {
	const bcp47 = code.replace(/_/g, '-');
	try {
		const locales = GLib.get_language_names()
			.map((l) => l.split('.')[0]?.split('@')[0]?.replace(/_/g, '-') ?? '')
			.filter((l) => l && l !== 'C' && l !== 'POSIX');
		const dn = new Intl.DisplayNames(locales.length > 0 ? locales : ['en'], { type: 'language' });
		const label = dn.of(bcp47);
		if (label) return label.charAt(0).toUpperCase() + label.slice(1);
	} catch {
		// Fall back to code
	}
	return code;
}

function parseIbusDictFile(
	file: Gio.File,
	allowedBaseEmojis: ReadonlySet<string>,
	target: Map<string, LocalizedEmojiInfo>,
	overrideName: boolean,
): boolean {
	try {
		const [ok, bytes] = file.load_contents(null);
		if (!ok || !bytes || bytes.length === 0) return false;

		const gv = GLib.Variant.new_from_bytes(new GLib.VariantType('(sqv)'), new GLib.Bytes(bytes), false);
		const arr = gv.get_child_value(2).get_variant();
		const len = arr.n_children();

		for (let i = 0; i < len; i++) {
			const item = arr.get_child_value(i).get_variant();
			if (item.n_children() < 5) continue;

			const emoji = item.get_child_value(2).get_string()[0];
			if (!emoji) continue;
			const key = stripVS16(emoji);
			if (!allowedBaseEmojis.has(key)) continue;

			const kCount = item.get_child_value(3).get_uint32();
			if (item.n_children() < 5 + kCount) continue;

			const name =
				item
					.get_child_value(4 + kCount)
					.get_string()[0]
					?.trim() ?? '';
			let entry = target.get(key);
			if (!entry) {
				entry = { name, keywords: [] };
				target.set(key, entry);
			} else if (name && (overrideName || !entry.name)) {
				entry.name = name;
			}

			for (let k = 0; k < kCount; k++) {
				const kw = item
					.get_child_value(4 + k)
					.get_string()[0]
					?.trim();
				if (kw) entry.keywords.push(kw);
			}
		}

		return target.size > 0;
	} catch {
		return false;
	}
}

function getRegionalOverlayCodes(code: string): { overlay: string; overrideName: boolean }[] {
	const overlays: { overlay: string; overrideName: boolean }[] = [];
	const systemLocales = GLib.get_language_names()
		.map((l) => l.split('.')[0]?.split('@')[0] ?? '')
		.filter((l) => l && l !== 'C' && l !== 'POSIX');

	// For Spanish, include LatAm regional synonyms (e.g. "palta", "auto") so search matches both variants
	if (code === 'es') {
		const isSpain = systemLocales.some((l) => l === 'es_ES');
		const isLatAm = !isSpain && systemLocales.some((l) => l.startsWith('es_'));
		overlays.push({ overlay: 'es_419', overrideName: isLatAm });
	}

	// Merge any exact regional overlay matching the active system locale (e.g. en_GB, pt_PT, fr_CA, es_MX)
	for (const locale of systemLocales) {
		if (locale.startsWith(`${code}_`) && locale !== code && !overlays.some((o) => o.overlay === locale)) {
			overlays.push({ overlay: locale, overrideName: true });
		}
	}

	return overlays;
}

export function loadIbusEmojiDict(
	code: string,
	allowedBaseEmojis: ReadonlySet<string>,
	dictDirs: readonly string[] = IBUS_DICT_DIRS,
): Map<string, LocalizedEmojiInfo> | null {
	const baseFile = findDictFile(code, dictDirs);
	if (!baseFile) return null;

	const map = new Map<string, LocalizedEmojiInfo>();
	if (!parseIbusDictFile(baseFile, allowedBaseEmojis, map, false)) {
		return null;
	}

	for (const { overlay, overrideName } of getRegionalOverlayCodes(code)) {
		const overlayFile = findDictFile(overlay, dictDirs);
		if (overlayFile) {
			parseIbusDictFile(overlayFile, allowedBaseEmojis, map, overrideName);
		}
	}

	return map;
}
