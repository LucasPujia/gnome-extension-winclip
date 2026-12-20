export interface EmojiRecord {
	e: string;
	n: string;
	c: string;
	k: string[];
	s?: string[];
}

export interface KaomojiRecord {
	t: string;
	n: string;
	c: string;
	k: string[];
}

export interface SymbolRecord {
	ch: string;
	n: string;
	c: string;
	k: string[];
}

export interface IndexedRecord<T> {
	item: T;
	haystack: string;
}

export function stripVS16(input: string): string {
	return input.replace(/\uFE0F/g, '');
}

export function normalizeSearch(input: string): string {
	return input
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.trim();
}

export function getSystemEmojiLanguage(available: readonly string[], languageNames: readonly string[]): string | null {
	const availableSet = new Set(available);
	for (const raw of languageNames) {
		const cleaned = raw.split('.')[0]?.split('@')[0]?.trim() ?? '';
		if (!cleaned || cleaned === 'C' || cleaned === 'POSIX') continue;
		const parts = cleaned.split('_');
		for (let len = parts.length; len >= 1; len--) {
			const candidate = parts.slice(0, len).join('_');
			if (availableSet.has(candidate)) return candidate;
		}
	}
	return null;
}

export function resolveEmojiSearchLanguages(
	configured: readonly string[],
	available: readonly string[],
	languageNames: readonly string[],
): string[] {
	const availableSet = new Set(available);
	const resolved: string[] = [];
	for (const code of configured) {
		if (availableSet.has(code) && !resolved.includes(code)) {
			resolved.push(code);
		}
	}
	if (resolved.length > 0) return resolved;

	const systemLang = getSystemEmojiLanguage(available, languageNames);
	const defaults: string[] = [];
	if (systemLang) defaults.push(systemLang);
	if (availableSet.has('en') && !defaults.includes('en')) defaults.push('en');
	if (defaults.length > 0) return defaults;
	return available.length > 0 ? [available[0]!] : ['en'];
}

export function orderSelectedEmojiLanguages(selected: readonly string[], systemLang: string | null): string[] {
	const unique: string[] = [];
	for (const code of selected) {
		if (code && !unique.includes(code)) unique.push(code);
	}
	const ordered: string[] = [];
	if (systemLang && unique.includes(systemLang)) ordered.push(systemLang);
	for (const code of unique) {
		if (code !== systemLang && code !== 'en') ordered.push(code);
	}
	if (unique.includes('en') && !ordered.includes('en')) ordered.push('en');
	return ordered;
}

export function resolveEmoji(record: EmojiRecord, skinTone: number): string {
	if (skinTone >= 1 && skinTone <= 5 && record.s && record.s[skinTone - 1]) {
		return record.s[skinTone - 1]!;
	}
	return record.e;
}

export function buildEmojiHaystack(record: EmojiRecord, includeCategory: boolean = true): string {
	return normalizeSearch(
		includeCategory
			? `${record.e} ${record.n} ${record.c} ${record.k.join(' ')}`
			: `${record.e} ${record.n} ${record.k.join(' ')}`,
	);
}

export function buildKaomojiHaystack(record: KaomojiRecord): string {
	return normalizeSearch(`${record.t} ${record.n} ${record.c} ${record.k.join(' ')}`);
}

export function buildSymbolHaystack(record: SymbolRecord): string {
	return normalizeSearch(`${record.ch} ${record.n} ${record.c} ${record.k.join(' ')}`);
}

export function filterIndexedRecords<T>(
	records: readonly IndexedRecord<T>[],
	query: string,
	categoryPredicate?: (item: T) => boolean,
): T[] {
	const normalized = normalizeSearch(query);
	const tokens = normalized ? normalized.split(/\s+/).filter(Boolean) : [];

	const results: T[] = [];
	for (const entry of records) {
		if (categoryPredicate && !categoryPredicate(entry.item)) continue;
		if (tokens.length > 0 && !tokens.every((tok) => entry.haystack.includes(tok))) continue;
		results.push(entry.item);
	}
	return results;
}
