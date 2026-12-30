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
import {
    AI_MAX_CUSTOM_PRESETS,
    AI_MAX_PROFILES,
    profileDisplayName,
    type AiCustomPreset,
} from './ocr/ai.js';
import {
    readAiConfig,
    readAiSettings,
    runAiCleanup,
    saveAiCustomPresets,
    saveAiProfiles,
} from './platform/ai.js';
import {
    EXPORT_FORMATS,
    formatExportFilename,
    normalizeExportFormat,
    type ExportFormat,
} from './export/model.js';
import {SCREENCAST_FORMATS, normalizeScreencastFormat} from './screencast/model.js';
import {probeOcr} from './platform/ocr.js';
import Gtk from 'gi://Gtk?version=4.0';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {INTERFACE_LANGUAGES, translator} from './i18n/index.js';
import {loadLocaleCatalog} from './platform/locale.js';
import {
    type ShortcutSettingKey,
    formatAcceleratorLabel,
    isValidAccelerator,
    resetOnlySnapinKeys,
} from './settings/model.js';

const LANGUAGE_VALUES = INTERFACE_LANGUAGES.map(item => item.code);

interface PrefsContext {
    window: Adw.PreferencesWindow;
    settings: Gio.Settings;
    tr: (id: string) => string;
    onSetting: (signal: string, cb: () => void) => void;
}

export default class SnapinPreferences extends ExtensionPreferences {
    async fillPreferencesWindow(window: Adw.PreferencesWindow): Promise<void> {
        const settings = this.getSettings();
        const lang = settings.get_string('language');
        const tr = translator(lang, s => this.gettext(s), await loadLocaleCatalog(this.path, lang));
        window.set_default_size(640, 560);
        window.set_search_enabled(true);
        const settingsSignals: number[] = [];
        const onSetting = (signal: string, cb: () => void) => {
            settingsSignals.push(settings.connect(signal, cb));
        };
        window.connect('destroy', () => {
            for (const id of settingsSignals.splice(0)) settings.disconnect(id);
        });

        const ctx: PrefsContext = {window, settings, tr, onSetting};
        window.add(this.buildGeneralPage(ctx));
        window.add(this.buildShortcutsPage(ctx));
        window.add(this.buildCapturePage(ctx));
        window.add(this.buildPinsPage(ctx));
        window.add(this.buildAboutPage(ctx));
    }

    private buildGeneralPage({settings, tr, onSetting}: PrefsContext): Adw.PreferencesPage {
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
        onSetting('changed::language', syncLangRow);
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
        return generalPage;
    }

    private buildShortcutsPage({window, settings, tr, onSetting}: PrefsContext): Adw.PreferencesPage {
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
                badge.label = formatAcceleratorLabel(settings.get_string(key)) || tr('None');
            };
            syncBadge();
            onSetting(`changed::${key}`, syncBadge);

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
            if (key === 'shortcut-pin' || key === 'shortcut-clipboard') {
                const reset = new Gtk.Button({label: tr('Reset'), valign: Gtk.Align.CENTER});
                reset.connect('clicked', () => settings.reset(key));
                row.add_suffix(reset);
            }
            row.add_suffix(changeBtn);
            shortcutsGroup.add(row);
        }
        shortcutsPage.add(shortcutsGroup);
        return shortcutsPage;
    }

    private buildCapturePage(ctx: PrefsContext): Adw.PreferencesPage {
        const {tr} = ctx;
        const capturePage = new Adw.PreferencesPage({
            name: 'capture',
            title: tr('Capture'),
            icon_name: 'camera-photo-symbolic',
        });
        capturePage.add(this.buildOcrGroup(ctx));
        capturePage.add(this.buildAiGroup(ctx));
        capturePage.add(this.buildExportGroup(ctx));
        capturePage.add(this.buildRecordGroup(ctx));
        capturePage.add(this.buildAnnotationsGroup(ctx));
        return capturePage;
    }

    private buildOcrGroup({settings, tr, onSetting}: PrefsContext): Adw.PreferencesGroup {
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
        onSetting('changed::ocr-language', syncLanguage);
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
        return ocrGroup;
    }

    private buildAiGroup({settings, tr, onSetting}: PrefsContext): Adw.PreferencesGroup {
        const aiGroup = new Adw.PreferencesGroup({
            title: tr('AI Text Cleanup'),
            description: tr('Optional. Runs only when you click an AI button in OCR review. Works with local Ollama or any OpenAI-compatible API.'),
        });
        const aiEnableRow = new Adw.SwitchRow({
            name: 'snapin-ai-enabled',
            title: tr('Enable AI Text Cleanup'),
        });
        settings.bind('ai-enabled', aiEnableRow, 'active', Gio.SettingsBindFlags.DEFAULT);

        let syncingAi = false;
        const aiProfileRow = new Adw.ComboRow({
            name: 'snapin-ai-profile',
            title: tr('Active Profile'),
        });
        const aiProfileNameRow = new Adw.EntryRow({
            name: 'snapin-ai-profile-name',
            title: tr('Profile Name'),
        });
        const aiUrlRow = new Adw.EntryRow({
            name: 'snapin-ai-url',
            title: tr('API Base URL'),
        });
        const aiModelRow = new Adw.EntryRow({
            name: 'snapin-ai-model',
            title: tr('Model'),
        });
        const aiKeyRow = new Adw.PasswordEntryRow({
            name: 'snapin-ai-key',
            title: tr('API Key (optional for local AI)'),
        });

        let lastProfileLabelsKey = '';
        const refreshAiRows = () => {
            syncingAi = true;
            try {
                const state = readAiSettings(settings);
                const labels = Array.from({length: AI_MAX_PROFILES}, (_, i) => {
                    const slot = state.profiles[i];
                    const name = profileDisplayName(slot, i, tr('Profile %1'));
                    return slot.model.trim() && slot.name.trim() ? `${name} · ${slot.model.trim()}` : name;
                });
                const labelsKey = labels.join('\0');
                if (labelsKey !== lastProfileLabelsKey) {
                    lastProfileLabelsKey = labelsKey;
                    aiProfileRow.model = Gtk.StringList.new(labels);
                }
                if (aiProfileRow.selected !== state.activeIndex) {
                    aiProfileRow.selected = state.activeIndex;
                }
                const active = state.profiles[state.activeIndex];
                if (aiProfileNameRow.text !== active.name) aiProfileNameRow.text = active.name;
                if (aiUrlRow.text !== active.baseUrl) aiUrlRow.text = active.baseUrl;
                if (aiModelRow.text !== active.model) aiModelRow.text = active.model;
                if (aiKeyRow.text !== active.apiKey) aiKeyRow.text = active.apiKey;
            } finally {
                syncingAi = false;
            }
        };
        refreshAiRows();

        const commitActiveProfileFields = () => {
            if (syncingAi) return;
            syncingAi = true;
            try {
                const state = readAiSettings(settings);
                const idx = state.activeIndex;
                state.profiles[idx] = {
                    name: aiProfileNameRow.text,
                    baseUrl: aiUrlRow.text,
                    model: aiModelRow.text,
                    apiKey: aiKeyRow.text,
                };
                saveAiProfiles(settings, state.profiles, idx);
            } finally {
                syncingAi = false;
            }
            refreshAiRows();
        };

        aiProfileRow.connect('notify::selected', () => {
            if (syncingAi) return;
            const nextIdx = Math.max(0, Math.min(AI_MAX_PROFILES - 1, aiProfileRow.selected));
            const state = readAiSettings(settings);
            if (nextIdx !== state.activeIndex) {
                syncingAi = true;
                try {
                    saveAiProfiles(settings, state.profiles, nextIdx);
                } finally {
                    syncingAi = false;
                }
                refreshAiRows();
            }
        });
        aiProfileNameRow.connect('notify::text', commitActiveProfileFields);
        aiUrlRow.connect('notify::text', commitActiveProfileFields);
        aiModelRow.connect('notify::text', commitActiveProfileFields);
        aiKeyRow.connect('notify::text', commitActiveProfileFields);
        onSetting('changed::ai-profiles', () => { if (!syncingAi) refreshAiRows(); });
        onSetting('changed::ai-active-profile', () => { if (!syncingAi) refreshAiRows(); });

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

        const customPresetsExpander = new Adw.ExpanderRow({
            name: 'snapin-ai-presets',
            title: tr('Custom Prompt Presets'),
            subtitle: tr('Add up to 4 custom AI instructions for OCR review.'),
        });
        const presetLabelRow = new Adw.EntryRow({
            name: 'snapin-ai-preset-label',
            title: tr('Preset Label'),
        });
        const presetPromptRow = new Adw.EntryRow({
            name: 'snapin-ai-preset-prompt',
            title: tr('Instruction Prompt'),
        });
        const addPresetRow = new Adw.ActionRow({
            title: tr('Add Custom Preset'),
        });
        const addPresetBtn = new Gtk.Button({
            label: tr('Add'),
            valign: Gtk.Align.CENTER,
            css_classes: ['suggested-action'],
        });
        addPresetRow.add_suffix(addPresetBtn);
        customPresetsExpander.add_row(presetLabelRow);
        customPresetsExpander.add_row(presetPromptRow);
        customPresetsExpander.add_row(addPresetRow);

        const renderedPresetRows: Adw.ActionRow[] = [];
        const refreshCustomPresets = () => {
            for (const row of renderedPresetRows.splice(0)) {
                customPresetsExpander.remove(row);
            }
            const presets = readAiSettings(settings).customPresets;
            addPresetBtn.sensitive = presets.length < AI_MAX_CUSTOM_PRESETS;
            for (const preset of presets) {
                const row = new Adw.ActionRow({
                    title: preset.label,
                    subtitle: preset.prompt,
                });
                const delBtn = new Gtk.Button({
                    icon_name: 'user-trash-symbolic',
                    tooltip_text: tr('Delete'),
                    valign: Gtk.Align.CENTER,
                    css_classes: ['flat'],
                });
                delBtn.connect('clicked', () => {
                    const next = readAiSettings(settings).customPresets.filter(p => p.id !== preset.id);
                    saveAiCustomPresets(settings, next);
                });
                row.add_suffix(delBtn);
                customPresetsExpander.add_row(row);
                renderedPresetRows.push(row);
            }
        };
        addPresetBtn.connect('clicked', () => {
            const label = presetLabelRow.text.trim();
            const prompt = presetPromptRow.text.trim();
            if (!label || !prompt) return;
            const current = readAiSettings(settings).customPresets;
            if (current.length >= AI_MAX_CUSTOM_PRESETS) return;
            const next: AiCustomPreset[] = [
                ...current,
                {id: `p${Date.now().toString(36)}`, label, prompt},
            ];
            saveAiCustomPresets(settings, next);
            presetLabelRow.text = '';
            presetPromptRow.text = '';
        });
        onSetting('changed::ai-custom-presets', refreshCustomPresets);
        refreshCustomPresets();

        aiGroup.add(aiEnableRow);
        aiGroup.add(aiProfileRow);
        aiGroup.add(aiProfileNameRow);
        aiGroup.add(aiUrlRow);
        aiGroup.add(aiModelRow);
        aiGroup.add(aiKeyRow);
        const aiVisionRow = new Adw.SwitchRow({
            name: 'snapin-ai-vision-enabled',
            use_markup: false,
            subtitle: tr('Off by default. When explicitly clicked in OCR, sends the privacy-redacted crop to your configured model (local Ollama recommended).'),
        });
        aiVisionRow.title = tr('AI Vision Mode (LaTeX & Complex Tables)');
        settings.bind('ai-vision-enabled', aiVisionRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        aiGroup.add(aiVisionRow);
        aiGroup.add(aiTestRow);
        aiGroup.add(customPresetsExpander);
        return aiGroup;
    }

    private buildExportGroup({settings, tr, onSetting}: PrefsContext): Adw.PreferencesGroup {
        const exportGroup = new Adw.PreferencesGroup({
            title: tr('Export and Saving'),
            description: tr('Files are only written when you confirm Save As.'),
        });
        const formatLabels: Record<ExportFormat, string> = {
            png: tr('PNG Image'),
            jpeg: tr('JPEG Image'),
            webp: tr('WebP Image'),
        };
        const formatRow = new Adw.ComboRow({
            name: 'snapin-export-format',
            title: tr('Default Export Format'),
            model: Gtk.StringList.new(EXPORT_FORMATS.map(f => formatLabels[f])),
        });
        const syncFormatRow = () => {
            const cur = normalizeExportFormat(settings.get_string('export-format'));
            const idx = EXPORT_FORMATS.indexOf(cur);
            formatRow.selected = idx >= 0 ? idx : 0;
        };
        syncFormatRow();
        formatRow.connect('notify::selected', () => {
            const next = EXPORT_FORMATS[formatRow.selected] ?? 'png';
            if (settings.get_string('export-format') !== next) settings.set_string('export-format', next);
        });
        onSetting('changed::export-format', syncFormatRow);
        exportGroup.add(formatRow);

        const templateRow = new Adw.EntryRow({
            name: 'snapin-filename-template',
            title: tr('Filename Template'),
        });
        settings.bind('filename-template', templateRow, 'text', Gio.SettingsBindFlags.DEFAULT);
        const previewRow = new Adw.ActionRow({
            name: 'snapin-filename-preview',
            title: tr('Filename Preview'),
        });
        const syncFilenamePreview = () => {
            const fmt = normalizeExportFormat(settings.get_string('export-format'));
            const tpl = settings.get_string('filename-template');
            const sample = formatExportFilename(tpl, {width: 1920, height: 1080, format: fmt});
            previewRow.subtitle = `${sample}   ({date} {time} {w} {h})`;
        };
        syncFilenamePreview();
        onSetting('changed::filename-template', syncFilenamePreview);
        onSetting('changed::export-format', syncFilenamePreview);
        exportGroup.add(templateRow);
        exportGroup.add(previewRow);

        const saveDirRow = new Adw.EntryRow({
            title: tr('Default Save Directory'),
        });
        settings.bind('save-directory', saveDirRow, 'text', Gio.SettingsBindFlags.DEFAULT);
        exportGroup.add(saveDirRow);

        const copyPathRow = new Adw.SwitchRow({
            name: 'snapin-save-copy-path',
            title: tr('Copy File Path After Saving'),
            subtitle: tr('Copy the saved file path to the clipboard when Save As succeeds.'),
        });
        settings.bind('save-copy-path', copyPathRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        exportGroup.add(copyPathRow);

        const openFolderRow = new Adw.SwitchRow({
            name: 'snapin-save-notify-folder',
            title: tr('Show "Open Folder" Notification'),
            subtitle: tr('Show a notification button to open the containing folder after saving.'),
        });
        settings.bind('save-notify-open-folder', openFolderRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        exportGroup.add(openFolderRow);
        return exportGroup;
    }

    private buildRecordGroup({settings, tr, onSetting}: PrefsContext): Adw.PreferencesGroup {
        const recordGroup = new Adw.PreferencesGroup({
            title: tr('Short Screen Recording'),
            description: tr('Uses GNOME native Screencast on demand with zero background daemon. GIF and MP4 require optional ffmpeg.'),
        });
        const recFormatRow = new Adw.ComboRow({
            name: 'snapin-screencast-format',
            title: tr('Recording Format'),
            model: Gtk.StringList.new(['WebM', 'GIF', 'MP4']),
        });
        const syncRecFormat = () => {
            const cur = normalizeScreencastFormat(settings.get_string('screencast-format'));
            const idx = SCREENCAST_FORMATS.indexOf(cur);
            recFormatRow.selected = idx >= 0 ? idx : 0;
        };
        syncRecFormat();
        recFormatRow.connect('notify::selected', () => {
            const next = SCREENCAST_FORMATS[recFormatRow.selected] ?? 'webm';
            if (settings.get_string('screencast-format') !== next) {
                settings.set_string('screencast-format', next);
            }
        });
        onSetting('changed::screencast-format', syncRecFormat);
        recordGroup.add(recFormatRow);

        const recMaxRow = new Adw.SpinRow({
            name: 'snapin-screencast-max',
            title: tr('Max Recording Duration (s)'),
            adjustment: new Gtk.Adjustment({lower: 10, upper: 60, step_increment: 5}),
        });
        settings.bind('screencast-max-seconds', recMaxRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        recordGroup.add(recMaxRow);

        const recFpsRow = new Adw.SpinRow({
            name: 'snapin-screencast-fps',
            title: tr('Recording Frame Rate (FPS)'),
            adjustment: new Gtk.Adjustment({lower: 10, upper: 30, step_increment: 5}),
        });
        settings.bind('screencast-fps', recFpsRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        recordGroup.add(recFpsRow);
        return recordGroup;
    }

    private buildAnnotationsGroup({settings, tr}: PrefsContext): Adw.PreferencesGroup {
        const captureGroup = new Adw.PreferencesGroup({
            title: tr('Capture and Annotations'),
        });

        const magRow = new Adw.SwitchRow({
            title: tr('Show Magnifier'),
            subtitle: tr('Display a zoomed loupe and pixel color readout near the pointer'),
        });
        settings.bind('show-magnifier', magRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        captureGroup.add(magRow);

        const singleKeyRow = new Adw.SwitchRow({
            name: 'snapin-single-key-tools',
            title: tr('Single-Key Tool Shortcuts'),
            subtitle: tr('Switch annotation tools with V, 1–9, M, U, S and press ? for the cheat sheet.'),
        });
        settings.bind('single-key-tools', singleKeyRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        captureGroup.add(singleKeyRow);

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
        return captureGroup;
    }

    private buildPinsPage({settings, tr}: PrefsContext): Adw.PreferencesPage {
        const pinsPage = new Adw.PreferencesPage({
            name: 'pins',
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

        const clickThroughOpacityRow = new Adw.SpinRow({
            name: 'snapin-clickthrough-opacity',
            title: tr('Click-Through Opacity'),
            subtitle: tr('Translucent opacity when click-through is enabled so windows behind stay clickable while the pin remains readable.'),
            digits: 2,
            adjustment: new Gtk.Adjustment({lower: 0.15, upper: 0.75, step_increment: 0.05}),
        });
        settings.bind('click-through-opacity', clickThroughOpacityRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        pinsGroup.add(clickThroughOpacityRow);

        const borderRow = new Adw.SwitchRow({
            title: tr('Show Pin Border and Shadow'),
        });
        settings.bind('pin-show-border', borderRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        pinsGroup.add(borderRow);

        pinsPage.add(pinsGroup);
        return pinsPage;
    }

    private buildAboutPage({window, tr}: PrefsContext): Adw.PreferencesPage {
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
        return aboutPage;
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
