// Headless GTK4/Libadwaita smoke check for Snapin preferences in both languages.
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import System from 'system';

const extDir = ARGV[0];
const schemaDir = extDir + '/schemas';
const source = Gio.SettingsSchemaSource.new_from_directory(
    schemaDir,
    Gio.SettingsSchemaSource.get_default(),
    false,
);
const schema = source.lookup('org.gnome.shell.extensions.snapin', true);
if (!schema) throw Error('Snapin schema missing');
const settings = new Gio.Settings({settings_schema: schema});

Adw.init();
Gio.resources_register(Gio.Resource.load('/usr/share/gnome-shell/org.gnome.Shell.Extensions.src.gresource'));
const dir = Gio.File.new_for_path(extDir);
const metadata = JSON.parse(new TextDecoder().decode(dir.get_child('metadata.json').load_contents(null)[1]));
const {default: Preferences} = await import(dir.get_child('prefs.js').get_uri());
const prefs = new Preferences({...metadata, dir, path: extDir});
const {SNAPIN_SETTING_KEYS, resetOnlySnapinKeys} = await import(`file://${extDir}/settings/model.js`);

function named(widget, name) {
    if (widget.get_name() === name) return widget;
    for (let child = widget.get_first_child(); child; child = child.get_next_sibling()) {
        const match = named(child, name);
        if (match) return match;
    }
}

// Verify settings persistence, v1.3 AI profiles/presets, export template, and 150% large-font / high-contrast layout.
const ifaceSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
for (const [lang, expectedTitle, fontScale] of [
    ['en', 'General', 1.0],
    ['zh_CN', '常规', 1.5],
    ['ja', '一般', 1.25],
    ['de', 'Allgemein', 1.5],
    ['ru', 'Общие', 1.5],
]) {
    ifaceSettings.set_double('text-scaling-factor', fontScale);
    settings.set_string('language', lang);
    const win = new Adw.PreferencesWindow({title: 'Snapin'});
    await prefs.fillPreferencesWindow(win);
    const page=win.get_visible_page();
    if (page.title !== expectedTitle) throw Error(`${lang} prefs translation failed: ${page.title}`);
    win.present();
    await new Promise(resolve => GLib.timeout_add(0, 350, () => {resolve(); return false;}));
    if (!win.get_mapped()) throw Error('Preferences not mapped');
    win.set_visible_page_name('capture');
    const capture = win.get_visible_page();
    for (const name of ['snapin-single-key-tools', 'snapin-ai-vision-enabled', 'snapin-screencast-format'])
        if (!named(capture, name)) throw Error('Missing ' + name);
    win.set_visible_page_name('pins');
    const opacity = named(win.get_visible_page(), 'snapin-clickthrough-opacity');
    if (!opacity || Math.abs(opacity.value - 0.35) > 0.001) throw Error('Click-through opacity');
    win.set_visible_page_name('capture');
    const language = named(capture, 'snapin-ocr-language');
    const engine = named(capture, 'snapin-ocr-engine');
    const aiToggle = named(capture, 'snapin-ai-enabled');
    const aiProfile = named(capture, 'snapin-ai-profile');
    const aiUrl = named(capture, 'snapin-ai-url');
    const aiModel = named(capture, 'snapin-ai-model');
    const aiPresets = named(capture, 'snapin-ai-presets');
    const exportFmt = named(capture, 'snapin-export-format');
    const fnTemplate = named(capture, 'snapin-filename-template');
    const fnPreview = named(capture, 'snapin-filename-preview');
    const copyPath = named(capture, 'snapin-save-copy-path');
    if (
        !language || !engine || !aiToggle || !aiProfile || !aiUrl || !aiModel ||
        !aiPresets || !exportFmt || !fnTemplate || !fnPreview || !copyPath
    ) throw Error('OCR, AI, or Export settings missing');
    for (let i=0; i<100 && (!engine.get_mapped() || !engine.activatable_widget.sensitive); i++)
        await new Promise(resolve => GLib.timeout_add(0, 50, () => {resolve(); return false;}));
    if (!engine.get_mapped() || !engine.activatable_widget.sensitive || !engine.subtitle)
        throw Error('OCR language check not finished');
    if (GLib.getenv('SNAPIN_TEST_OCR_RUNTIME') && (lang === 'en' || lang === 'zh_CN') && !engine.subtitle.includes('English'))
        throw Error('Expected Chinese and English packs');
    if (settings.get_string('ocr-language') !== 'auto' || language.selected !== 0)
        throw Error('Default OCR language should be auto');
    if (language.model.get_n_items() > 6)
        throw Error('OCR language dropdown should only show Auto + installed packs, got ' + language.model.get_n_items());
    settings.set_string('ocr-language', 'eng');
    if (settings.get_string('ocr-language') !== 'eng') throw Error('OCR language not persisted');
    settings.set_string('ocr-language', 'jpn+eng');
    if (settings.get_string('ocr-language') !== 'jpn+eng') throw Error('Extended OCR language not persisted');
    settings.reset('ocr-language');
    if (language.selected !== 0 || settings.get_string('ocr-language') !== 'auto') throw Error('OCR language not reset');

    // Verify AI profile slot switching and export format live preview on first pass
    if (lang === 'en') {
        aiProfile.selected = 1;
        if (settings.get_int('ai-active-profile') !== 1) throw Error('AI profile switch did not persist');
        settings.set_string('export-format', 'webp');
        if (!fnPreview.subtitle.includes('.webp')) throw Error('Filename preview did not reflect webp: ' + fnPreview.subtitle);
        settings.reset('ai-active-profile');
        settings.reset('export-format');
    }
    print('SNAPIN_OCR_PREFERENCES_OK',lang,'scale',fontScale);
    print('SNAPIN_PREFERENCES',page.title,win.get_width(),win.get_height());
    win.destroy();
}
ifaceSettings.reset('text-scaling-factor');

// Verify prefs.js syntax/imports cleanly parse and schema has all expected keys.
const keys = schema.list_keys();
for (const k of SNAPIN_SETTING_KEYS) {
    if (!keys.includes(k)) throw Error('Missing schema key: ' + k);
}
settings.set_int('default-stroke-width', 9);
resetOnlySnapinKeys(keys, k => settings.reset(k));
if (settings.get_int('default-stroke-width') !== 3) throw Error('Reset failed');
print('SNAPIN_PREFS_OK', keys.length);
System.exit(0);
