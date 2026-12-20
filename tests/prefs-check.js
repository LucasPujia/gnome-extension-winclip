// Isolated GTK4 / Libadwaita smoke check for WinClip prefs.js
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const resource = Gio.Resource.load('/usr/share/gnome-shell/org.gnome.Shell.Extensions.src.gresource');
Gio.resources_register(resource);

const { default: Adw } = await import('gi://Adw?version=1');
const { default: Gtk } = await import('gi://Gtk?version=4.0');

const { extensionManager } = await import('resource:///org/gnome/Shell/Extensions/js/extensionsService.js');
const { ExtensionType, ExtensionState, serializeExtension } = await import(
	'resource:///org/gnome/Shell/Extensions/js/misc/extensionUtils.js'
);

Adw.init();

function check(condition, message) {
	if (!condition) throw new Error(message);
}

function collectWidgets(root, out = []) {
	out.push(root);
	if (typeof root.get_first_child === 'function') {
		for (let child = root.get_first_child(); child; child = child.get_next_sibling()) {
			collectWidgets(child, out);
		}
	}
	return out;
}

const extDir = ARGV[0];
check(extDir, 'Usage: gjs -m tests/prefs-check.js <extracted-ext-dir>');

const metaFile = Gio.File.new_for_path(`${extDir}/metadata.json`);
const [, metaBytes] = metaFile.load_contents(null);
const metadata = JSON.parse(new TextDecoder().decode(metaBytes));

const extObj = extensionManager.createExtensionObject(
	serializeExtension({
		metadata,
		type: ExtensionType.PER_USER,
		state: ExtensionState.ACTIVE,
		enabled: true,
		path: extDir,
		error: '',
		hasPrefs: true,
		hasUpdate: false,
		canChange: true,
		sessionModes: ['user'],
	}),
);

const prefsModule = await import(GLib.filename_to_uri(`${extDir}/prefs.js`, null));
const prefsObj = new prefsModule.default({ ...metadata, dir: extObj.dir, path: extDir });
extObj.stateObj = prefsObj;

const window = new Adw.PreferencesWindow({ title: metadata.name, search_enabled: false });
await prefsObj.fillPreferencesWindow(window);

const expectedPages = ['general', 'history', 'appearance', 'shortcuts', 'privacy'];
for (const pageName of expectedPages) {
	window.set_visible_page_name(pageName);
	const visible = window.get_visible_page();
	check(visible && visible.get_name() === pageName, `Missing prefs page: ${pageName}`);
}

const widgets = collectWidgets(window);
const titles = new Set();
let themeRow = null;
for (const widget of widgets) {
	if (typeof widget.get_title === 'function') {
		const t = widget.get_title();
		if (t) titles.add(t);
		if (t === 'Theme' && widget instanceof Adw.ComboRow) themeRow = widget;
	}
}

for (const expectedTitle of [
	'Enable Clipboard Capture',
	'Emoji Search Languages',
	'Deduplicate Copied Items',
	'Maximum Image Size (MiB)',
	'Enabled Content Types',
	'Theme',
	'Accent Color',
	'Font Size',
	'Popup Position Mode',
	'Popup Width',
	'Visible Tabs',
	'Show Link Preview',
	'Show Link Title',
	'Show Link Preview Image',
	'Card Density',
	'Thumbnail Height',
	'Open Emoji Picker',
	'Close Dialog',
	'Next Tab',
	'Previous Tab',
	'Navigate Items',
	'Navigate Controls',
	'Approved Shortcut Conflict Overrides',
	'Incognito Mode',
	'Clear All History',
	'Clean Cached Previews',
]) {
	check(titles.has(expectedTitle), `Missing expected prefs row: ${expectedTitle}`);
}
check(!titles.has('Link Preview Orientation'), 'Removed Link Preview Orientation row should not exist');

check(themeRow !== null, 'Missing Theme ComboRow');
check(themeRow.get_model().get_n_items() === 5, `Expected 5 theme options, got ${themeRow.get_model().get_n_items()}`);
check(themeRow.get_model().get_string(4) === 'Win11', `Expected 5th theme option 'Win11', got ${themeRow.get_model().get_string(4)}`);

// Verify live settings round-trip without crashing
const settings = prefsObj.getSettings();
const prevCapture = settings.get_boolean('capture-enabled');
settings.set_boolean('capture-enabled', !prevCapture);
settings.set_boolean('capture-enabled', prevCapture);

window.emit('close-request');
window.close();
print('WINCLIP-PREFS PASS (5 pages, all controls verified)');
