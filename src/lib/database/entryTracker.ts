import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import type CopyousExtension from '../../extension.js';
import {
	ItemType,
	getBlobsPath,
	getCachePath,
	getDefaultDatabaseFile,
	getImagePreviewPath,
	getImagesPath,
} from '../common/constants.js';
import { ClipboardHistory, DatabaseBackend } from '../common/settings.js';
import { getLinkImagePath } from '../misc/link.js';
import { ClipboardEntry, Database, Metadata, getBlobUri } from './database.js';
import { JsonDatabase } from './json.js';
import { MemoryDatabase } from './memory.js';

export class ClipboardEntryTracker {
	private _database: Database | undefined;
	private _entries: Map<number, ClipboardEntry> = new Map();
	private _fromDefault: boolean = false;
	private _orphanCleanupIdleId: number = -1;

	constructor(private ext: CopyousExtension) {}

	get shouldInit(): boolean {
		if (this._fromDefault) {
			this._fromDefault = false;
			return false;
		}

		return true;
	}

	async init(): Promise<ClipboardEntry[]> {
		if (this._database) {
			await this.clear();
			await this.destroy();
		}

		const backend: DatabaseBackend = this.ext.settings.get_enum('database-backend');
		const file = this.getFile();
		const dir = file.get_parent()!;
		const fileName = file.get_basename()!.replace(/(\.db|\.json)$/, '');
		const jsonFile = dir.get_child(`${fileName}.json`);

		let entries: ClipboardEntry[] | null;
		if (
			backend === DatabaseBackend.Memory ||
			(backend === DatabaseBackend.Default && this.ext.settings.get_boolean('in-memory-database'))
		) {
			if (backend !== DatabaseBackend.Memory) {
				this._fromDefault = true;
				this.ext.settings.set_enum('database-backend', DatabaseBackend.Memory);
			}
			entries = await this.initMemory();
		} else {
			entries = await this.initJson(jsonFile);
			if (entries !== null) {
				if (backend !== DatabaseBackend.Json) {
					this._fromDefault = true;
					this.ext.settings.set_enum('database-backend', DatabaseBackend.Json);
				}
			} else {
				entries = await this.initMemory();
				if (backend !== DatabaseBackend.Memory) {
					this._fromDefault = true;
					this.ext.settings.set_enum('database-backend', DatabaseBackend.Memory);
				}
			}
		}

		// Drop image/blob entries whose backing file no longer exists on disk
		const validEntries: ClipboardEntry[] = [];
		const missingFiles: ClipboardEntry[] = [];
		for (const entry of entries) {
			const blobUri = getBlobUri(entry.metadata);
			if (entry.type === ItemType.Image && !Gio.File.new_for_uri(entry.content).query_exists(null)) {
				missingFiles.push(entry);
				continue;
			}
			if (blobUri && !Gio.File.new_for_uri(blobUri).query_exists(null)) {
				missingFiles.push(entry);
				continue;
			}
			validEntries.push(entry);
		}
		if (missingFiles.length > 0) {
			await Promise.all(missingFiles.map((entry) => this.removeMissingFileEntry(entry)));
			this.ext.logger.log(`Removed ${missingFiles.length} entries with missing backing files`);
		}

		// Track all valid entries
		this.track(...validEntries);

		// Delete oldest entries
		await this.deleteOldest();

		// Clean orphan image/preview files in the background
		if (this._database instanceof JsonDatabase) {
			this.scheduleOrphanCleanup();
		}

		return validEntries;
	}

	private getFile(): Gio.File {
		// Check if DEBUG_WINCLIP_DBPATH is set
		const environment = GLib.get_environ();
		const debugPath = GLib.environ_getenv(environment, 'DEBUG_WINCLIP_DBPATH');
		if (debugPath) {
			this.ext.logger.log('Using debug database');
			return Gio.File.new_for_path(debugPath);
		}

		// Get database location or use default ${XDG_DATA_HOME}/${EXTENSION UUID}
		const location = this.ext.settings.get_string('database-location');
		return location ? Gio.File.new_for_path(location) : getDefaultDatabaseFile(this.ext);
	}

	private async removeMissingFileEntry(entry: ClipboardEntry): Promise<void> {
		if (entry.type === ItemType.Image) {
			try {
				const preview = getImagePreviewPath(this.ext, Gio.File.new_for_uri(entry.content));
				if (preview.query_exists(null)) preview.delete(null);
			} catch {
				// Ignore preview cleanup errors
			}
		}
		await this._database?.delete(entry);
	}

	private scheduleOrphanCleanup(): void {
		this.cancelOrphanCleanup();
		this._orphanCleanupIdleId = GLib.idle_add(GLib.PRIORITY_LOW, () => {
			this._orphanCleanupIdleId = -1;
			if (this._database instanceof JsonDatabase) {
				this.cleanOrphanFiles();
			}
			return GLib.SOURCE_REMOVE;
		});
	}

	private cancelOrphanCleanup(): void {
		if (this._orphanCleanupIdleId >= 0) {
			GLib.source_remove(this._orphanCleanupIdleId);
			this._orphanCleanupIdleId = -1;
		}
	}

	private async initJson(file: Gio.File | null): Promise<ClipboardEntry[] | null> {
		if (file === null) return await this.initMemory();

		try {
			this.ext.logger.log('Using JSON database');
			this._database = new JsonDatabase(this.ext, file);
			await this._database.init();
			return await this._database.entries();
		} catch (e) {
			this.ext.logger.error('Failed to initialize JSON database', e);
			this.ext.notificationManager?.warning(_('Failed to load JSON'), _('Clipboard history will be disabled'));

			return null;
		}
	}

	private async initMemory(): Promise<ClipboardEntry[]> {
		this.ext.logger.log('Using in-memory database');

		this._database = new MemoryDatabase();
		await this._database.init();
		return [];
	}

	public async clear(history: ClipboardHistory | null = null) {
		if (!this._database) return;

		this.ext.clipboardManager?.resetPrevClipboard();
		history ??= this.ext.settings.get_enum('clipboard-history');
		const deleted = await this._database.clear(history);
		deleted.forEach((id) => this.deleteFromDatabase(id));
	}

	public async destroy() {
		this.cancelOrphanCleanup();
		await this._database?.close();
		this._database = undefined;
		this._entries.clear();
	}

	/**
	 * Inserts an entry into the database
	 * @param type The type of the entry
	 * @param content The content of the entry
	 * @param metadata The metadata of the entry
	 * @returns The inserted entry or null if the entry could not be inserted or is already tracked
	 */
	public async insert(
		type: ItemType,
		content: string,
		metadata: Metadata | null = null,
	): Promise<ClipboardEntry | null> {
		if (this.ext.settings.get_boolean('enable-deduplication')) {
			const id = await this._database?.selectConflict({ type, content, metadata });
			if (id) {
				// Check if the entry is already tracked
				const trackedEntry = this._entries.get(id);
				if (trackedEntry) {
					trackedEntry.datetime = GLib.DateTime.new_now_utc();
					return null;
				}
			}
		}

		const entry = await this._database?.insert(type, content, metadata);
		if (!entry) return null;

		// Start tracking it
		this.track(entry);

		// Also delete oldest entries
		await this.deleteOldest();

		return entry;
	}

	public checkOldest(): boolean {
		const M = this.ext.settings.get_int('history-time');
		if (M === 0) return false;

		const now = GLib.DateTime.new_now_utc();
		const olderThan = now.add_minutes(-M)!;

		for (const entry of this._entries.values()) {
			if (entry.pinned || entry.tag) continue;
			if (entry.datetime.compare(olderThan) < 0) return true;
		}

		return false;
	}

	public async deleteOldest() {
		const N = this.ext.settings.get_int('history-length');
		const M = this.ext.settings.get_int('history-time');
		const deleted = await this._database?.deleteOldest(N, M);
		if (deleted) deleted.forEach((id) => this.deleteFromDatabase(id));
	}

	private track(...entries: ClipboardEntry[]) {
		for (const entry of entries) {
			entry.connect('notify::content', async () => {
				const id = await this._database?.updateProperty(entry, 'content');
				// If entry conflicts with another entry, delete it
				if (id !== undefined && id >= 0) {
					entry.emit('delete');

					// Update the date of the other entry
					const conflicted = this._entries.get(id);
					if (conflicted) {
						conflicted.datetime = entry.datetime;
					}
				}
			});
			entry.connect('notify::pinned', () => this._database?.updateProperty(entry, 'pinned'));
			entry.connect('notify::tag', () => this._database?.updateProperty(entry, 'tag'));
			entry.connect('notify::datetime', () => this._database?.updateProperty(entry, 'datetime'));
			entry.connect('notify::metadata', () => this._database?.updateProperty(entry, 'metadata'));
			entry.connect('notify::title', () => this._database?.updateProperty(entry, 'title'));
			entry.connect('delete', () => this.delete(entry));
			this._entries?.set(entry.id, entry);
		}
	}

	private async delete(entry: ClipboardEntry) {
		if (entry.type === ItemType.Image) {
			// Delete image and its preview
			try {
				const file = Gio.File.new_for_uri(entry.content);
				const preview = getImagePreviewPath(this.ext, file);
				if (preview.query_exists(null)) {
					preview.delete(null);
				}
				if (file.query_exists(null)) {
					file.delete(null);
				}
			} catch {
				this.ext.logger.error('Failed to delete image', entry.content);
			}
		} else if (entry.type === ItemType.Link && entry.metadata) {
			// Delete thumbnail image
			const metadata: { image: string | null } = { image: null, ...entry.metadata };
			if (metadata.image) {
				try {
					const file = getLinkImagePath(this.ext, metadata.image);
					if (file?.query_exists(null)) {
						file.delete(null);
					}
				} catch {
					this.ext.logger.error('Failed to delete thumbnail image', metadata.image);
				}
			}
		}

		const blobUri = getBlobUri(entry.metadata);
		if (blobUri) {
			try {
				const stillReferenced = Array.from(this._entries.values()).some(
					(other) => other.id !== entry.id && getBlobUri(other.metadata) === blobUri,
				);
				if (!stillReferenced) {
					const file = Gio.File.new_for_uri(blobUri);
					if (file.query_exists(null)) {
						file.delete(null);
					}
				}
			} catch {
				this.ext.logger.error('Failed to delete text blob', blobUri);
			}
		}

		// Delete from database if not deleted already
		if (this._entries.has(entry.id)) {
			await this._database?.delete(entry);
			this._entries.delete(entry.id);
		}
		this.ext.clipboardManager?.resetPrevClipboard();
	}

	private deleteFromDatabase(id: number) {
		const entry = this._entries.get(id);
		if (entry) {
			this._entries.delete(id);
			entry.emit('delete');
		}
	}

	public cleanOrphanFiles(): number {
		const keepImages = new Set<string>();
		const keepBlobs = new Set<string>();
		const keepPreviews = new Set<string>();
		const keepLinkImages = new Set<string>();

		for (const entry of this._entries.values()) {
			const blobUri = getBlobUri(entry.metadata);
			if (blobUri) {
				const blobName = Gio.File.new_for_uri(blobUri).get_basename();
				if (blobName) keepBlobs.add(blobName);
			}

			if (entry.type === ItemType.Image) {
				const file = Gio.File.new_for_uri(entry.content);
				const name = file.get_basename();
				if (name) keepImages.add(name);
				const previewName = getImagePreviewPath(this.ext, file).get_basename();
				if (previewName) keepPreviews.add(previewName);
			} else if (entry.type === ItemType.Link && entry.metadata) {
				const meta: { image?: string | null } = { image: null, ...entry.metadata };
				if (meta.image) {
					const linkName = getLinkImagePath(this.ext, meta.image)?.get_basename();
					if (linkName) keepLinkImages.add(linkName);
				}
			}
		}

		let removed = 0;
		removed += this.pruneDir(getImagesPath(this.ext), keepImages);
		removed += this.pruneDir(getBlobsPath(this.ext), keepBlobs);
		removed += this.pruneDir(getCachePath(this.ext).get_child('previews'), keepPreviews);
		removed += this.pruneDir(getCachePath(this.ext).get_child('links'), keepLinkImages);
		return removed;
	}

	private pruneDir(dir: Gio.File, keepNames: Set<string>): number {
		if (!dir.query_exists(null)) return 0;

		let removed = 0;
		try {
			const enumerator = dir.enumerate_children(
				Gio.FILE_ATTRIBUTE_STANDARD_NAME,
				Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
				null,
			);
			let info: Gio.FileInfo | null;
			while ((info = enumerator.next_file(null)) !== null) {
				const name = info.get_name();
				if (!keepNames.has(name)) {
					try {
						dir.get_child(name).delete(null);
						removed++;
					} catch {
						// Ignore individual file errors
					}
				}
			}
			enumerator.close(null);
		} catch {
			// Ignore directory errors
		}
		return removed;
	}
}
