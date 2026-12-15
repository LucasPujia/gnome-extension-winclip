import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REFS_DIR = '/home/lucaspujia/.gemini/antigravity/brain/4f5789ba-e4cd-4393-9324-b8cb3c7a79fc/scratch/refs';
const OUT_DIR = path.resolve('resources/data');

interface GlyphousEmoji {
	e: string;
	n: string;
	c: string;
	k: string[];
	s: string[] | null;
}

interface WinvEmoji {
	char: string;
	keywords: string[];
	category: string;
}

interface Win11Kaomoji {
	text: string;
	category: string;
	keywords?: string[];
}

interface Win11Symbol {
	char: string;
	name: string;
	category: string;
	keywords?: string[];
}

interface OutEmoji {
	e: string;
	n: string;
	c: string;
	k: string[];
	s?: string[];
}

interface OutKaomoji {
	t: string;
	n: string;
	c: string;
	k: string[];
}

interface OutSymbol {
	ch: string;
	n: string;
	c: string;
	k: string[];
}

function stripVS16(s: string): string {
	return s.replace(/\uFE0F/g, '');
}

const ES_CATEGORY_WORDS: Record<string, string[]> = {
	'Happy': ['feliz', 'alegre', 'sonrisa', 'contento'],
	'Sad': ['triste', 'llorar', 'lagrimas', 'pena'],
	'Angry': ['enojado', 'enojo', 'furioso', 'rabia'],
	'Love': ['amor', 'corazon', 'beso', 'abrazo', 'carino'],
	'Confused': ['confundido', 'duda', 'raro'],
	'Surprised': ['sorprendido', 'sorpresa', 'asombro'],
	'Action': ['accion', 'saludo', 'encoger', 'hombros'],
	'Greetings': ['saludo', 'hola', 'adios'],
	'Sleeping': ['dormir', 'sueno', 'cansado'],
	'Apology': ['disculpa', 'perdon'],
	'Magic': ['magia', 'estrellas', 'brillo'],
	'Dancing': ['bailar', 'baile', 'fiesta'],
	'Food': ['comida', 'comer', 'bebida'],
	'Music': ['musica', 'cantar', 'cancion'],
	'Study': ['estudio', 'estudiar', 'trabajo'],
	'Cats': ['gato', 'gatos', 'michi'],
	'Bears': ['oso', 'osos'],
	'Dogs': ['perro', 'perros'],
	'Rabbits': ['conejo', 'conejos'],
	'Friends': ['amigos', 'grupo'],
	'Skeptical': ['esceptico', 'sospecha'],
	'Cute': ['lindo', 'tierno', 'kawaii'],
	'Shy': ['timido', 'vergüenza', 'sonrojo'],
	'Sympathy': ['simpatia', 'consuelo', 'abrazo'],
};

const ES_SYMBOL_CAT: Record<string, { cat: string; words: string[] }> = {
	'Math Symbols': { cat: 'math', words: ['matematica', 'matematicas', 'calculo', 'formula', 'algebra'] },
	'Currency Symbols': { cat: 'currency', words: ['moneda', 'dinero', 'divisa'] },
	'Arrows': { cat: 'arrows', words: ['flecha', 'flechas', 'direccion'] },
	'General Punctuation': { cat: 'punctuation', words: ['puntuacion', 'comillas', 'guion', 'raya'] },
	'Geometric Symbols': { cat: 'shapes', words: ['forma', 'figura', 'geometria', 'cuadrado', 'circulo', 'triangulo'] },
	'Block Elements': { cat: 'shapes', words: ['bloque', 'figura'] },
	'Box Drawing': { cat: 'shapes', words: ['linea', 'borde', 'caja'] },
	'Dingbats': { cat: 'shapes', words: ['simbolo', 'estrella', 'corazon', 'marca'] },
	'Miscellaneous Symbols': { cat: 'shapes', words: ['simbolo', 'icono', 'miscelaneo'] },
	'Musical Symbols': { cat: 'shapes', words: ['musica', 'nota'] },
	'Greek Symbols': { cat: 'greek', words: ['griego', 'letra', 'ciencia', 'fisica'] },
	'Technical Symbols': { cat: 'greek', words: ['tecnico', 'ingenieria', 'tecla'] },
	'Latin Symbols': { cat: 'latin', words: ['latin', 'acento', 'letra'] },
	'Letterlike Symbols': { cat: 'latin', words: ['simbolo', 'letra', 'numero'] },
};

async function main() {
	fs.mkdirSync(OUT_DIR, { recursive: true });

	// 1. Emojis: Glyphous base (categories + skin tones) + WinV multilingual (EN + ES) keywords
	const glyphousEmojis = JSON.parse(
		fs.readFileSync(path.join(REFS_DIR, 'glyphous/resources/data/emoji.json'), 'utf8'),
	) as GlyphousEmoji[];
	const winvEmojis = JSON.parse(fs.readFileSync(path.join(REFS_DIR, 'winv/emoji.json'), 'utf8')) as WinvEmoji[];

	const winvMap = new Map<string, string[]>();
	for (const item of winvEmojis) {
		winvMap.set(stripVS16(item.char), item.keywords);
	}

	const emojis: OutEmoji[] = glyphousEmojis.map((g) => {
		const extra = winvMap.get(stripVS16(g.e)) ?? [];
		const merged = new Set<string>();
		for (const kw of g.k) {
			const clean = kw.trim().toLowerCase();
			if (clean) merged.add(clean);
		}
		for (const kw of extra) {
			const clean = kw.trim().toLowerCase();
			// Skip CJK keywords to keep bundle size lean while preserving EN + ES/Latin words
			if (clean && !/[\u4e00-\u9fff]/.test(clean)) {
				merged.add(clean);
			}
		}
		const out: OutEmoji = {
			e: g.e,
			n: g.n,
			c: g.c,
			k: [...merged],
		};
		if (g.s && g.s.length > 0) out.s = g.s;
		return out;
	});
	fs.writeFileSync(path.join(OUT_DIR, 'emoji.json'), JSON.stringify(emojis));

	// 2. Kaomojis: WinV curated ES/EN + Win11 Kaomoji library
	const charDataUrl = pathToFileURL(path.join(REFS_DIR, 'winv/characterData.js')).href;
	const charData = (await import(charDataUrl)) as {
		SYMBOL_GROUPS: { title: string; aliases: string; items: { text: string; name: string; keywords: string }[] }[];
		KAOMOJI_GROUPS: { title: string; aliases: string; items: { text: string; name: string; keywords: string }[] }[];
	};

	const win11Kaomojis = JSON.parse(
		fs.readFileSync(path.join(REFS_DIR, 'win11-clipboard/src/data/kaomojis.json'), 'utf8'),
	) as Win11Kaomoji[];

	const kaomojiSeen = new Set<string>();
	const kaomojis: OutKaomoji[] = [];

	for (const group of charData.KAOMOJI_GROUPS) {
		const groupWords = group.aliases.split(/\s+/).filter(Boolean);
		for (const item of group.items) {
			if (kaomojiSeen.has(item.text)) continue;
			kaomojiSeen.add(item.text);
			const kws = new Set<string>([
				...groupWords,
				...item.keywords.split(/\s+/).filter(Boolean),
			]);
			kaomojis.push({
				t: item.text,
				n: item.name,
				c: group.title,
				k: [...kws],
			});
		}
	}

	for (const item of win11Kaomojis) {
		if (kaomojiSeen.has(item.text)) continue;
		kaomojiSeen.add(item.text);
		const cat = item.category || 'Cute';
		const esWords = ES_CATEGORY_WORDS[cat] ?? [];
		const kws = new Set<string>([
			cat.toLowerCase(),
			...esWords,
			...(item.keywords ?? []).map((s) => s.toLowerCase()),
		]);
		kaomojis.push({
			t: item.text,
			n: `${cat} kaomoji`,
			c: cat,
			k: [...kws],
		});
	}
	fs.writeFileSync(path.join(OUT_DIR, 'kaomojis.json'), JSON.stringify(kaomojis));

	// 3. Symbols: WinV ES/EN curated core + Win11 symbols library
	const win11Symbols = JSON.parse(
		fs.readFileSync(path.join(REFS_DIR, 'win11-clipboard/src/data/symbols.json'), 'utf8'),
	) as Win11Symbol[];

	const symbolSeen = new Set<string>();
	const symbols: OutSymbol[] = [];

	const winvCatMap: Record<string, string> = {
		Currencies: 'currency',
		Math: 'math',
		'Punctuation & Symbols': 'punctuation',
		Arrows: 'arrows',
	};

	for (const group of charData.SYMBOL_GROUPS) {
		const cat = winvCatMap[group.title] ?? 'punctuation';
		const groupWords = group.aliases.split(/\s+/).filter(Boolean);
		for (const item of group.items) {
			if (symbolSeen.has(item.text)) continue;
			symbolSeen.add(item.text);
			const kws = new Set<string>([
				...groupWords,
				...item.keywords.split(/\s+/).filter(Boolean),
			]);
			symbols.push({
				ch: item.text,
				n: item.name,
				c: cat,
				k: [...kws],
			});
		}
	}

	for (const item of win11Symbols) {
		if (symbolSeen.has(item.char)) continue;
		symbolSeen.add(item.char);
		const mapping = ES_SYMBOL_CAT[item.category] ?? { cat: 'shapes', words: ['simbolo'] };
		const kws = new Set<string>([
			...mapping.words,
			...(item.keywords ?? []).map((s) => s.toLowerCase()),
		]);
		symbols.push({
			ch: item.char,
			n: item.name,
			c: mapping.cat,
			k: [...kws],
		});
	}
	fs.writeFileSync(path.join(OUT_DIR, 'symbols.json'), JSON.stringify(symbols));

	console.log(
		`Generated datasets: ${emojis.length} emojis, ${kaomojis.length} kaomojis, ${symbols.length} symbols`,
	);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
