import {PinToolbar} from './toolbar.js';
import {surfaceTheme} from '../platform/controls.js';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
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
    decodeRgbaForMosaic,
    encodeRgbaPng,
    eventActor,
    fastBase64Encode,
    focusPinActor,
    isSessionLocked,
    monitorsInfo,
    raisePinChrome,
    readClipboardImage,
    removePinChrome,
    rgbaToImageContent,
    setCursor,
    setPinClickThrough,
    stageBounds,
    transformPinImage,
    type PinTransformOp,
} from '../platform/gnome50.js';
import {
    type ClickSample,
    type DockEdge,
    type PinGeometry,
    type SnapGuide,
    PIN_LIMITS,
    adjustPinOpacity,
    arrangePinsGrid,
    checkCompareBudget,
    checkPinBudget,
    clickThroughDisplayOpacity,
    detectOuterDockEdge,
    dockedStripRect,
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
import type {Annotation} from '../annotation/model.js';
import type {RgbaFrame} from '../scroll/model.js';
import {composeWipeRgba} from './diff.js';
import {
    base64ToBytes,
    detectImageMime,
    parseBoardBundle,
    serializeBoardBundleChecked,
    type BoardPinRecord,
    type PinGroupId,
} from './board.js';
import {openCheatSheet, type CheatSheetHandle} from '../selection/cheatsheet.js';

export interface PinLayerState {
    baseBytes: GLib.Bytes;
    baseWidth: number;
    baseHeight: number;
    vectorWidth: number;
    vectorHeight: number;
    annotations: Annotation[];
}

export interface PinEdit {
    bytes: GLib.Bytes;
    mime: 'image/png' | 'image/jpeg';
    content: Clutter.Content;
    width: number;
    height: number;
    box: ReturnType<typeof pinBox>;
    initialAnnotations?: Annotation[];
    initialVectorSize?: {width: number; height: number};
    apply?: (png: GLib.Bytes, updatedLayers?: PinLayerState | null) => boolean;
}

interface PinItem {
    id: number;
    revision: number;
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
    group: PinGroupId;
    dockEdge?: DockEdge;
    dockTab?: St.Button;
    dockPeeking?: boolean;
    compare?: {frameA: RgbaFrame; frameB: RgbaFrame; split: number; showDiff: boolean};
    compareSeq?: number;
    compareRunning?: boolean;
    comparePending?: {split: number; showDiff: boolean};
    compareCancel?: Gio.Cancellable;
    compareLoop?: Promise<void>;
    savedOpacity?: number;
    preClickThroughOpacity?: number;
    layers?: PinLayerState;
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
    private cheatSheet?: CheatSheetHandle;
    private menuOutsideClickId = 0;
    private inOverview = false;
    private capturing = false;
    private locked = false;
    private pendingRead = false;
    private readGeneration = 0;
    private inFlightComparePixels = 0;
    private inFlightCompareCount = 0;
    private inFlightCompareBufferPixels = 0;
    private compareCancellables = new Set<Gio.Cancellable>();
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
            p => this.setClickThrough(p, true),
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

    pinFromBytes(
        bytes: GLib.Bytes,
        mime: 'image/png' | 'image/jpeg' = 'image/png',
        layers?: PinLayerState,
    ): boolean {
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
            layers,
            tr,
        });
        return true;
    }

    private clickThroughOpacity(): number {
        try {
            const v = this.settings?.get_double('click-through-opacity');
            if (typeof v === 'number' && Number.isFinite(v)) {
                return clamp(v, PIN_LIMITS.minClickThroughOpacity, PIN_LIMITS.maxClickThroughOpacity);
            }
        } catch {
            // Fallback to default translucent opacity.
        }
        return PIN_LIMITS.defaultClickThroughOpacity;
    }

    setClickThrough(pin: PinItem, enabled: boolean): void {
        if (pin.clickThrough === enabled) return;
        this.closeContextMenu();
        if (enabled) {
            if (this.drag?.pin === pin) this.endDrag();
            if (this.focused === pin) this.unfocus(true);
            pin.preClickThroughOpacity = pin.geom.opacity;
            pin.geom.opacity = clickThroughDisplayOpacity(pin.geom.opacity, this.clickThroughOpacity());
            pin.actor.add_style_class_name('snapin-pin-clickthrough');
        } else {
            if (pin.preClickThroughOpacity !== undefined) {
                pin.geom.opacity = clamp(pin.preClickThroughOpacity, PIN_LIMITS.minOpacity, PIN_LIMITS.maxOpacity);
                pin.preClickThroughOpacity = undefined;
            }
            pin.actor.remove_style_class_name('snapin-pin-clickthrough');
        }
        pin.clickThrough = enabled;
        pin.actor.set_opacity(Math.round(pin.geom.opacity * 255));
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
        this.cancelInFlightCompares(false);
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

    dispose(): void {
        this.disposed = true;
        this.cancelInFlightCompares(true);
        this.toolbar.dispose();
        if (this.gcIdleId) {
            GLib.Source.remove(this.gcIdleId);
            this.gcIdleId = 0;
        }
        this.closeContextMenu();
        this.closeCheatSheet();
        this.endDrag();
        this.unfocus(false);
        this.disconnectOutsideClick();

        for (const pin of this.pins.splice(0)) {
            this.destroyDockTab(pin);
            pin.actor.destroy();
        }
        for (const fn of this.cleanup.splice(0)) fn();
        this.notifyClickThroughCount();
    }

    private notifyClickThroughCount(): void {
        this.onClickThroughChange?.(this.clickThroughCount);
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
        layers?: PinLayerState;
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
            revision: 1,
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
            group: 0,
            layers: spec.layers,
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
        this.invalidateCompare(pin, true);
        pin.revision = (pin.revision ?? 1) + 1;
        pin.image.content = result.content;
        pin.bytes = result.bytes;
        pin.mime = 'image/png';
        pin.size = result.bytes.get_size();
        pin.imageWidth = result.width;
        pin.imageHeight = result.height;
        pin.layers = undefined;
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

    private closeCheatSheet(): void {
        if (!this.cheatSheet) return;
        this.cheatSheet.destroy();
        this.cheatSheet = undefined;
    }

    private toggleCheatSheet(pin: PinItem): void {
        if (this.cheatSheet) {
            this.closeCheatSheet();
            return;
        }
        const box = pinBox(pin.geom);
        const mon = findMonitor(monitorsInfo(), {x: box.x + box.width / 2, y: box.y + box.height / 2});
        this.cheatSheet = openCheatSheet(Main.uiGroup, mon, 'pin', this.translate(), () => this.closeCheatSheet());
        raisePinChrome(this.cheatSheet.actor);
    }

    private destroyDockTab(pin: PinItem): void {
        if (!pin.dockTab) return;
        const tab = pin.dockTab;
        pin.dockTab = undefined;
        pin.dockEdge = undefined;
        pin.dockPeeking = false;
        removePinChrome(tab);
        tab.destroy();
    }

    togglePinDock(pin: PinItem): void {
        if (pin.dockEdge) {
            this.destroyDockTab(pin);
            this.syncVisibility();
            return;
        }
        if (pin.clickThrough) return;
        const monitors = monitorsInfo();
        const box = pinBox(pin.geom);
        const mon = findMonitor(monitors, {x: box.x + box.width / 2, y: box.y + box.height / 2});
        let edge = detectOuterDockEdge(box, monitors, 48);
        if (!edge) {
            const distLeft = Math.abs(box.x - mon.x);
            const distRight = Math.abs(mon.x + mon.width - (box.x + box.width));
            edge = distLeft <= distRight ? 'left' : 'right';
        }
        const strip = dockedStripRect(box, edge, mon);
        const tab = new St.Button({
            name: 'snapin-pin-docked',
            style_class: 'snapin-pin-docked',
            accessible_name: this.translate()('Dock to Edge'),
            reactive: true,
            track_hover: true,
            can_focus: false,
            x: strip.x,
            y: strip.y,
            width: strip.width,
            height: strip.height,
        });
        tab.connect('notify::hover', () => {
            if (!pin.dockEdge || this.disposed) return;
            pin.dockPeeking = tab.hover;
            if (tab.hover) {
                pin.actor.visible = true;
                raisePinChrome(pin.actor);
            } else {
                this.syncVisibility();
            }
        });
        tab.connect('clicked', () => this.togglePinDock(pin));
        addPinChrome(tab);
        raisePinChrome(tab);
        pin.dockEdge = edge;
        pin.dockTab = tab;
        pin.dockPeeking = false;
        if (this.focused === pin) this.unfocus(false);
        this.toolbar.hide(pin);
        this.syncVisibility();
    }

    setPinGroup(pin: PinItem, group: PinGroupId): void {
        for (const g of [1, 2, 3]) pin.actor.remove_style_class_name(`snapin-pin-group-${g}`);
        pin.group = group;
        if (group > 0) pin.actor.add_style_class_name(`snapin-pin-group-${group}`);
    }

    toggleGroup(group: 1 | 2 | 3): void {
        const members = this.pins.filter(p => p.group === group);
        if (!members.length) return;
        const anyVisible = members.some(p => p.desiredVisible);
        for (const p of members) p.desiredVisible = !anyVisible;
        this.syncVisibility();
    }

    private compareBufferPixels(): number {
        return this.pins.reduce(
            (sum, p) =>
                sum +
                (p.compare
                    ? p.compare.frameA.width * p.compare.frameA.height +
                      p.compare.frameB.width * p.compare.frameB.height
                    : 0),
            0,
        );
    }

    private invalidateCompare(pin: PinItem, clearCompareState: boolean): void {
        pin.compareSeq = (pin.compareSeq ?? 0) + 1;
        pin.comparePending = undefined;
        pin.compareCancel?.cancel();
        pin.compareCancel = undefined;
        if (clearCompareState) pin.compare = undefined;
    }

    private cancelInFlightCompares(clearCompareState: boolean): void {
        for (const c of this.compareCancellables) c.cancel();
        this.compareCancellables.clear();
        for (const pin of this.pins) this.invalidateCompare(pin, clearCompareState);
    }

    async openCompareWipe(pin: PinItem): Promise<boolean> {
        if (this.disposed || this.locked || this.inOverview) return false;
        const others = this.pins.filter(p => p !== pin && p.desiredVisible && !p.clickThrough);
        const peer = others[others.length - 1];
        if (!peer) return false;

        // Pre-check output and retained compare buffer budgets BEFORE decoding or allocating RGBA.
        const preCheck = checkCompareBudget(
            this.totalPixels,
            this.pins.length,
            peer.imageWidth,
            peer.imageHeight,
            pin.imageWidth,
            pin.imageHeight,
            this.inFlightComparePixels,
            this.inFlightCompareCount,
            this.compareBufferPixels(),
            this.inFlightCompareBufferPixels,
        );
        if (!preCheck.ok) {
            const tr = this.translate();
            if (preCheck.reason === 'budget_exhausted') {
                Main.notifyError('Snapin', tr('Pin memory limit reached. Close an existing pin and try again.'));
            } else {
                Main.notifyError('Snapin', tr('Image is too large to pin.'));
            }
            return false;
        }

        const outPixels = Math.max(peer.imageWidth, pin.imageWidth) * Math.max(peer.imageHeight, pin.imageHeight);
        const bufPixels = peer.imageWidth * peer.imageHeight + pin.imageWidth * pin.imageHeight;
        const cancel = new Gio.Cancellable();
        this.compareCancellables.add(cancel);
        this.inFlightCompareCount++;
        this.inFlightComparePixels += outPixels;
        this.inFlightCompareBufferPixels += bufPixels;
        try {
            const frameA = decodeRgbaForMosaic(peer.bytes, peer.mime);
            const frameB = decodeRgbaForMosaic(pin.bytes, pin.mime);
            if (!frameA || !frameB || cancel.is_cancelled() || this.disposed) return false;
            const composed = composeWipeRgba(frameA, frameB, 0.5, false);
            const png = await encodeRgbaPng(composed, cancel);
            if (cancel.is_cancelled() || this.disposed || this.locked || this.inOverview) return false;
            if (!this.pinFromBytes(png, 'image/png')) return false;
            const created = this.pins[this.pins.length - 1];
            if (created) {
                created.compare = {frameA, frameB, split: 0.5, showDiff: false};
            }
            return true;
        } catch {
            return false;
        } finally {
            this.compareCancellables.delete(cancel);
            this.inFlightCompareCount = Math.max(0, this.inFlightCompareCount - 1);
            this.inFlightComparePixels = Math.max(0, this.inFlightComparePixels - outPixels);
            this.inFlightCompareBufferPixels = Math.max(0, this.inFlightCompareBufferPixels - bufPixels);
        }
    }

    private updateComparePin(pin: PinItem, split: number, showDiff: boolean): Promise<void> {
        if (!pin.compare || this.disposed || !this.pins.includes(pin)) return Promise.resolve();
        const nextSplit = clamp(split, 0.05, 0.95);
        pin.compare.split = nextSplit;
        pin.compare.showDiff = showDiff;
        pin.comparePending = {split: nextSplit, showDiff};
        if (pin.compareRunning && pin.compareLoop) return pin.compareLoop;

        pin.compareRunning = true;
        let loop!: Promise<void>;
        loop = (async () => {
            try {
                while (pin.comparePending) {
                    const target = pin.comparePending;
                    pin.comparePending = undefined;
                    if (this.disposed || !this.pins.includes(pin) || !pin.compare) break;

                    const seq = (pin.compareSeq ?? 0) + 1;
                    pin.compareSeq = seq;
                    const rev = pin.revision ?? 1;
                    const {frameA, frameB} = pin.compare;
                    const cancel = new Gio.Cancellable();
                    pin.compareCancel = cancel;

                    try {
                        const composed = composeWipeRgba(frameA, frameB, target.split, target.showDiff);
                        const png = await encodeRgbaPng(composed, cancel);
                        if (pin.compareCancel === cancel) pin.compareCancel = undefined;
                        if (
                            this.disposed ||
                            !this.pins.includes(pin) ||
                            !pin.compare ||
                            cancel.is_cancelled() ||
                            (pin.compareSeq ?? 0) !== seq ||
                            (pin.revision ?? 1) !== rev
                        ) {
                            break;
                        }
                        // If another target arrived while encoding, skip committing the superseded frame.
                        if (pin.comparePending) continue;
                        // Upload already-composed RGBA directly (skipping PNG decode roundtrip) atomically with png bytes.
                        const previewContent = rgbaToImageContent(composed);
                        if (previewContent) {
                            pin.image.content = previewContent;
                        } else {
                            const decoded = decodeImage(png, 'image/png', () => ({ok: true}));
                            if (decoded.status !== 'ok') continue;
                            pin.image.content = decoded.content;
                        }
                        pin.bytes = png;
                        pin.mime = 'image/png';
                        pin.size = png.get_size();
                    } catch {
                        if (pin.compareCancel === cancel) pin.compareCancel = undefined;
                        // Ignore transient compare re-render errors or cancellations.
                    }
                }
            } finally {
                pin.compareRunning = false;
                if (pin.compareLoop === loop) pin.compareLoop = undefined;
            }
        })();
        pin.compareLoop = loop;
        return loop;
    }

    exportBoardJson(): string | null {
        if (this.pins.length === 0) return null;
        const records: BoardPinRecord[] = [];
        for (const pin of this.pins) {
            // Normalize non-PNG pins (e.g. JPEG) to PNG so pngBase64 always holds valid PNG bytes.
            let pngBytes = pin.bytes;
            if (pin.mime !== 'image/png') {
                const converted = transformPinImage(pin.bytes, pin.mime, 'none');
                if (!converted || converted.width !== pin.imageWidth || converted.height !== pin.imageHeight) {
                    return null;
                }
                pngBytes = converted.bytes;
            }
            const raw = pngBytes.get_data();
            if (!raw || raw.length === 0) return null;
            const baseRaw = pin.layers?.baseBytes.get_data();
            records.push({
                pngBase64: fastBase64Encode(raw),
                ...(baseRaw && pin.layers
                    ? {
                          basePngBase64: fastBase64Encode(baseRaw),
                          vectorWidth: pin.layers.vectorWidth,
                          vectorHeight: pin.layers.vectorHeight,
                          annotations: pin.layers.annotations,
                      }
                    : {}),
                geom: {...pin.geom},
                imageWidth: pin.imageWidth,
                imageHeight: pin.imageHeight,
                group: pin.group,
                locked: pin.locked,
                grayscale: pin.grayscale,
            });
        }
        const checked = serializeBoardBundleChecked(records);
        return checked.ok ? checked.json : null;
    }

    importBoardJson(raw: string): number {
        const parsed = parseBoardBundle(raw);
        if (!parsed.ok) return 0;

        // Phase 1: Atomically validate and decode every pin & optional vector base before mutating workspace.
        let runningPixels = this.totalPixels;
        let runningCount = this.pins.length;
        const staged: Array<{
            mime: 'image/png' | 'image/jpeg';
            bytes: GLib.Bytes;
            size: number;
            width: number;
            height: number;
            content: St.ImageContent;
            geom: PinGeometry;
            layers?: PinLayerState;
            group?: PinGroupId;
            locked?: boolean;
            grayscale?: boolean;
        }> = [];

        for (const rec of parsed.bundle.pins) {
            const bytesArr = base64ToBytes(rec.pngBase64);
            if (!bytesArr) return 0;
            const imgMime = detectImageMime(bytesArr);
            if (!imgMime) return 0;
            const gbytes = GLib.Bytes.new(bytesArr);
            const decoded = decodeImage(gbytes, imgMime, (w, h) => {
                if (w !== rec.imageWidth || h !== rec.imageHeight) {
                    return {ok: false, reason: 'too_large'};
                }
                return checkPinBudget(runningPixels, runningCount, w, h, bytesArr.length);
            });
            if (decoded.status !== 'ok') return 0;

            let layers: PinLayerState | undefined;
            if (rec.basePngBase64 && rec.annotations?.length) {
                const baseArr = base64ToBytes(rec.basePngBase64);
                if (!baseArr) return 0;
                const baseMime = detectImageMime(baseArr);
                if (!baseMime) return 0;
                const baseGbytes = GLib.Bytes.new(baseArr);
                // Enforce exact dimension match between display image and editable base in size-prepared.
                const baseDecoded = decodeImage(baseGbytes, baseMime, (w, h) =>
                    w === decoded.width && h === decoded.height ? {ok: true} : {ok: false, reason: 'too_large'},
                );
                if (baseDecoded.status !== 'ok') return 0;
                layers = {
                    baseBytes: baseGbytes,
                    baseWidth: decoded.width,
                    baseHeight: decoded.height,
                    vectorWidth: rec.vectorWidth || rec.geom.baseWidth,
                    vectorHeight: rec.vectorHeight || rec.geom.baseHeight,
                    annotations: rec.annotations,
                };
            }

            runningPixels += decoded.width * decoded.height;
            runningCount++;
            staged.push({
                mime: imgMime,
                bytes: gbytes,
                size: bytesArr.length,
                width: decoded.width,
                height: decoded.height,
                content: decoded.content,
                geom: {...rec.geom},
                layers,
                group: rec.group,
                locked: rec.locked,
                grayscale: rec.grayscale,
            });
        }

        // Phase 2: All pins passed validation; mount them.
        const tr = this.translate();
        for (const item of staged) {
            const pin = this.mountPin({
                mime: item.mime,
                bytes: item.bytes,
                size: item.size,
                imageWidth: item.width,
                imageHeight: item.height,
                content: item.content,
                geom: item.geom,
                desiredVisible: true,
                clickThrough: false,
                layers: item.layers,
                tr,
            });
            if (item.group) this.setPinGroup(pin, item.group);
            if (item.locked) this.togglePinLock(pin);
            if (item.grayscale) this.togglePinGrayscale(pin);
        }
        return staged.length;
    }

    private flattenPinLayers(pin: PinItem): void {
        pin.layers = undefined;
    }

    private editPin(pin: PinItem): void {
        const content = pin.image.content;
        if (!content || !this.preparePin(pin)) return;
        // Invalidate any stale in-flight compare render while keeping compare state intact if edit is canceled.
        this.invalidateCompare(pin, false);
        const original = pin.bytes;
        const editRevision = pin.revision ?? 1;
        const activeLayers = pin.layers && pin.layers.annotations.length > 0 ? pin.layers : undefined;
        let editBytes = original;
        let editMime: 'image/png' | 'image/jpeg' = pin.mime;
        let editContent: Clutter.Content = content;
        if (activeLayers) {
            const baseDecoded = decodeImage(activeLayers.baseBytes, 'image/png', (w, h) =>
                w === pin.imageWidth && h === pin.imageHeight ? {ok: true} : {ok: false, reason: 'too_large'},
            );
            if (baseDecoded.status === 'ok') {
                editBytes = activeLayers.baseBytes;
                editMime = 'image/png';
                editContent = baseDecoded.content;
            }
        }
        this.edit({
            bytes: editBytes,
            mime: editMime,
            content: editContent,
            width: pin.imageWidth,
            height: pin.imageHeight,
            box: pinBox(pin.geom),
            initialAnnotations: activeLayers?.annotations,
            initialVectorSize: activeLayers
                ? {width: activeLayers.vectorWidth, height: activeLayers.vectorHeight}
                : undefined,
            apply: (png, updatedLayers) => {
                if (
                    this.disposed ||
                    this.locked ||
                    !this.pins.includes(pin) ||
                    pin.bytes !== original ||
                    (pin.revision ?? 1) !== editRevision
                ) {
                    return false;
                }
                // Validate the replacement before changing the actor or its clipboard source.
                const size = png.get_size();
                const otherPixels = this.totalPixels - pin.imageWidth * pin.imageHeight;
                const decoded = decodeImage(png, 'image/png', (w, h) =>
                    checkPinBudget(otherPixels, this.pins.length - 1, w, h, size));
                if (decoded.status !== 'ok' || decoded.width !== pin.imageWidth ||
                    decoded.height !== pin.imageHeight) return false;
                // Atomically convert compare pin into a normal pin and release A/B source frames.
                this.invalidateCompare(pin, true);
                pin.revision = editRevision + 1;
                pin.image.content = decoded.content;
                pin.bytes = png;
                pin.mime = 'image/png';
                pin.size = size;
                pin.layers = updatedLayers ?? undefined;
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
            ...(pin.layers?.annotations.length ? [[tr('Flatten Layers'), () => this.flattenPinLayers(pin)] as [string, () => void]] : []),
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
            ...(this.visibleCount >= 2 ? [[tr('A/B Wipe Compare'), () => void this.openCompareWipe(pin)] as [string, () => void]] : []),
            [pin.dockEdge ? tr('Undock Pin') : tr('Dock to Edge'), () => this.togglePinDock(pin)],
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
                if (this.cheatSheet) {
                    this.closeCheatSheet();
                    return Clutter.EVENT_STOP;
                }
                this.closePin(pin, true);
                return Clutter.EVENT_STOP;
            }
            if (k === Clutter.KEY_question) {
                this.toggleCheatSheet(pin);
                return Clutter.EVENT_STOP;
            }
            if (alt && !ctrl) {
                if (k === Clutter.KEY_0) { this.setPinGroup(pin, 0); return Clutter.EVENT_STOP; }
                if (k === Clutter.KEY_1) { this.setPinGroup(pin, 1); return Clutter.EVENT_STOP; }
                if (k === Clutter.KEY_2) { this.setPinGroup(pin, 2); return Clutter.EVENT_STOP; }
                if (k === Clutter.KEY_3) { this.setPinGroup(pin, 3); return Clutter.EVENT_STOP; }
            }
            if (pin.compare && !ctrl && !alt) {
                if (k === Clutter.KEY_Left) {
                    void this.updateComparePin(pin, pin.compare.split - 0.08, false);
                    return Clutter.EVENT_STOP;
                }
                if (k === Clutter.KEY_Right) {
                    void this.updateComparePin(pin, pin.compare.split + 0.08, false);
                    return Clutter.EVENT_STOP;
                }
                if (k === Clutter.KEY_x || k === Clutter.KEY_X) {
                    void this.updateComparePin(pin, pin.compare.split, !pin.compare.showDiff);
                    return Clutter.EVENT_STOP;
                }
            }
            if (!ctrl && !alt && !(state & (Clutter.ModifierType.SHIFT_MASK | Clutter.ModifierType.SUPER_MASK))
            ) {
                if (k === Clutter.KEY_m || k === Clutter.KEY_M) {
                    this.togglePinDock(pin);
                    return Clutter.EVENT_STOP;
                }
                if (k === Clutter.KEY_d || k === Clutter.KEY_D) {
                    void this.openCompareWipe(pin);
                    return Clutter.EVENT_STOP;
                }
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
                if (k === Clutter.KEY_p || k === Clutter.KEY_P) {
                    this.setClickThrough(pin, true);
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
        this.invalidateCompare(pin, true);
        this.closeContextMenu();
        this.closeCheatSheet();
        if (this.drag?.pin === pin) this.endDrag();
        const wasFocused = this.focused === pin;
        const wasClickThrough = pin.clickThrough;
        if (wasFocused) this.clearFocusVisuals();
        const idx = this.pins.indexOf(pin);
        this.toolbar.hide(pin);
        this.destroyDockTab(pin);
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
            const baseVisible = visibleList[i];
            if (pin.dockTab) {
                pin.dockTab.visible = baseVisible && !this.capturing;
            }
            const showActor = baseVisible && (!pin.dockEdge || Boolean(pin.dockPeeking));
            if (!showActor || this.capturing || pin.clickThrough) this.toolbar.hide(pin);
            pin.actor.visible = showActor;
            pin.actor.reactive = !this.capturing && !pin.clickThrough && !pin.dockEdge;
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
