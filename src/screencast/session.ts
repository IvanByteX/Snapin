import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import type {Rect} from '../capture/geometry.js';
import {placeToolbar} from '../annotation/model.js';
import type {Translator} from '../i18n/index.js';
import {iconButton, surfaceTheme} from '../platform/controls.js';
import {addPinChrome, monitorsInfo, raisePinChrome, removePinChrome} from '../platform/gnome50.js';
import {runCancellableSubprocess} from '../platform/process.js';
import {
    SCREENCAST_LIMITS,
    buildFfmpegGifArgs,
    buildFfmpegMp4Args,
    buildFfmpegWebmArgs,
    buildTranscodeOutputPath,
    clampScreencastDuration,
    clampScreencastFps,
    detectRecordedFormat,
    formatRecordingClock,
    isSafeRuntimeBufferPath,
    type ScreencastFormat,
} from './model.js';

export interface ScreencastFinish {
    filePath: string;
    format: ScreencastFormat;
    cleanup: () => void;
}

export interface ScreencastCallbacks {
    onFinish: (result: ScreencastFinish) => void;
    onCancel: () => void;
    onError: (message: string) => void;
}

type ScreencastPhase = 'starting' | 'recording' | 'stopping' | 'transcoding' | 'done';
type PendingIntent = 'none' | 'finish' | 'abort' | 'dispose';

function callScreencast(
    method: string,
    params: GLib.Variant | null,
    cancel?: Gio.Cancellable,
): Promise<GLib.Variant> {
    const bus = Gio.DBus.session;
    return new Promise((resolve, reject) => {
        bus.call(
            'org.gnome.Shell.Screencast',
            '/org/gnome/Shell/Screencast',
            'org.gnome.Shell.Screencast',
            method,
            params,
            null,
            Gio.DBusCallFlags.NONE,
            5000,
            cancel ?? null,
            (_, res) => {
                try {
                    resolve(bus.call_finish(res));
                } catch (err) {
                    reject(err);
                }
            },
        );
    });
}

function unlinkSafe(filePath: string | null | undefined, runtimeDir: string): void {
    if (!filePath || !isSafeRuntimeBufferPath(filePath, runtimeDir)) return;
    try {
        const f = Gio.File.new_for_path(filePath);
        if (f.query_exists(null)) f.delete(null);
    } catch {
        // Ignore cleanup errors for already-removed ephemeral tmpfs files.
    }
}

export class ScreencastSession {
    private readonly runtimeDir = GLib.get_user_runtime_dir();
    private readonly maxSeconds: number;
    private readonly fps: number;
    private readonly preferredFormat: ScreencastFormat;
    private border: St.Widget;
    private hud: St.BoxLayout;
    private status: St.Label;
    private stopBtn: St.Button;
    private cancelBtn: St.Button;
    private tickId = 0;
    private startMonotonicUs = 0;
    private lastShownSec = -1;
    private lastSizeCheckUs = 0;
    private phase: ScreencastPhase = 'starting';
    private pendingAction: PendingIntent = 'none';
    private terminalSent = false;
    private uiDestroyed = false;
    private uiCleanupIdleId = 0;
    private recordedPath = '';
    private transcodedPath = '';
    private cancel = new Gio.Cancellable();
    private startPromise?: Promise<void>;
    private finishPromise?: Promise<void>;

    constructor(
        _extPath: string,
        private readonly rect: Rect,
        private readonly tr: Translator,
        options: {maxSeconds: number; fps: number; format: ScreencastFormat},
        private readonly callbacks: ScreencastCallbacks,
    ) {
        this.maxSeconds = clampScreencastDuration(options.maxSeconds);
        this.fps = clampScreencastFps(options.fps);
        this.preferredFormat = options.format;

        this.border = new St.Widget({
            name: 'snapin-rec-frame',
            style_class: 'snapin-rec-frame',
            reactive: false,
            can_focus: false,
            x: rect.x - 2,
            y: rect.y - 2,
            width: rect.width + 4,
            height: rect.height + 4,
        });
        Main.uiGroup.add_child(this.border);
        raisePinChrome(this.border);

        this.hud = new St.BoxLayout({
            name: 'snapin-rec-hud',
            style_class: 'snapin-toolbar snapin-scroll-hud ' + surfaceTheme(),
            reactive: true,
        });
        const dot = new St.Widget({
            style_class: 'snapin-rec-dot',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.status = new St.Label({
            style_class: 'snapin-scroll-status',
            text: formatRecordingClock(0, this.maxSeconds),
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.stopBtn = iconButton('save', tr('Stop and Save'), tr('Stop & Save'));
        this.stopBtn.add_style_class_name('snapin-primary-btn');
        this.stopBtn.connect('clicked', () => void this.finish());
        this.cancelBtn = iconButton('close', tr('Cancel'), tr('Cancel'));
        this.cancelBtn.connect('clicked', () => this.abort());

        this.hud.add_child(dot);
        this.hud.add_child(this.status);
        this.hud.add_child(new St.Widget({style_class: 'snapin-toolbar-sep'}));
        this.hud.add_child(this.stopBtn);
        this.hud.add_child(this.cancelBtn);
        addPinChrome(this.hud);
        raisePinChrome(this.hud);
        this.positionHud();

        this.startPromise = this.startRecording();
    }

    private clearTick(): void {
        if (this.tickId) {
            GLib.Source.remove(this.tickId);
            this.tickId = 0;
        }
    }

    private destroyUi(immediate = false): void {
        this.clearTick();
        if (this.uiDestroyed) {
            if (immediate && this.uiCleanupIdleId) {
                GLib.Source.remove(this.uiCleanupIdleId);
                this.uiCleanupIdleId = 0;
                removePinChrome(this.hud);
                this.hud.destroy();
                this.border.destroy();
            }
            return;
        }
        this.uiDestroyed = true;
        this.hud.hide();
        this.hud.reactive = false;
        this.border.hide();
        if (immediate) {
            removePinChrome(this.hud);
            this.hud.destroy();
            this.border.destroy();
            return;
        }
        // Defer detaching a newly added HUD until after the current Clutter layout pass
        // to avoid St-CRITICAL when abort() is called on the same frame as construction.
        const hud = this.hud;
        const border = this.border;
        this.uiCleanupIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this.uiCleanupIdleId = 0;
            removePinChrome(hud);
            hud.destroy();
            border.destroy();
            return GLib.SOURCE_REMOVE;
        });
    }

    private isAbortedOrDisposed(): boolean {
        return this.pendingAction === 'abort' || this.pendingAction === 'dispose';
    }

    private isAborted(): boolean {
        return this.pendingAction === 'abort';
    }

    private emitCancel(): void {
        if (this.terminalSent) return;
        this.terminalSent = true;
        this.callbacks.onCancel();
    }

    private emitError(message: string): void {
        if (this.terminalSent) return;
        this.terminalSent = true;
        this.callbacks.onError(message);
    }

    private emitFinish(result: ScreencastFinish): void {
        if (this.terminalSent) {
            result.cleanup();
            return;
        }
        this.terminalSent = true;
        this.callbacks.onFinish(result);
    }

    private positionHud(): void {
        if (this.uiDestroyed || !this.hud.get_stage()) return;
        const [, width] = this.hud.get_preferred_width(-1);
        const [, height] = this.hud.get_preferred_height(width);
        const pos = placeToolbar(this.rect, {width: Math.ceil(width), height: Math.ceil(height)}, monitorsInfo(), 14);
        this.hud.set_position(pos.x, pos.y);
    }

    private async startRecording(): Promise<void> {
        try {
            const recDir = GLib.build_filenamev([this.runtimeDir, 'snapin-rec']);
            GLib.mkdir_with_parents(recDir, 0o700);
            const nonce = `${GLib.get_monotonic_time()}-${Math.floor(Math.random() * 1e6)}`;
            const templatePath = GLib.build_filenamev([recDir, `clip-${nonce}`]);
            const opts = {
                framerate: GLib.Variant.new_int32(this.fps),
                'draw-cursor': GLib.Variant.new_boolean(true),
            };
            // Do not cancel the Start call locally so we always know if Shell started a recording we own.
            const res = await callScreencast(
                'ScreencastArea',
                GLib.Variant.new('(iiiisa{sv})', [
                    Math.round(this.rect.x),
                    Math.round(this.rect.y),
                    Math.round(this.rect.width),
                    Math.round(this.rect.height),
                    templatePath,
                    opts,
                ]),
            );
            const [ok, filename] = res.deep_unpack() as [boolean, string];

            if (this.isAbortedOrDisposed()) {
                this.phase = 'done';
                if (ok && filename) {
                    this.recordedPath = filename;
                    try {
                        await callScreencast('StopScreencast', null);
                    } catch {
                        // Best-effort remote stop before unlinking buffer.
                    }
                    unlinkSafe(filename, this.runtimeDir);
                }
                this.destroyUi();
                if (this.isAborted()) this.emitCancel();
                return;
            }

            if (!ok || !filename) {
                this.phase = 'done';
                this.destroyUi();
                this.emitError(this.tr('Screen recording could not start on this system.'));
                return;
            }

            this.recordedPath = filename;
            this.phase = 'recording';
            this.startMonotonicUs = GLib.get_monotonic_time();
            this.lastSizeCheckUs = this.startMonotonicUs;
            this.lastShownSec = 0;

            if (this.pendingAction === 'finish') {
                await this.stopAndFinalize();
                return;
            }

            this.tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
                if (this.phase !== 'recording' || this.uiDestroyed) return GLib.SOURCE_REMOVE;
                const nowUs = GLib.get_monotonic_time();
                const elapsedSec = Math.max(0, Math.floor((nowUs - this.startMonotonicUs) / 1_000_000));
                if (elapsedSec !== this.lastShownSec) {
                    this.lastShownSec = elapsedSec;
                    this.status.text = formatRecordingClock(elapsedSec, this.maxSeconds);
                    this.positionHud();
                }
                if (nowUs - this.lastSizeCheckUs >= 1_000_000) {
                    this.lastSizeCheckUs = nowUs;
                    // Enforce 48 MiB tmpfs soft safety ceiling while recording.
                    try {
                        const info = Gio.File.new_for_path(this.recordedPath).query_info(
                            'standard::size',
                            Gio.FileQueryInfoFlags.NONE,
                            null,
                        );
                        if (info.get_size() >= SCREENCAST_LIMITS.maxBytes) {
                            void this.finish();
                            return GLib.SOURCE_REMOVE;
                        }
                    } catch {
                        // File size probe is best-effort while encoding.
                    }
                }
                if (elapsedSec >= this.maxSeconds) {
                    void this.finish();
                    return GLib.SOURCE_REMOVE;
                }
                return GLib.SOURCE_CONTINUE;
            });
        } catch {
            this.phase = 'done';
            this.destroyUi();
            if (this.pendingAction === 'abort') this.emitCancel();
            else if (this.pendingAction !== 'dispose') {
                this.emitError(this.tr('Screen recording could not start on this system.'));
            }
        }
    }

    private async stopAndFinalize(): Promise<void> {
        if (this.phase !== 'recording') return;
        this.phase = 'stopping';
        this.clearTick();
        if (!this.uiDestroyed) {
            this.stopBtn.reactive = false;
            this.status.text = this.tr('Finalizing clip…');
            this.positionHud();
        }

        try {
            await callScreencast('StopScreencast', null);
            if (this.isAbortedOrDisposed() || !this.recordedPath) {
                this.phase = 'done';
                unlinkSafe(this.recordedPath, this.runtimeDir);
                this.destroyUi();
                if (this.isAborted()) this.emitCancel();
                return;
            }

            const recordedFormat = detectRecordedFormat(this.recordedPath);
            let finalPath = this.recordedPath;
            let finalFormat: ScreencastFormat = recordedFormat;
            if (
                this.preferredFormat !== recordedFormat &&
                GLib.find_program_in_path('ffmpeg')
            ) {
                const outPath = buildTranscodeOutputPath(this.recordedPath, this.preferredFormat);
                if (
                    outPath !== this.recordedPath &&
                    isSafeRuntimeBufferPath(this.recordedPath, this.runtimeDir) &&
                    isSafeRuntimeBufferPath(outPath, this.runtimeDir)
                ) {
                    this.phase = 'transcoding';
                    if (!this.uiDestroyed) {
                        this.status.text = this.tr('Converting clip…');
                        this.positionHud();
                    }
                    // Register temporary output path BEFORE launching ffmpeg so cancel/failure always cleans it.
                    this.transcodedPath = outPath;
                    const argv =
                        this.preferredFormat === 'mp4'
                            ? buildFfmpegMp4Args(this.recordedPath, outPath, this.fps)
                            : this.preferredFormat === 'webm'
                              ? buildFfmpegWebmArgs(this.recordedPath, outPath, this.fps)
                              : buildFfmpegGifArgs(this.recordedPath, outPath, this.fps);
                    try {
                        const {exitCode} = await runCancellableSubprocess(argv, this.cancel);
                        if (this.isAbortedOrDisposed() || this.cancel.is_cancelled()) {
                            this.phase = 'done';
                            unlinkSafe(this.recordedPath, this.runtimeDir);
                            unlinkSafe(this.transcodedPath, this.runtimeDir);
                            this.destroyUi();
                            if (this.isAborted()) this.emitCancel();
                            return;
                        }
                        if (exitCode === 0) {
                            finalPath = outPath;
                            finalFormat = this.preferredFormat;
                        } else {
                            unlinkSafe(outPath, this.runtimeDir);
                            this.transcodedPath = '';
                        }
                    } catch {
                        if (this.isAbortedOrDisposed() || this.cancel.is_cancelled()) {
                            this.phase = 'done';
                            unlinkSafe(this.recordedPath, this.runtimeDir);
                            unlinkSafe(this.transcodedPath, this.runtimeDir);
                            this.destroyUi();
                            if (this.isAborted()) this.emitCancel();
                            return;
                        }
                        unlinkSafe(outPath, this.runtimeDir);
                        this.transcodedPath = '';
                    }
                }
            }

            const recordedCopy = this.recordedPath;
            const transcodedCopy = this.transcodedPath;
            const rtDir = this.runtimeDir;
            this.phase = 'done';
            this.destroyUi();
            this.emitFinish({
                filePath: finalPath,
                format: finalFormat,
                cleanup: () => {
                    unlinkSafe(recordedCopy, rtDir);
                    unlinkSafe(transcodedCopy, rtDir);
                },
            });
        } catch {
            this.phase = 'done';
            unlinkSafe(this.recordedPath, this.runtimeDir);
            unlinkSafe(this.transcodedPath, this.runtimeDir);
            this.destroyUi();
            if (this.pendingAction === 'abort') this.emitCancel();
            else if (this.pendingAction !== 'dispose') {
                this.emitError(this.tr('Screen recording could not be saved.'));
            }
        }
    }

    async finish(): Promise<void> {
        if (this.phase === 'done' || this.pendingAction === 'abort' || this.pendingAction === 'dispose') {
            return;
        }
        if (this.phase === 'starting') {
            this.pendingAction = 'finish';
            if (!this.uiDestroyed) {
                this.stopBtn.reactive = false;
                this.status.text = this.tr('Finalizing clip…');
                this.positionHud();
            }
            if (this.startPromise) await this.startPromise;
            return;
        }
        if (this.phase === 'recording') {
            this.finishPromise = this.stopAndFinalize();
            await this.finishPromise;
            return;
        }
        if (this.finishPromise) await this.finishPromise;
    }

    abort(): void {
        if (this.phase === 'done' || this.pendingAction === 'abort' || this.pendingAction === 'dispose') {
            return;
        }
        this.pendingAction = 'abort';
        this.destroyUi();
        this.cancel.cancel();
        if (this.phase === 'recording') {
            this.phase = 'done';
            const rec = this.recordedPath;
            const trans = this.transcodedPath;
            const rtDir = this.runtimeDir;
            void callScreencast('StopScreencast', null)
                .catch(() => {})
                .finally(() => {
                    unlinkSafe(rec, rtDir);
                    unlinkSafe(trans, rtDir);
                });
        }
        this.emitCancel();
    }

    dispose(cleanupBuffers = true): void {
        if (this.phase === 'done' && this.uiDestroyed) {
            this.destroyUi(true);
            return;
        }
        this.pendingAction = 'dispose';
        this.destroyUi(true);
        this.cancel.cancel();
        if (this.phase === 'recording') {
            this.phase = 'done';
            const rec = this.recordedPath;
            const trans = this.transcodedPath;
            const rtDir = this.runtimeDir;
            void callScreencast('StopScreencast', null)
                .catch(() => {})
                .finally(() => {
                    if (cleanupBuffers) {
                        unlinkSafe(rec, rtDir);
                        unlinkSafe(trans, rtDir);
                    }
                });
        } else if (this.phase === 'done' && cleanupBuffers) {
            unlinkSafe(this.recordedPath, this.runtimeDir);
            unlinkSafe(this.transcodedPath, this.runtimeDir);
        }
    }
}
