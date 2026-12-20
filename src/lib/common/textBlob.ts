export const LARGE_TEXT_THRESHOLD_BYTES = 16 * 1024;

export const LARGE_TEXT_PREVIEW_CHARS = 1024;

const textEncoder = new TextEncoder();

export function encodeLargeText(text: string): Uint8Array | null {
	if (text.length * 3 <= LARGE_TEXT_THRESHOLD_BYTES) return null;

	const bytes = textEncoder.encode(text);
	return bytes.length > LARGE_TEXT_THRESHOLD_BYTES ? bytes : null;
}

export function truncateTextPreview(text: string, maxChars: number = LARGE_TEXT_PREVIEW_CHARS): string {
	if (text.length <= maxChars) return text;

	let end = maxChars;
	const lastCode = text.charCodeAt(end - 1);
	if (lastCode >= 0xd800 && lastCode <= 0xdbff) end--;
	return text.slice(0, end);
}
