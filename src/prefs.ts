import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {
    type OcrLanguage,
    availableLanguagesLabel,
    languageLabel,
    ocrLanguage,
    resolvedAutoLabel,
    visibleOcrOptions,
} from './ocr/model.js';
import {readAiConfig, runAiCleanup} from './platform/ai.js';
import {probeOcr} from './platform/ocr.js';
import Gtk from 'gi://Gtk?version=4.0';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {INTERFACE_LANGUAGES, translator} from './i18n/index.js';
import {
    type ShortcutSettingKey,
    formatAcceleratorLabel,
    isValidAccelerator,
    resetOnlySnapinKeys,
} from './settings/model.js';

const LANGUAGE_VALUES = INTERFACE_LANGUAGES.map(item => item.code);

export default class SnapinPreferences extends ExtensionPreferences {
    async fillPreferencesWindow(window: Adw.PreferencesWindow): Promise<void> {
        const settings = this.getSettings();
        const tr = translator(settings.get_string('language'), s => this.gettext(s));
        window.set_default_size(640, 560);
        window.set_search_enabled(true);

        // --- Page 1: General ---
        const generalPage = new Adw.PreferencesPage({
            title: tr('General'),
            icon_name: 'preferences-system-symbolic',
        });

        const langGroup = new Adw.PreferencesGroup({
            title: tr('Language'),
            description: tr('Changes take effect the next time you reopen Snapin or Preferences.'),
        });
        const langModel = Gtk.StringList.new(
            INTERFACE_LANGUAGES.map(item => (item.code === 'system' ? tr('Follow System') : item.label)),
        );
        const langRow = new Adw.ComboRow({
            title: tr('Interface Language'),
            model: langModel,
        });
        const syncLangRow = () => {
            const idx = LANGUAGE_VALUES.indexOf(
                settings.get_string('language') as (typeof LANGUAGE_VALUES)[number],
            );
            langRow.selected = idx >= 0 ? idx : 0;
        };
        syncLangRow();
        langRow.connect('notify::selected', () => {
            const next = LANGUAGE_VALUES[langRow.selected] ?? 'system';
            if (settings.get_string('language') !== next)
                settings.set_string('language', next);
        });
        settings.connect('changed::language', syncLangRow);
        langGroup.add(langRow);
        generalPage.add(langGroup);

        const resetGroup = new Adw.PreferencesGroup({
            title: tr('Maintenance'),
        });
        const resetRow = new Adw.ActionRow({
            title: tr('Reset Snapin Settings'),
            subtitle: tr('Restore default values for Snapin without affecting other GNOME settings.'),
        });
        const resetBtn = new Gtk.Button({
            label: tr('Reset'),
            valign: Gtk.Align.CENTER,
            css_classes: ['destructive-action'],
        });
        resetBtn.connect('clicked', () => {
            resetOnlySnapinKeys(settings.settings_schema.list_keys(), key => settings.reset(key));
        });
        resetRow.add_suffix(resetBtn);
        resetGroup.add(resetRow);
        generalPage.add(resetGroup);
        window.add(generalPage);

        // --- Page 2: Shortcuts ---
        const shortcutsPage = new Adw.PreferencesPage({
            title: tr('Shortcuts'),
            icon_name: 'preferences-desktop-keyboard-shortcuts-symbolic',
        });
        const shortcutsGroup = new Adw.PreferencesGroup({
            title: tr('Keyboard Shortcuts'),
            description: tr('If a new shortcut is already in use, the previous shortcut is kept.'),
        });

        const shortcutRows: [ShortcutSettingKey, string, string][] = [
            ['shortcut-capture', tr('Capture'), tr('Freeze the desktop and select an area')],
            ['shortcut-pin', tr('Pin to Screen'), tr('Pin the current clipboard image')],
            ['shortcut-toggle-pins', tr('Hide All Pins'), tr('Toggle visibility of all floating pins')],
            [
                'shortcut-restore-clickthrough',
                tr('Restore Click-Through Pins'),
                tr('Disable click-through on all floating pins'),
            ],
            [
                'shortcut-clipboard',
                tr('Screenshot Clipboard'),
                tr('Open the session screenshot clipboard'),
            ],
        ];

        for (const [key, title, subtitle] of shortcutRows) {
            const row = new Adw.ActionRow({title, subtitle});
            const badge = new Gtk.Label({
                valign: Gtk.Align.CENTER,
                css_classes: ['dim-label'],
            });
            const syncBadge = () => {
                badge.label = formatAcceleratorLabel(settings.get_string(key));
            };
            syncBadge();
            settings.connect(`changed::${key}`, syncBadge);

            const changeBtn = new Gtk.Button({
                label: tr('Change'),
                valign: Gtk.Align.CENTER,
            });
            changeBtn.connect('clicked', () => {
                this.openShortcutCaptureDialog(window, tr, title, accel => {
                    if (isValidAccelerator(accel)) settings.set_string(key, accel);
                });
            });
            row.add_suffix(badge);
            row.add_suffix(changeBtn);
            shortcutsGroup.add(row);
        }
        shortcutsPage.add(shortcutsGroup);
        window.add(shortcutsPage);

        // --- Page 3: Capture ---
        const capturePage = new Adw.PreferencesPage({
            name: 'capture',
            title: tr('Capture'),
            icon_name: 'camera-photo-symbolic',
        });
        const ocrGroup = new Adw.PreferencesGroup({
            title: tr('Offline Text Recognition'),
            description: tr('Press O on a selection or focused pin. Images stay on this device.'),
        });
        const engine = new Adw.ActionRow({title: 'Tesseract', name: 'snapin-ocr-engine'});
        const refresh = new Gtk.Button({
            icon_name: 'view-refresh-symbolic',
            tooltip_text: tr('Check language packs again'),
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
        });
        engine.add_suffix(refresh);
        engine.activatable_widget = refresh;
        let probe: Gio.Cancellable | undefined;
        let packs: OcrLanguage[] = [];
        let displayedOptions: OcrLanguage[] = [];
        let syncingLanguage = false;
        const language = new Adw.ComboRow({
            name: 'snapin-ocr-language',
            title: tr('Recognition Language'),
        });
        const syncLanguage = () => {
            syncingLanguage = true;
            try {
                const selected = ocrLanguage(settings.get_string('ocr-language'));
                const nextOptions = visibleOcrOptions(packs, selected);
                if (
                    nextOptions.length !== displayedOptions.length ||
                    nextOptions.some((opt, idx) => opt !== displayedOptions[idx])
                ) {
                    displayedOptions = nextOptions;
                    language.model = Gtk.StringList.new(
                        displayedOptions.map(value => languageLabel(value, tr)),
                    );
                }
                const idx = displayedOptions.indexOf(selected);
                language.selected = idx >= 0 ? idx : 0;
                if (selected === 'auto') {
                    const autoResolved = resolvedAutoLabel(
                        packs,
                        tr,
                        settings.get_string('language') === 'system'
                            ? GLib.get_language_names()[0]
                            : settings.get_string('language'),
                    );
                    language.subtitle = autoResolved
                        ? tr('Automatic · %1').replace('%1', autoResolved)
                        : '';
                } else {
                    language.subtitle =
                        packs.length && !packs.includes(selected)
                            ? tr('Selected language unavailable. Choose an installed language.')
                            : '';
                }
            } finally {
                syncingLanguage = false;
            }
        };
        syncLanguage();
        language.connect('notify::selected', () => {
            if (syncingLanguage) return;
            const next = displayedOptions[language.selected];
            if (next && settings.get_string('ocr-language') !== next)
                settings.set_string('ocr-language', next);
        });
        settings.connect('changed::ocr-language', syncLanguage);
        const checkEngine = async () => {
            if (probe) return;
            const job = probe = new Gio.Cancellable();
            refresh.sensitive = false;
            engine.subtitle = tr('Checking language packs…');
            let expired = false;
            const timeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 4000, () => {
                expired = true;
                job.cancel();
                return GLib.SOURCE_REMOVE;
            });
            const result = await probeOcr(job);
            if (!expired) GLib.Source.remove(timeout);
            if (probe !== job) return;
            probe = undefined;
            refresh.sensitive = true;
            packs = result.status === 'ready' ? result.packs : [];
            if (result.status === 'missing')
                engine.subtitle = tr('Install Tesseract OCR and the Chinese and English language packs to extract text.');
            else if (result.status === 'failed')
                engine.subtitle = tr('Could not check Tesseract. Try again.');
            else if (!packs.length)
                engine.subtitle = tr('Missing language data. Install tesseract-ocr-chi-sim and tesseract-ocr-eng.');
            else
                engine.subtitle = tr('Available languages · %1').replace('%1', availableLanguagesLabel(packs, tr));
            syncLanguage();
        };
        engine.connect('map', () => void checkEngine());
        engine.connect('unmap', () => {
            probe?.cancel();
            probe = undefined;
        });
        refresh.connect('clicked', () => void checkEngine());
        ocrGroup.add(engine);
        ocrGroup.add(language);
        capturePage.add(ocrGroup);

        const aiGroup = new Adw.PreferencesGroup({
            title: tr('AI Text Cleanup'),
            description: tr('Optional. Runs only when you click an AI button in OCR review. Works with local Ollama or any OpenAI-compatible API.'),
        });
        const aiEnableRow = new Adw.SwitchRow({
            name: 'snapin-ai-enabled',
            title: tr('Enable AI Text Cleanup'),
        });
        settings.bind('ai-enabled', aiEnableRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        const aiUrlRow = new Adw.EntryRow({
            name: 'snapin-ai-url',
            title: tr('API Base URL'),
        });
        settings.bind('ai-base-url', aiUrlRow, 'text', Gio.SettingsBindFlags.DEFAULT);
        const aiModelRow = new Adw.EntryRow({
            name: 'snapin-ai-model',
            title: tr('Model'),
        });
        settings.bind('ai-model', aiModelRow, 'text', Gio.SettingsBindFlags.DEFAULT);
        const aiKeyRow = new Adw.PasswordEntryRow({
            name: 'snapin-ai-key',
            title: tr('API Key (optional for local AI)'),
        });
        settings.bind('ai-api-key', aiKeyRow, 'text', Gio.SettingsBindFlags.DEFAULT);
        const aiTestRow = new Adw.ActionRow({
            name: 'snapin-ai-test',
            title: tr('Connection'),
            subtitle: tr('Example: local Ollama or OpenAI-compatible /v1 endpoint'),
        });
        const aiTestBtn = new Gtk.Button({
            label: tr('Test Connection'),
            valign: Gtk.Align.CENTER,
        });
        let aiProbe: Gio.Cancellable | undefined;
        aiTestBtn.connect('clicked', async () => {
            if (aiProbe) return;
            const job = (aiProbe = new Gio.Cancellable());
            aiTestBtn.sensitive = false;
            aiTestRow.subtitle = tr('Testing connection…');
            const cfg = readAiConfig(settings);
            const result = await runAiCleanup(this.path, cfg, 'test', 'ping', job);
            if (aiProbe !== job) return;
            aiProbe = undefined;
            aiTestBtn.sensitive = true;
            if (result.status === 'ok')
                aiTestRow.subtitle = tr('Connected · %1').replace('%1', cfg.model.trim());
            else if (result.status === 'unconfigured')
                aiTestRow.subtitle = tr('Enter API Base URL and Model first.');
            else if (result.status === 'invalid_url')
                aiTestRow.subtitle = tr('Invalid AI API URL. Check Preferences → Capture.');
            else if (result.status === 'auth')
                aiTestRow.subtitle = tr('AI authentication failed. Check your API key.');
            else if (result.status === 'timeout')
                aiTestRow.subtitle = tr('AI request timed out. Try again.');
            else if (result.status === 'http_error')
                aiTestRow.subtitle = tr('AI request failed (HTTP %1).').replace('%1', String(result.code ?? ''));
            else if (result.status === 'empty')
                aiTestRow.subtitle = tr('AI returned empty output.');
            else
                aiTestRow.subtitle = tr('AI request failed. Check the endpoint and model.');
        });
        aiTestRow.connect('unmap', () => {
            aiProbe?.cancel();
            aiProbe = undefined;
        });
        aiTestRow.add_suffix(aiTestBtn);
        aiGroup.add(aiEnableRow);
        aiGroup.add(aiUrlRow);
        aiGroup.add(aiModelRow);
        aiGroup.add(aiKeyRow);
        aiGroup.add(aiTestRow);
        capturePage.add(aiGroup);

        const captureGroup = new Adw.PreferencesGroup({
            title: tr('Capture and Annotations'),
        });

        const magRow = new Adw.SwitchRow({
            title: tr('Show Magnifier'),
            subtitle: tr('Display a zoomed loupe and pixel color readout near the pointer'),
        });
        settings.bind('show-magnifier', magRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        captureGroup.add(magRow);

        const strokeRow = new Adw.SpinRow({
            title: tr('Default Stroke Width'),
            adjustment: new Gtk.Adjustment({lower: 1, upper: 16, step_increment: 1}),
        });
        settings.bind('default-stroke-width', strokeRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        captureGroup.add(strokeRow);

        const fontRow = new Adw.SpinRow({
            title: tr('Default Font Size'),
            adjustment: new Gtk.Adjustment({lower: 10, upper: 48, step_increment: 2}),
        });
        settings.bind('default-font-size', fontRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        captureGroup.add(fontRow);

        const mosaicRow = new Adw.SpinRow({
            title: tr('Default Mosaic Block Size'),
            adjustment: new Gtk.Adjustment({lower: 4, upper: 32, step_increment: 2}),
        });
        settings.bind('default-mosaic-block', mosaicRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        captureGroup.add(mosaicRow);

        const saveDirRow = new Adw.EntryRow({
            title: tr('Default Save Directory'),
        });
        settings.bind('save-directory', saveDirRow, 'text', Gio.SettingsBindFlags.DEFAULT);
        captureGroup.add(saveDirRow);

        capturePage.add(captureGroup);
        window.add(capturePage);

        // --- Page 4: Pins ---
        const pinsPage = new Adw.PreferencesPage({
            title: tr('Pins'),
            icon_name: 'view-pin-symbolic',
        });
        const pinsGroup = new Adw.PreferencesGroup({
            title: tr('Floating Pins'),
            description: tr('Click-through pins can always be restored from the top panel or shortcut.'),
        });

        const opacityRow = new Adw.SpinRow({
            title: tr('Default Pin Opacity'),
            digits: 2,
            adjustment: new Gtk.Adjustment({lower: 0.2, upper: 1.0, step_increment: 0.05}),
        });
        settings.bind('default-pin-opacity', opacityRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        pinsGroup.add(opacityRow);

        const borderRow = new Adw.SwitchRow({
            title: tr('Show Pin Border and Shadow'),
        });
        settings.bind('pin-show-border', borderRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        pinsGroup.add(borderRow);

        pinsPage.add(pinsGroup);
        window.add(pinsPage);

        // --- Page 5: About ---
        const aboutPage = new Adw.PreferencesPage({
            title: tr('About'),
            icon_name: 'help-about-symbolic',
        });
        const aboutGroup = new Adw.PreferencesGroup({
            title: 'Snapin',
            description: tr('Native GNOME Shell 50 screenshot, annotation and floating pin extension.'),
        });
        const logo = new Gtk.Image({gicon: new Gio.FileIcon({file: this.dir.resolve_relative_path("icons/snapin.svg")}), pixel_size: 36});
        const versionRow = new Adw.ActionRow({
            title: tr('Version'),
            subtitle: String(this.metadata['version-name'] ?? this.metadata.version ?? '0.4.0'),
        });
        const repoUrl = String(this.metadata.url ?? '').trim();
        const authorUrl = repoUrl ? repoUrl.replace(/\/[^/]+$/, '') : '';
        const openExternal = (uri: string) => {
            if (!uri) return;
            try {
                new Gtk.UriLauncher({uri}).launch(window, null, null);
            } catch {
                // Ignore if desktop portal is unavailable in headless checks.
            }
        };
        const authorRow = new Adw.ActionRow({
            name: 'snapin-about-author',
            title: tr('Author'),
            subtitle: 'IvanByteX',
            activatable: Boolean(authorUrl),
        });
        if (authorUrl) {
            const authorBtn = new Gtk.Button({
                icon_name: 'external-link-symbolic',
                tooltip_text: authorUrl,
                valign: Gtk.Align.CENTER,
                css_classes: ['flat'],
            });
            authorBtn.connect('clicked', () => openExternal(authorUrl));
            authorRow.add_suffix(authorBtn);
            authorRow.activatable_widget = authorBtn;
        }
        const repoRow = new Adw.ActionRow({
            name: 'snapin-about-github',
            title: tr('GitHub'),
            subtitle: repoUrl ? repoUrl.replace(/^[^:]+:\/\//, '') : 'IvanByteX/Snapin',
            activatable: Boolean(repoUrl),
        });
        if (repoUrl) {
            const repoBtn = new Gtk.Button({
                icon_name: 'external-link-symbolic',
                tooltip_text: repoUrl,
                valign: Gtk.Align.CENTER,
                css_classes: ['flat'],
            });
            repoBtn.connect('clicked', () => openExternal(repoUrl));
            repoRow.add_suffix(repoBtn);
            repoRow.activatable_widget = repoBtn;
        }
        const platformRow = new Adw.ActionRow({
            title: tr('Target Platform'),
            subtitle: 'Ubuntu 24.04–26.04 · GNOME Shell 46–50 · Wayland',
        });
        const systemPrintRow = new Adw.ActionRow({
            title: tr('System Screenshot'),
            subtitle: tr('GNOME Print shortcut is always preserved.'),
        });
        versionRow.add_prefix(logo);
        aboutGroup.add(versionRow);
        aboutGroup.add(authorRow);
        aboutGroup.add(repoRow);
        aboutGroup.add(platformRow);
        aboutGroup.add(systemPrintRow);
        aboutPage.add(aboutGroup);
        window.add(aboutPage);
    }

    private openShortcutCaptureDialog(
        parent: Adw.PreferencesWindow,
        tr: (id: string) => string,
        label: string,
        onCaptured: (accel: string) => void,
    ): void {
        const dialog = new Gtk.Window({
            transient_for: parent,
            modal: true,
            title: label,
            default_width: 360,
            default_height: 150,
            resizable: false,
        });
        const box = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 12,
            margin_top: 18,
            margin_bottom: 18,
            margin_start: 18,
            margin_end: 18,
            valign: Gtk.Align.CENTER,
        });
        const prompt = new Gtk.Label({
            label: tr('Press a new shortcut key, or Esc to cancel.'),
            wrap: true,
        });
        const cancelBtn = new Gtk.Button({
            label: tr('Cancel'),
            halign: Gtk.Align.CENTER,
        });
        cancelBtn.connect('clicked', () => dialog.close());
        box.append(prompt);
        box.append(cancelBtn);
        dialog.set_child(box);

        const controller = new Gtk.EventControllerKey();
        controller.connect('key-pressed', (_, keyval: number, _keycode: number, state: Gdk.ModifierType) => {
            if (keyval === Gdk.KEY_Escape) {
                dialog.close();
                return true;
            }
            const mask = state & Gtk.accelerator_get_default_mod_mask();
            const accel = Gtk.accelerator_name(keyval, mask);
            if (accel && isValidAccelerator(accel)) {
                onCaptured(accel);
                dialog.close();
                return true;
            }
            return false;
        });
        dialog.add_controller(controller);
        dialog.present();
    }
}
