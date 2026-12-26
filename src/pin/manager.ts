import {PinToolbar} from './toolbar.js';
import {surfaceTheme} from '../platform/controls.js';
import Clutter from 'gi://Clutter';
import type Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import System from 'system';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import type {Translator} from '../i18n/index.js';
import {
    addPinChrome,
    blurPinActor,
    copy,
    decodeImage,
    eventActor,
    focusPinActor,
    isSessionLocked,
    monitorsInfo,
    raisePinChrome,
    readClipboardImage,
    removePinChrome,
    setCursor,
    setPinClickThrough,
    stageBounds,
    transformPinImage,
    type PinTransformOp,
} from '../platform/gnome50.js';
import {
    type ClickSample,
    type PinGeometry,
    type SnapGuide,
    PIN_LIMITS,
    adjustPinOpacity,
    arrangePinsGrid,
    checkPinBudget,
    dragPin,
    effectiveVisibility,
    findMonitor,
    fitPinZoom,
    hideAllForLock,
    isDoubleClick,
    pinBox,
    placePin,
    resetPinZoom,
    rotatePinGeometry,
    setPinZoomLevel,
    snapPinPosition,
    toggleCompareOpacity,
    toggleDesiredVisibility,
    zoomPinAt,
} from './model.js';
import {clamp} from '../capture/geometry.js';

export interface PinSnapshot {
    mime: 'image/png' | 'image/jpeg';
    bytes: GLib.Bytes;
    size: number;
    geom: PinGeometry;
    imageWidth: number;
    imageHeight: number;
    clickThrough?: boolean;
}

export interface PinEdit {
    bytes: GLib.Bytes;
    mime: 'image/png' | 'image/jpeg';
    content: Clutter.Content;
    width: number;
    height: number;
    box: ReturnType<typeof pinBox>;
    apply?: (png: GLib.Bytes) => boolean;
}

interface PinItem {
    id: number;
    mime: 'image/png' | 'image/jpeg';
    bytes: GLib.Bytes;
    size: number;
    imageWidth: number;
    imageHeight: number;
    geom: PinGeometry;
    desiredVisible: boolean;
    clickThrough: boolean;
    locked: boolean;
    grayscale: boolean;
    savedOpacity?: number;
    lastClick?: ClickSample;
    actor: St.Widget;
    image: St.Widget;
}

interface DragState {
    pin: PinItem;
    origin: {x: number; y: number};
    grabStart: {x: number; y: number};
    grab: Clutter.Grab;
}

export class PinManager {
    private readonly toolbar: PinToolbar<PinItem>;
    private nextId = 1;
    private pins: PinItem[] = [];
    private focused?: PinItem;
    private drag?: DragState;
    private snapGuides: St.Widget[] = [];
    private contextMenu?: St.BoxLayout;
    private menuOutsideClickId = 0;
    private inOverview = false;
    private capturing = false;
    private locked = false;
    private pendingRead = false;
    private readGeneration = 0;
    private disposed = false;
    private stageOutsideClickId = 0;
    private gcIdleId = 0;
    private closedPixelsSinceGc = 0;
    private cleanup: (() => void)[] = [];

    constructor(
        private readonly translate: () => Translator,
        private readonly extract: (bytes: GLib.Bytes, box: ReturnType<typeof pinBox>) => void,
        private readonly scanQr: (bytes: GLib.Bytes, box: ReturnType<typeof pinBox>) => void,
        private readonly edit: (source: PinEdit) => void,
        private readonly save: (bytes: GLib.Bytes, mime: 'image/png' | 'image/jpeg', width: number, height: number) => void,
        private readonly settings?: Gio.Settings,
        private readonly onClickThroughChange?: (count: number) => void,
        restored: PinSnapshot[] = [],
    ) {
        this.toolbar = new PinToolbar<PinItem>(
            this.translate,
            p => !this.disposed && !this.capturing && !this.locked && !this.inOverview &&
                !this.drag && !this.contextMenu && p.desiredVisible && !p.clickThrough && this.pins.includes(p),
            (pin, step) => {
                const r = pinBox(pin.geom);
                pin.geom = step === 0 ? resetPinZoom(pin.geom, stageBounds()) :
                    zoomPinAt(pin.geom, step, {x: r.x + r.width / 2, y: r.y + r.height / 2});
                this.applyGeometry(pin);
            },
            p => this.transformPin(p, 'rotate90'),
            p => this.editPin(p),
            p => this.extractPin(p),
            p => this.savePin(p),
            p => copy(p.bytes, p.mime),
            p => this.closePin(p, true),
        );
        const screens = Main.layoutManager.connect('monitors-changed', () => this.toolbar.hide());
        this.cleanup.push(() => Main.layoutManager.disconnect(screens));
        this.inOverview = Boolean(Main.overview.visible);
        this.locked = isSessionLocked();

        const ovShowing = Main.overview.connect('showing', () => this.setOverview(true));
        const ovHidden = Main.overview.connect('hidden', () => this.setOverview(false));
        const modeUpdated = Main.sessionMode.connect('updated', () => this.syncLockState());
        const focusWin = global.display.connect('notify::focus-window', () => {
            if (global.display.get_focus_window()) this.unfocus(false);
        });
        const keyFocus = global.stage.connect('notify::key-focus', () => {
            if (this.focused && global.stage.get_key_focus() !== this.focused.actor)
                this.clearFocusVisuals();
        });

        this.cleanup.push(
            () => Main.overview.disconnect(ovShowing),
            () => Main.overview.disconnect(ovHidden),
            () => Main.sessionMode.disconnect(modeUpdated),
            () => global.display.disconnect(focusWin),
            () => global.stage.disconnect(keyFocus),
        );

        if (Main.screenShield) {
            const activeId = Main.screenShield.connect('active-changed', () => this.syncLockState());
            const lockedId = Main.screenShield.connect('locked-changed', () => this.syncLockState());
            this.cleanup.push(
                () => Main.screenShield.disconnect(activeId),
                () => Main.screenShield.disconnect(lockedId),
            );
        }

        if (this.settings) {
            const borderId = this.settings.connect('changed::pin-show-border', () => this.syncBorderStyle());
            this.cleanup.push(() => this.settings!.disconnect(borderId));
        }

        for (const snap of restored) this.restoreSnapshot(snap);
        this.notifyClickThroughCount();
    }

    get count(): number {
        return this.pins.length;
    }

    get anyShown(): boolean {
        return this.pins.some(pin => pin.desiredVisible);
    }

    get totalPixels(): number {
        return this.pins.reduce((sum, p) => sum + p.imageWidth * p.imageHeight, 0);
    }

    get clickThroughCount(): number {
        return this.pins.filter(p => p.clickThrough).length;
    }

    private defaultOpacity(): number {
        const val = this.settings?.get_double('default-pin-opacity') ?? 1;
        return clamp(Number.isFinite(val) ? val : 1, PIN_LIMITS.minOpacity, PIN_LIMITS.maxOpacity);
    }

    private showBorder(): boolean {
        return this.settings?.get_boolean('pin-show-border') ?? true;
    }

    private syncBorderStyle(): void {
        const bordered = this.showBorder();
        for (const pin of this.pins) {
            if (bordered) pin.actor.remove_style_class_name('snapin-pin-borderless');
            else pin.actor.add_style_class_name('snapin-pin-borderless');
        }
    }

    async pinFromClipboard(): Promise<void> {
        if (this.disposed || this.pendingRead || this.capturing || this.locked || this.inOverview) return;
        this.pendingRead = true;
        const generation = ++this.readGeneration;
        const tr = this.translate();
        try {
            const read = await readClipboardImage();
            if (generation !== this.readGeneration || this.disposed || this.capturing || this.locked || this.inOverview) return;
            if (read.status !== 'ok') {
                if (read.status === 'empty') Main.notify('Snapin', tr('No image on the clipboard'));
                else Main.notifyError('Snapin', tr('Image is too large to pin.'));
                return;
            }

            const existingPixels = this.totalPixels;
            const existingCount = this.pins.length;
            const decoded = decodeImage(read.bytes, read.mime, (w, h) =>
                checkPinBudget(existingPixels, existingCount, w, h, read.size),
            );
            if (this.disposed) return;

            if (decoded.status !== 'ok') {
                if (decoded.status === 'budget_exhausted')
                    Main.notifyError('Snapin', tr('Pin memory limit reached. Close an existing pin and try again.'));
                else if (decoded.status === 'too_large')
                    Main.notifyError('Snapin', tr('Image is too large to pin.'));
                else Main.notifyError('Snapin', tr('Failed to decode clipboard image.'));
                return;
            }

            const monitors = monitorsInfo();
            if (monitors.length === 0) return;
            const [px, py] = global.get_pointer();
            const monitor = findMonitor(monitors, {x: px, y: py});
            const existingPositions = this.pins
                .filter(p => p.desiredVisible)
                .map(p => ({x: p.geom.x, y: p.geom.y}));
            const geom = placePin(decoded.width, decoded.height, {x: px, y: py}, monitor, existingPositions);
            geom.opacity = this.defaultOpacity();

            this.mountPin({
                mime: read.mime,
                bytes: read.bytes,
                size: read.size,
                imageWidth: decoded.width,
                imageHeight: decoded.height,
                content: decoded.content,
                geom,
                desiredVisible: true,
                clickThrough: false,
                tr,
            });
        } catch {
            if (generation !== this.readGeneration || this.disposed) return;
            Main.notifyError('Snapin', tr('Failed to decode clipboard image.'));
        } finally {
            if (generation === this.readGeneration) this.pendingRead = false;
        }
    }

    pinFromBytes(bytes: GLib.Bytes, mime: 'image/png' | 'image/jpeg' = 'image/png'): boolean {
        if (this.disposed || this.locked || this.inOverview) return false;
        const tr = this.translate();
        const size = bytes.get_size();
        const raw = bytes.get_data();
        if (!raw || size <= 0) return false;
        const owned = GLib.Bytes.new(raw.slice());
        const existingPixels = this.totalPixels;
        const existingCount = this.pins.length;
        const decoded = decodeImage(owned, mime, (w, h) =>
            checkPinBudget(existingPixels, existingCount, w, h, size),
        );
        if (decoded.status !== 'ok') {
            if (decoded.status === 'budget_exhausted')
                Main.notifyError('Snapin', tr('Pin memory limit reached. Close an existing pin and try again.'));
            else if (decoded.status === 'too_large')
                Main.notifyError('Snapin', tr('Image is too large to pin.'));
            else Main.notifyError('Snapin', tr('Failed to decode clipboard image.'));
            return false;
        }
        const monitors = monitorsInfo();
        if (monitors.length === 0) return false;
        const [px, py] = global.get_pointer();
        const monitor = findMonitor(monitors, {x: px, y: py});
        const existingPositions = this.pins
            .filter(p => p.desiredVisible)
            .map(p => ({x: p.geom.x, y: p.geom.y}));
        const geom = placePin(decoded.width, decoded.height, {x: px, y: py}, monitor, existingPositions);
        geom.opacity = this.defaultOpacity();
        this.mountPin({
            mime,
            bytes: owned,
            size,
            imageWidth: decoded.width,
            imageHeight: decoded.height,
            content: decoded.content,
            geom,
            desiredVisible: true,
            clickThrough: false,
            tr,
        });
        return true;
    }

    setClickThrough(pin: PinItem, enabled: boolean): void {
        if (pin.clickThrough === enabled) return;
        this.closeContextMenu();
        if (enabled) {
            if (this.drag?.pin === pin) this.endDrag();
            if (this.focused === pin) this.unfocus(true);
            pin.actor.add_style_class_name('snapin-pin-clickthrough');
        } else {
            pin.actor.remove_style_class_name('snapin-pin-clickthrough');
        }
        pin.clickThrough = enabled;
        setPinClickThrough(pin.actor, enabled);
        this.syncVisibility();
        this.notifyClickThroughCount();
    }

    restoreAllClickThrough(): number {
        let restored = 0;
        for (const pin of this.pins) {
            if (pin.clickThrough) {
                this.setClickThrough(pin, false);
                restored++;
            }
        }
        return restored;
    }

    toggleAll(): void {
        if (this.disposed || this.pins.length === 0 || this.locked || this.inOverview || this.capturing)
            return;
        this.closeContextMenu();
        const next = toggleDesiredVisibility(this.pins.map(p => p.desiredVisible));
        this.pins.forEach((p, i) => {
            p.desiredVisible = next[i];
        });
        if (!next.some(Boolean)) {
            this.endDrag();
            this.unfocus(true);
        }
        this.syncVisibility();
    }

    private invalidateRead(): void {
        this.readGeneration++;
        this.pendingRead = false;
    }

    hideForCapture(): boolean {
        this.invalidateRead();
        this.closeContextMenu();
        const hadVisible = this.pins.some(p => p.actor.visible);
        this.capturing = true;
        this.endDrag();
        this.unfocus(false);
        this.syncVisibility();
        return hadVisible;
    }

    restoreAfterCapture(): void {
        this.capturing = false;
        this.syncVisibility();
        // Restoring reactivity/opacity without hiding keeps allocation stable,
        // so request a relayout to refresh the stage input region and pointer hover.
        for (const pin of this.pins) {
            if (!pin.actor.visible || !pin.actor.reactive) continue;
            pin.actor.queue_relayout();
            pin.actor.sync_hover();
            if (pin.actor.hover) this.toolbar.schedule(pin);
        }
    }

    hideForLock(): void {
        this.invalidateRead();
        this.closeContextMenu();
        this.endDrag();
        this.unfocus(false);
        const hidden = hideAllForLock(this.pins.map(p => p.desiredVisible));
        this.pins.forEach((p, i) => {
            p.desiredVisible = hidden[i];
        });
        this.syncVisibility();
    }

    closeAllPins(): void {
        this.closeContextMenu();
        while (this.pins.length > 0) this.closePin(this.pins[this.pins.length - 1], false);
    }

    dispose(preserveForLock: boolean): PinSnapshot[] {
        this.disposed = true;
        this.toolbar.dispose();
        if (this.gcIdleId) {
            GLib.Source.remove(this.gcIdleId);
            this.gcIdleId = 0;
        }
        this.closeContextMenu();
        this.endDrag();
        this.unfocus(false);
        this.disconnectOutsideClick();

        const snapshots: PinSnapshot[] = preserveForLock
            ? this.pins.map(p => ({
                  mime: p.mime,
                  bytes: p.bytes,
                  size: p.size,
                  geom: {...p.geom},
                  imageWidth: p.imageWidth,
                  imageHeight: p.imageHeight,
                  clickThrough: p.clickThrough,
              }))
            : [];

        for (const pin of this.pins.splice(0)) {
            pin.actor.destroy();
        }
        for (const fn of this.cleanup.splice(0)) fn();
        this.notifyClickThroughCount();
        return snapshots;
    }

    private notifyClickThroughCount(): void {
        this.onClickThroughChange?.(this.clickThroughCount);
    }

    private restoreSnapshot(snap: PinSnapshot): void {
        const decoded = decodeImage(snap.bytes, snap.mime, (w, h) =>
            checkPinBudget(this.totalPixels, this.pins.length, w, h, snap.size),
        );
        if (decoded.status !== 'ok') return;
        const pin = this.mountPin({
            mime: snap.mime,
            bytes: snap.bytes,
            size: snap.size,
            imageWidth: decoded.width,
            imageHeight: decoded.height,
            content: decoded.content,
            geom: {...snap.geom},
            desiredVisible: false,
            clickThrough: false,
            tr: this.translate(),
        });
        if (snap.clickThrough) this.setClickThrough(pin, true);
    }

    private mountPin(spec: {
        mime: 'image/png' | 'image/jpeg';
        bytes: GLib.Bytes;
        size: number;
        imageWidth: number;
        imageHeight: number;
        content: St.ImageContent;
        geom: PinGeometry;
        desiredVisible: boolean;
        clickThrough: boolean;
        tr: Translator;
    }): PinItem {
        const image = new St.Widget({
            style_class: 'snapin-pin-image',
            content: spec.content,
            content_gravity: Clutter.ContentGravity.RESIZE_FILL,
        });
        const actor = new St.Widget({
            style_class: this.showBorder() ? 'snapin-pin' : 'snapin-pin snapin-pin-borderless',
            reactive: true,
            can_focus: true,
            track_hover: true,
            accessible_name: spec.tr('Pin to Screen'),
            layout_manager: new Clutter.BinLayout(),
        });
        actor.add_child(image);

        const pin: PinItem = {
            id: this.nextId++,
            mime: spec.mime,
            bytes: spec.bytes,
            size: spec.size,
            imageWidth: spec.imageWidth,
            imageHeight: spec.imageHeight,
            geom: spec.geom,
            desiredVisible: spec.desiredVisible,
            clickThrough: spec.clickThrough,
            locked: false,
            grayscale: false,
            actor,
            image,
        };

        this.applyGeometry(pin);
        actor.set_opacity(Math.round(pin.geom.opacity * 255));
        this.wireEvents(pin);
        this.toolbar.watch(pin);
        addPinChrome(actor);
        this.pins.push(pin);
        this.syncVisibility();
        return pin;
    }

    private applyGeometry(pin: PinItem): void {
        const box = pinBox(pin.geom);
        pin.image.set_size(box.width, box.height);
        pin.actor.set_position(box.x, box.y);
        this.toolbar.update(pin);
    }

    private preparePin(pin: PinItem): boolean {
        if (this.disposed || this.capturing || this.locked || this.inOverview ||
            this.drag || !pin.actor.visible || pin.clickThrough) return false;
        this.invalidateRead();
        this.closeContextMenu();
        this.toolbar.hide();
        pin.lastClick = undefined;
        raisePinChrome(pin.actor);
        return true;
    }

    private savePin(pin: PinItem): void {
        if (!this.preparePin(pin)) return;
        this.save(pin.bytes, pin.mime, pin.imageWidth, pin.imageHeight);
    }

    private transformPin(pin: PinItem, op: PinTransformOp): void {
        if (!this.preparePin(pin)) return;
        const result = transformPinImage(pin.bytes, pin.mime, op);
        if (!result) return;
        pin.image.content = result.content;
        pin.bytes = result.bytes;
        pin.mime = 'image/png';
        pin.size = result.bytes.get_size();
        pin.imageWidth = result.width;
        pin.imageHeight = result.height;
        if (op === 'rotate90') pin.geom = rotatePinGeometry(pin.geom);
        this.applyGeometry(pin);
    }

    private hidePin(pin: PinItem): void {
        this.closeContextMenu();
        this.toolbar.hide(pin);
        if (this.focused === pin) this.unfocus(false);
        pin.desiredVisible = false;
        this.syncVisibility();
        this.notifyClickThroughCount();
    }

    get visibleCount(): number {
        return this.pins.filter(p => p.desiredVisible && p.actor.visible && !p.clickThrough).length;
    }

    arrangeVisiblePins(): void {
        this.closeContextMenu();
        this.toolbar.hide();
        const visible = this.pins.filter(p => p.desiredVisible && p.actor.visible && !p.clickThrough);
        if (visible.length < 2) return;
        const [px, py] = global.get_pointer();
        const mon = findMonitor(monitorsInfo(), {x: px, y: py});
        const positions = arrangePinsGrid(visible.map(p => pinBox(p.geom)), mon);
        visible.forEach((p, i) => {
            p.geom.x = positions[i].x;
            p.geom.y = positions[i].y;
            this.applyGeometry(p);
        });
    }

    private clearSnapGuides(): void {
        for (const g of this.snapGuides.splice(0)) g.destroy();
    }

    private renderSnapGuides(guides: readonly SnapGuide[]): void {
        this.clearSnapGuides();
        for (const g of guides) {
            const line = new St.Widget({
                name: 'snapin-snap-guide',
                style_class: 'snapin-snap-guide',
                reactive: false,
                can_focus: false,
                x: g.axis === 'x' ? g.pos : g.start,
                y: g.axis === 'y' ? g.pos : g.start,
                width: g.axis === 'x' ? 1 : Math.max(1, g.end - g.start),
                height: g.axis === 'y' ? 1 : Math.max(1, g.end - g.start),
            });
            Main.uiGroup.add_child(line);
            raisePinChrome(line);
            this.snapGuides.push(line);
        }
    }

    private extractPin(pin: PinItem): void {
        if (this.preparePin(pin)) this.extract(pin.bytes, pinBox(pin.geom));
    }

    private scanPinQr(pin: PinItem): void {
        if (this.preparePin(pin)) this.scanQr(pin.bytes, pinBox(pin.geom));
    }

    private togglePinLock(pin: PinItem): void {
        pin.locked = !pin.locked;
        if (pin.locked) {
            if (this.drag?.pin === pin) this.endDrag();
            pin.actor.add_style_class_name('snapin-pin-locked');
        } else {
            pin.actor.remove_style_class_name('snapin-pin-locked');
        }
    }

    private togglePinGrayscale(pin: PinItem): void {
        pin.grayscale = !pin.grayscale;
        if (pin.grayscale) {
            pin.image.add_effect_with_name('snapin-gray', new Clutter.DesaturateEffect({factor: 1.0}));
        } else {
            pin.image.remove_effect_by_name('snapin-gray');
        }
    }

    private togglePinCompareOpacity(pin: PinItem): void {
        const next = toggleCompareOpacity(pin.geom.opacity, pin.savedOpacity);
        pin.geom.opacity = next.opacity;
        pin.savedOpacity = next.savedOpacity;
        pin.actor.set_opacity(Math.round(pin.geom.opacity * 255));
    }

    private fitPinToMonitor(pin: PinItem): void {
        const box = pinBox(pin.geom);
        const mon = findMonitor(monitorsInfo(), {x: box.x + box.width / 2, y: box.y + box.height / 2});
        pin.geom = fitPinZoom(pin.geom, mon);
        this.applyGeometry(pin);
    }

    private editPin(pin: PinItem): void {
        const content = pin.image.content;
        if (!content || !this.preparePin(pin)) return;
        const original = pin.bytes;
        this.edit({
            bytes: original,
            mime: pin.mime,
            content,
            width: pin.imageWidth,
            height: pin.imageHeight,
            box: pinBox(pin.geom),
            apply: png => {
                if (this.disposed || this.locked || !this.pins.includes(pin) || pin.bytes !== original)
                    return false;
                // Validate the replacement before changing the actor or its clipboard source.
                const size = png.get_size();
                const otherPixels = this.totalPixels - pin.imageWidth * pin.imageHeight;
                const decoded = decodeImage(png, 'image/png', (w, h) =>
                    checkPinBudget(otherPixels, this.pins.length - 1, w, h, size));
                if (decoded.status !== 'ok' || decoded.width !== pin.imageWidth ||
                    decoded.height !== pin.imageHeight) return false;
                pin.image.content = decoded.content;
                pin.bytes = png;
                pin.mime = 'image/png';
                pin.size = size;
                return true;
            },
        });
    }

    private openContextMenu(pin: PinItem, x: number, y: number): void {
        this.closeContextMenu();
        const tr = this.translate();
        const menu = new St.BoxLayout({
            style_class: 'snapin-context-menu ' + surfaceTheme(),
            vertical: true,
            reactive: true,
        });
        const items: [string, () => void][] = [
            [tr('Copy'), () => copy(pin.bytes, pin.mime)],
            [tr('Save As'), () => this.savePin(pin)],
            [tr('Edit Pin'), () => this.editPin(pin)],
            [tr('Extract Text'), () => this.extractPin(pin)],
            [tr('Scan QR / Barcode'), () => this.scanPinQr(pin)],
            [tr('Rotate 90°'), () => this.transformPin(pin, 'rotate90')],
            [tr('Flip Horizontal'), () => this.transformPin(pin, 'flipH')],
            [tr('Flip Vertical'), () => this.transformPin(pin, 'flipV')],
            [
                tr('Reset Zoom'),
                () => {
                    pin.geom = resetPinZoom(pin.geom, stageBounds());
                    this.applyGeometry(pin);
                },
            ],
            [tr('Fit to Screen'), () => this.fitPinToMonitor(pin)],
            [tr('Compare 50% Opacity'), () => this.togglePinCompareOpacity(pin)],
            [pin.grayscale ? tr('Color Preview') : tr('Grayscale Preview'), () => this.togglePinGrayscale(pin)],
            [pin.locked ? tr('Unlock Pin') : tr('Lock Pin'), () => this.togglePinLock(pin)],
            ...(this.visibleCount >= 2 ? [[tr('Arrange Side-by-Side'), () => this.arrangeVisiblePins()] as [string, () => void]] : []),
            [tr('Click Through'), () => this.setClickThrough(pin, true)],
            [tr('Hide This Pin'), () => this.hidePin(pin)],
            [tr('Hide All Pins'), () => this.toggleAll()],
            [tr('Close'), () => this.closePin(pin, true)],
            [tr('Close All Pins'), () => this.closeAllPins()],
        ];
        for (const [label, action] of items) {
            const btn = new St.Button({
                label,
                style_class: 'snapin-menu-item',
                x_expand: true,
                reactive: true,
                accessible_name: label,
            });
            btn.connect('clicked', () => {
                this.closeContextMenu();
                action();
            });
            menu.add_child(btn);
        }

        addPinChrome(menu);
        raisePinChrome(menu);
        const [, mw] = menu.get_preferred_width(-1);
        const [, mh] = menu.get_preferred_height(-1);
        const monitors = monitorsInfo();
        const mon = findMonitor(monitors, {x, y});
        const mx = clamp(Math.round(x), mon.x + 6, Math.max(mon.x + 6, mon.x + mon.width - Math.ceil(mw) - 6));
        const my = clamp(Math.round(y), mon.y + 6, Math.max(mon.y + 6, mon.y + mon.height - Math.ceil(mh) - 6));
        menu.set_position(mx, my);
        this.contextMenu = menu;

        this.menuOutsideClickId = global.stage.connect('captured-event', (_, event: Clutter.Event) => {
            if (!this.contextMenu) return Clutter.EVENT_PROPAGATE;
            if (event.type() === Clutter.EventType.KEY_PRESS && event.get_key_symbol() === Clutter.KEY_Escape) {
                this.closeContextMenu();
                return Clutter.EVENT_STOP;
            }
            if (event.type() === Clutter.EventType.BUTTON_PRESS) {
                const src = eventActor(event);
                if (!src || (src !== this.contextMenu && !this.contextMenu.contains(src))) {
                    this.closeContextMenu();
                }
            }
            return Clutter.EVENT_PROPAGATE;
        });
    }

    private closeContextMenu(): void {
        if (this.menuOutsideClickId) {
            global.stage.disconnect(this.menuOutsideClickId);
            this.menuOutsideClickId = 0;
        }
        if (this.contextMenu) {
            const menu = this.contextMenu;
            this.contextMenu = undefined;
            removePinChrome(menu);
            menu.destroy();
        }
    }

    private wireEvents(pin: PinItem): void {
        pin.actor.connect('button-press-event', (_, event: Clutter.Event) => {
            if (pin.clickThrough) return Clutter.EVENT_PROPAGATE;
            const button = event.get_button();
            this.toolbar.hide();
            if (button === 3) {
                raisePinChrome(pin.actor);
                this.focusPin(pin, event.get_time());
                const [x, y] = event.get_coords();
                this.openContextMenu(pin, x, y);
                return Clutter.EVENT_STOP;
            }
            if (button !== 1) return Clutter.EVENT_PROPAGATE;
            this.closeContextMenu();
            raisePinChrome(pin.actor);
            const [x, y] = event.get_coords();
            const nowClick: ClickSample = {timeUs: GLib.get_monotonic_time(), x, y};
            if (isDoubleClick(pin.lastClick, nowClick)) {
                pin.lastClick = undefined;
                this.closePin(pin, true);
                return Clutter.EVENT_STOP;
            }
            pin.lastClick = nowClick;
            this.focusPin(pin, event.get_time());
            if (pin.locked) return Clutter.EVENT_STOP;
            this.endDrag();
            this.drag = {
                pin,
                origin: {x: pin.geom.x, y: pin.geom.y},
                grabStart: {x, y},
                grab: global.stage.grab(pin.actor),
            };
            setCursor(pin.actor, 'move');
            return Clutter.EVENT_STOP;
        });

        pin.actor.connect('motion-event', (_, event: Clutter.Event) => {
            if (this.drag?.pin !== pin) return Clutter.EVENT_PROPAGATE;
            const [x, y] = event.get_coords();
            if (Math.hypot(x - this.drag.grabStart.x, y - this.drag.grabStart.y) > 8)
                pin.lastClick = undefined;
            const raw = dragPin(this.drag.origin, this.drag.grabStart, {x, y});
            const bypassSnap = Boolean(event.get_state() & Clutter.ModifierType.MOD1_MASK);
            const others = bypassSnap
                ? []
                : this.pins.filter(p => p !== pin && p.actor.visible && !p.clickThrough).map(p => pinBox(p.geom));
            const curBox = pinBox(pin.geom);
            const snapped = others.length
                ? snapPinPosition({x: raw.x, y: raw.y, width: curBox.width, height: curBox.height}, others)
                : {x: raw.x, y: raw.y, guides: []};
            pin.geom.x = snapped.x;
            pin.geom.y = snapped.y;
            pin.actor.set_position(snapped.x, snapped.y);
            this.renderSnapGuides(snapped.guides);
            return Clutter.EVENT_STOP;
        });

        pin.actor.connect('button-release-event', (_, event: Clutter.Event) => {
            if (this.drag?.pin !== pin || event.get_button() !== 1) return Clutter.EVENT_PROPAGATE;
            const [x, y] = event.get_coords();
            const raw = dragPin(this.drag.origin, this.drag.grabStart, {x, y});
            const bypassSnap = Boolean(event.get_state() & Clutter.ModifierType.MOD1_MASK);
            const others = bypassSnap
                ? []
                : this.pins.filter(p => p !== pin && p.actor.visible && !p.clickThrough).map(p => pinBox(p.geom));
            const curBox = pinBox(pin.geom);
            const snapped = others.length
                ? snapPinPosition({x: raw.x, y: raw.y, width: curBox.width, height: curBox.height}, others)
                : {x: raw.x, y: raw.y, guides: []};
            pin.geom.x = snapped.x;
            pin.geom.y = snapped.y;
            pin.actor.set_position(snapped.x, snapped.y);
            this.endDrag();
            this.toolbar.schedule(pin);
            return Clutter.EVENT_STOP;
        });

        pin.actor.connect('scroll-event', (_, event: Clutter.Event) => {
            if (pin.clickThrough || pin.locked) return Clutter.EVENT_PROPAGATE;
            const steps = scrollSteps(event);
            if (steps === 0) return Clutter.EVENT_PROPAGATE;
            const ctrl = (event.get_state() & Clutter.ModifierType.CONTROL_MASK) !== 0;
            if (ctrl) {
                pin.geom.opacity = adjustPinOpacity(pin.geom.opacity, steps);
                pin.actor.set_opacity(Math.round(pin.geom.opacity * 255));
            } else {
                const [px, py] = event.get_coords();
                pin.geom = zoomPinAt(pin.geom, steps, {x: px, y: py});
                this.applyGeometry(pin);
            }
            return Clutter.EVENT_STOP;
        });

        pin.actor.connect('key-press-event', (_, event: Clutter.Event) => {
            if (this.focused !== pin || !pin.actor.visible || pin.clickThrough) return Clutter.EVENT_PROPAGATE;
            const k = event.get_key_symbol();
            const state = event.get_state();
            const ctrl = (state & Clutter.ModifierType.CONTROL_MASK) !== 0;
            const alt = (state & Clutter.ModifierType.MOD1_MASK) !== 0;

            if (k === Clutter.KEY_Escape) {
                this.closePin(pin, true);
                return Clutter.EVENT_STOP;
            }
            if (!ctrl && !alt && !(state & (Clutter.ModifierType.SHIFT_MASK | Clutter.ModifierType.SUPER_MASK))
            ) {
                if (k === Clutter.KEY_o || k === Clutter.KEY_O) {
                    this.extractPin(pin);
                    return Clutter.EVENT_STOP;
                }
                if (k === Clutter.KEY_q || k === Clutter.KEY_Q) {
                    this.scanPinQr(pin);
                    return Clutter.EVENT_STOP;
                }
                if (k === Clutter.KEY_e || k === Clutter.KEY_E) {
                    this.editPin(pin);
                    return Clutter.EVENT_STOP;
                }
                if (k === Clutter.KEY_r || k === Clutter.KEY_R) {
                    this.transformPin(pin, 'rotate90');
                    return Clutter.EVENT_STOP;
                }
                if (k === Clutter.KEY_h || k === Clutter.KEY_H) {
                    this.transformPin(pin, 'flipH');
                    return Clutter.EVENT_STOP;
                }
                if (k === Clutter.KEY_v || k === Clutter.KEY_V) {
                    this.transformPin(pin, 'flipV');
                    return Clutter.EVENT_STOP;
                }
                if (k === Clutter.KEY_t || k === Clutter.KEY_T) {
                    this.togglePinCompareOpacity(pin);
                    return Clutter.EVENT_STOP;
                }
                if (k === Clutter.KEY_l || k === Clutter.KEY_L) {
                    this.togglePinLock(pin);
                    return Clutter.EVENT_STOP;
                }
                if (k === Clutter.KEY_g || k === Clutter.KEY_G) {
                    this.togglePinGrayscale(pin);
                    return Clutter.EVENT_STOP;
                }
            }
            if (!ctrl && !alt && (k === Clutter.KEY_0 || k === Clutter.KEY_KP_0)) {
                if (!pin.locked) this.fitPinToMonitor(pin);
                return Clutter.EVENT_STOP;
            }
            if (!ctrl && !alt && (k === Clutter.KEY_1 || k === Clutter.KEY_KP_1)) {
                if (!pin.locked) {
                    pin.geom = resetPinZoom(pin.geom, stageBounds());
                    this.applyGeometry(pin);
                }
                return Clutter.EVENT_STOP;
            }
            if (!ctrl && !alt && (k === Clutter.KEY_2 || k === Clutter.KEY_KP_2)) {
                if (!pin.locked) {
                    pin.geom = setPinZoomLevel(pin.geom, 2, stageBounds());
                    this.applyGeometry(pin);
                }
                return Clutter.EVENT_STOP;
            }
            if (!ctrl && !alt && (k === Clutter.KEY_plus || k === Clutter.KEY_equal || k === Clutter.KEY_KP_Add)) {
                if (!pin.locked) {
                    const box = pinBox(pin.geom);
                    pin.geom = zoomPinAt(pin.geom, 1, {x: box.x + box.width / 2, y: box.y + box.height / 2});
                    this.applyGeometry(pin);
                }
                return Clutter.EVENT_STOP;
            }
            if (!ctrl && !alt && (k === Clutter.KEY_minus || k === Clutter.KEY_KP_Subtract)) {
                if (!pin.locked) {
                    const box = pinBox(pin.geom);
                    pin.geom = zoomPinAt(pin.geom, -1, {x: box.x + box.width / 2, y: box.y + box.height / 2});
                    this.applyGeometry(pin);
                }
                return Clutter.EVENT_STOP;
            }
            if (ctrl && !alt && (k === Clutter.KEY_c || k === Clutter.KEY_C)) {
                copy(pin.bytes, pin.mime);
                return Clutter.EVENT_STOP;
            }
            if (ctrl && !alt && (k === Clutter.KEY_s || k === Clutter.KEY_S)) {
                this.savePin(pin);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
    }

    private focusPin(pin: PinItem, timestamp?: number): void {
        if (this.focused && this.focused !== pin)
            this.focused.actor.remove_style_class_name('snapin-pin-focused');
        this.focused = pin;
        pin.actor.add_style_class_name('snapin-pin-focused');
        focusPinActor(pin.actor, timestamp);
        this.connectOutsideClick();
    }

    private clearFocusVisuals(): void {
        if (this.focused) {
            this.focused.actor.remove_style_class_name('snapin-pin-focused');
            this.focused = undefined;
        }
        this.disconnectOutsideClick();
    }

    private unfocus(restoreWindow: boolean): void {
        const prev = this.focused;
        this.clearFocusVisuals();
        if (prev) blurPinActor(prev.actor, restoreWindow);
    }

    private connectOutsideClick(): void {
        if (this.stageOutsideClickId) return;
        this.stageOutsideClickId = global.stage.connect('captured-event', (_, event: Clutter.Event) => {
            if (!this.focused) return Clutter.EVENT_PROPAGATE;
            if (event.type() !== Clutter.EventType.BUTTON_PRESS) return Clutter.EVENT_PROPAGATE;
            const source = eventActor(event);
            const hitMenu = Boolean(
                this.contextMenu && source && (source === this.contextMenu || this.contextMenu.contains(source)),
            );
            if (hitMenu || (source && this.toolbar.contains(source))) return Clutter.EVENT_PROPAGATE;
            const hitAnyPin = Boolean(
                source &&
                    this.pins.some(
                        p =>
                            !p.clickThrough &&
                            p.actor.visible &&
                            (source === p.actor || p.actor.contains(source)),
                    ),
            );
            if (!hitAnyPin) this.unfocus(false);
            return Clutter.EVENT_PROPAGATE;
        });
    }

    private disconnectOutsideClick(): void {
        if (!this.stageOutsideClickId) return;
        global.stage.disconnect(this.stageOutsideClickId);
        this.stageOutsideClickId = 0;
    }

    private endDrag(): void {
        this.clearSnapGuides();
        if (!this.drag) return;
        const {pin, grab} = this.drag;
        this.drag = undefined;
        setCursor(pin.actor, 'default');
        grab.dismiss();
    }

    private closePin(pin: PinItem, restoreWindow: boolean): void {
        this.closeContextMenu();
        if (this.drag?.pin === pin) this.endDrag();
        const wasFocused = this.focused === pin;
        const wasClickThrough = pin.clickThrough;
        if (wasFocused) this.clearFocusVisuals();
        const idx = this.pins.indexOf(pin);
        this.toolbar.hide(pin);
        if (idx >= 0) this.pins.splice(idx, 1);
        if (wasFocused) blurPinActor(pin.actor, restoreWindow);
        pin.actor.hide();
        pin.actor.destroy();
        if (wasClickThrough) this.notifyClickThroughCount();
        this.scheduleGcIfNeeded(pin.imageWidth * pin.imageHeight);
    }

    private scheduleGcIfNeeded(freedPixels: number): void {
        this.closedPixelsSinceGc += freedPixels;
        if (this.closedPixelsSinceGc < 8_000_000 || this.gcIdleId || this.disposed) return;
        this.gcIdleId = GLib.idle_add(GLib.PRIORITY_LOW, () => {
            this.gcIdleId = 0;
            this.closedPixelsSinceGc = 0;
            System.gc();
            return GLib.SOURCE_REMOVE;
        });
    }

    private setOverview(active: boolean): void {
        if (this.inOverview === active) return;
        this.closeContextMenu();
        this.inOverview = active;
        if (active) {
            this.invalidateRead();
            this.endDrag();
            this.unfocus(false);
        }
        this.syncVisibility();
    }

    private syncLockState(): void {
        const nowLocked = isSessionLocked();
        if (nowLocked) {
            this.locked = true;
            this.hideForLock();
        } else if (this.locked) {
            this.locked = false;
            this.syncVisibility();
        }
    }

    private syncVisibility(): void {
        const visibleList = effectiveVisibility({
            desiredVisible: this.pins.map(p => p.desiredVisible),
            inOverview: this.inOverview,
            // Keep allocation stable across a rapid capture/cancel/close sequence.
            capturing: false,
            locked: this.locked,
        });
        this.pins.forEach((pin, i) => {
            if (!visibleList[i] || this.capturing || pin.clickThrough) this.toolbar.hide(pin);
            pin.actor.visible = visibleList[i];
            pin.actor.reactive = !this.capturing && !pin.clickThrough;
            pin.actor.can_focus = pin.actor.reactive;
            pin.actor.opacity = this.capturing ? 0 : Math.round(pin.geom.opacity * 255);
        });
    }
}

function scrollSteps(event: Clutter.Event): number {
    const direction = event.get_scroll_direction();
    if (direction === Clutter.ScrollDirection.UP) return 1;
    if (direction === Clutter.ScrollDirection.DOWN) return -1;
    if (direction === Clutter.ScrollDirection.SMOOTH) {
        const [, dy] = event.get_scroll_delta();
        if (!Number.isFinite(dy) || Math.abs(dy) < 0.001) return 0;
        return -dy;
    }
    return 0;
}
