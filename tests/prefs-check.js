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

// Verify settings persistence and scoped reset across representative languages.
for (const [lang, expectedTitle] of [['en', 'General'], ['zh_CN', '常规'], ['ja', '一般']]) {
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
    const language = named(capture, 'snapin-ocr-language');
    const engine = named(capture, 'snapin-ocr-engine');
    const aiToggle = named(capture, 'snapin-ai-enabled');
    const aiUrl = named(capture, 'snapin-ai-url');
    const aiModel = named(capture, 'snapin-ai-model');
    if (!language || !engine || !aiToggle || !aiUrl || !aiModel) throw Error('OCR or AI settings missing');
    for (let i=0; i<100 && (!engine.get_mapped() || !engine.activatable_widget.sensitive); i++)
        await new Promise(resolve => GLib.timeout_add(0, 50, () => {resolve(); return false;}));
    if (!engine.get_mapped() || !engine.activatable_widget.sensitive || !engine.subtitle)
        throw Error('OCR language check not finished');
    if (GLib.getenv('SNAPIN_TEST_OCR_RUNTIME') && lang !== 'ja' && !engine.subtitle.includes('English'))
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
    print('SNAPIN_OCR_PREFERENCES_OK',lang);
    print('SNAPIN_PREFERENCES',page.title,win.get_width(),win.get_height());
    win.destroy();
}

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
