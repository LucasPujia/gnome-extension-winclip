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

export function normalizeSearch(input: string): string {
	return input
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.trim();
}

export function resolveEmoji(record: EmojiRecord, skinTone: number): string {
	if (skinTone >= 1 && skinTone <= 5 && record.s && record.s[skinTone - 1]) {
		return record.s[skinTone - 1]!;
	}
	return record.e;
}

export function buildEmojiHaystack(record: EmojiRecord): string {
	return normalizeSearch(`${record.e} ${record.n} ${record.c} ${record.k.join(' ')}`);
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
