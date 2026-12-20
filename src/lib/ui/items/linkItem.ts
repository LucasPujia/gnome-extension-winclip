import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import Pango from 'gi://Pango';
import St from 'gi://St';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import type CopyousExtension from '../../../extension.js';
import { ActiveState } from '../../common/constants.js';
import { enumParamSpec, flagsParamSpec, registerClass } from '../../common/gjs.js';
import { Icon } from '../../common/icons.js';
import { BackgroundSize, LinkItemSettings } from '../../common/settings.js';
import { ClipboardEntry, LinkMetadata } from '../../database/database.js';
import { tryGetLinkImage, tryGetMetadata } from '../../misc/link.js';
import { ImagePreview } from '../components/contentPreview.js';
import { SearchQuery } from '../searchEntry.js';
import { ClipboardItem } from './clipboardItem.js';

const SPACING = 3;
const IMAGE_SPACING = 6;
const MIN_SIDE_IMAGE_HEIGHT = 48;
const HORIZONTAL_ASPECT_THRESHOLD = 1.2;

@registerClass({
	Properties: {
		'metadata': GObject.ParamSpec.jsobject('metadata', null, null, GObject.ParamFlags.READWRITE),
		'show-title': GObject.ParamSpec.boolean('show-title', null, null, GObject.ParamFlags.READWRITE, true),
		'show-image': GObject.ParamSpec.boolean('show-image', null, null, GObject.ParamFlags.READWRITE, false),
		'background-size': enumParamSpec(
			'background-size',
			GObject.ParamFlags.READWRITE,
			BackgroundSize,
			BackgroundSize.Contain,
		),
		'active': flagsParamSpec('active', GObject.ParamFlags.WRITABLE, ActiveState, ActiveState.None),
		'top-padding': GObject.ParamSpec.boolean('top-padding', null, null, GObject.ParamFlags.WRITABLE, false),
	},
})
export class LinkPreview extends St.Widget {
	private _metadata: LinkMetadata | null = null;
	private _showTitle: boolean = true;
	private _showImage: boolean = false;
	private _backgroundSize: BackgroundSize = BackgroundSize.Contain;
	private _topPadding: boolean = false;

	private _image?: ImagePreview | null;
	private readonly _title: St.Label;
	private readonly _url: St.Label;
	private readonly _singleUrl: St.Label;

	private readonly _cancellable: Gio.Cancellable = new Gio.Cancellable();

	constructor(
		private ext: CopyousExtension,
		url: string,
	) {
		super({
			style_class: 'link-preview',
			y_expand: true,
			y_align: Clutter.ActorAlign.FILL,
		});

		this._title = new St.Label({ style_class: 'link-title', visible: false });
		this.add_child(this._title);

		this._url = new St.Label({ style_class: 'link-url small', text: url });
		this._url.clutter_text.line_wrap = true;
		this._url.clutter_text.line_wrap_mode = Pango.WrapMode.CHAR;
		this.add_child(this._url);

		this._singleUrl = new St.Label({ style_class: 'link-url', text: url });
		this._singleUrl.clutter_text.line_wrap = true;
		this._singleUrl.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
		this.add_child(this._singleUrl);

		this.configureMetadata();
	}

	get metadata(): LinkMetadata | null {
		return this._metadata;
	}

	set metadata(metadata: LinkMetadata) {
		this._metadata = metadata;
		this._title.text = metadata.title ?? '';

		this.configureMetadata();
		this.notify('metadata');
	}

	get showTitle(): boolean {
		return this._showTitle;
	}

	set showTitle(showTitle: boolean) {
		if (this._showTitle === showTitle) return;
		this._showTitle = showTitle;
		this.configureMetadata();
		this.notify('show-title');
	}

	get showImage(): boolean {
		return this._showImage;
	}

	set showImage(showImage: boolean) {
		if (this._showImage === showImage) return;
		this._showImage = showImage;
		this.configureMetadata();
		this.notify('show-image');
	}

	get backgroundSize(): BackgroundSize {
		return this._backgroundSize;
	}

	set backgroundSize(backgroundSize: BackgroundSize) {
		if (this._backgroundSize === backgroundSize) return;
		this._backgroundSize = backgroundSize;
		if (this._image) this._image.backgroundSize = backgroundSize;
		this.notify('background-size');
	}

	set active(active: ActiveState) {
		if (this._image) this._image.active = active;
		this.notify('active');
	}

	set topPadding(topPadding: boolean) {
		if (this._topPadding === topPadding) return;
		this._topPadding = topPadding;
		this.notify('top-padding');
	}

	private configureMetadata() {
		if (this._cancellable.is_cancelled()) return;

		if (this._image) {
			this._image.visible = this._showImage;
		} else if (this._image === undefined && this._metadata?.image && this._showImage) {
			this._image = null;

			tryGetLinkImage(this.ext, this._metadata.image, this._cancellable)
				.then((image) => {
					if (this._cancellable.is_cancelled()) return;

					if (image) {
						this._image = new ImagePreview(this.ext, image);
						this._image.backgroundSize = this._backgroundSize;
						this._image.visible = this._showImage;
						this.insert_child_at_index(this._image, 0);
						this.queue_relayout();
					} else {
						this._image = null;
					}
				})
				.catch(() => {});
		}

		this._title.visible = this._showTitle && Boolean(this._metadata?.title);

		this.queue_relayout();
	}

	/**
	 * Place clearly landscape images (width / height > 1.2) above the text,
	 * and square/portrait/unknown images to the left so right-aligned controls don't overlap them.
	 */
	private isImageAbove(): boolean {
		const ratio = this._image?.ratio ?? null;
		return ratio !== null && ratio > 0 && 1 / ratio > HORIZONTAL_ASPECT_THRESHOLD;
	}

	override vfunc_get_preferred_height(for_width: number): [number, number] {
		const [, nat0] = this._image?.visible ? this._image.get_preferred_height(for_width) : [0, 0];
		const vertical = this.isImageAbove();
		const textWidth =
			!vertical && nat0 > 0 ? Math.max(1, for_width - MIN_SIDE_IMAGE_HEIGHT - IMAGE_SPACING * 2) : for_width;
		const [, nat1] = this._title.visible ? this._title.get_preferred_height(textWidth) : [0, 0];
		const [min3, nat3] = this._url.get_preferred_height(textWidth);
		const [min4, nat4] = this._singleUrl.get_preferred_height(for_width);

		if (vertical && nat0 > 0) {
			const nat = nat0 + nat1 + min3 + IMAGE_SPACING;
			return [min4, Math.max(nat, nat4)];
		}

		if (nat0 > 0) {
			const nat = Math.max(MIN_SIDE_IMAGE_HEIGHT, nat1 + nat3 + (this._topPadding ? SPACING : 0));
			return [min4, Math.max(nat, nat4)];
		}

		if (nat1 > 0) {
			const nat = nat1 + nat3 + (this._topPadding ? SPACING : 0);
			return [min4, Math.max(nat, nat4)];
		}

		return [min4, nat4 + (this._topPadding ? SPACING * 2 : 0)];
	}

	override vfunc_allocate(box: Clutter.ActorBox): void {
		super.vfunc_allocate(box);

		const vertical = this.isImageAbove();

		const width = box.get_width();
		const height = box.get_height();
		const [, nat0] = this._image?.visible ? this._image.get_preferred_height(width) : [0, 0];
		let imageWidth, x;
		if (nat0 > 0) {
			if (vertical) {
				imageWidth = width;
				x = 0;
			} else {
				const maxSideWidth = Math.max(0, Math.floor(width / 2 - IMAGE_SPACING));
				const ratio = this._image?.ratio ?? null;
				const targetWidth = ratio !== null && ratio > 0 ? Math.round(height / ratio) : height;
				imageWidth = Math.clamp(targetWidth, Math.min(32, height, maxSideWidth), maxSideWidth);
				x = imageWidth + IMAGE_SPACING * 2;
			}
		} else {
			imageWidth = 0;
			x = 0;
		}

		const [min1, nat1] = this._title.get_preferred_height(width - x);
		const [min3, nat3] = this._url.get_preferred_height(width - x);

		// Add top padding for when the header is hidden
		let spacing = this._topPadding ? SPACING : 0;

		// Set minimum height to minimum of url
		let h = min3 + spacing;

		// Title
		let h1 = 0;
		if (this._title.visible) {
			if (h + nat1 <= height) {
				h1 = nat1;
			} else if (h + min1 <= height) {
				h1 = min1;
			}
		}

		this._title.opacity = h1 > 0 ? 255 : 0;
		h += h1;

		// Image
		let h0 = 0;
		if (nat0 > 0) {
			if (!vertical) {
				h0 = height;
			} else if (height - h > 30) {
				spacing = IMAGE_SPACING;
				h0 = height - h - spacing;
			}
		}

		if (this._image) this._image.opacity = h0 > 0 ? 255 : 0;
		if (vertical) h += h0;

		// Url
		const line3 = min3 - this._url.get_theme_node().get_vertical_padding();
		const h3 = line3 > 0 ? Math.min(min3 + Math.max(Math.floor((height - h) / line3) * line3, 0), nat3) : min3;

		// Allocate
		this._image?.allocate(Clutter.ActorBox.new(0, 0, imageWidth, h0));
		let y = vertical ? h0 + spacing : spacing;

		this._title.allocate(Clutter.ActorBox.new(x, y, width, y + h1));
		y += h1;

		// If image and title are hidden, show larger url
		if (h0 > 0 || h1 > 0) {
			this._url.opacity = 255;
			this._singleUrl.opacity = 0;
			this._url.allocate(Clutter.ActorBox.new(x, y, width, y + h3));
		} else {
			// Add extra top padding for same alignment as text item
			if (this._topPadding) y += SPACING;

			this._url.opacity = 0;
			this._singleUrl.opacity = 255;
			this._singleUrl.allocate(Clutter.ActorBox.new(x, y, width, height));
		}
	}

	override destroy() {
		this._cancellable.cancel();
		super.destroy();
	}
}

@registerClass()
export class LinkItem extends ClipboardItem {
	private readonly linkItemSettings: LinkItemSettings;

	private readonly _linkPreview: LinkPreview;
	private readonly _url: St.Label;

	private readonly _cancellable: Gio.Cancellable = new Gio.Cancellable();

	constructor(ext: CopyousExtension, entry: ClipboardEntry) {
		super(ext, entry, Icon.Link, _('Link'));

		this.linkItemSettings = this.ext.settings.get_child('link-item');

		this.add_style_class_name('link-item');

		this._linkPreview = new LinkPreview(ext, this.entry.content.trim());
		this._content.add_child(this._linkPreview);

		this._url = new St.Label({ style_class: 'link-url', text: this.entry.content.trim() });
		this._url.clutter_text.line_wrap = true;
		this._url.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
		this._content.add_child(this._url);

		// Bind properties
		this.linkItemSettings.connectObject('changed', this.updateLinkPreview.bind(this), this);
		this.ext.settings.connectObject('changed::show-header', this.updateLinkPreview.bind(this), this);

		this.bind_property('active', this._linkPreview, 'active', GObject.BindingFlags.DEFAULT);

		this.updateLinkPreview().catch(() => {});
	}

	public override search(query: SearchQuery): void {
		const metadata: LinkMetadata = { title: null, image: null, ...this.entry.metadata };
		const searchTexts = [this.entry.content];
		if (
			metadata.title &&
			this.linkItemSettings.get_boolean('show-link-preview') &&
			this.linkItemSettings.get_boolean('show-link-preview-title')
		) {
			searchTexts.push(metadata.title);
		}
		this.visible = query.matchesEntry(this.visible, this.entry, ...searchTexts);
	}

	private async updateLinkPreview() {
		if (this._cancellable.is_cancelled()) return;

		const patterns = this.linkItemSettings.get_strv('link-preview-exclusion-patterns');
		let regex = null;
		if (patterns.length > 0) {
			try {
				regex = new RegExp(patterns.join('|'));
			} catch {
				// Ignore
			}
		}

		const url = this.entry.content.trim();
		const showLinkPreview = this.linkItemSettings.get_boolean('show-link-preview');
		const showLinkPreviewTitle = this.linkItemSettings.get_boolean('show-link-preview-title');
		const showLinkPreviewImage = this.linkItemSettings.get_boolean('show-link-preview-image');
		const backgroundSize = this.linkItemSettings.get_enum('link-preview-image-background-size');
		const showHeader = this.ext.settings.get_boolean('show-header');
		const show = showLinkPreview && (showLinkPreviewTitle || showLinkPreviewImage) && !regex?.test(url);

		this._linkPreview.visible = show;
		this._linkPreview.showTitle = showLinkPreviewTitle;
		this._linkPreview.showImage = showLinkPreviewImage;
		this._linkPreview.backgroundSize = backgroundSize;
		this._linkPreview.topPadding = !showHeader;
		this._url.visible = !show;

		if (this.entry.metadata) {
			const metadata: LinkMetadata = { title: null, image: null, ...this.entry.metadata };
			this._linkPreview.metadata ??= metadata;
		} else if (show) {
			const metadata = await tryGetMetadata(this.ext, url, this._cancellable);
			if (this._cancellable.is_cancelled()) return;

			this.entry.metadata = metadata;
			this._linkPreview.metadata = metadata;
		}
	}

	override destroy() {
		this.linkItemSettings.disconnectObject(this);
		this._cancellable.cancel();

		super.destroy();
	}
}
