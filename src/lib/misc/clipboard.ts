import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import type CopyousExtension from '../../extension.js';
import { Color } from '../common/color.js';
import { ItemType, getBlobsPath, getImagesPath } from '../common/constants.js';
import type { SignalMethods } from '../common/gjs.js';
import { registerClass } from '../common/gjs.js';
import { encodeLargeText, truncateTextPreview } from '../common/textBlob.js';
import { ClipboardEntry, FileOperation, Metadata, getBlobUri } from '../database/database.js';
import { ClipboardEntryTracker } from '../database/entryTracker.js';
import { Keyboard } from './keyboard.js';

Gio._promisify(Gio.File.prototype, 'load_contents_async');
Gio._promisify(Gio.File.prototype, 'replace_contents_async');
Gio._promisify(Gio.MemoryOutputStream.prototype, 'splice_async');
Gio._promisify(Meta.SelectionSource.prototype, 'read_async');

const MimeTypes = {
	Text: ['text/plain;charset=utf-8', 'UTF8_STRING', 'text/plain', 'STRING'],
	Image: ['image/png', 'image/jxl', 'image/webp', 'image/avif', 'image/jpeg'],
	File: ['x-special/gnome-copied-files', 'text/uri-list'],
	Sensitive: ['x-kde-passwordManagerHint', 'application/x-keepass-clipboard', 'x-mac-creds', 'secret'],
} as const;

const TERMINAL_APP_ID_REGEX =
	/(?:gnome-terminal|ptyxis|kgx|console|konsole|kitty|alacritty|wezterm|tilix|terminator|xterm|foot|ghostty|rio)/i;
const PASTE_POLL_MS = 50;
const PASTE_DEADLINE_US = 1_000_000;
const MODIFIER_MASK =
	Clutter.ModifierType.CONTROL_MASK |
	Clutter.ModifierType.SHIFT_MASK |
	Clutter.ModifierType.MOD1_MASK |
	Clutter.ModifierType.SUPER_MASK;

export const ContentType = {
	Text: 0,
	Image: 1,
	File: 2,
} as const;

export type ContentType = (typeof ContentType)[keyof typeof ContentType];

type ClipboardContent =
	| { type: (typeof ContentType)['Text']; text: string }
	| { type: (typeof ContentType)['Image']; mimetype: string; data: Uint8Array; checksum: string }
	| { type: (typeof ContentType)['File']; paths: string[]; operation: FileOperation };

function contentChecksum(content: ClipboardContent): string | null {
	switch (content.type) {
		case ContentType.Text:
			return GLib.compute_checksum_for_string(GLib.ChecksumType.MD5, content.text, -1);
		case ContentType.Image:
			return content.checksum;
		case ContentType.File: {
			const s = content.paths.map((f) => decodeURI(f).substring('file://'.length)).join('\n');
			return GLib.compute_checksum_for_string(GLib.ChecksumType.MD5, s, -1);
		}
	}
}

function isTerminalWindow(window: Meta.Window | null): boolean {
	if (!window) return false;

	const app = Shell.WindowTracker.get_default().get_window_app(window);
	const appId = app?.get_id() ?? '';
	if (TERMINAL_APP_ID_REGEX.test(appId)) return true;

	const info = app?.get_app_info();
	const categories = info?.get_string('Categories') ?? '';
	return categories.split(';').includes('TerminalEmulator');
}

const ClipboardManagerSignals = {
	clipboard: {
		param_types: [ClipboardEntry.$gtype as GObject.GType<ClipboardEntry>],
	},
	text: {
		param_types: [GObject.TYPE_STRING],
	},
	image: {
		param_types: [
			GObject.TYPE_JSOBJECT as unknown as GObject.GType<Uint8Array>,
			GObject.TYPE_INT,
			GObject.TYPE_INT,
		],
	},
} as const;

@registerClass({
	Signals: ClipboardManagerSignals,
})
export class ClipboardManager extends GObject.Object {
	declare emit: SignalMethods<this, typeof ClipboardManagerSignals>['emit'];

	private textDecoder: TextDecoder | undefined = new TextDecoder();
	private textEncoder: TextEncoder | undefined = new TextEncoder();
	private graphemeSegmenter: Intl.Segmenter | undefined = new Intl.Segmenter();

	private selection: Meta.Selection;
	private clipboard: St.Clipboard;
	private keyboard: Keyboard | undefined;
	private signalId: number = -1;
	private pasteSignalId: number = -1;

	private prevClipboard: [ContentType, string] | null = null;

	/** Whether the paste target captured when the dialog opened is a terminal. */
	private savedTerminal: boolean | null = null;
	private _pasteTargetWindow: Meta.Window | null = null;

	constructor(
		private ext: CopyousExtension,
		private tracker: ClipboardEntryTracker,
	) {
		super();

		this.selection = global.display.get_selection();
		this.clipboard = St.Clipboard.get_default();

		this.signalId = this.selection.connect('owner-changed', this.ownerChanged.bind(this));
	}

	public destroy() {
		this.textDecoder = undefined;
		this.textEncoder = undefined;
		this.graphemeSegmenter = undefined;

		this.keyboard?.destroy();
		this.keyboard = undefined;
		this._pasteTargetWindow = null;

		if (this.signalId >= 0) this.selection.disconnect(this.signalId);
		if (this.pasteSignalId >= 0) GLib.source_remove(this.pasteSignalId);
		this.signalId = -1;
		this.pasteSignalId = -1;
	}

	public resetPrevClipboard() {
		this.prevClipboard = null;
	}

	public copyContent(content: ClipboardContent) {
		const checksum = contentChecksum(content);
		if (!checksum) return;
		this.prevClipboard = [content.type, checksum];

		// Text
		if (content.type === ContentType.Text) {
			this.clipboard.set_text(St.ClipboardType.CLIPBOARD, content.text);
			if (this.ext.settings.get_boolean('sync-primary')) {
				this.clipboard.set_text(St.ClipboardType.PRIMARY, content.text);
			}
			return;
		}

		// Image
		if (content.type === ContentType.Image) {
			this.clipboard.set_content(St.ClipboardType.CLIPBOARD, content.mimetype, content.data);
			return;
		}

		// File
		if (content.type === ContentType.File) {
			const s = `${FileOperation.Copy}\n${content.paths.join('\n')}`;
			const bytes = this.textEncoder!.encode(s);
			this.clipboard.set_content(St.ClipboardType.CLIPBOARD, MimeTypes.File[0], bytes);
			return;
		}
	}

	public savePasteTarget() {
		this._pasteTargetWindow = global.display.focus_window;
		this.savedTerminal =
			isTerminalWindow(this._pasteTargetWindow) ||
			this.keyboard?.purpose === Clutter.InputContentPurpose.TERMINAL;
	}

	public pasteContent(content: ClipboardContent) {
		const terminal = this.savedTerminal;
		const targetWindow = this._pasteTargetWindow;
		this.savedTerminal = null;
		this._pasteTargetWindow = null;

		this.copyContent(content);

		if (!this.ext.settings.get_boolean('paste-on-copy')) return;

		if (this.pasteSignalId >= 0) GLib.source_remove(this.pasteSignalId);
		const deadline = GLib.get_monotonic_time() + PASTE_DEADLINE_US;

		this.pasteSignalId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, PASTE_POLL_MS, () => {
			if (!this.ext.settings) {
				this.pasteSignalId = -1;
				return GLib.SOURCE_REMOVE;
			}

			// Never send paste keystrokes to a different window than the one active when the popup opened
			if (targetWindow && global.display.focus_window !== targetWindow) {
				this.pasteSignalId = -1;
				return GLib.SOURCE_REMOVE;
			}

			const [, , mods] = global.get_pointer();
			if (Main.modalCount > 0 || (mods & MODIFIER_MASK) !== 0) {
				if (GLib.get_monotonic_time() < deadline) return GLib.SOURCE_CONTINUE;
				this.pasteSignalId = -1;
				return GLib.SOURCE_REMOVE;
			}

			this.keyboard ??= new Keyboard();
			if (terminal ?? this.keyboard.purpose === Clutter.InputContentPurpose.TERMINAL) {
				if (content.type === ContentType.Image) {
					this.pasteSignalId = -1;
					return GLib.SOURCE_REMOVE;
				}
				this.keyboard.chord([Clutter.KEY_Control_L, Clutter.KEY_Shift_L, Clutter.KEY_v]);
			} else {
				this.keyboard.chord([Clutter.KEY_Control_L, Clutter.KEY_v]);
			}

			this.pasteSignalId = -1;
			return GLib.SOURCE_REMOVE;
		});
	}

	public pasteTextTransient(s: string) {
		const content: ClipboardContent = { type: ContentType.Text, text: s };
		const checksum = contentChecksum(content);
		if (checksum) this.prevClipboard = [ContentType.Text, checksum];
		this.pasteContent(content);
	}

	public copyText(s: string) {
		this.copyContent({ type: ContentType.Text, text: s });
		this.emit('text', s);
	}

	public pasteText(s: string) {
		this.pasteContent({ type: ContentType.Text, text: s });
	}

	public copyPng(data: Uint8Array, width: number, height: number) {
		const checksum = GLib.compute_checksum_for_bytes(GLib.ChecksumType.MD5, data);
		if (!checksum) return;
		this.copyContent({ type: ContentType.Image, mimetype: 'image/png', data, checksum });
		this.emit('image', data, width, height);
	}

	public async copyEntry(entry: ClipboardEntry) {
		await this.handleEntry(entry, false);
	}

	public async pasteEntry(entry: ClipboardEntry) {
		await this.handleEntry(entry, true);
	}

	private async handleEntry(entry: ClipboardEntry, paste: boolean) {
		const fn = paste ? this.pasteContent.bind(this) : this.copyContent.bind(this);

		if (this.ext.settings.get_boolean('update-date-on-copy')) {
			entry.datetime = GLib.DateTime.new_now_utc();
		}

		switch (entry.type) {
			case ItemType.Text:
			case ItemType.Code: {
				const blobUri = getBlobUri(entry.metadata);
				if (blobUri) {
					try {
						const blobFile = Gio.File.new_for_uri(blobUri);
						const [contents] = await blobFile.load_contents_async(null);
						return fn({ type: ContentType.Text, text: this.textDecoder!.decode(contents) });
					} catch {
						this.ext.logger.error('Failed to load text blob', blobUri);
						break;
					}
				}
				return fn({ type: ContentType.Text, text: entry.content });
			}
			case ItemType.Link:
			case ItemType.Character:
			case ItemType.Color:
				return fn({ type: ContentType.Text, text: entry.content });
			case ItemType.Image:
				try {
					const image = Gio.File.new_for_uri(entry.content);
					const [contents, _etag] = await image.load_contents_async(null);
					const [contentType] = Gio.content_type_guess(image.get_path(), contents);
					const mimetype = Gio.content_type_get_mime_type(contentType);
					if (!mimetype) break;

					const checksum = GLib.compute_checksum_for_bytes(GLib.ChecksumType.MD5, contents);
					if (!checksum) return;

					return fn({ type: ContentType.Image, mimetype, data: contents, checksum });
				} catch {
					break;
				}
			case ItemType.File:
			case ItemType.Files: {
				const paths = entry.content.split('\n');
				return fn({ type: ContentType.File, paths, operation: FileOperation.Copy });
			}
		}
	}

	private shouldSave(mimeTypes: readonly string[]): boolean {
		if (!this.ext.settings.get_boolean('capture-enabled')) return false;
		if ((Main.sessionMode as { isLocked?: boolean }).isLocked) return false;
		if (this.ext.settings.get_boolean('incognito')) return false;

		// Mime Type
		if (MimeTypes.Sensitive.some((value) => mimeTypes.includes(value))) {
			return false;
		}

		// WM Class / App ID (case-insensitive substring match)
		const window = global.display.focus_window;
		if (window) {
			const exclusions = this.ext.settings
				.get_strv('wmclass-exclusions')
				.map((s) => s.trim().toLowerCase())
				.filter(Boolean);
			if (exclusions.length > 0) {
				const wmClass = (window.wm_class ?? '').toLowerCase();
				const appId = (Shell.WindowTracker.get_default().get_window_app(window)?.get_id() ?? '').toLowerCase();
				if (exclusions.some((ex) => (wmClass && wmClass.includes(ex)) || (appId && appId.includes(ex)))) {
					return false;
				}
			}
		}

		return true;
	}

	private async ownerChanged(
		_selection: Meta.Selection,
		selectionType: Meta.SelectionType,
		selectionSource: Meta.SelectionSource | null,
	) {
		try {
			if (selectionSource === null) return;
			if (selectionType !== Meta.SelectionType.SELECTION_CLIPBOARD) return;

			const mimeTypes = selectionSource.get_mimetypes();
			const content = await this.getContent(selectionSource, mimeTypes);
			if (!content) return;

			const checksum = contentChecksum(content);
			if (!checksum) return;

			// Check duplicate
			if (this.prevClipboard) {
				const [type, prevChecksum] = this.prevClipboard;
				if (type === content.type && prevChecksum === checksum) {
					return;
				}

				// Do not update clipboard when clipboard ownership of a copied file is lost
				// i.e. nautilus is closed
				if (type === ContentType.File && content.type === ContentType.Text && prevChecksum === checksum) {
					return;
				}
			}

			this.prevClipboard = [content.type, checksum];

			// Check if history should be saved after setting the previous clipboard item.
			// This ensures that content copied in incognito mode is not saved to history
			// after copying an item after exiting incognito mode.
			if (!this.shouldSave(mimeTypes)) return;

			const res = await this.convertContent(content);
			if (!res) return;

			const [type, text, metadata] = res;
			const enabledTypes = this.ext.settings.get_strv('enabled-content-types');
			if (enabledTypes.length > 0 && !enabledTypes.includes(type)) return;

			const entry = await this.tracker.insert(type, text, metadata);
			if (entry) {
				this.emit('clipboard', entry);
			}
		} catch (e) {
			this.ext.logger.error(e);
		}
	}

	private async getContent(
		selectionSource: Meta.SelectionSource,
		mimeTypes: readonly string[],
	): Promise<ClipboardContent | null> {
		async function getBytes(mimeType: string): Promise<Uint8Array<ArrayBufferLike>> {
			const source = await selectionSource.read_async(mimeType, null);
			const out = Gio.MemoryOutputStream.new_resizable();
			await out.splice_async(
				source,
				Gio.OutputStreamSpliceFlags.CLOSE_SOURCE | Gio.OutputStreamSpliceFlags.CLOSE_TARGET,
				GLib.PRIORITY_DEFAULT,
				null,
			);
			return out.steal_as_bytes().toArray();
		}

		// Image
		const imageMimeType = MimeTypes.Image.find((value) => mimeTypes.includes(value));
		if (imageMimeType) {
			const bytes = await getBytes(imageMimeType);
			const maxBytes = this.ext.settings.get_int('max-image-size-mb') * 1024 * 1024;
			if (bytes.length > 0 && bytes.length <= maxBytes) {
				const checksum = GLib.compute_checksum_for_bytes(GLib.ChecksumType.MD5, bytes);
				if (!checksum) return null;
				return { type: ContentType.Image, mimetype: imageMimeType, data: bytes, checksum };
			} else {
				return null;
			}
		}

		// File
		const fileMimeType = MimeTypes.File.find((value) => mimeTypes.includes(value));
		if (fileMimeType) {
			const bytes = await getBytes(fileMimeType);
			const text = this.textDecoder!.decode(bytes).trim();
			if (text) {
				const files = text
					.split('\n')
					.map((f) => f.trim())
					.filter((f) => f.length !== 0);
				const operation = files[0]?.toLowerCase();
				if (operation === FileOperation.Copy || operation === FileOperation.Cut) {
					return { type: ContentType.File, paths: files.slice(1), operation };
				} else {
					return { type: ContentType.File, paths: files, operation: FileOperation.Copy };
				}
			} else {
				return null;
			}
		}

		// Text
		const textMimeType = MimeTypes.Text.find((value) => mimeTypes.includes(value));
		if (textMimeType) {
			const bytes = await getBytes(textMimeType);
			const text = this.textDecoder!.decode(bytes);
			if (text && text.trim()) {
				return { type: ContentType.Text, text };
			} else {
				return null;
			}
		}

		return null;
	}

	private async convertContent(content: ClipboardContent): Promise<[ItemType, string, Metadata | null] | null> {
		if (content.type === ContentType.Text) {
			const trimmed = content.text.trim();

			// Link
			try {
				if (trimmed.startsWith('http') && GLib.uri_is_valid(trimmed, GLib.UriFlags.NONE)) {
					return [ItemType.Link, content.text, null];
				}
			} catch {
				// Ignore
			}

			// Character
			const maxCharacters = this.ext.settings.get_child('character-item').get_int('max-characters');
			if (!this.hasMoreGraphemes(trimmed, maxCharacters)) {
				return [ItemType.Character, content.text, null];
			}

			// Color
			if (Color.parse(trimmed)) {
				return [ItemType.Color, content.text, null];
			}

			// Code
			const slice = trimmed.slice(0, 10000);
			const n = Math.max(1, slice.length / 100);
			const highlightResult = this.ext.hljs?.highlightAuto(slice);
			if (highlightResult && highlightResult.language && highlightResult.relevance / n >= 3) {
				const id = highlightResult.language;
				const name = this.ext.hljs?.getLanguage(id)?.name ?? id;
				const language = { id, name: id.length < name.length - 3 ? id.charAt(0) + id.slice(1) : name };
				const [preview, blob] = await this.maybeStoreTextBlob(content.text);
				return [ItemType.Code, preview, blob ? { language, blob } : { language }];
			}

			// Text
			const [preview, blob] = await this.maybeStoreTextBlob(content.text);
			return [ItemType.Text, preview, blob ? { blob } : null];
		}

		// Image
		if (content.type === ContentType.Image) {
			try {
				const path = getImagesPath(this.ext);
				const dirPath = path.get_path();
				if (dirPath) GLib.mkdir_with_parents(dirPath, 0o700);
				else if (!path.query_exists(null)) path.make_directory_with_parents(null);

				const extension = content.mimetype.split('/')[1]!;
				const image = path.get_child(`${content.checksum}.${extension}`);
				if (!image.query_exists(null)) {
					await image.replace_contents_async(
						content.data,
						null,
						false,
						Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION,
						null,
					);
				}

				return [ItemType.Image, image.get_uri(), null];
			} catch {
				return null;
			}
		}

		// File
		if (content.type === ContentType.File) {
			const metadata = { operation: content.operation };
			if (content.paths.length === 1) {
				return [ItemType.File, content.paths[0]!, metadata];
			} else {
				return [ItemType.Files, content.paths.join('\n'), metadata];
			}
		}

		return null;
	}

	private async maybeStoreTextBlob(text: string): Promise<[string, string | null]> {
		const bytes = encodeLargeText(text);
		if (!bytes) return [text, null];

		try {
			const checksum = GLib.compute_checksum_for_bytes(GLib.ChecksumType.MD5, bytes);
			if (!checksum) return [text, null];

			const path = getBlobsPath(this.ext);
			const dirPath = path.get_path();
			if (dirPath) GLib.mkdir_with_parents(dirPath, 0o700);
			else if (!path.query_exists(null)) path.make_directory_with_parents(null);

			const blobFile = path.get_child(`${checksum}.txt`);
			if (!blobFile.query_exists(null)) {
				await blobFile.replace_contents_async(
					bytes,
					null,
					false,
					Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION,
					null,
				);
			}

			return [truncateTextPreview(text), blobFile.get_uri()];
		} catch (e) {
			this.ext.logger.error('Failed to store text blob', e);
			return [text, null];
		}
	}

	private hasMoreGraphemes(text: string, max: number): boolean {
		const iterator = this.graphemeSegmenter!.segment(text)[Symbol.iterator]();
		for (let i = 0; i < max; i++) iterator.next();
		return iterator.next().value !== undefined;
	}
}
