import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

if (typeof (Math as { clamp?: (v: number, min: number, max: number) => number }).clamp !== 'function') {
	(Math as unknown as { clamp: (v: number, min: number, max: number) => number }).clamp = (
		value: number,
		min: number,
		max: number,
	) => Math.min(Math.max(value, min), max);
}

const { Color } = await import('../../src/lib/common/color.js');
const { globToRegex } = await import('../../src/lib/common/glob.js');
const { LARGE_TEXT_THRESHOLD_BYTES, encodeLargeText, truncateTextPreview } = await import(
	'../../src/lib/common/textBlob.js'
);
const {
	buildEmojiHaystack,
	buildKaomojiHaystack,
	buildSymbolHaystack,
	filterIndexedRecords,
	getSystemEmojiLanguage,
	normalizeSearch,
	orderSelectedEmojiLanguages,
	resolveEmoji,
	resolveEmojiSearchLanguages,
} = await import('../../src/lib/ui/pickers/pickerSearch.js');

let passed = 0;
function test(name: string, fn: () => void) {
	fn();
	passed++;
	console.log(`PASS ${name}`);
}

test('normalizeSearch folds diacritics and trims', () => {
	assert.equal(normalizeSearch('  Corazón Feliz  '), 'corazon feliz');
	assert.equal(normalizeSearch('ÁÉÍÓÚ üñ'), 'aeiou un');
});

test('resolveEmoji selects base and skin tone variants', () => {
	const rec = {
		e: '👍',
		n: 'thumbs up',
		c: 'People & Body',
		k: ['pulgar', 'ok'],
		s: ['👍🏻', '👍🏼', '👍🏽', '👍🏾', '👍🏿'],
	};
	assert.equal(resolveEmoji(rec, 0), '👍');
	assert.equal(resolveEmoji(rec, 1), '👍🏻');
	assert.equal(resolveEmoji(rec, 5), '👍🏿');
	assert.equal(resolveEmoji({ e: '😀', n: 'grin', c: 'Smileys', k: [] }, 3), '😀');
});

test('filterIndexedRecords matches multi-token ES/EN queries and categories', () => {
	const records = [
		{ e: '❤️', n: 'red heart', c: 'Smileys & Emotion', k: ['corazon', 'amor', 'love'] },
		{ e: '💙', n: 'blue heart', c: 'Smileys & Emotion', k: ['corazon', 'azul'] },
		{ e: '🐶', n: 'dog face', c: 'Animals & Nature', k: ['perro'] },
	];
	const indexed = records.map((item) => ({ item, haystack: buildEmojiHaystack(item) }));
	assert.equal(filterIndexedRecords(indexed, 'corazon amor').length, 1);
	assert.equal(filterIndexedRecords(indexed, 'corazon', (i) => i.c === 'Smileys & Emotion').length, 2);
	assert.equal(filterIndexedRecords(indexed, 'perro', (i) => i.c === 'Smileys & Emotion').length, 0);
});

test('built datasets parse and match English + Spanish searches', () => {
	const dataDir = path.resolve(process.cwd(), 'resources/data');
	const emojis = JSON.parse(fs.readFileSync(path.join(dataDir, 'emoji.json'), 'utf8')) as Array<{
		e: string;
		n: string;
		c: string;
		k: string[];
		s?: string[];
	}>;
	const kaomojis = JSON.parse(fs.readFileSync(path.join(dataDir, 'kaomojis.json'), 'utf8')) as Array<{
		t: string;
		n: string;
		c: string;
		k: string[];
	}>;
	const symbols = JSON.parse(fs.readFileSync(path.join(dataDir, 'symbols.json'), 'utf8')) as Array<{
		ch: string;
		n: string;
		c: string;
		k: string[];
	}>;

	assert.ok(emojis.length >= 1800, `Expected >= 1800 emojis, got ${emojis.length}`);
	assert.ok(kaomojis.length >= 500, `Expected >= 500 kaomojis, got ${kaomojis.length}`);
	assert.ok(symbols.length >= 2000, `Expected >= 2000 symbols, got ${symbols.length}`);

	const emojiIdx = emojis.map((item) => ({ item, haystack: buildEmojiHaystack(item) }));
	const kaoIdx = kaomojis.map((item) => ({ item, haystack: buildKaomojiHaystack(item) }));
	const symIdx = symbols.map((item) => ({ item, haystack: buildSymbolHaystack(item) }));

	assert.ok(filterIndexedRecords(emojiIdx, 'corazon').length > 0, 'Spanish emoji query failed');
	assert.ok(filterIndexedRecords(emojiIdx, 'rocket').length > 0, 'English emoji query failed');
	assert.ok(filterIndexedRecords(kaoIdx, 'feliz').length > 0 || filterIndexedRecords(kaoIdx, 'happy').length > 0);
	assert.ok(filterIndexedRecords(symIdx, 'flecha').length > 0, 'Spanish symbol query failed');
	assert.ok(filterIndexedRecords(symIdx, 'euro').length > 0, 'Currency symbol query failed');
});

test('globToRegex translates wildcards, globstar, and braces', () => {
	const imgRegex = new RegExp(globToRegex('{*.png,*.jpg}'));
	assert.equal(imgRegex.test('photo.png'), true);
	assert.equal(imgRegex.test('photo.jpg'), true);
	assert.equal(imgRegex.test('photo.webp'), false);

	const docRegex = new RegExp(globToRegex('**/*.md'));
	assert.equal(docRegex.test('docs/ANALYSIS.md'), true);
	assert.equal(docRegex.test('README.md'), true);
	assert.equal(docRegex.test('docs/ANALYSIS.txt'), false);
});

test('Color.parse handles hex, rgb, named colors, and rejects invalid', () => {
	const hex = Color.parse('#0078d4');
	assert.ok(hex);
	const hexRgb = hex.rgb();
	assert.equal(hexRgb.c1, 0);
	assert.equal(hexRgb.c2, 120);
	assert.equal(hexRgb.c3, 212);

	const named = Color.parse('rebeccapurple');
	assert.ok(named);
	assert.ok(named.luminance() > 0 && named.luminance() < 1);

	assert.ok(Color.parse('rgb(255, 128, 0)'));
	assert.equal(Color.parse('not-a-color'), null);
});

test('encodeLargeText and truncateTextPreview handle thresholds and surrogate pairs', () => {
	assert.equal(encodeLargeText('short text'), null);
	assert.equal(encodeLargeText('a'.repeat(LARGE_TEXT_THRESHOLD_BYTES)), null);

	const large = 'a'.repeat(LARGE_TEXT_THRESHOLD_BYTES + 1);
	const encoded = encodeLargeText(large);
	assert.ok(encoded && encoded.length === LARGE_TEXT_THRESHOLD_BYTES + 1);

	const multibyte = 'ñ'.repeat(Math.floor(LARGE_TEXT_THRESHOLD_BYTES / 2) + 1);
	const encodedMb = encodeLargeText(multibyte);
	assert.ok(encodedMb && encodedMb.length > LARGE_TEXT_THRESHOLD_BYTES);

	assert.equal(truncateTextPreview('hello', 10), 'hello');
	assert.equal(truncateTextPreview('abcdef', 4), 'abcd');
	// Emoji (2 UTF-16 code units) at boundary must not be split in half
	assert.equal(truncateTextPreview('abc😀def', 4), 'abc');
	assert.equal(truncateTextPreview('abc😀def', 5), 'abc😀');
});

test('emoji search language resolution defaults to system + English and respects explicit selection', () => {
	const available = ['de', 'en', 'es', 'fr', 'pt', 'zh_Hant'];

	assert.equal(getSystemEmojiLanguage(available, ['es_AR.UTF-8', 'es_AR', 'es', 'C']), 'es');
	assert.equal(getSystemEmojiLanguage(available, ['zh_Hant_TW', 'zh', 'C']), 'zh_Hant');
	assert.equal(getSystemEmojiLanguage(available, ['C']), null);

	// Empty config -> system language first + English
	assert.deepEqual(resolveEmojiSearchLanguages([], available, ['es_AR.UTF-8', 'es', 'C']), ['es', 'en']);
	assert.deepEqual(resolveEmojiSearchLanguages([], available, ['en_US.UTF-8', 'en', 'C']), ['en']);
	assert.deepEqual(resolveEmojiSearchLanguages([], available, ['fr_FR.UTF-8', 'C']), ['fr', 'en']);
	assert.deepEqual(resolveEmojiSearchLanguages([], available, ['C']), ['en']);

	// Explicit config overrides defaults and drops unknown codes
	assert.deepEqual(resolveEmojiSearchLanguages(['pt', 'xx'], available, ['es_AR']), ['pt']);
	assert.deepEqual(resolveEmojiSearchLanguages(['fr', 'en'], available, ['es_AR']), ['fr', 'en']);

	// Ordering keeps system language first, then non-English, then English
	assert.deepEqual(orderSelectedEmojiLanguages(['en', 'es'], 'es'), ['es', 'en']);
	assert.deepEqual(orderSelectedEmojiLanguages(['en', 'fr'], 'es'), ['fr', 'en']);
	assert.deepEqual(orderSelectedEmojiLanguages(['es', 'en'], 'en'), ['en', 'es']);

	// buildEmojiHaystack with includeCategory=false does not leak English category slug
	const avocado = { e: '🥑', n: 'aguacate', c: 'food', k: ['palta', 'fruta'] };
	assert.equal(buildEmojiHaystack(avocado, false).includes('food'), false);
	assert.equal(buildEmojiHaystack(avocado, false).includes('palta'), true);
});

console.log(`ALL ${passed} UNIT TESTS PASSED`);
