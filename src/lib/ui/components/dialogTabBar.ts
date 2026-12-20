import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import St from 'gi://St';

import { gettext as _ } from 'resource:///org/gnome/shell/extensions/extension.js';

import type CopyousExtension from '../../../extension.js';
import { DialogTab, DialogTabs, normalizeVisibleTabs } from '../../common/constants.js';
import { registerClass } from '../../common/gjs.js';
import { Icon, loadIcon } from '../../common/icons.js';

export { DialogTab };

@registerClass()
export class IncognitoButton extends St.Button {
	private readonly _incognitoIcon: Gio.Icon;
	private readonly _incognitoDisabledIcon: Gio.Icon;
	private readonly _icon: St.Icon;

	constructor(
		private ext: CopyousExtension,
		props: Partial<St.Button.ConstructorProps>,
	) {
		super({
			...props,
			toggle_mode: true,
			can_focus: true,
			accessible_name: _('Incognito Mode'),
		});

		this._incognitoIcon = loadIcon(ext, Icon.Incognito);
		this._incognitoDisabledIcon = loadIcon(ext, Icon.IncognitoDisabled);

		this._icon = new St.Icon({ gicon: this._incognitoDisabledIcon });
		this.child = this._icon;

		this.ext.settings.connectObject('changed::incognito', this.update.bind(this), this);
		this.connect('notify::checked', () => {
			this.ext.settings.set_boolean('incognito', this.checked);
			this.update();
		});
		this.update();
	}

	override destroy() {
		this.ext.settings.disconnectObject(this);
		super.destroy();
	}

	private update() {
		const incognito = this.ext.settings.get_boolean('incognito');
		this.checked = incognito;
		this._icon.gicon = incognito ? this._incognitoIcon : this._incognitoDisabledIcon;
	}
}

@registerClass({
	Properties: {
		'active-tab': GObject.ParamSpec.string(
			'active-tab',
			null,
			null,
			GObject.ParamFlags.READWRITE,
			DialogTab.Clipboard,
		),
	},
	Signals: {
		'tab-changed': { param_types: [GObject.TYPE_STRING] },
		'clear-history': {},
		'open-settings': {},
		'close': {},
	},
})
export class DialogTabBar extends St.BoxLayout {
	public readonly closeButton: St.Button;
	private _activeTab: DialogTab = DialogTab.Clipboard;
	private _visibleTabs: Set<DialogTab> = new Set(DialogTabs);
	private readonly _buttons = new Map<DialogTab, St.Button>();
	private readonly _clearButton: St.Button;

	constructor(private ext: CopyousExtension) {
		super({
			style_class: 'tab-bar',
			x_expand: true,
		});

		const tabsBox = new St.BoxLayout({ x_expand: true, style_class: 'tab-list' });
		this.add_child(tabsBox);

		const specs: [DialogTab, Icon, string][] = [
			[DialogTab.Clipboard, Icon.Clipboard, _('Clipboard')],
			[DialogTab.Pinned, Icon.Pin, _('Pinned')],
			[DialogTab.Emoji, Icon.Smile, _('Emojis')],
			[DialogTab.Kaomoji, Icon.Kaomoji, _('Kaomojis')],
			[DialogTab.Symbols, Icon.Symbols, _('Symbols')],
		];

		for (const [tab, icon, label] of specs) {
			const btn = new St.Button({
				style_class: 'tab-btn',
				can_focus: true,
				accessible_name: label,
				child: new St.Icon({ gicon: loadIcon(ext, icon) }),
			});
			btn.connect('clicked', () => {
				this.activeTab = tab;
			});
			this._buttons.set(tab, btn);
			tabsBox.add_child(btn);
		}

		const utilsBox = new St.BoxLayout({
			style_class: 'tab-utils',
			x_align: Clutter.ActorAlign.END,
			y_align: Clutter.ActorAlign.CENTER,
		});
		this.add_child(utilsBox);

		this._clearButton = new St.Button({
			style_class: 'tab-util-btn',
			can_focus: true,
			accessible_name: _('Clear History'),
			child: new St.Icon({ gicon: loadIcon(ext, Icon.Delete) }),
		});
		this._clearButton.connect('clicked', () => this.emit('clear-history'));
		utilsBox.add_child(this._clearButton);

		utilsBox.add_child(new IncognitoButton(ext, { style_class: 'tab-util-btn' }));

		const settingsBtn = new St.Button({
			style_class: 'tab-util-btn',
			can_focus: true,
			accessible_name: _('Settings'),
			child: new St.Icon({ gicon: loadIcon(ext, Icon.Settings) }),
		});
		settingsBtn.connect('clicked', () => this.emit('open-settings'));
		utilsBox.add_child(settingsBtn);

		this.closeButton = new St.Button({
			style_class: 'tab-util-btn close-btn',
			can_focus: true,
			accessible_name: _('Close'),
			child: new St.Icon({ gicon: loadIcon(ext, Icon.Close) }),
		});
		this.closeButton.connect('clicked', () => this.emit('close'));
		utilsBox.add_child(this.closeButton);

		this.ext.settings.connectObject('changed::visible-tabs', this.updateVisibleTabs.bind(this), this);
		this.updateVisibleTabs();
		this.updateActiveStyles();
	}

	override destroy() {
		this.ext.settings.disconnectObject(this);
		super.destroy();
	}

	public setClearVisible(visible: boolean): void {
		this._clearButton.visible = visible;
	}

	public setClearSensitive(sensitive: boolean): void {
		this._clearButton.reactive = sensitive;
		this._clearButton.can_focus = sensitive;
		if (sensitive) {
			this._clearButton.remove_style_pseudo_class('insensitive');
		} else {
			this._clearButton.add_style_pseudo_class('insensitive');
		}
	}

	public isTabVisible(tab: DialogTab): boolean {
		return this._visibleTabs.has(tab);
	}

	public getFirstVisibleTab(): DialogTab {
		return DialogTabs.find((tab) => this._visibleTabs.has(tab)) ?? DialogTab.Clipboard;
	}

	public cycleTab(delta: 1 | -1): void {
		const visible = DialogTabs.filter((tab) => this._visibleTabs.has(tab));
		if (visible.length <= 1) return;
		const idx = visible.indexOf(this._activeTab);
		const next = visible[(idx + delta + visible.length) % visible.length]!;
		this.activeTab = next;
	}

	private updateVisibleTabs() {
		this._visibleTabs = normalizeVisibleTabs(this.ext.settings.get_strv('visible-tabs'));
		for (const [tab, btn] of this._buttons) {
			btn.visible = this._visibleTabs.has(tab);
		}
		if (!this._visibleTabs.has(this._activeTab)) {
			this.activeTab = this.getFirstVisibleTab();
		}
	}

	get activeTab(): DialogTab {
		return this._activeTab;
	}

	set activeTab(tab: DialogTab) {
		if (this._activeTab === tab) return;
		this._activeTab = tab;
		this.updateActiveStyles();
		this.notify('active-tab');
		this.emit('tab-changed', tab);
	}

	private updateActiveStyles() {
		for (const [tab, btn] of this._buttons) {
			if (tab === this._activeTab) {
				btn.add_style_class_name('active');
			} else {
				btn.remove_style_class_name('active');
			}
		}
	}
}
