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
import {communicateSubprocess} from '../platform/process.js';
import {
    SCREENCAST_LIMITS,
    clampScreencastDuration,
    clampScreencastFps,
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
    private elapsedSec = 0;
    private recording = false;
    private stopping = false;
    private disposed = false;
    private recordedPath = '';
    private transcodedPath = '';
    private cancel = new Gio.Cancellable();

    constructor(
        private readonly extPath: string,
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

        void this.startRecording();
    }

    private positionHud(): void {
        if (this.disposed || !this.hud.get_stage()) return;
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
            const templatePath = GLib.build_filenamev([recDir, `clip-${nonce}.webm`]);
            const opts = {
                framerate: GLib.Variant.new_int32(this.fps),
                'draw-cursor': GLib.Variant.new_boolean(true),
            };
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
                this.cancel,
            );
            const [ok, filename] = res.deep_unpack() as [boolean, string];
            if (this.disposed) {
                unlinkSafe(filename, this.runtimeDir);
                return;
            }
            if (!ok || !filename) {
                this.dispose(true);
                this.callbacks.onError(this.tr('Screen recording could not start on this system.'));
                return;
            }
            this.recordedPath = filename;
            this.recording = true;
            this.tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
                if (this.disposed || this.stopping) return GLib.SOURCE_REMOVE;
                this.elapsedSec++;
                this.status.text = formatRecordingClock(this.elapsedSec, this.maxSeconds);
                this.positionHud();
                // Enforce 48 MiB tmpfs safety ceiling while recording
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
                if (this.elapsedSec >= this.maxSeconds) {
                    void this.finish();
                    return GLib.SOURCE_REMOVE;
                }
                return GLib.SOURCE_CONTINUE;
            });
        } catch {
            if (!this.disposed) {
                this.dispose(true);
                this.callbacks.onError(this.tr('Screen recording could not start on this system.'));
            }
        }
    }

    async finish(): Promise<void> {
        if (this.disposed || this.stopping) return;
        this.stopping = true;
        if (this.tickId) {
            GLib.Source.remove(this.tickId);
            this.tickId = 0;
        }
        this.stopBtn.reactive = false;
        this.status.text = this.tr('Finalizing clip…');
        this.positionHud();

        try {
            if (this.recording) {
                this.recording = false;
                await callScreencast('StopScreencast', null, this.cancel);
            }
            if (this.disposed || !this.recordedPath) {
                this.dispose(true);
                return;
            }
            let finalPath = this.recordedPath;
            let finalFormat: ScreencastFormat = 'webm';
            if (this.preferredFormat === 'gif' || this.preferredFormat === 'mp4') {
                this.status.text = this.tr('Converting clip…');
                this.positionHud();
                const outPath = this.recordedPath.replace(/\.webm$/i, `.${this.preferredFormat}`);
                const payload = GLib.Bytes.new(
                    new TextEncoder().encode(
                        JSON.stringify({
                            action: 'transcode',
                            format: this.preferredFormat,
                            inputPath: this.recordedPath,
                            outputPath: outPath,
                            fps: this.fps,
                        }),
                    ),
                );
                const {exitCode, stdout} = await communicateSubprocess(
                    ['gjs', '-m', `${this.extPath}/helpers/screencast-worker.js`],
                    payload,
                    this.cancel,
                );
                if (this.disposed) return;
                if (exitCode === 0 && stdout) {
                    const parsed = JSON.parse(new TextDecoder().decode(stdout.get_data() ?? new Uint8Array())) as {
                        status?: string;
                        outputPath?: string;
                    };
                    if (parsed.status === 'ok' && parsed.outputPath) {
                        this.transcodedPath = parsed.outputPath;
                        finalPath = parsed.outputPath;
                        finalFormat = this.preferredFormat;
                    }
                }
            }
            const recordedCopy = this.recordedPath;
            const transcodedCopy = this.transcodedPath;
            const rtDir = this.runtimeDir;
            this.dispose(false);
            this.callbacks.onFinish({
                filePath: finalPath,
                format: finalFormat,
                cleanup: () => {
                    unlinkSafe(recordedCopy, rtDir);
                    unlinkSafe(transcodedCopy, rtDir);
                },
            });
        } catch {
            if (!this.disposed) {
                this.dispose(true);
                this.callbacks.onError(this.tr('Screen recording could not be saved.'));
            }
        }
    }

    abort(): void {
        if (this.disposed) return;
        this.dispose(true);
        this.callbacks.onCancel();
    }

    dispose(cleanupBuffers = true): void {
        if (this.disposed) return;
        this.disposed = true;
        if (this.tickId) {
            GLib.Source.remove(this.tickId);
            this.tickId = 0;
        }
        this.cancel.cancel();
        if (this.recording) {
            this.recording = false;
            void callScreencast('StopScreencast', null).catch(() => {});
        }
        if (cleanupBuffers) {
            unlinkSafe(this.recordedPath, this.runtimeDir);
            unlinkSafe(this.transcodedPath, this.runtimeDir);
        }
        removePinChrome(this.hud);
        this.hud.destroy();
        this.border.destroy();
    }
}
