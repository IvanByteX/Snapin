import {ocrLanguage} from './ocr/model.js';
import {
    AI_MAX_VISION_BYTES,
    aiEndpointHost,
    configuredAiProfiles,
    isAiProfileConfigured,
    isAiVisionAuthorized,
    isLocalAiEndpoint,
    isVisionMode,
    profileDisplayName,
} from './ocr/ai.js';
import {MAX_BOARD_BYTES} from './pin/board.js';
import {readAiConfig, readAiSettings, runAiCleanup, saveAiProfiles} from './platform/ai.js';
import {recognize} from './platform/ocr.js';
import {scanCodes} from './platform/qr.js';
import {openOcrPanel, type OcrAiContext, type OcrAiTargetSnapshot} from './selection/ocr-panel.js';
import {openQrPanel} from './selection/qr-panel.js';
import {formatExportFilename, normalizeExportFormat} from './export/model.js';
import {framedDimensions, type FramePresetId} from './export/frame.js';
import {stitchImagesRgba, type StitchDirection} from './clipboard/stitch.js';
import {
    parseRecentStyles,
    partitionAnnotationsForCommit,
    scaleAnnotations,
    serializeRecentStyles,
} from './annotation/model.js';
import {surfaceTheme} from './platform/controls.js';
import {createPanel} from './platform/panel.js';
import Shell from 'gi://Shell';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {
    bind,
    copy,
    copyText,
    decodeImage,
    decodeRgbaForMosaic,
    decodeThumbnail,
    encode,
    encodeRgbaPng,
    fastBase64Encode,
    freeze,
    geometry,
    isSessionLocked,
    monitorsInfo,
    notifySavedWithOpenFolder,
    stageBounds,
    nextFrame,
    pickColorFromSnapshot,
    present,
    release,
    resumeOverlay,
    runOpenDialog,
    runRenderWorker,
    runSaveDialog,
    runTextDialog,
    sampleRgbaMosaic,
    sampleSnapshotMosaic,
    suspendOverlay,
    transformPinImage,
    windowFrames,
} from './platform/gnome50.js';
import {translator} from './i18n/index.js';
import {loadLocaleCatalog} from './platform/locale.js';
import {migrateSettings} from './settings/migrate.js';
import {isScreencastBusAvailable} from './platform/shell-bridge.js';
import {ScreencastSession, type ScreencastFinish} from './screencast/session.js';
import {
    clampScreencastDuration,
    clampScreencastFps,
    normalizeScreencastFormat,
} from './screencast/model.js';
import {crop, selectionMonitor, type Frame, type Rect} from './capture/geometry.js';
import {ClipHistory, formatClipTime, type ClipMeta} from './clipboard/model.js';
import {openClipboardPanel, type ClipboardPanelHandle} from './clipboard/panel.js';
import {resolveLastSelection, type SavedSelection} from './selection/model.js';
import {select, type SelectionResult, type SelectionSession} from './selection/view.js';
import {findMonitor, pinEditorRect} from './pin/model.js';
import {PinManager, type PinEdit, type PinLayerState} from './pin/manager.js';
import {ScrollSession} from './scroll/session.js';
import {
    type ShortcutSettingKey,
    formatAcceleratorLabel,
    isValidAccelerator,
} from './settings/model.js';

interface BoundShortcut {
    accel: string;
    unbind: () => void;
}

interface ClipEntry extends ClipMeta {
    bytes: GLib.Bytes;
    thumbnail: St.ImageContent | null;
    layers?: PinLayerState;
}

export default class Snapin extends Extension {
    private enableEpoch = 0;
    private generation = 0;
    private state: 'idle' | 'capturing' | 'selecting' | 'dialog' | 'exporting' | 'pin-ocr' | 'clipboard' = 'idle';
    private cleanup: (() => void)[] = [];
    private activeTasks = new Set<Gio.Cancellable>();
    private clipStitchCancel?: Gio.Cancellable;
    private overlay: St.Widget | null = null;
    private closingOverlay = false;
    private overlayCleanup?: () => void;
    private grab?: Clutter.Grab;
    private cancel?: Gio.Cancellable;
    private pins?: PinManager;
    private session?: SelectionSession;
    clipboardPanel?: ClipboardPanelHandle;
    private scroll?: ScrollSession;
    private screencast?: ScreencastSession;
    private screencastAvailable = false;
    private busCancel?: Gio.Cancellable;
    private lastSelection: SavedSelection | null = null;
    private clips = new ClipHistory<ClipEntry>();
    private nextClipId = 1;
    private settings: Gio.Settings | null = null;
    private localeJob?: Gio.Cancellable;
    private localeTable?: Record<string, string>;
    private bindings = new Map<ShortcutSettingKey, BoundShortcut>();
    private rollingBack = new Set<ShortcutSettingKey>();
    private indicator?: ReturnType<typeof createPanel>;

    private registerTask(): {job: Gio.Cancellable; epoch: number; done: () => void} {
        const job = new Gio.Cancellable();
        const epoch = this.enableEpoch;
        this.activeTasks.add(job);
        return {
            job,
            epoch,
            done: () => {
                this.activeTasks.delete(job);
            },
        };
    }

    private cancelClipStitch(): void {
        if (!this.clipStitchCancel) return;
        const job = this.clipStitchCancel;
        this.clipStitchCancel = undefined;
        job.cancel();
    }

    private cancelAllTasks(): void {
        this.cancelClipStitch();
        for (const job of Array.from(this.activeTasks)) {
            job.cancel();
        }
        this.activeTasks.clear();
    }

    private async readFileUtf8Bounded(
        file: Gio.File,
        maxBytes: number,
        cancel: Gio.Cancellable,
    ): Promise<string | null> {
        const stream = await new Promise<Gio.FileInputStream>((resolve, reject) => {
            file.read_async(GLib.PRIORITY_DEFAULT, cancel, (_, res) => {
                try {
                    resolve(file.read_finish(res));
                } catch (e) {
                    reject(e);
                }
            });
        });
        try {
            const chunks: Uint8Array[] = [];
            let total = 0;
            while (!cancel.is_cancelled()) {
                const chunk = await new Promise<GLib.Bytes>((resolve, reject) => {
                    stream.read_bytes_async(65536, GLib.PRIORITY_DEFAULT, cancel, (_, res) => {
                        try {
                            resolve(stream.read_bytes_finish(res));
                        } catch (e) {
                            reject(e);
                        }
                    });
                });
                const size = chunk.get_size();
                if (size === 0) break;
                total += size;
                if (total > maxBytes) return null;
                const data = chunk.get_data();
                if (data && data.length > 0) chunks.push(data.slice());
            }
            if (cancel.is_cancelled()) return null;
            const out = new Uint8Array(total);
            let offset = 0;
            for (const c of chunks) {
                out.set(c, offset);
                offset += c.length;
            }
            return new TextDecoder().decode(out);
        } finally {
            await new Promise<void>(resolve => {
                stream.close_async(GLib.PRIORITY_DEFAULT, null, (_, res) => {
                    try {
                        stream.close_finish(res);
                    } catch {
                        // Ignore close cleanup error.
                    }
                    resolve();
                });
            });
        }
    }

    private updateLanguage(settings: Gio.Settings) {
        this.localeJob?.cancel();
        this.localeTable = undefined;
        const lang = settings.get_string('language');
        const job = this.localeJob = new Gio.Cancellable();
        void loadLocaleCatalog(this.path, lang, job).then(table => {
            if (this.localeJob !== job) return;
            this.localeJob = undefined;
            this.localeTable = table;
            this.indicator?.refresh();
        });
    }

    private translate() {
        const lang = (this.settings ?? this.getSettings()).get_string('language');
        return translator(lang, s => this.gettext(s), this.localeTable);
    }

    private buildAiContext(captureVisionPng?: (job: Gio.Cancellable) => Promise<GLib.Bytes | null>): OcrAiContext {
        const settings = this.settings ?? undefined;
        const tr = this.translate();
        const describeTarget = (profileIndex: number): OcrAiTargetSnapshot => {
            const fresh = readAiSettings(settings);
            const idx = Math.max(0, Math.min(fresh.profiles.length - 1, profileIndex));
            const profile = fresh.profiles[idx];
            const baseUrl = profile?.baseUrl ?? '';
            const model = profile?.model ?? '';
            const isLocal = isLocalAiEndpoint(baseUrl);
            const host = aiEndpointHost(baseUrl);
            const kind = baseUrl.trim() ? (isLocal ? tr('Local') : tr('Remote')) : '';
            const badge = kind && host ? `${kind} · ${host}` : kind;
            return {
                profileIndex: idx,
                baseUrl,
                model,
                enabled: fresh.enabled,
                visionEnabled: fresh.visionEnabled,
                visionAuthorized: isAiVisionAuthorized({
                    enabled: fresh.enabled,
                    visionEnabled: fresh.visionEnabled,
                    baseUrl,
                    model,
                }),
                isLocal,
                host,
                badge,
            };
        };

        const aiState = readAiSettings(settings);
        const configured = configuredAiProfiles(aiState.profiles);
        const initialTarget = describeTarget(aiState.activeIndex);
        return {
            run: async (mode, text, job, options) => {
                const idx = options?.profileIndex ?? readAiSettings(settings).activeIndex;
                const config = readAiConfig(settings, idx);
                if (isVisionMode(mode)) {
                    if (!config.enabled || !config.visionEnabled || !isAiProfileConfigured(config)) {
                        return {status: 'unconfigured'};
                    }
                    const expected = options?.expectedTarget;
                    if (
                        expected &&
                        (expected.profileIndex !== idx ||
                            expected.baseUrl.trim() !== config.baseUrl.trim() ||
                            expected.model.trim() !== config.model.trim())
                    ) {
                        return {status: 'unconfigured'};
                    }
                }
                return await runAiCleanup(
                    this.path,
                    config,
                    mode,
                    isVisionMode(mode) ? '' : text,
                    job,
                    {
                        customPrompt: options?.customPrompt,
                        imageBase64: options?.imageBase64,
                        onProgress: options?.onProgress,
                    },
                );
            },
            visionEnabled: aiState.enabled && aiState.visionEnabled && Boolean(captureVisionPng),
            visionHostBadge: initialTarget.badge,
            describeTarget,
            captureVisionBase64: captureVisionPng
                ? async job => {
                      const fresh = readAiSettings(settings);
                      if (!fresh.enabled || !fresh.visionEnabled) return null;
                      const bytes = await captureVisionPng(job);
                      if (!bytes || job.is_cancelled()) return null;
                      const size = bytes.get_size();
                      if (size <= 0 || size > AI_MAX_VISION_BYTES) return null;
                      const raw = bytes.get_data();
                      return raw && raw.length > 0 ? fastBase64Encode(raw) : null;
                  }
                : undefined,
            profiles: configured.map(({index, profile}) => ({
                index,
                label: profileDisplayName(profile, index, tr('Profile %1')),
            })),
            activeProfileIndex: aiState.activeIndex,
            onSelectProfile: index => {
                if (settings) saveAiProfiles(settings, readAiSettings(settings).profiles, index);
            },
            customPresets: aiState.customPresets,
        };
    }

    private makeSaveSpec(width: number, height: number) {
        const tr = this.translate();
        const settings = this.settings ?? this.getSettings();
        const format = normalizeExportFormat(settings.get_string('export-format'));
        const template = settings.get_string('filename-template');
        const configuredDir = settings.get_string('save-directory').trim();
        const initialFolder =
            configuredDir ||
            GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES) ||
            undefined;
        return {
            title: tr('Save As'),
            defaultName: formatExportFilename(template, {width, height, format}),
            filterName: tr('PNG Image'),
            format,
            filterNames: {
                png: tr('PNG Image'),
                jpeg: tr('JPEG Image'),
                webp: tr('WebP Image'),
            },
            initialFolder,
        };
    }

    private handleSaveOutcome(savedPath: string): void {
        const tr = this.translate();
        const settings = this.settings ?? this.getSettings();
        if (settings.get_boolean('save-copy-path') && savedPath) {
            copyText(savedPath);
        }
        if (settings.get_boolean('save-notify-open-folder') && savedPath) {
            const base = GLib.path_get_basename(savedPath);
            notifySavedWithOpenFolder(
                'Snapin',
                tr('Saved · %1').replace('%1', base),
                tr('Open Folder'),
                savedPath,
            );
        }
    }

    enable() {
        this.enableEpoch++;
        const settings = (this.settings = this.getSettings());
        migrateSettings(settings);
        const languageSignal = settings.connect('changed::language', () => this.updateLanguage(settings));
        this.updateLanguage(settings);
        this.busCancel = new Gio.Cancellable();
        const epoch = this.enableEpoch;
        void isScreencastBusAvailable(this.busCancel).then(ok => {
            if (epoch === this.enableEpoch && !this.busCancel?.is_cancelled()) this.screencastAvailable = ok;
        });
        const clips = this.clips;
        const pins = this.pins = new PinManager(
            () => this.translate(),
            (bytes, box) => this.extractPin(bytes, box),
            (bytes, box) => this.scanPinQr(bytes, box),
            source => void this.start(source),
            (bytes, mime, width, height) => {
                const png = mime === 'image/png' ? bytes : transformPinImage(bytes, mime, 'none')?.bytes;
                if (png) void this.saveImageBytes(png, width, height);
            },
            settings,
            () => this.indicator?.refresh(),
        );
        this.indicator = createPanel(
            this.dir,
            () => this.translate(),
            pins,
            {
                get items() {
                    return clips.items.map(item => ({
                        id: item.id,
                        width: item.width,
                        height: item.height,
                        time: formatClipTime(item.timestampMs),
                        get thumbnail() {
                            return item.thumbnail;
                        },
                    }));
                },
                openPanel: () => this.toggleClipboardPanel(),
                copy: id => {
                    const entry = this.clips.get(id);
                    if (entry) copy(entry.bytes, 'image/png');
                },
                pin: id => {
                    const entry = this.clips.get(id);
                    if (entry) this.pins?.pinFromBytes(entry.bytes, 'image/png', entry.layers);
                },
                remove: id => {
                    this.cancelClipStitch();
                    this.clips.remove(id);
                },
                clear: () => {
                    this.cancelClipStitch();
                    this.clips.clear();
                },
            },
            key => this.bindings.get(key)?.accel ?? '',
            () => void this.start(),
            () => void this.exportPinBoard(),
            () => void this.importPinBoard(),
            () => this.openPreferences(),
        );

        const handlers: Record<ShortcutSettingKey, () => void> = {
            'shortcut-capture': () => void this.start(),
            'shortcut-pin': () => void this.pins?.pinFromClipboard(),
            'shortcut-toggle-pins': () => this.pins?.toggleAll(),
            'shortcut-restore-clickthrough': () => void this.pins?.restoreAllClickThrough(),
            'shortcut-clipboard': () => this.toggleClipboardPanel(),
            'shortcut-record': () => void this.start(),
        };

        const cleanups = [() => settings.disconnect(languageSignal)];
        for (const key of Object.keys(handlers) as ShortcutSettingKey[]) {
            const accel = settings.get_string(key);
            this.applyShortcut(key, accel, handlers[key], false);
            const sig = settings.connect(`changed::${key}`, () => {
                if (this.rollingBack.has(key)) return;
                this.applyShortcut(key, settings.get_string(key), handlers[key], true);
            });
            cleanups.push(() => settings.disconnect(sig));
        }

        const monitors = Main.layoutManager.connect('monitors-changed', () => {
            this.lastSelection = null;
            this.stop();
        });
        const mode = Main.sessionMode.connect('updated', () => {
            if (isSessionLocked()) {
                this.lastSelection = null;
                this.cancelClipStitch();
                this.clips.clear();
            }
            this.stop();
        });
        const overview = Main.overview.connect('showing', () => {
            this.scroll?.abort();
            this.screencast?.abort();
        });
        cleanups.push(
            () => Main.layoutManager.disconnect(monitors),
            () => Main.sessionMode.disconnect(mode),
            () => Main.overview.disconnect(overview),
        );
        this.cleanup = cleanups;
    }

    disable() {
        this.enableEpoch++;
        this.cancelAllTasks();
        this.lastSelection = null;
        this.clips.clear();
        this.busCancel?.cancel();
        this.busCancel = undefined;
        this.screencastAvailable = false;
        this.stop();
        this.pins?.dispose();
        this.pins = undefined;
        this.indicator?.destroy();
        this.indicator = undefined;
        for (const entry of this.bindings.values()) entry.unbind();
        this.bindings.clear();
        this.rollingBack.clear();
        this.localeJob?.cancel();
        this.localeJob = undefined;
        this.localeTable = undefined;
        for (const f of this.cleanup.splice(0)) f();
        this.settings = null;
    }

    private applyShortcut(
        key: ShortcutSettingKey,
        accel: string,
        handler: () => void,
        rollbackOnFailure: boolean,
    ): boolean {
        const prev = this.bindings.get(key);
        const trimmed = accel.trim();
        if (!trimmed && (key === 'shortcut-record' || key === 'shortcut-pin' || key === 'shortcut-clipboard')) {
            prev?.unbind();
            this.bindings.delete(key);
            return true;
        }
        if (prev && prev.accel === trimmed) return true;

        const tr = this.translate();
        const unbind = isValidAccelerator(trimmed) ? bind(trimmed, handler) : null;
        if (!unbind) {
            const label = formatAcceleratorLabel(trimmed || key);
            Main.notifyError('Snapin', tr('Shortcut already in use (%1)').replace('%1', label));
            if (rollbackOnFailure && this.settings) {
                this.rollingBack.add(key);
                try {
                    if (prev) this.settings.set_string(key, prev.accel);
                    else this.settings.reset(key);
                } finally {
                    this.rollingBack.delete(key);
                }
            }
            return false;
        }
        prev?.unbind();
        this.bindings.set(key, {accel: trimmed, unbind});
        return true;
    }

    private recordClip(bytes: GLib.Bytes, width: number, height: number, layers?: PinLayerState) {
        const size = bytes.get_size() + (layers?.baseBytes.get_size() ?? 0);
        let decodedThumb: St.ImageContent | null | undefined;
        const entry: ClipEntry = {
            id: this.nextClipId++,
            width,
            height,
            size,
            timestampMs: Date.now(),
            bytes,
            get thumbnail(): St.ImageContent | null {
                if (decodedThumb === undefined) decodedThumb = decodeThumbnail(bytes);
                return decodedThumb;
            },
            set thumbnail(value: St.ImageContent | null) {
                decodedThumb = value;
            },
            layers,
        };
        if (this.clips.add(entry)) {
            this.indicator?.refresh();
        }
    }

    private stop() {
        // Releasing a modal grab or destroying an actor can synchronously emit signals.
        if (this.closingOverlay) return;
        this.generation++;
        this.state = 'idle';
        this.cancel?.cancel();
        this.cancel = undefined;
        this.cancelClipStitch();
        this.session = undefined;
        this.clipboardPanel = undefined;
        const activeScroll = this.scroll;
        this.scroll = undefined;
        activeScroll?.dispose();
        const activeRec = this.screencast;
        this.screencast = undefined;
        activeRec?.dispose(true);
        this.closingOverlay = true;
        try {
            this.releaseOverlayInput();
        } finally {
            try {
                this.overlay?.destroy();
            } finally {
                this.overlay = null;
                this.closingOverlay = false;
                this.pins?.restoreAfterCapture();
            }
        }
    }

    private releaseOverlayInput() {
        const {grab, overlayCleanup} = this;
        this.overlayCleanup = undefined;
        this.grab = undefined;
        try {
            overlayCleanup?.();
        } finally {
            if (grab) release(grab);
        }
    }

    private async encodeSelection(
        snapshot: Awaited<ReturnType<typeof freeze>>,
        frame: Frame,
        rect: Rect,
        annotations: SelectionResult['annotations'],
        cancel: Gio.Cancellable,
        framePreset: FramePresetId = 'none',
    ): Promise<GLib.Bytes | null> {
        const region = crop(rect, frame);
        if (!region) return null;
        const baseBytes = await encode(snapshot, region.pixels, region.visible, cancel);
        if (cancel.is_cancelled()) return null;
        if (annotations.length === 0 && framePreset === 'none') return baseBytes;
        return await runRenderWorker(
            this.path,
            {
                annotations,
                framePreset,
                visible: region.visible.map(r => ({
                    ...r, x: r.x - region.pixels.x, y: r.y - region.pixels.y,
                })),
                selectionWidth: rect.width,
                selectionHeight: rect.height,
                scaleX: region.pixels.width / rect.width,
                scaleY: region.pixels.height / rect.height,
            },
            baseBytes,
            cancel,
        );
    }

    private async exportPinBoard(): Promise<boolean> {
        const json = this.pins?.exportBoardJson();
        if (!json) {
            if (this.pins && this.pins.count > 0) {
                Main.notifyError('Snapin', this.translate()('Save failed. Choose another location and try again.'));
            }
            return false;
        }
        const tr = this.translate();
        const settings = this.settings ?? this.getSettings();
        const configuredDir = settings.get_string('save-directory').trim();
        const initialFolder =
            configuredDir ||
            GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES) ||
            undefined;
        const dt = GLib.DateTime.new_now_local();
        const stamp = dt?.format('%Y%m%d-%H%M%S') ?? 'board';
        const {job, epoch, done} = this.registerTask();
        try {
            const outcome = await runSaveDialog(
                this.path,
                {
                    title: tr('Export Pin Board (.snapin)'),
                    defaultName: `Snapin-Board-${stamp}.snapin`,
                    filterName: tr('Snapin Board'),
                    rawMode: true,
                    rawMime: 'application/json',
                    rawPatterns: ['*.snapin'],
                    initialFolder,
                },
                GLib.Bytes.new(new TextEncoder().encode(json)),
                job,
            );
            if (epoch !== this.enableEpoch || job.is_cancelled()) return false;
            if (outcome.status === 'ok') {
                this.handleSaveOutcome(outcome.path);
                return true;
            }
            return false;
        } catch {
            if (epoch === this.enableEpoch && !job.is_cancelled()) {
                Main.notifyError('Snapin', tr('Save failed. Choose another location and try again.'));
            }
            return false;
        } finally {
            done();
        }
    }

    private async importPinBoard(): Promise<number> {
        const tr = this.translate();
        const settings = this.settings ?? this.getSettings();
        const configuredDir = settings.get_string('save-directory').trim();
        const initialFolder =
            configuredDir ||
            GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES) ||
            undefined;
        const {job, epoch, done} = this.registerTask();
        try {
            const outcome = await runOpenDialog(
                this.path,
                {
                    title: tr('Import Pin Board'),
                    filterName: tr('Snapin Board'),
                    rawMime: 'application/json',
                    rawPatterns: ['*.snapin'],
                    initialFolder,
                },
                job,
            );
            if (epoch !== this.enableEpoch || job.is_cancelled() || outcome.status !== 'ok') return 0;
            const file = Gio.File.new_for_path(outcome.path);
            const text = await this.readFileUtf8Bounded(file, MAX_BOARD_BYTES, job);
            if (epoch !== this.enableEpoch || job.is_cancelled()) return 0;
            if (text === null) {
                Main.notifyError('Snapin', tr('Could not import this pin board file.'));
                return 0;
            }
            const count = this.pins?.importBoardJson(text) ?? 0;
            if (count === 0) {
                Main.notifyError('Snapin', tr('Could not import this pin board file.'));
            }
            return count;
        } catch {
            if (epoch === this.enableEpoch && !job.is_cancelled()) {
                Main.notifyError('Snapin', tr('Could not import this pin board file.'));
            }
            return 0;
        } finally {
            done();
        }
    }

    private async saveRecordedClip(result: ScreencastFinish): Promise<void> {
        const tr = this.translate();
        const settings = this.settings ?? this.getSettings();
        const configuredDir = settings.get_string('save-directory').trim();
        const initialFolder =
            configuredDir ||
            GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_VIDEOS) ||
            GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES) ||
            undefined;
        const dt = GLib.DateTime.new_now_local();
        const stamp = dt?.format('%Y%m%d-%H%M%S') ?? 'clip';
        const mime =
            result.format === 'gif'
                ? 'image/gif'
                : result.format === 'mp4'
                  ? 'video/mp4'
                  : 'video/webm';
        const {job, epoch, done} = this.registerTask();
        try {
            const outcome = await runSaveDialog(
                this.path,
                {
                    title: tr('Save Recording'),
                    defaultName: `Snapin-Clip-${stamp}.${result.format}`,
                    filterName: result.format.toUpperCase(),
                    rawMode: true,
                    rawMime: mime,
                    rawPatterns: [`*.${result.format}`],
                    sourceFilePath: result.filePath,
                    initialFolder,
                },
                GLib.Bytes.new(new Uint8Array(0)),
                job,
            );
            if (epoch === this.enableEpoch && !job.is_cancelled() && outcome.status === 'ok') {
                this.handleSaveOutcome(outcome.path);
            }
        } catch {
            if (epoch === this.enableEpoch && !job.is_cancelled()) {
                Main.notifyError('Snapin', tr('Save failed. Choose another location and try again.'));
            }
        } finally {
            done();
            result.cleanup();
        }
    }

    private async saveOcrTextToFile(text: string): Promise<boolean> {
        const tr = this.translate();
        const settings = this.settings ?? this.getSettings();
        const configuredDir = settings.get_string('save-directory').trim();
        const initialFolder =
            configuredDir ||
            GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOCUMENTS) ||
            GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES) ||
            undefined;
        const dt = GLib.DateTime.new_now_local();
        const stamp = dt?.format('%Y%m%d-%H%M%S') ?? 'text';
        const {job, epoch, done} = this.registerTask();
        try {
            const outcome = await runSaveDialog(
                this.path,
                {
                    title: tr('Save TXT'),
                    defaultName: `Snapin-OCR-${stamp}.txt`,
                    filterName: tr('Text Document'),
                    textMode: true,
                    initialFolder,
                },
                GLib.Bytes.new(new TextEncoder().encode(text)),
                job,
            );
            if (epoch !== this.enableEpoch || job.is_cancelled()) return false;
            if (outcome.status === 'ok') {
                this.handleSaveOutcome(outcome.path);
                return true;
            }
            return false;
        } catch {
            if (epoch === this.enableEpoch && !job.is_cancelled()) {
                Main.notifyError('Snapin', tr('Save failed. Choose another location and try again.'));
            }
            return false;
        } finally {
            done();
        }
    }

    private async combineLatestClips(direction: StitchDirection): Promise<boolean> {
        if (this.clipStitchCancel) return false;
        const list = this.clips.items;
        if (list.length < 2) return false;
        // Chronological order: older first, latest second
        const first = decodeRgbaForMosaic(list[1].bytes, 'image/png');
        const second = decodeRgbaForMosaic(list[0].bytes, 'image/png');
        if (!first || !second) return false;
        const stitched = stitchImagesRgba([first, second], direction);
        if (!stitched) return false;
        const {job, epoch, done} = this.registerTask();
        this.clipStitchCancel = job;
        try {
            const png = await encodeRgbaPng(stitched, job);
            if (epoch !== this.enableEpoch || job.is_cancelled() || this.clipStitchCancel !== job) {
                return false;
            }
            copy(png, 'image/png');
            this.recordClip(png, stitched.width, stitched.height);
            return true;
        } catch {
            return false;
        } finally {
            if (this.clipStitchCancel === job) this.clipStitchCancel = undefined;
            done();
        }
    }

    private pointerMonitor(): Rect {
        const [px, py] = global.get_pointer();
        return findMonitor(monitorsInfo(), {x: px, y: py});
    }

    private async saveImageBytes(bytes: GLib.Bytes, width = 0, height = 0): Promise<boolean> {
        const tr = this.translate();
        const {job, epoch, done} = this.registerTask();
        try {
            const outcome = await runSaveDialog(
                this.path,
                this.makeSaveSpec(width || 1, height || 1),
                bytes,
                job,
            );
            if (epoch !== this.enableEpoch || job.is_cancelled()) return false;
            if (outcome.status === 'ok') {
                this.handleSaveOutcome(outcome.path);
                return true;
            }
            if (outcome.status === 'unsupported_format') {
                Main.notifyError('Snapin', tr('Selected image format is not supported on this system.'));
            }
            return false;
        } catch {
            if (epoch === this.enableEpoch && !job.is_cancelled()) {
                Main.notifyError('Snapin', tr('Save failed. Choose another location and try again.'));
            }
            return false;
        } finally {
            done();
        }
    }

    private openImageEditor(
        bytes: GLib.Bytes,
        mime: 'image/png' | 'image/jpeg' = 'image/png',
        layers?: PinLayerState,
    ): void {
        const useBase = layers && layers.annotations.length > 0 ? layers.baseBytes : bytes;
        const useMime = layers && layers.annotations.length > 0 ? 'image/png' : mime;
        const decoded = decodeImage(useBase, useMime, () => ({ok: true}));
        if (decoded.status !== 'ok') {
            Main.notifyError('Snapin', this.translate()('Could not edit this pin. The original is unchanged.'));
            return;
        }
        const mon = this.pointerMonitor();
        void this.start({
            bytes: useBase,
            mime: useMime,
            content: decoded.content,
            width: decoded.width,
            height: decoded.height,
            box: {x: mon.x + Math.round(mon.width / 2), y: mon.y + Math.round(mon.height / 2), width: 1, height: 1},
            initialAnnotations: layers?.annotations,
            initialVectorSize: layers ? {width: layers.vectorWidth, height: layers.vectorHeight} : undefined,
        });
    }

    toggleClipboardPanel(): void {
        if (this.state === 'clipboard') {
            this.stop();
            return;
        }
        if (this.scroll) this.scroll.abort();
        if (this.state !== 'idle' || Number(Main.actionMode) !== Shell.ActionMode.NORMAL) return;
        const tr = this.translate();
        this.state = 'clipboard';
        try {
            const root = (this.overlay = new St.Widget({
                ...stageBounds(),
                reactive: true,
                can_focus: true,
                accessible_name: tr('Screenshot Clipboard'),
            }));
            this.grab = present(root);
            const mon = this.pointerMonitor();
            this.clipboardPanel = openClipboardPanel(root, mon, tr, {
                items: () =>
                    this.clips.items.map(item => ({
                        id: item.id,
                        width: item.width,
                        height: item.height,
                        size: item.size,
                        time: formatClipTime(item.timestampMs),
                        thumbnail: item.thumbnail,
                    })),
                copy: id => {
                    const entry = this.clips.get(id);
                    if (entry) copy(entry.bytes, 'image/png');
                },
                pin: id => {
                    const entry = this.clips.get(id);
                    if (entry) this.pins?.pinFromBytes(entry.bytes, 'image/png', entry.layers);
                },
                edit: id => {
                    const entry = this.clips.get(id);
                    if (entry) this.openImageEditor(entry.bytes, 'image/png', entry.layers);
                },
                ocr: id => {
                    const entry = this.clips.get(id);
                    if (!entry) return;
                    const m = this.pointerMonitor();
                    this.extractPin(entry.bytes, {
                        x: m.x + Math.round(m.width / 2) - 120,
                        y: m.y + Math.round(m.height / 2) - 40,
                        width: 240,
                        height: 80,
                    });
                },
                qr: id => {
                    const entry = this.clips.get(id);
                    if (!entry) return;
                    const m = this.pointerMonitor();
                    this.scanPinQr(entry.bytes, {
                        x: m.x + Math.round(m.width / 2) - 120,
                        y: m.y + Math.round(m.height / 2) - 40,
                        width: 240,
                        height: 80,
                    });
                },
                combine: async direction => {
                    await this.combineLatestClips(direction);
                },
                save: id => {
                    const entry = this.clips.get(id);
                    if (entry) void this.saveImageBytes(entry.bytes, entry.width, entry.height);
                },
                remove: id => {
                    this.cancelClipStitch();
                    this.clips.remove(id);
                    this.indicator?.refresh();
                },
                clear: () => {
                    this.cancelClipStitch();
                    this.clips.clear();
                    this.indicator?.refresh();
                },
                close: () => this.stop(),
            });
        } catch {
            this.stop();
        }
    }

    private extractPin(bytes: GLib.Bytes, box: Rect) {
        if (this.state !== 'idle' || Number(Main.actionMode) !== Shell.ActionMode.NORMAL) return;
        const tr = this.translate();
        this.state = 'pin-ocr';
        try {
            const root = this.overlay = new St.Widget({
                ...stageBounds(),
                reactive: true,
                can_focus: true,
                style_class: 'snapin-mask ' + surfaceTheme(),
                accessible_name: tr('Extract Text'),
            });
            this.grab = present(root);
            // Keep the original encoded pixels, independent of zoom, opacity and occlusion.
            // A pin is already mounted, so F3 simply returns to it.
            const close = () => this.stop();
            const review = openOcrPanel(root, box, monitorsInfo(), tr, {
                language: ocrLanguage(this.settings?.get_string('ocr-language') ?? ''),
                read: (language, job) => recognize(async () => bytes, language, job),
                ai: this.buildAiContext(),
                saveText: async text => {
                    if (!this.grab) return false;
                    const activeGrab = this.grab;
                    this.grab = undefined;
                    suspendOverlay(root, activeGrab);
                    try {
                        return await this.saveOcrTextToFile(text);
                    } finally {
                        if (this.overlay === root) this.grab = resumeOverlay(root);
                    }
                },
                copy: text => { copyText(text); close(); },
                close,
                pin: close,
            });
            const keySignal = root.connect('key-press-event', (_, e) => {
                if (root.has_key_focus()) review.key(e);
                return Clutter.EVENT_STOP;
            });
            this.overlayCleanup = () => root.disconnect(keySignal);
        } catch {
            this.stop();
            Main.notifyError('Snapin', tr('Could not read this image. Retry or change the selection.'));
        }
    }

    private scanPinQr(bytes: GLib.Bytes, box: Rect) {
        if (this.state !== 'idle' || Number(Main.actionMode) !== Shell.ActionMode.NORMAL) return;
        const tr = this.translate();
        this.state = 'pin-ocr';
        try {
            const root = (this.overlay = new St.Widget({
                ...stageBounds(),
                reactive: true,
                can_focus: true,
                style_class: 'snapin-mask ' + surfaceTheme(),
                accessible_name: tr('QR / Barcode'),
            }));
            this.grab = present(root);
            const close = () => this.stop();
            const panel = openQrPanel(root, box, monitorsInfo(), tr, {
                scan: job => scanCodes(this.path, async () => bytes, job),
                copy: text => {
                    copyText(text);
                    close();
                },
                close,
            });
            const keySignal = root.connect('key-press-event', (_, e) => {
                panel.key(e);
                return Clutter.EVENT_STOP;
            });
            this.overlayCleanup = () => root.disconnect(keySignal);
        } catch {
            this.stop();
            Main.notifyError('Snapin', tr('Could not scan this image.'));
        }
    }

    private renderPinAnnotations(
        pin: PinEdit,
        rect: Rect,
        annotations: SelectionResult['annotations'],
        cancel: Gio.Cancellable,
        framePreset: FramePresetId = 'none',
    ): Promise<GLib.Bytes> {
        if (!annotations.length && pin.mime === 'image/png' && framePreset === 'none') {
            return Promise.resolve(pin.bytes);
        }
        return runRenderWorker(
            this.path,
            {
                inputMime: pin.mime,
                annotations,
                framePreset,
                selectionWidth: rect.width,
                selectionHeight: rect.height,
                scaleX: pin.width / rect.width,
                scaleY: pin.height / rect.height,
            },
            pin.bytes,
            cancel,
        );
    }

    private async runInlineTextDialog(
        root: St.Widget,
        id: number,
        tr: ReturnType<Snapin['translate']>,
        initialText: string,
    ): Promise<string | null> {
        if (this.state !== 'selecting' || id !== this.generation || !this.grab) return null;
        this.state = 'dialog';
        const activeGrab = this.grab;
        this.grab = undefined;
        suspendOverlay(root, activeGrab);
        this.cancel = new Gio.Cancellable();
        try {
            const result = await runTextDialog(
                this.path,
                {
                    title: tr('Add Text'),
                    hint: tr('Ctrl+Enter to confirm · Enter for new line'),
                    confirmLabel: tr('Confirm'),
                    cancelLabel: tr('Cancel'),
                    initialText,
                },
                this.cancel,
            );
            if (id !== this.generation) return null;
            this.grab = resumeOverlay(root);
            this.state = 'selecting';
            return result;
        } catch {
            if (id === this.generation) {
                this.grab = resumeOverlay(root);
                this.state = 'selecting';
                Main.notifyError('Snapin', tr('Text input failed.'));
            }
            return null;
        } finally {
            if (id === this.generation) this.cancel = undefined;
        }
    }

    private launchScreencast(
        targetRect: Rect,
        settings: Gio.Settings,
        tr: ReturnType<Snapin['translate']>,
        remember: (rect: Rect) => void,
    ): void {
        this.stop();
        this.screencast = new ScreencastSession(
            this.path,
            targetRect,
            tr,
            {
                maxSeconds: clampScreencastDuration(settings.get_int('screencast-max-seconds')),
                fps: clampScreencastFps(settings.get_int('screencast-fps')),
                format: normalizeScreencastFormat(settings.get_string('screencast-format')),
            },
            {
                onFinish: result => {
                    this.screencast = undefined;
                    remember(targetRect);
                    void this.saveRecordedClip(result);
                },
                onCancel: () => {
                    this.screencast = undefined;
                },
                onError: msg => {
                    this.screencast = undefined;
                    Main.notifyError('Snapin', msg);
                },
            },
        );
    }

    private launchScrollCapture(
        targetRect: Rect,
        tr: ReturnType<Snapin['translate']>,
        remember: (rect: Rect) => void,
    ): void {
        this.stop();
        this.scroll = new ScrollSession(targetRect, tr, {
            onFinish: (mode, png, width, height) => {
                this.scroll = undefined;
                this.recordClip(png, width, height);
                remember(targetRect);
                if (mode === 'copy') copy(png, 'image/png');
                else if (mode === 'pin') this.pins?.pinFromBytes(png, 'image/png');
                else if (mode === 'edit') this.openImageEditor(png, 'image/png');
                else if (mode === 'save') void this.saveImageBytes(png, width, height);
            },
            onCancel: () => {
                this.scroll = undefined;
            },
            onError: () => {
                this.scroll = undefined;
                Main.notifyError('Snapin', tr('Capture failed. Try again or use Print.'));
            },
        });
    }

    private async submitPinEdit(
        pin: PinEdit,
        {rect, annotations, framePreset, action}: SelectionResult,
        root: St.Widget,
        id: number,
        tr: ReturnType<Snapin['translate']>,
        cancel: Gio.Cancellable,
    ): Promise<void> {
        if (pin.apply && !this.session?.history.isModified) {
            this.stop();
            return;
        }
        const applyFrame: FramePresetId = pin.apply ? 'none' : framePreset;
        const {privacy, vectors} = partitionAnnotationsForCommit(annotations);
        const keepLayers = applyFrame === 'none' && action !== 'save' && vectors.length > 0;
        const scaleX = pin.width / rect.width;
        const scaleY = pin.height / rect.height;

        let outBytes: GLib.Bytes;
        let nextLayers: PinLayerState | null = null;
        if (keepLayers) {
            // Burn privacy masks into the base raster first, then render vectors exclusively onto it.
            const sanitizedBase = await this.renderPinAnnotations(pin, rect, privacy, cancel, 'none');
            if (id !== this.generation) return;
            outBytes = await runRenderWorker(
                this.path,
                {
                    inputMime: 'image/png',
                    annotations: vectors,
                    framePreset: 'none',
                    selectionWidth: rect.width,
                    selectionHeight: rect.height,
                    scaleX,
                    scaleY,
                },
                sanitizedBase,
                cancel,
            );
            if (id !== this.generation) return;
            nextLayers = {
                baseBytes: sanitizedBase,
                baseWidth: pin.width,
                baseHeight: pin.height,
                vectorWidth: rect.width,
                vectorHeight: rect.height,
                annotations: vectors,
            };
        } else {
            outBytes = await this.renderPinAnnotations(pin, rect, annotations, cancel, applyFrame);
            if (id !== this.generation) return;
        }
        const outDims = framedDimensions(pin.width, pin.height, applyFrame, Math.max(scaleX, scaleY));
        if (pin.apply) {
            if (!pin.apply(outBytes, nextLayers)) throw Error('Pin replacement rejected');
            this.recordClip(outBytes, pin.width, pin.height, nextLayers ?? undefined);
            this.stop();
            return;
        }
        if (action === 'copy') {
            copy(outBytes, 'image/png');
            this.recordClip(outBytes, outDims.width, outDims.height, nextLayers ?? undefined);
            this.stop();
            return;
        }
        if (action === 'pin') {
            this.stop();
            if (this.pins?.pinFromBytes(outBytes, 'image/png', nextLayers ?? undefined))
                this.recordClip(outBytes, outDims.width, outDims.height, nextLayers ?? undefined);
            return;
        }
        if (action === 'save') {
            if (!this.grab) return;
            this.state = 'dialog';
            const activeGrab = this.grab;
            this.grab = undefined;
            suspendOverlay(root, activeGrab);
            const outcome = await runSaveDialog(
                this.path,
                this.makeSaveSpec(outDims.width, outDims.height),
                outBytes,
                cancel,
            );
            if (id !== this.generation) return;
            if (outcome.status === 'ok') {
                this.recordClip(outBytes, outDims.width, outDims.height);
                this.handleSaveOutcome(outcome.path);
                this.stop();
            } else {
                if (outcome.status === 'unsupported_format') {
                    Main.notifyError('Snapin', tr('Selected image format is not supported on this system.'));
                }
                this.grab = resumeOverlay(root);
                this.state = 'selecting';
            }
            return;
        }
        this.stop();
    }

    private async submitCaptureSelection(
        snapshot: Awaited<ReturnType<typeof freeze>>,
        frame: Frame,
        region: NonNullable<ReturnType<typeof crop>>,
        {rect, annotations, framePreset, action}: SelectionResult,
        root: St.Widget,
        id: number,
        tr: ReturnType<Snapin['translate']>,
        cancel: Gio.Cancellable,
        remember: (r: Rect) => void,
    ): Promise<void> {
        const relVisible = region.visible.map(r => ({
            ...r,
            x: r.x - region.pixels.x,
            y: r.y - region.pixels.y,
        }));
        const scaleX = region.pixels.width / rect.width;
        const scaleY = region.pixels.height / rect.height;
        const outDims = framedDimensions(
            region.pixels.width,
            region.pixels.height,
            framePreset,
            Math.max(scaleX, scaleY),
        );

        if (action === 'pin' || action === 'copy') {
            const {privacy, vectors} = partitionAnnotationsForCommit(annotations);
            const keepLayers = framePreset === 'none' && vectors.length > 0;
            let bytes: GLib.Bytes | null;
            let pinLayers: PinLayerState | undefined;
            if (keepLayers) {
                const rawCrop = await encode(snapshot, region.pixels, region.visible, cancel);
                if (id !== this.generation || cancel.is_cancelled()) return;
                const sanitizedBase =
                    privacy.length > 0
                        ? await runRenderWorker(
                              this.path,
                              {
                                  annotations: privacy,
                                  framePreset: 'none',
                                  visible: relVisible,
                                  selectionWidth: rect.width,
                                  selectionHeight: rect.height,
                                  scaleX,
                                  scaleY,
                              },
                              rawCrop,
                              cancel,
                          )
                        : rawCrop;
                if (id !== this.generation || cancel.is_cancelled()) return;
                bytes = await runRenderWorker(
                    this.path,
                    {
                        annotations: vectors,
                        framePreset: 'none',
                        visible: relVisible,
                        selectionWidth: rect.width,
                        selectionHeight: rect.height,
                        scaleX,
                        scaleY,
                    },
                    sanitizedBase,
                    cancel,
                );
                if (id !== this.generation || !bytes) return;
                pinLayers = {
                    baseBytes: sanitizedBase,
                    baseWidth: region.pixels.width,
                    baseHeight: region.pixels.height,
                    vectorWidth: rect.width,
                    vectorHeight: rect.height,
                    annotations: vectors,
                };
            } else {
                bytes = await this.encodeSelection(snapshot, frame, rect, annotations, cancel, framePreset);
                if (id !== this.generation || !bytes) return;
            }
            if (action === 'copy') {
                copy(bytes);
                this.recordClip(bytes, outDims.width, outDims.height, pinLayers);
                remember(rect);
                this.stop();
                return;
            }
            this.stop();
            if (this.pins?.pinFromBytes(bytes, 'image/png', pinLayers)) {
                this.recordClip(bytes, outDims.width, outDims.height, pinLayers);
                remember(rect);
            }
            return;
        }
        const bytes = await this.encodeSelection(snapshot, frame, rect, annotations, cancel, framePreset);
        if (id !== this.generation || !bytes) return;
        if (action === 'save') {
            if (!this.grab) return;
            this.state = 'dialog';
            const activeGrab = this.grab;
            this.grab = undefined;
            suspendOverlay(root, activeGrab);
            const outcome = await runSaveDialog(
                this.path,
                this.makeSaveSpec(outDims.width, outDims.height),
                bytes,
                cancel,
            );
            if (id !== this.generation) return;
            if (outcome.status === 'ok') {
                this.recordClip(bytes, outDims.width, outDims.height);
                this.handleSaveOutcome(outcome.path);
                remember(rect);
                this.stop();
            } else {
                if (outcome.status === 'unsupported_format') {
                    Main.notifyError('Snapin', tr('Selected image format is not supported on this system.'));
                }
                this.grab = resumeOverlay(root);
                this.state = 'selecting';
            }
        }
    }

    private async start(pin?: PinEdit) {
        if (this.scroll) this.scroll.abort();
        if (this.screencast) this.screencast.abort();
        if (this.state !== 'idle') return;
        const settings = this.settings ?? this.getSettings();
        const tr = this.translate();
        this.state = 'capturing';
        const id = ++this.generation;
        const fail = () => {
            if (id !== this.generation) return;
            this.stop();
            Main.notifyError('Snapin', pin ? tr('Could not edit this pin. The original is unchanged.') :
                tr('Capture failed. Try again or use Print.'));
        };
        try {
            const hadVisiblePins = this.pins?.hideForCapture() ?? false;
            if (hadVisiblePins && !pin) {
                this.cancel = new Gio.Cancellable();
                await nextFrame(this.cancel);
                if (id !== this.generation) return;
                this.cancel = undefined;
            }
            // Editing uses only the flattened pin. Never capture the desktop for this path.
            const windows = pin ? [] : windowFrames();
            const snapshot = pin ? null : await freeze();
            if (id !== this.generation) return;
            if (Number(Main.actionMode) !== Shell.ActionMode.NORMAL) {
                this.stop();
                return;
            }
            const bounds = stageBounds();
            const frame: Frame = snapshot ? geometry(snapshot) : {
                bounds, monitors: monitorsInfo(), width: bounds.width, height: bounds.height, scale: 1,
            };
            const lastSelection = pin ? null : resolveLastSelection(this.lastSelection, frame);
            if (!pin && !lastSelection) this.lastSelection = null;
            const remember = (rect: Rect) => {
                if (!pin) {
                    this.lastSelection = {
                        rect: {...rect},
                        bounds: {...frame.bounds},
                        monitors: frame.monitors.map(m => ({...m})),
                    };
                }
            };
            const pinRect = pin && pinEditorRect(pin.width, pin.height, selectionMonitor(pin.box, frame.monitors));
            const root = (this.overlay = new St.Widget({
                reactive: true,
                can_focus: true,
                ...(snapshot ? {content: snapshot.content} : {}),
                width: frame.bounds.width,
                height: frame.bounds.height,
                accessible_name: pin ? (pin.apply ? tr('Edit Pin') : tr('Annotate Image')) : tr('Capture'),
            }));
            if (pin && pinRect) {
                root.add_style_class_name('snapin-pin-editor');
                root.add_child(new St.Widget({
                    ...pinRect,
                    content: pin.content,
                    content_gravity: Clutter.ContentGravity.RESIZE_FILL,
                }));
            }

            const submit = async (result: SelectionResult) => {
                if (this.state !== 'selecting' || id !== this.generation) return;
                try {
                    const region = crop(result.rect, frame);
                    if (!region) return;
                    this.state = 'exporting';
                    const cancel = (this.cancel = new Gio.Cancellable());
                    if (pin) {
                        await this.submitPinEdit(pin, result, root, id, tr, cancel);
                        return;
                    }
                    if (result.action === 'record') {
                        this.launchScreencast({...result.rect}, settings, tr, remember);
                        return;
                    }
                    if (result.action === 'scroll') {
                        this.launchScrollCapture({...result.rect}, tr, remember);
                        return;
                    }
                    if (!snapshot) throw Error('Missing capture');
                    await this.submitCaptureSelection(snapshot, frame, region, result, root, id, tr, cancel, remember);
                } catch {
                    if (id !== this.generation) return;
                    const currentState: string = this.state;
                    if (pin) {
                        this.state = 'selecting';
                        this.session?.showError(tr('Could not edit this pin. The original is unchanged.'));
                    } else if (result.action === 'save' && currentState === 'dialog') {
                        this.grab = resumeOverlay(root);
                        this.state = 'selecting';
                        Main.notifyError('Snapin', tr('Save failed. Choose another location and try again.'));
                    } else {
                        fail();
                    }
                } finally {
                    if (id === this.generation) this.cancel = undefined;
                }
            };

            let pinRgbaCache: ReturnType<typeof decodeRgbaForMosaic> | undefined;
            this.overlayCleanup = () => {
                pinRgbaCache = null;
            };
            this.grab = present(root);
            this.session = select(
                root,
                frame,
                tr,
                {
                    ocrLanguage: ocrLanguage(settings.get_string('ocr-language')),
                    showMagnifier: settings.get_boolean('show-magnifier'),
                    singleKeyTools: settings.get_boolean('single-key-tools'),
                    canRecord: !pin && this.screencastAvailable,
                    strokeWidth: settings.get_int('default-stroke-width'),
                    fontSize: settings.get_int('default-font-size'),
                    mosaicBlock: settings.get_int('default-mosaic-block'),
                    recentStyles: parseRecentStyles(settings.get_string('recent-styles')),
                    initialAnnotations:
                        pin?.initialAnnotations && pinRect
                            ? scaleAnnotations(
                                  pin.initialAnnotations,
                                  pin.initialVectorSize?.width ? pinRect.width / pin.initialVectorSize.width : 1,
                                  pin.initialVectorSize?.height ? pinRect.height / pin.initialVectorSize.height : 1,
                              )
                            : undefined,
                    snapshotContent: snapshot?.content,
                    pinRect,
                    editMode: pin ? (pin.apply ? 'pin' : 'image') : 'capture',
                    lastSelection: lastSelection ?? undefined,
                    windows,
                },
                {
                    submit,
                    extract: async (rect, annotations, language, job) => {
                        if (id !== this.generation) return {status: 'failed'};
                        if (pin) {
                            if (pin.width * pin.height > 16_000_000) return {status: 'large'};
                            return recognize(() => this.renderPinAnnotations(pin, rect, annotations, job), language, job);
                        }
                        const region = crop(rect, frame);
                        if (!snapshot || !region) return {status: 'failed'};
                        if (region.pixels.width * region.pixels.height > 16_000_000) return {status: 'large'};
                        // Use the same flattened image as Copy and Pin, including any opaque redactions.
                        return recognize(() => this.encodeSelection(snapshot, frame, rect, annotations, job), language, job);
                    },
                    scanQr: async (rect, annotations, job) => {
                        if (id !== this.generation) return {status: 'failed'};
                        if (pin) {
                            return scanCodes(this.path, () => this.renderPinAnnotations(pin, rect, annotations, job), job);
                        }
                        const region = crop(rect, frame);
                        if (!snapshot || !region) return {status: 'failed'};
                        return scanCodes(
                            this.path,
                            () => this.encodeSelection(snapshot, frame, rect, annotations, job),
                            job,
                        );
                    },
                    ai: this.buildAiContext(async job => {
                        if (id !== this.generation) return null;
                        const activeRect = this.session?.rect;
                        const activeAnns = this.session?.history.items ?? [];
                        if (!activeRect || activeRect.width <= 0 || activeRect.height <= 0) return null;
                        if (pin) return await this.renderPinAnnotations(pin, activeRect, activeAnns, job);
                        if (!snapshot) return null;
                        return await this.encodeSelection(snapshot, frame, activeRect, activeAnns, job);
                    }),
                    onRecentStylesChange: styles => {
                        settings.set_string('recent-styles', serializeRecentStyles(styles));
                    },
                    editText: initialText => this.runInlineTextDialog(root, id, tr, initialText),
                    pickColor: async (px, py) => snapshot ? pickColorFromSnapshot(snapshot, frame, px, py) : null,
                    sampleMosaic: async (rect, ann) => {
                        if (id !== this.generation) return [];
                        if (snapshot) return await sampleSnapshotMosaic(snapshot, frame, rect, ann);
                        if (pin) {
                            if (pinRgbaCache === undefined) pinRgbaCache = decodeRgbaForMosaic(pin.bytes, pin.mime);
                            return pinRgbaCache ? sampleRgbaMosaic(pinRgbaCache, rect, ann) : [];
                        }
                        return [];
                    },
                    copyText,
                    saveOcrText: async text => {
                        if (!this.grab || id !== this.generation) return false;
                        const activeGrab = this.grab;
                        this.grab = undefined;
                        suspendOverlay(root, activeGrab);
                        try {
                            return await this.saveOcrTextToFile(text);
                        } finally {
                            if (id === this.generation && this.overlay === root) this.grab = resumeOverlay(root);
                        }
                    },
                    rememberSelection: remember,
                    stop: () => this.stop(),
                    fail,
                },
            );
            this.state = 'selecting';
        } catch {
            fail();
        }
    }
}
