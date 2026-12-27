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
import {HorizontalScrollStitcher, ScrollStitcher, nextSampleIntervalMs, type ScrollAxis} from './model.js';

export type ScrollFinishAction = 'copy' | 'pin' | 'edit' | 'save';

export interface ScrollSessionCallbacks {
    onFinish: (action: ScrollFinishAction, bytes: GLib.Bytes, width: number, height: number) => void;
    onCancel: () => void;
    onError: () => void;
}

export class ScrollSession {
    readonly stitcher = new ScrollStitcher();
    private readonly hStitcher = new HorizontalScrollStitcher();
    private axis: ScrollAxis = 'vertical';
    private border: St.Widget;
    private hud: St.BoxLayout;
    private status: St.Label;
    private axisBtn: St.Button;
    private addBtn: St.Button;
    private undoBtn: St.Button;
    private editBtn: St.Button;
    private saveBtn: St.Button;
    private copyBtn: St.Button;
    private pinBtn: St.Button;
    private timerId = 0;
    private cancel = new Gio.Cancellable();
    private sampling = false;
    private finishing = false;
    private limitReached = false;
    private disposed = false;
    private cleanupIdleId = 0;
    private unchangedStreak = 0;
    private nextDelayMs = 260;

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
        this.axisBtn = new St.Button({
            name: 'snapin-scroll-axis',
            label: '↕',
            style_class: 'snapin-tool-btn snapin-size',
            accessible_name: tr('Toggle vertical or horizontal scroll'),
            reactive: true,
            track_hover: true,
            can_focus: false,
        });
        this.axisBtn.connect('clicked', () => this.toggleAxis());
        this.addBtn = iconButton('plus', tr('Add Frame'));
        this.addBtn.name = 'snapin-scroll-add';
        this.addBtn.connect('clicked', () => void this.sampleOnce(true));
        this.undoBtn = iconButton('undo', tr('Undo Frame'));
        this.undoBtn.name = 'snapin-scroll-undo';
        this.undoBtn.connect('clicked', () => this.undoLast());
        this.editBtn = iconButton('pen', tr('Annotate Image'));
        this.editBtn.name = 'snapin-scroll-edit';
        this.editBtn.connect('clicked', () => void this.finish('edit'));
        this.saveBtn = iconButton('save', tr('Save As'));
        this.saveBtn.name = 'snapin-scroll-save';
        this.saveBtn.connect('clicked', () => void this.finish('save'));
        this.pinBtn = iconButton('pin', tr('Pin to Screen'), tr('Pin'));
        this.pinBtn.connect('clicked', () => void this.finish('pin'));
        this.copyBtn = iconButton('copy', tr('Copy'), tr('Copy'));
        this.copyBtn.add_style_class_name('snapin-primary-btn');
        this.copyBtn.connect('clicked', () => void this.finish('copy'));
        const cancelBtn = iconButton('close', tr('Cancel'), tr('Cancel'));
        cancelBtn.connect('clicked', () => this.abort());

        this.hud.add_child(this.status);
        this.hud.add_child(new St.Widget({style_class: 'snapin-toolbar-sep'}));
        this.hud.add_child(this.axisBtn);
        this.hud.add_child(this.addBtn);
        this.hud.add_child(this.undoBtn);
        this.hud.add_child(new St.Widget({style_class: 'snapin-toolbar-sep'}));
        this.hud.add_child(this.editBtn);
        this.hud.add_child(this.saveBtn);
        this.hud.add_child(this.pinBtn);
        this.hud.add_child(this.copyBtn);
        this.hud.add_child(cancelBtn);
        addPinChrome(this.hud);
        raisePinChrome(this.hud);
        this.syncButtons();
        this.positionHud();

        void this.sampleOnce();
    }

    private activeFrameCount(): number {
        return this.axis === 'horizontal' ? this.hStitcher.frameCount : this.stitcher.frameCount;
    }

    toggleAxis(): void {
        if (this.disposed || this.finishing || this.activeFrameCount() > 1) return;
        this.axis = this.axis === 'vertical' ? 'horizontal' : 'vertical';
        this.axisBtn.label = this.axis === 'horizontal' ? '↔' : '↕';
        this.stitcher.reset();
        this.hStitcher.reset();
        this.limitReached = false;
        this.unchangedStreak = 0;
        this.setStatus(
            this.axis === 'horizontal'
                ? this.tr('Scroll right slowly, then finish')
                : this.tr('Scroll down slowly, then finish'),
            false,
        );
        void this.sampleOnce(true);
    }

    private syncButtons() {
        const canUndo =
            !this.finishing && (this.axis === 'horizontal' ? this.hStitcher.canUndo : this.stitcher.canUndo);
        this.undoBtn.reactive = canUndo;
        this.undoBtn.opacity = canUndo ? 255 : 110;
        const canAdd = !this.finishing && !this.limitReached;
        this.addBtn.reactive = canAdd;
        this.addBtn.opacity = canAdd ? 255 : 110;
        const canAxis = !this.finishing && this.activeFrameCount() <= 1;
        this.axisBtn.reactive = canAxis;
        this.axisBtn.opacity = canAxis ? 255 : 110;
    }

    private positionHud() {
        if (this.disposed || !this.hud.get_stage()) return;
        const [, width] = this.hud.get_preferred_width(-1);
        const [, height] = this.hud.get_preferred_height(width);
        const pos = placeToolbar(this.rect, {width: Math.ceil(width), height: Math.ceil(height)}, monitorsInfo(), 14);
        this.hud.set_position(pos.x, pos.y);
    }

    private setStatus(text: string, warn = false) {
        this.status.text = text;
        if (warn) this.status.add_style_class_name('snapin-scroll-warn');
        else this.status.remove_style_class_name('snapin-scroll-warn');
        this.syncButtons();
        this.positionHud();
    }

    private summaryText(frameCount: number, totalHeight: number): string {
        return this.tr('Scroll Capture · %1 frames · %2 px')
            .replace('%1', String(frameCount))
            .replace('%2', String(totalHeight));
    }

    private scheduleNext() {
        if (this.disposed || this.finishing || this.limitReached || this.timerId || this.nextDelayMs <= 0) return;
        this.timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this.nextDelayMs, () => {
            this.timerId = 0;
            void this.sampleOnce();
            return GLib.SOURCE_REMOVE;
        });
    }

    undoLast(): boolean {
        if (this.disposed || this.finishing) return false;
        const res =
            this.axis === 'horizontal'
                ? (() => {
                      const h = this.hStitcher.undoLast();
                      return {undone: h.undone, frameCount: h.frameCount, totalHeight: h.totalWidth};
                  })()
                : this.stitcher.undoLast();
        if (!res.undone) return false;
        this.limitReached = false;
        this.unchangedStreak = 0;
        this.nextDelayMs = 350;
        this.setStatus(
            this.tr('Undid last frame · %1 frames · %2 px')
                .replace('%1', String(res.frameCount))
                .replace('%2', String(res.totalHeight)),
            false,
        );
        this.scheduleNext();
        return true;
    }

    async sampleOnce(manual = false): Promise<void> {
        if (this.disposed || this.finishing || this.sampling || this.limitReached) return;
        if (manual && this.timerId) {
            GLib.Source.remove(this.timerId);
            this.timerId = 0;
        }
        this.sampling = true;
        try {
            const frame = await captureRegionRgba(this.rect, this.cancel);
            if (this.disposed || this.finishing || !frame) return;
            const step =
                this.axis === 'horizontal' ? this.hStitcher.addFrame(frame) : this.stitcher.addFrame(frame);
            if (step.status === 'unchanged') this.unchangedStreak++;
            else this.unchangedStreak = 0;
            this.nextDelayMs = nextSampleIntervalMs(step.status, this.unchangedStreak);

            if (step.status === 'init' || step.status === 'appended') {
                this.setStatus(this.summaryText(step.frameCount, step.totalHeight), false);
            } else if (step.status === 'unchanged' && manual) {
                this.setStatus(this.summaryText(step.frameCount, step.totalHeight), false);
            } else if (step.status === 'no_match') {
                this.setStatus(this.tr('Could not match scroll. Scroll more slowly.'), true);
            } else if (step.status === 'ambiguous') {
                this.setStatus(this.tr('Repeated rows detected. Scroll past them and try again.'), true);
            } else if (step.status === 'limit_reached') {
                this.limitReached = true;
                this.setStatus(this.tr('Height limit reached. Copy or pin the result.'), true);
            }
        } catch {
            if (!this.disposed && !this.finishing) {
                this.setStatus(this.tr('Could not match scroll. Scroll more slowly.'), true);
            }
        } finally {
            this.sampling = false;
            this.scheduleNext();
        }
    }

    async finish(action: ScrollFinishAction): Promise<void> {
        if (this.disposed || this.finishing) return;
        this.finishing = true;
        if (this.timerId) {
            GLib.Source.remove(this.timerId);
            this.timerId = 0;
        }
        for (const btn of [this.addBtn, this.undoBtn, this.editBtn, this.saveBtn, this.copyBtn, this.pinBtn]) {
            btn.reactive = false;
        }
        try {
            if (this.activeFrameCount() === 0) {
                const first = await captureRegionRgba(this.rect, this.cancel);
                if (first) {
                    if (this.axis === 'horizontal') this.hStitcher.addFrame(first);
                    else this.stitcher.addFrame(first);
                }
            }
            const stitched =
                this.axis === 'horizontal' ? this.hStitcher.finalize() : this.stitcher.finalize();
            if (this.disposed || !stitched) {
                this.dispose();
                this.callbacks.onError();
                return;
            }
            const png = await encodeRgbaPng(stitched, this.cancel);
            if (this.disposed) return;
            const {width, height} = stitched;
            this.dispose(false);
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
        this.dispose(false);
        this.callbacks.onCancel();
    }

    dispose(immediate = true): void {
        if (this.disposed) {
            if (immediate && this.cleanupIdleId) {
                GLib.Source.remove(this.cleanupIdleId);
                this.cleanupIdleId = 0;
                removePinChrome(this.hud);
                this.hud.destroy();
                this.border.destroy();
            }
            return;
        }
        this.disposed = true;
        if (this.timerId) {
            GLib.Source.remove(this.timerId);
            this.timerId = 0;
        }
        this.cancel.cancel();
        this.stitcher.reset();
        this.hStitcher.reset();
        this.hud.hide();
        this.hud.reactive = false;
        this.border.hide();
        if (immediate) {
            removePinChrome(this.hud);
            this.hud.destroy();
            this.border.destroy();
            return;
        }
        // Defer detaching a newly mapped HUD until after the current Clutter layout pass
        // so opening an immediate follow-up overlay (e.g. Annotate Image) never allocates a detached widget.
        const hud = this.hud;
        const border = this.border;
        this.cleanupIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this.cleanupIdleId = 0;
            removePinChrome(hud);
            hud.destroy();
            border.destroy();
            return GLib.SOURCE_REMOVE;
        });
    }
}
