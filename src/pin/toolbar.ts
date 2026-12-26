import type Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';
import {clamp, selectionMonitor} from '../capture/geometry.js';
import type {Translator} from '../i18n/index.js';
import {iconButton, surfaceTheme} from '../platform/controls.js';
import {addPinChrome, monitorsInfo, raisePinChrome, removePinChrome} from '../platform/gnome50.js';
import {pinBox, type PinGeometry} from './model.js';

interface Target {
    actor: St.Widget;
    geom: PinGeometry;
}

// Only one hover strip exists. It never takes focus or participates in a pin's size.
export class PinToolbar<T extends Target> {
    private target?: T;
    private timer = 0;
    private strip?: St.BoxLayout;
    private percent?: St.Button;

    constructor(
        private readonly translate: () => Translator,
        private readonly allowed: (pin: T) => boolean,
        private readonly zoom: (pin: T, step: number) => void,
        private readonly rotate: (pin: T) => void,
        private readonly clickThrough: (pin: T) => void,
        private readonly edit: (pin: T) => void,
        private readonly extract: (pin: T) => void,
        private readonly save: (pin: T) => void,
        private readonly copy: (pin: T) => void,
        private readonly close: (pin: T) => void,
    ) {}

    watch(pin: T) {
        pin.actor.connect('notify::hover', () => {
            if (pin.actor.hover && this.allowed(pin)) this.schedule(pin);
            else if (this.target === pin) this.leave(pin);
        });
    }
    private later(ms: number, fn: () => void) {
        this.cancelTimer();
        this.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this.timer = 0;
            fn();
            return GLib.SOURCE_REMOVE;
        });
    }
    private cancelTimer() {
        if (this.timer) GLib.Source.remove(this.timer);
        this.timer = 0;
    }
    schedule(pin: T) {
        if (!this.allowed(pin)) return;
        if (this.target !== pin) this.hide();
        this.target = pin;
        this.later(220, () => {
            if (!this.allowed(pin) || !pin.actor.hover) {
                this.hide();
                return;
            }
            if (!this.strip?.visible) this.show(pin);
        });
    }
    private leave(pin: T) {
        this.later(250, () => {
            if (!pin.actor.hover && !this.strip?.hover) this.hide();
        });
    }
    private show(pin: T) {
        const tr = this.translate();
        if (!this.strip) {
            const strip = this.strip = new St.BoxLayout({
                name: 'snapin-pin-actions',
                track_hover: true,
                reactive: true,
                visible: false,
            });
            strip.connect('notify::hover', () => {
                if (!this.target) return;
                if (strip.hover) this.cancelTimer();
                else this.leave(this.target);
            });
            addPinChrome(strip);
        }
        const bar = this.strip;
        bar.style_class = 'snapin-toolbar snapin-pin-actions ' + surfaceTheme();
        const add = (button: St.Button, fn: () => void) => {
            button.connect('clicked', () => {
                if (this.allowed(pin)) fn();
            });
            bar.add_child(button);
        };
        add(iconButton('minus', tr('Zoom out')), () => this.zoom(pin, -1));
        this.percent = new St.Button({
            style_class: 'snapin-tool-btn snapin-zoom',
            accessible_name: tr('Reset Zoom'),
            can_focus: false,
            reactive: true,
            label: '100%',
        });
        add(this.percent, () => this.zoom(pin, 0));
        add(iconButton('plus', tr('Zoom in')), () => this.zoom(pin, 1));
        bar.add_child(new St.Widget({style_class: 'snapin-toolbar-sep'}));
        add(iconButton('passthrough', tr('Click Through') + '  P'), () => this.clickThrough(pin));
        add(iconButton('rotate', tr('Rotate 90°') + '  R'), () => this.rotate(pin));
        add(iconButton('pen', tr('Edit Pin') + '  E'), () => this.edit(pin));
        add(iconButton('ocr', tr('Extract Text') + '  O'), () => this.extract(pin));
        add(iconButton('save', tr('Save As') + '  Ctrl+S'), () => this.save(pin));
        add(iconButton('copy', tr('Copy')), () => this.copy(pin));
        add(iconButton('close', tr('Close')), () => this.close(pin));
        bar.show();
        raisePinChrome(bar);
        this.update(pin);
    }
    update(pin: T) {
        if (pin !== this.target || !this.strip || !this.percent) return;
        const r = pinBox(pin.geom);
        const monitor = selectionMonitor(r, monitorsInfo());
        this.percent.label = Math.round(pin.geom.zoom * 100) + '%';
        const [, w] = this.strip.get_preferred_width(-1);
        const [, h] = this.strip.get_preferred_height(w);
        const x = clamp(r.x + r.width - w, monitor.x + 8, monitor.x + monitor.width - w - 8);
        const above = r.y - h - 7,
            below = r.y + r.height + 9;
        const y =
            above >= monitor.y + 8 ? above : below + h <= monitor.y + monitor.height - 8 ? below : monitor.y + 10;
        this.strip.set_position(
            Math.round(x),
            Math.round(clamp(y, monitor.y + 8, monitor.y + monitor.height - h - 8)),
        );
    }
    contains(actor: Clutter.Actor) {
        return !!this.strip && (this.strip === actor || this.strip.contains(actor));
    }
    hide(pin?: T) {
        if (pin && this.target !== pin) return;
        this.cancelTimer();
        this.target = undefined;
        // A newly mapped actor can still be queued for allocation when F1 arrives.
        // Keep the hidden container on stage, but release all per-pin callbacks.
        if (this.strip?.visible) {
            this.strip.hide();
            this.strip.destroy_all_children();
            this.percent = undefined;
        }
    }
    dispose() {
        this.hide();
        if (this.strip) {
            removePinChrome(this.strip);
            this.strip.destroy();
            this.strip = undefined;
        }
    }
}
