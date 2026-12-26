import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import type {Rect} from '../capture/geometry.js';
import {placeToolbar} from '../annotation/model.js';
import type {Translator} from '../i18n/index.js';
import {iconButton, surfaceTheme} from '../platform/controls.js';
import {
    addPinChrome,
    captureRegionRgba,
    encodeRgbaPng,
    monitorsInfo,
    raisePinChrome,
    removePinChrome,
} from '../platform/gnome50.js';
import {ScrollStitcher} from './model.js';

export interface ScrollSessionCallbacks {
    onFinish: (action: 'copy' | 'pin', bytes: GLib.Bytes, width: number, height: number) => void;
    onCancel: () => void;
    onError: () => void;
}

const SAMPLE_INTERVAL_MS = 350;

export class ScrollSession {
    readonly stitcher = new ScrollStitcher();
    private border: St.Widget;
    private hud: St.BoxLayout;
    private status: St.Label;
    private copyBtn: St.Button;
    private pinBtn: St.Button;
    private timerId = 0;
    private cancel = new Gio.Cancellable();
    private sampling = false;
    private finishing = false;
    private limitReached = false;
    private disposed = false;

    constructor(
        private readonly rect: Rect,
        private readonly tr: Translator,
        private readonly callbacks: ScrollSessionCallbacks,
    ) {
        // Place the 2px guide strictly outside rect so sampled frames never contain chrome pixels.
        this.border = new St.Widget({
            name: 'snapin-scroll-frame',
            style_class: 'snapin-scroll-frame',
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
            name: 'snapin-scroll-hud',
            style_class: 'snapin-toolbar snapin-scroll-hud ' + surfaceTheme(),
            reactive: true,
        });
        this.status = new St.Label({
            style_class: 'snapin-scroll-status',
            text: tr('Scroll down slowly, then finish'),
        });
        this.pinBtn = iconButton('pin', tr('Pin to Screen'), tr('Pin'));
        this.pinBtn.connect('clicked', () => void this.finish('pin'));
        this.copyBtn = iconButton('copy', tr('Copy'), tr('Copy'));
        this.copyBtn.add_style_class_name('snapin-primary-btn');
        this.copyBtn.connect('clicked', () => void this.finish('copy'));
        const cancelBtn = iconButton('close', tr('Cancel'), tr('Cancel'));
        cancelBtn.connect('clicked', () => this.abort());

        this.hud.add_child(this.status);
        this.hud.add_child(new St.Widget({style_class: 'snapin-toolbar-sep'}));
        this.hud.add_child(this.pinBtn);
        this.hud.add_child(this.copyBtn);
        this.hud.add_child(cancelBtn);
        addPinChrome(this.hud);
        raisePinChrome(this.hud);
        this.positionHud();

        void this.sampleOnce();
    }

    private positionHud() {
        const [, width] = this.hud.get_preferred_width(-1);
        const [, height] = this.hud.get_preferred_height(width);
        const pos = placeToolbar(this.rect, {width: Math.ceil(width), height: Math.ceil(height)}, monitorsInfo(), 14);
        this.hud.set_position(pos.x, pos.y);
    }

    private setStatus(text: string) {
        this.status.text = text;
        this.positionHud();
    }

    private summaryText(frameCount: number, totalHeight: number): string {
        return this.tr('Scroll Capture · %1 frames · %2 px')
            .replace('%1', String(frameCount))
            .replace('%2', String(totalHeight));
    }

    private scheduleNext() {
        if (this.disposed || this.finishing || this.limitReached || this.timerId) return;
        this.timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SAMPLE_INTERVAL_MS, () => {
            this.timerId = 0;
            void this.sampleOnce();
            return GLib.SOURCE_REMOVE;
        });
    }

    async sampleOnce(): Promise<void> {
        if (this.disposed || this.finishing || this.sampling || this.limitReached) return;
        this.sampling = true;
        try {
            const frame = await captureRegionRgba(this.rect, this.cancel);
            if (this.disposed || this.finishing || !frame) return;
            const step = this.stitcher.addFrame(frame);
            if (step.status === 'init' || step.status === 'appended') {
                this.setStatus(this.summaryText(step.frameCount, step.totalHeight));
            } else if (step.status === 'no_match') {
                this.setStatus(this.tr('Could not match scroll. Scroll more slowly.'));
            } else if (step.status === 'ambiguous') {
                this.setStatus(this.tr('Repeated rows detected. Scroll past them and try again.'));
            } else if (step.status === 'limit_reached') {
                this.limitReached = true;
                this.setStatus(this.tr('Height limit reached. Copy or pin the result.'));
            }
        } catch {
            if (!this.disposed && !this.finishing) {
                this.setStatus(this.tr('Could not match scroll. Scroll more slowly.'));
            }
        } finally {
            this.sampling = false;
            this.scheduleNext();
        }
    }

    async finish(action: 'copy' | 'pin'): Promise<void> {
        if (this.disposed || this.finishing) return;
        this.finishing = true;
        if (this.timerId) {
            GLib.Source.remove(this.timerId);
            this.timerId = 0;
        }
        this.copyBtn.reactive = false;
        this.pinBtn.reactive = false;
        try {
            if (this.stitcher.frameCount === 0) {
                const first = await captureRegionRgba(this.rect, this.cancel);
                if (first) this.stitcher.addFrame(first);
            }
            const stitched = this.stitcher.finalize();
            if (this.disposed || !stitched) {
                this.dispose();
                this.callbacks.onError();
                return;
            }
            const png = await encodeRgbaPng(stitched, this.cancel);
            if (this.disposed) return;
            const {width, height} = stitched;
            this.dispose();
            this.callbacks.onFinish(action, png, width, height);
        } catch {
            if (!this.disposed) {
                this.dispose();
                this.callbacks.onError();
            }
        }
    }

    abort(): void {
        if (this.disposed) return;
        this.dispose();
        this.callbacks.onCancel();
    }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        if (this.timerId) {
            GLib.Source.remove(this.timerId);
            this.timerId = 0;
        }
        this.cancel.cancel();
        this.stitcher.reset();
        removePinChrome(this.hud);
        this.hud.destroy();
        this.border.destroy();
    }
}
