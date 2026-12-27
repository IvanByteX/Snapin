import type {CursorKind} from '../platform/compat.js';
import {eventActor, hasPreedit, setCursor} from '../platform/gnome50.js';
import {createToolbar, framePresetLabel} from './toolbar.js';
import {iconButton, surfaceTheme} from '../platform/controls.js';
import {openOcrPanel, type OcrAiContext} from './ocr-panel.js';
import {openQrPanel} from './qr-panel.js';
import type {OcrResult, OcrLanguage} from '../ocr/model.js';
import type {QrScanResult} from '../qr/model.js';
import type Gio from 'gi://Gio';
import {showCandidates} from '../platform/candidates.js';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';
import {crop, clamp, selectionMonitor, type Frame, type Rect} from '../capture/geometry.js';
import {
    adjust,
    adjustConstrained,
    anchor,
    aspectRatioValue,
    fitRectToAspect,
    handles,
    hit,
    hoverTarget,
    isClickJitter,
    resizeRectByDelta,
    type AspectPreset,
    type Mode,
    type Point,
} from './model.js';
import {
    type Annotation,
    type AnnotationHandleId,
    type ArrowRouting,
    type ArrowStyle,
    type ColorFormat,
    type LayerDirection,
    type MosaicAnnotation,
    type MosaicTile,
    type StepAnnotation,
    type StylePreset,
    type ToolKind,
    AnnotationHistory,
    DEFAULT_COLOR,
    DEFAULT_FONT_SIZE,
    DEFAULT_MOSAIC_BLOCK,
    DEFAULT_STROKE_WIDTH,
    cloneAnnotation,
    constrainSquareRect,
    duplicateAnnotation,
    formatColor,
    hitAnnotation,
    hitAnnotationHandle,
    moveAnnotation,
    nextColorFormat,
    nextStepNumber,
    normalizeRect,
    parseHexColor,
    placeMagnifier,
    recolorAnnotation,
    recordRecentStyle,
    reorderAnnotation,
    resizeAnnotationHandle,
    snapAnglePoint,
    wcagContrastRatio,
} from '../annotation/model.js';
import {openCheatSheet, type CheatSheetHandle} from './cheatsheet.js';
import {nextFramePreset, type FramePresetId} from '../export/frame.js';
import {renderAnnotations} from '../annotation/render.js';
import {isDoubleClick, type ClickSample} from '../pin/model.js';
import type {Translator} from '../i18n/index.js';

export type ExportAction = 'copy' | 'save' | 'pin' | 'scroll' | 'record';

export interface SelectionResult {
    rect: Rect;
    annotations: Annotation[];
    framePreset: FramePresetId;
    action: ExportAction;
}

export interface SelectionOptions {
    ocrLanguage: OcrLanguage;
    showMagnifier: boolean;
    singleKeyTools?: boolean;
    canRecord?: boolean;
    strokeWidth: number;
    fontSize: number;
    mosaicBlock: number;
    recentStyles?: StylePreset[];
    initialAnnotations?: Annotation[];
    snapshotContent?: Clutter.Content;
    pinRect?: Rect;
    editMode?: 'capture' | 'pin' | 'image';
    lastSelection?: Rect;
    windows: Rect[];
}

export interface SelectionCallbacks {
    extract: (rect: Rect, annotations: Annotation[], language: OcrLanguage, job: Gio.Cancellable) => Promise<OcrResult>;
    scanQr?: (rect: Rect, annotations: Annotation[], job: Gio.Cancellable) => Promise<QrScanResult>;
    ai?: OcrAiContext;
    onRecentStylesChange?: (styles: StylePreset[]) => void;
    submit: (result: SelectionResult) => Promise<void>;
    editText: (initialText: string) => Promise<string | null>;
    pickColor: (x: number, y: number) => Promise<string | null>;
    sampleMosaic?: (rect: Rect, ann: MosaicAnnotation) => Promise<MosaicTile[]>;
    copyText: (text: string) => void;
    saveOcrText?: (text: string) => Promise<boolean>;
    rememberSelection?: (rect: Rect) => void;
    stop: () => void;
    fail: () => void;
}

export interface SelectionSession {
    readonly rect: Rect;
    readonly history: AnnotationHistory;
    readonly toolbar: St.BoxLayout;
    readonly canvas: St.DrawingArea;
    readonly magnifier: St.Widget;
    readonly lastPickedHex: string | null;
    readonly colorFormat: ColorFormat;
    readonly arrowStyle: ArrowStyle;
    readonly arrowRouting: ArrowRouting;
    readonly textPill: boolean;
    readonly aspectPreset: AspectPreset;
    readonly framePreset: FramePresetId;
    readonly recentStyles: readonly StylePreset[];
    cycleColorFormat(): ColorFormat;
    showError(message: string): void;
    setTool(tool: ToolKind): void;
    setColor(color: string): void;
    setArrowStyle(style: ArrowStyle): void;
    setArrowRouting(routing: ArrowRouting): void;
    toggleHelp(): void;
    toggleTextPill(): void;
    setAspectPreset(preset: AspectPreset): void;
    setFramePreset(preset: FramePresetId): void;
    cycleFramePreset(): FramePresetId;
    duplicateSelected(): number | null;
    reorderSelected(dir: LayerDirection): boolean;
    addAnnotation(ann: Omit<Annotation, 'id'>): number;
    selectAnnotation(id: number | null): void;
    pickAt(x: number, y: number): Promise<string | null>;
    scanQr(): void;
    undo(): void;
    redo(): void;
    deleteSelected(): void;
    trigger(action: ExportAction): void;
}

const MAG_ZOOM = 4;
const MAG_VIEW = 112;

const cursors: Record<Mode, CursorKind> = {
    new: 'crosshair',
    move: 'move',
    n: 'n',
    s: 's',
    e: 'e',
    w: 'w',
    ne: 'ne',
    nw: 'nw',
    se: 'se',
    sw: 'sw',
};

const arrows = new Map([
    [Clutter.KEY_Left, {x: -1, y: 0}],
    [Clutter.KEY_Right, {x: 1, y: 0}],
    [Clutter.KEY_Up, {x: 0, y: -1}],
    [Clutter.KEY_Down, {x: 0, y: 1}],
]);

function point(event: Clutter.Event): Point {
    const [x, y] = event.get_coords();
    return {x: Math.round(x), y: Math.round(y)};
}

function place(actor: St.Widget, x: number, y: number, width: number, height: number) {
    actor.set_position(x, y);
    actor.set_size(width, height);
    actor.visible = width > 0 && height > 0;
}

interface SelectionMagnifier {
    actor: St.BoxLayout;
    update(params: {
        visible: boolean;
        pointer: Point;
        tool: ToolKind;
        lastPickedHex: string | null;
        contrastAnchorHex: string | null;
        colorFormat: ColorFormat;
    }): void;
}

function createSelectionMagnifier(
    root: St.Widget,
    bounds: Rect,
    monitors: Rect[],
    snapshotContent: Clutter.Content | undefined,
): SelectionMagnifier {
    const magnifier = new St.BoxLayout({
        style_class: 'snapin-magnifier',
        vertical: true,
        reactive: false,
        visible: false,
    });
    const magViewport = new St.Widget({
        style_class: 'snapin-magnifier-view',
        width: MAG_VIEW,
        height: MAG_VIEW,
        clip_to_allocation: true,
    });
    const magImage = new St.Widget({
        ...(snapshotContent ? {content: snapshotContent} : {}),
        width: bounds.width * MAG_ZOOM,
        height: bounds.height * MAG_ZOOM,
    });
    const magCrossH = new St.Widget({
        style_class: 'snapin-magnifier-cross',
        x: 0,
        y: Math.floor(MAG_VIEW / 2),
        width: MAG_VIEW,
        height: 1,
    });
    const magCrossV = new St.Widget({
        style_class: 'snapin-magnifier-cross',
        x: Math.floor(MAG_VIEW / 2),
        y: 0,
        width: 1,
        height: MAG_VIEW,
    });
    magViewport.add_child(magImage);
    magViewport.add_child(magCrossH);
    magViewport.add_child(magCrossV);
    const magInfo = new St.Label({style_class: 'snapin-magnifier-info', text: ''});
    magnifier.add_child(magViewport);
    magnifier.add_child(magInfo);
    root.add_child(magnifier);

    return {
        actor: magnifier,
        update({visible, pointer, tool, lastPickedHex, contrastAnchorHex, colorFormat}) {
            magnifier.visible = visible;
            if (!visible) return;
            magImage.set_position(
                Math.round(MAG_VIEW / 2 - pointer.x * MAG_ZOOM),
                Math.round(MAG_VIEW / 2 - pointer.y * MAG_ZOOM),
            );
            const formatted = lastPickedHex ? formatColor(lastPickedHex, colorFormat) : null;
            if (tool === 'picker') {
                const wcag =
                    lastPickedHex && contrastAnchorHex
                        ? `  ·  ${wcagContrastRatio(lastPickedHex, contrastAnchorHex).label}`
                        : '';
                magInfo.text = formatted
                    ? `${colorFormat.toUpperCase()}  ${formatted}${wcag}  ·  Tab`
                    : `${colorFormat.toUpperCase()}  ${pointer.x}, ${pointer.y}  ·  Tab`;
            } else {
                magInfo.text = formatted ? `${pointer.x}, ${pointer.y}  ${formatted}` : `${pointer.x}, ${pointer.y}`;
            }
            const [, mw] = magnifier.get_preferred_width(-1);
            const [, mh] = magnifier.get_preferred_height(-1);
            const pos = placeMagnifier(pointer, {width: Math.ceil(mw), height: Math.ceil(mh)}, monitors);
            magnifier.set_position(pos.x, pos.y);
        },
    };
}

function mountContextMenu(
    root: St.Widget,
    belowActor: St.Widget,
    monitors: Rect[],
    x: number,
    y: number,
    items: [string, () => void][],
    onClose: () => void,
): St.BoxLayout {
    const menu = new St.BoxLayout({
        style_class: 'snapin-context-menu',
        vertical: true,
        reactive: true,
    });
    for (const [text, action] of items) {
        const btn = new St.Button({
            label: text,
            style_class: 'snapin-menu-item',
            x_expand: true,
            reactive: true,
            accessible_name: text,
        });
        btn.connect('clicked', () => {
            onClose();
            action();
        });
        menu.add_child(btn);
    }
    root.insert_child_below(menu, belowActor);
    const [, mw] = menu.get_preferred_width(-1);
    const [, mh] = menu.get_preferred_height(-1);
    const m =
        monitors.find(mon => x >= mon.x && x < mon.x + mon.width && y >= mon.y && y < mon.y + mon.height) ??
        monitors[0];
    menu.set_position(
        Math.round(clamp(x, m.x + 6, Math.max(m.x + 6, m.x + m.width - Math.ceil(mw) - 6))),
        Math.round(clamp(y, m.y + 6, Math.max(m.y + 6, m.y + m.height - Math.ceil(mh) - 6))),
    );
    return menu;
}

export function select(
    root: St.Widget,
    frame: Frame,
    tr: Translator,
    options: SelectionOptions,
    callbacks: SelectionCallbacks,
): SelectionSession {
    const {bounds, monitors} = frame;
    const {submit, editText, pickColor, copyText, stop, fail} = callbacks;
    root.add_style_class_name(surfaceTheme());
    let strokeWidth = options.strokeWidth || DEFAULT_STROKE_WIDTH;
    let highlightWidth = Math.max(14, strokeWidth * 5);
    let fontSize = options.fontSize || DEFAULT_FONT_SIZE;
    const mosaicBlock = options.mosaicBlock || DEFAULT_MOSAIC_BLOCK;

    function child(style_class: string) {
        const widget = new St.Widget({style_class});
        root.add_child(widget);
        return widget;
    }

    const masks = Array.from({length: 4}, () => child('snapin-mask'));
    const border = child('snapin-border');
    const canvas = new St.DrawingArea({style_class: 'snapin-canvas', reactive: false, visible: false});
    root.add_child(canvas);
    const dots = handles.map(() => child('snapin-handle'));

    type TextAnnotation = Extract<Annotation, {type: 'text'}>;
    let editor: {entry: St.Entry; origin: Point; existing?: TextAnnotation; stepTarget?: StepAnnotation} | undefined;
    const history = new AnnotationHistory(options.initialAnnotations ?? []);
    let nextAnnId = history.items.reduce((max, a) => Math.max(max, a.id), 0) + 1;
    let tool: ToolKind = 'select';
    let color: string = DEFAULT_COLOR;
    let arrowStyle: ArrowStyle = 'solid';
    let arrowRouting: ArrowRouting = 'straight';
    let textPill = false;
    let aspectPreset: AspectPreset = 'free';
    let framePreset: FramePresetId = 'none';
    let recentStyles: StylePreset[] = (options.recentStyles ?? []).slice(0, 3);
    let selectedId: number | null = null;
    let draft: Annotation | null = null;
    let movingAnn: {id: number; base: Annotation; fromLocal: Point; moved: boolean} | null = null;
    let resizingAnn: {id: number; handle: AnnotationHandleId; orig: Annotation; current: Annotation; moved: boolean} | null = null;
    let lastAnnClick: {id: number; sample: ClickSample} | undefined;
    let lastPickedHex: string | null = null;
    let contrastAnchorHex: string | null = null;
    let colorFormat: ColorFormat = 'hex';
    let cheatSheet: CheatSheetHandle | undefined;
    const mosaicCache = new Map<number, {key: string; tiles: MosaicTile[]}>();
    const mosaicInFlight = new Map<number, string>();
    let lastMosaicSampleUs = 0;
    let busy = false;
    let sampleId = 0;
    let destroyed = false;
    root.connect('destroy', () => {
        destroyed = true;
        cheatSheet?.destroy();
        cheatSheet = undefined;
        mosaicCache.clear();
        mosaicInFlight.clear();
    });
    let ocr: ReturnType<typeof openOcrPanel> | undefined;
    let qrPanel: ReturnType<typeof openQrPanel> | undefined;
    let contextMenu: St.BoxLayout | undefined;

    function rememberStyleCombo(c: string, sw: number) {
        recentStyles = recordRecentStyle(recentStyles, {color: c, strokeWidth: sw});
        callbacks.onRecentStylesChange?.(recentStyles);
    }

    const editMode = options.editMode ?? (options.pinRect ? 'pin' : 'capture');
    const editingPin = editMode === 'pin';
    const lockedImage = editMode !== 'capture';
    const lastSelection = !lockedImage ? options.lastSelection : undefined;
    let r: Rect = options.pinRect ?? {x: 0, y: 0, width: 0, height: 0};
    let drag: {r: Rect; mode: Mode; from: Point; window: Rect | null} | undefined;
    const [px, py] = global.get_pointer();
    let pointer: Point = {x: px, y: py};

    function mosaicKey(rect: Rect, ann: {x: number; y: number; width: number; height: number; blockSize?: number; radius?: number; type: string}): string {
        const sizeParam = ann.type === 'blur' ? (ann.radius ?? 10) : (ann.blockSize ?? 12);
        return `${ann.type}|${Math.round(rect.x)},${Math.round(rect.y)},${Math.round(rect.width)},${Math.round(rect.height)}|${Math.round(ann.x)},${Math.round(ann.y)},${Math.round(ann.width)},${Math.round(ann.height)},${sizeParam}`;
    }

    const MAX_MOSAIC_IN_FLIGHT = 4;

    function ensureMosaicPreviews(list: Annotation[], throttle = false) {
        if (!callbacks.sampleMosaic || r.width <= 0 || r.height <= 0) return;
        const activeIds = new Set<number>();
        for (const ann of list) {
            if (ann.type === 'mosaic' || ann.type === 'blur') activeIds.add(ann.id);
        }
        // Prune cache/in-flight entries for annotations that were deleted or undone.
        for (const id of Array.from(mosaicCache.keys())) {
            if (!activeIds.has(id)) mosaicCache.delete(id);
        }
        for (const id of Array.from(mosaicInFlight.keys())) {
            if (!activeIds.has(id)) mosaicInFlight.delete(id);
        }

        const nowUs = GLib.get_monotonic_time();
        if (throttle && nowUs - lastMosaicSampleUs < 55_000) return;
        let triggered = false;
        const rectSnap = {...r};
        for (const ann of list) {
            if ((ann.type !== 'mosaic' && ann.type !== 'blur') || ann.width < 2 || ann.height < 2) continue;
            const key = mosaicKey(rectSnap, ann);
            if (mosaicCache.get(ann.id)?.key === key || mosaicInFlight.get(ann.id) === key) continue;
            if (mosaicInFlight.size >= MAX_MOSAIC_IN_FLIGHT) break;
            mosaicInFlight.set(ann.id, key);
            triggered = true;
            const sampleSpec: MosaicAnnotation =
                ann.type === 'blur'
                    ? {id: ann.id, type: 'mosaic', x: ann.x, y: ann.y, width: ann.width, height: ann.height, blockSize: Math.max(6, Math.round((ann.radius || 10) * 0.85))}
                    : {...ann};
            void callbacks
                .sampleMosaic(rectSnap, sampleSpec)
                .then(tiles => {
                    if (destroyed) return;
                    if (mosaicInFlight.get(sampleSpec.id) === key) mosaicInFlight.delete(sampleSpec.id);
                    // Only commit if the annotation still exists with the exact same geometry key.
                    const current = visibleAnnotations().find(a => a.id === sampleSpec.id);
                    if (!current || (current.type !== 'mosaic' && current.type !== 'blur')) return;
                    if (mosaicKey(r, current) !== key) return;
                    if (tiles.length > 0) {
                        mosaicCache.set(sampleSpec.id, {key, tiles});
                        if (canvas.visible) canvas.queue_repaint();
                    }
                })
                .catch(() => {
                    if (mosaicInFlight.get(sampleSpec.id) === key) mosaicInFlight.delete(sampleSpec.id);
                });
        }
        if (triggered) lastMosaicSampleUs = nowUs;
    }

    function visibleAnnotations(): Annotation[] {
        const base = editor?.existing
            ? history.items.filter(a => a.id !== editor?.existing?.id)
            : history.items;
        if (resizingAnn) {
            return base.map(a => (a.id === resizingAnn!.id ? resizingAnn!.current : a));
        }
        if (movingAnn) {
            return base.map(a => (a.id === movingAnn!.id ? movingAnn!.base : a));
        }
        return draft ? [...base, draft] : base;
    }

    canvas.connect('repaint', area => {
        const cr = area.get_context();
        try {
            const list = visibleAnnotations();
            const mosaicTilesById = new Map<number, MosaicTile[]>();
            for (const ann of list) {
                if (ann.type === 'mosaic' || ann.type === 'blur') {
                    const cached = mosaicCache.get(ann.id);
                    if (cached && cached.key === mosaicKey(r, ann)) mosaicTilesById.set(ann.id, cached.tiles);
                }
            }
            const region = !lockedImage ? crop(r, frame) : null;
            const pxScaleX = region && r.width > 0 ? region.pixels.width / r.width : 1;
            const pxScaleY = region && r.height > 0 ? region.pixels.height / r.height : 1;
            renderAnnotations(cr, list, {
                scaleX: 1,
                scaleY: 1,
                selectedId,
                mosaicTilesById,
                canvasSize: {width: r.width, height: r.height},
                pixelScaleX: pxScaleX,
                pixelScaleY: pxScaleY,
            });
        } finally {
            cr.$dispose();
        }
    });

    // --- Zero-copy GPU Magnifier ---
    const magnifierView = createSelectionMagnifier(root, bounds, monitors, options.snapshotContent);
    const magnifier = magnifierView.actor;

    function updateMagnifier() {
        const visible =
            (options.showMagnifier && (!r.width || !r.height || Boolean(drag))) || tool === 'picker';
        magnifierView.update({visible, pointer, tool, lastPickedHex, contrastAnchorHex, colorFormat});
    }

    const controls = createToolbar(root, monitors, tr, {
        editMode,
        invoke(action) {
            if (busy || ocr || qrPanel) return;
            closeContextMenu();
            try {
                if (editor && !finishText(true)) return;
                action();
            } catch {
                fail();
            }
        },
        tool: setTool,
        color: setColor,
        size: setSize,
        arrowStyle: setArrowStyle,
        arrowRouting: setArrowRouting,
        toggleTextPill,
        toggleHelp,
        record: options.canRecord ? () => triggerExport('record') : undefined,
        setAspect: setAspectPreset,
        cycleFrame: () => { cycleFramePreset(); },
        applyPreset(preset) {
            color = preset.color;
            strokeWidth = preset.strokeWidth;
            if (selectedId != null) {
                const target = history.items.find(a => a.id === selectedId);
                if (target) {
                    let next = recolorAnnotation(target, color);
                    if ('strokeWidth' in next && next.type !== 'highlighter')
                        next = {...next, strokeWidth};
                    if (next !== target)
                        history.commit(history.items.map(a => (a.id === selectedId ? next : a)));
                }
            }
            repaint();
        },
        undo: doUndo,
        redo: doRedo,
        remove: doDeleteSelected,
        extract: extractText,
        scanQr: callbacks.scanQr ? scanQrCodes : undefined,
        scroll: () => triggerExport('scroll'),
        pin: () => triggerExport('pin'),
        copy: () => triggerExport('copy'),
        save: () => triggerExport('save'),
        cancel: stop,
    });
    const toolbar = controls.bar;

    // Keep caption label as the last child of root.
    const label = new St.Label({style_class: 'snapin-caption'});
    root.add_child(label);

    let repeatBar: St.BoxLayout | undefined;
    function restoreLastSelection(): boolean {
        if (
            editingPin ||
            !lastSelection ||
            busy ||
            ocr ||
            editor ||
            drag ||
            draft ||
            movingAnn ||
            history.items.length > 0
        )
            return false;
        closeContextMenu();
        controls.dismiss();
        selectedId = null;
        r = {...lastSelection};
        draw();
        return true;
    }
    if (lastSelection) {
        repeatBar = new St.BoxLayout({
            name: 'snapin-repeat-bar',
            style_class: 'snapin-toolbar snapin-repeat-bar',
            reactive: true,
            visible: false,
        });
        const repeatBtn = iconButton(
            'repeat',
            tr('Repeat Last Selection') + '  R',
            tr('Repeat Last Selection') + '  R',
        );
        repeatBtn.connect('clicked', () => {
            restoreLastSelection();
        });
        repeatBar.add_child(repeatBtn);
        root.add_child(repeatBar);
    }

    function closeContextMenu() {
        if (!contextMenu) return;
        contextMenu.destroy();
        contextMenu = undefined;
    }

    function openContextMenu(x: number, y: number) {
        closeContextMenu();
        const items: [string, () => void][] = editingPin ? [
            [tr('Apply'), () => triggerExport('pin')],
            [tr('Undo'), doUndo],
            [tr('Redo'), doRedo],
            [tr('Cancel'), stop],
        ] : lockedImage ? [
            [tr('Copy'), () => triggerExport('copy')],
            [tr('Save As'), () => triggerExport('save')],
            [tr('Pin to Screen'), () => triggerExport('pin')],
            [tr('Extract Text'), extractText],
            ...(callbacks.scanQr ? [[tr('Scan QR / Barcode'), scanQrCodes] as [string, () => void]] : []),
            [tr('Undo'), doUndo],
            [tr('Redo'), doRedo],
            [tr('Cancel'), stop],
        ] : [
            [tr('Copy'), () => triggerExport('copy')],
            [tr('Save As'), () => triggerExport('save')],
            [tr('Pin to Screen'), () => triggerExport('pin')],
            [tr('Extract Text'), extractText],
            ...(callbacks.scanQr ? [[tr('Scan QR / Barcode'), scanQrCodes] as [string, () => void]] : []),
            [tr('Color Picker'), () => void sampleColorAt(x, y)],
            ...(selectedId != null
                ? [
                      [tr('Duplicate'), () => { duplicateSelected(); }] as [string, () => void],
                      [tr('Bring Forward'), () => { reorderSelected('forward'); }] as [string, () => void],
                      [tr('Send Backward'), () => { reorderSelected('backward'); }] as [string, () => void],
                  ]
                : []),
            [tr('Undo'), () => doUndo()],
            [tr('Redo'), () => doRedo()],
            [tr('Cancel'), () => stop()],
        ];
        contextMenu = mountContextMenu(root, label, monitors, x, y, items, closeContextMenu);
    }

    async function sampleColorAt(x: number, y: number): Promise<string | null> {
        const request = ++sampleId;
        const hex = await pickColor(x, y);
        if (destroyed || busy || request !== sampleId) return null;
        if (hex) {
            lastPickedHex = hex;
            color = hex;
            const formatted = formatColor(hex, colorFormat);
            copyText(formatted);
            updateMagnifier();
            repaint();
            return formatted;
        }
        return null;
    }

    function cycleColorFormat(): ColorFormat {
        colorFormat = nextColorFormat(colorFormat);
        updateMagnifier();
        return colorFormat;
    }

    function setSize(kind: ToolKind, value: number) {
        if (kind === 'text') fontSize = value;
        else if (kind === 'highlighter') highlightWidth = value;
        else strokeWidth = value;
        const selected = history.items.find(a => a.id === selectedId);
        if (selected?.type === kind) {
            let changed: Annotation | undefined;
            if ('fontSize' in selected && selected.fontSize !== value) changed = {...selected, fontSize: value};
            if ('strokeWidth' in selected && selected.strokeWidth !== value) changed = {...selected, strokeWidth: value};
            if (changed) history.commit(history.items.map(a => a.id === selectedId ? changed : a));
        }
        repaint();
    }

    function setArrowStyle(nextStyle: ArrowStyle) {
        arrowStyle = nextStyle;
        const selected = history.items.find(a => a.id === selectedId);
        if (selected?.type === 'arrow' && (selected.style ?? 'solid') !== nextStyle) {
            history.commit(
                history.items.map(a => (a.id === selectedId ? {...selected, style: nextStyle} : a)),
            );
        }
        repaint();
    }

    function setArrowRouting(nextRouting: ArrowRouting) {
        arrowRouting = nextRouting;
        const selected = history.items.find(a => a.id === selectedId);
        if (selected?.type === 'arrow' && (selected.routing ?? 'straight') !== nextRouting) {
            const updated =
                nextRouting === 'curved'
                    ? {...selected, routing: nextRouting}
                    : {...selected, routing: nextRouting, cx: undefined, cy: undefined};
            history.commit(history.items.map(a => (a.id === selectedId ? updated : a)));
        }
        repaint();
    }

    function toggleHelp() {
        if (cheatSheet) {
            cheatSheet.destroy();
            cheatSheet = undefined;
            return;
        }
        const m = r.width > 0 && r.height > 0 ? selectionMonitor(r, monitors) : monitors[0];
        cheatSheet = openCheatSheet(root, m, 'selection', tr, () => {
            cheatSheet?.destroy();
            cheatSheet = undefined;
        });
    }

    function toggleTextPill() {
        const selected = history.items.find(a => a.id === selectedId);
        if (selected?.type === 'text') {
            const nextPill = !selected.pill;
            textPill = nextPill;
            history.commit(
                history.items.map(a => (a.id === selectedId ? {...selected, pill: nextPill} : a)),
            );
        } else {
            textPill = !textPill;
        }
        repaint();
    }

    function setAspectPreset(preset: AspectPreset) {
        aspectPreset = preset;
        const ratio = aspectRatioValue(preset);
        if (!lockedImage && ratio && r.width > 0 && r.height > 0) {
            const mon = selectionMonitor(r, monitors);
            r = fitRectToAspect(r, ratio, mon);
        }
        draw();
    }

    function setFramePreset(preset: FramePresetId) {
        if (editingPin) return;
        framePreset = preset;
        draw();
    }

    function cycleFramePreset(): FramePresetId {
        if (editingPin) return 'none';
        framePreset = nextFramePreset(framePreset);
        draw();
        return framePreset;
    }

    function duplicateSelected(): number | null {
        if (selectedId == null || !r.width || !r.height) return null;
        const target = history.items.find(a => a.id === selectedId);
        if (!target) return null;
        const id = nextAnnId++;
        const copyAnn = duplicateAnnotation(target, id, {width: r.width, height: r.height}, 16);
        history.commit([...history.items, copyAnn]);
        selectedId = id;
        repaint();
        return id;
    }

    function reorderSelected(dir: LayerDirection): boolean {
        if (selectedId == null) return false;
        const next = reorderAnnotation(history.items, selectedId, dir);
        if (!next) return false;
        history.commit(next);
        repaint();
        return true;
    }

    function repaint(throttleMosaic = false) {
        if (!draft && !movingAnn && !resizingAnn) controls.refresh({
            rect: r, tool, color, strokeWidth, highlightWidth, fontSize, arrowStyle, arrowRouting, textPill,
            aspectPreset, framePreset, recentStyles,
            editing: Boolean(editor),
            selected: history.items.find(a => a.id === selectedId),
            canUndo: history.canUndo, canRedo: history.canRedo,
        });
        ensureMosaicPreviews(visibleAnnotations(), throttleMosaic);
        updateMagnifier();
        if (canvas.visible) canvas.queue_repaint();
    }

    function setTool(next: ToolKind) {
        tool = next;
        if (next !== 'select') selectedId = null;
        repaint();
    }

    function setColor(hex: string) {
        color = hex;
        if (selectedId != null) {
            const target = history.items.find(a => a.id === selectedId);
            if (target && target.type !== 'mosaic' && target.type !== 'blur' && target.type !== 'spotlight' && target.color !== hex) {
                history.commit(history.items.map(a => (a.id === selectedId ? recolorAnnotation(a, hex) : a)));
            }
        }
        repaint();
    }

    function doUndo() {
        if (history.undo() !== null) {
            if (selectedId != null && !history.items.some(a => a.id === selectedId)) selectedId = null;
            repaint();
        }
    }

    function doRedo() {
        if (history.redo() !== null) {
            if (selectedId != null && !history.items.some(a => a.id === selectedId)) selectedId = null;
            repaint();
        }
    }

    function doDeleteSelected() {
        if (selectedId == null) return;
        const next = history.items.filter(a => a.id !== selectedId);
        if (next.length !== history.items.length) {
            selectedId = null;
            history.commit(next);
            repaint();
        }
    }

    function extractText() {
        if (editingPin || ocr || qrPanel || busy || editor || drag || draft || movingAnn || !r.width || !r.height || (!lockedImage && !crop(r, frame))) return;
        closeContextMenu();
        sampleId++;
        controls.hide();
        magnifier.hide();
        label.hide();
        root.grab_key_focus();
        const close = () => {
            if (!ocr || destroyed) return;
            const old = ocr;
            ocr = undefined;
            root.grab_key_focus();
            old.panel.destroy();
            label.show();
            draw();
        };
        ocr = openOcrPanel(root, r, monitors, tr, {
            language: options.ocrLanguage,
            read: (language, job) => callbacks.extract({...r}, history.items.map(cloneAnnotation), language, job),
            ai: callbacks.ai,
            saveText: callbacks.saveOcrText,
            close,
            copy: text => {
                copyText(text);
                callbacks.rememberSelection?.({...r});
                stop();
            },
            pin: () => { close(); triggerExport('pin'); },
        });
    }

    function scanQrCodes() {
        if (editingPin || !callbacks.scanQr || ocr || qrPanel || busy || editor || drag || draft || movingAnn || !r.width || !r.height || (!lockedImage && !crop(r, frame))) return;
        closeContextMenu();
        sampleId++;
        controls.hide();
        magnifier.hide();
        label.hide();
        root.grab_key_focus();
        const close = () => {
            if (!qrPanel || destroyed) return;
            const old = qrPanel;
            qrPanel = undefined;
            root.grab_key_focus();
            old.panel.destroy();
            label.show();
            draw();
        };
        qrPanel = openQrPanel(root, r, monitors, tr, {
            scan: job => callbacks.scanQr!({...r}, history.items.map(cloneAnnotation), job),
            close,
            copy: text => {
                copyText(text);
                callbacks.rememberSelection?.({...r});
                stop();
            },
        });
    }

    function triggerExport(action: ExportAction) {
        if (busy) return;
        closeContextMenu();
        if (!r.width || !r.height || !crop(r, frame)) return;
        busy = true;
        void submit({
            rect: {...r},
            annotations: history.items.map(cloneAnnotation),
            framePreset,
            action,
        }).finally(() => {
            busy = false;
        });
    }

    function commitText(origin: Point, text: string, existing?: TextAnnotation, stepTarget?: StepAnnotation) {
        text = text.replace(/\r\n/g, '\n');
        if (stepTarget) {
            const note = text.replace(/\n+/g, ' ').trim();
            if (note !== (stepTarget.note ?? '')) {
                history.commit(
                    history.items.map(a =>
                        a.id === stepTarget.id ? {...stepTarget, note: note || undefined} : a,
                    ),
                );
            }
            selectedId = stepTarget.id;
        } else if (existing) {
            if (text !== existing.text) {
                history.commit(text ? history.items.map(a => a.id === existing.id ? {...existing, text} : a)
                    : history.items.filter(a => a.id !== existing.id));
            }
            selectedId = text ? existing.id : null;
        } else if (text.trim()) {
            selectedId = nextAnnId++;
            history.commit([...history.items, {id: selectedId, type: 'text', ...origin, text, color, fontSize, pill: textPill || undefined}]);
        }
        repaint();
    }

    function finishText(confirm: boolean): boolean {
        if (!editor) return true;
        const {entry, origin, existing, stepTarget} = editor;
        if (hasPreedit(entry.clutter_text)) return false;
        const text = entry.get_text();
        editor = undefined;
        root.grab_key_focus();
        entry.destroy();
        if (confirm) commitText(origin, text, existing, stepTarget);
        draw();
        return true;
    }

    function openTextEditor(localPos: Point, existing?: TextAnnotation, stepTarget?: StepAnnotation) {
        if (busy || editor) return;
        const size = stepTarget ? Math.max(12, Math.round(stepTarget.radius * 0.92)) : (existing?.fontSize ?? fontSize);
        const origin = stepTarget
            ? {x: Math.round(stepTarget.x + stepTarget.radius + 8), y: Math.round(stepTarget.y - size * 0.8)}
            : existing
              ? {x: existing.x, y: existing.y}
              : {
                    x: clamp(localPos.x, 0, Math.max(0, r.width - size)),
                    y: clamp(localPos.y, 0, Math.max(0, r.height - Math.ceil(size * 1.3))),
                };
        const x = r.x + origin.x, y = r.y + origin.y;
        const monitor = monitors.find(m => x >= m.x && x < m.x+m.width && y >= m.y && y < m.y+m.height) ?? monitors[0];
        const ink = stepTarget ? '#ffffff' : (existing?.color ?? color);
        const rgb = parseHexColor(ink);
        const lightBackground = !stepTarget && rgb.r * 0.299 + rgb.g * 0.587 + rgb.b * 0.114 < 0.36;
        const entry = new St.Entry({
            style_class: 'snapin-inline-text',
            style: `font-size: ${size}px; color: ${ink};` +
                (lightBackground ? 'background-color: #f4f7fb; caret-color: #11161f;' : ''),
            accessible_name: stepTarget ? tr('Step Note') : tr('Add Text'),
            can_focus: true, reactive: true,
        });
        editor = {entry, origin, existing, stepTarget};
        selectedId = null;
        root.add_child(entry);
        const input = entry.clutter_text;
        input.set_single_line_mode(Boolean(stepTarget));
        input.set_activatable(false);
        input.set_line_wrap(false);
        input.set_ellipsize(0);
        entry.set_text(stepTarget ? (stepTarget.note ?? '') : (existing?.text ?? ''));
        input.set_cursor_position(-1);
        function layoutEditor() {
            if (editor?.entry !== entry) return;
            const [, natural] = input.get_preferred_width(-1);
            const width = Math.min(monitor.width - 16, Math.max(140, Math.ceil(natural) + 28));
            entry.set_width(width);
            const [, height] = entry.get_preferred_height(width);
            entry.set_position(
                clamp(x - 7, monitor.x + 4, monitor.x + monitor.width - width - 4),
                clamp(y - 5, monitor.y + 4, Math.max(monitor.y + 4, monitor.y + monitor.height - height - 4)),
            );
        }
        const hasCandidates = showCandidates(root, entry, monitors);
        input.connect('text-changed', layoutEditor);
        input.connect('key-press-event', (_, e) => {
            if (!editor) return Clutter.EVENT_PROPAGATE;
            const key = e.get_key_symbol();
            if (hasPreedit(input)) {
                // Clutter.Text forwards keys to the IM in its default handler.
                // Let Fcitx handle Esc and Enter before any capture shortcuts.
                if (key === Clutter.KEY_F3) return Clutter.EVENT_STOP;
                if (!hasCandidates() && (key === Clutter.KEY_Return || key === Clutter.KEY_KP_Enter))
                    return Clutter.EVENT_STOP;
                return Clutter.EVENT_PROPAGATE;
            }
            const ctrl = Boolean(e.get_state() & Clutter.ModifierType.CONTROL_MASK);
            if (key === Clutter.KEY_Escape) finishText(false);
            else if ((ctrl || stepTarget) && (key === Clutter.KEY_Return || key === Clutter.KEY_KP_Enter)) finishText(true);
            else if (ctrl && (key === Clutter.KEY_e || key === Clutter.KEY_E)) {
                // Explicit GTK fallback for input methods unavailable to Shell.
                const text = entry.get_text();
                finishText(false);
                busy = true;
                void editText(text).then(result => {
                    if (destroyed) return;
                    busy = false;
                    if (result !== null) commitText(origin, result, existing, stepTarget);
                    else {
                        openTextEditor(origin, existing, stepTarget);
                        editor?.entry.set_text(text);
                    }
                }).catch(fail);
            } else if (key === Clutter.KEY_F3 && !(e.get_state() & pinModifiers)) {
                finishText(true);
                triggerExport('pin');
            } else return Clutter.EVENT_PROPAGATE;
            return Clutter.EVENT_STOP;
        });
        input.grab_key_focus();
        layoutEditor();
        draw();
    }

    let preview: {rect: Rect; kind: 'window' | 'screen'} | null = null;
    let previewMonitor: Rect | undefined;
    function draw(hoverOnly = false) {
        const full = r.width > 0 && r.height > 0;
        const next = !full && !drag ? hoverTarget(options.windows, monitors, pointer, bounds) : null;
        const m = full ? selectionMonitor(r, monitors) : monitors.find(mon =>
            pointer.x >= mon.x && pointer.x < mon.x + mon.width &&
            pointer.y >= mon.y && pointer.y < mon.y + mon.height) ?? monitors[0];
        if (hoverOnly && m === previewMonitor && next?.kind === preview?.kind &&
            next?.rect.x === preview?.rect.x && next?.rect.y === preview?.rect.y &&
            next?.rect.width === preview?.rect.width && next?.rect.height === preview?.rect.height) {
            updateMagnifier();
            return;
        }
        preview = next;
        previewMonitor = m;
        const armed = drag?.window;
        const {x, y, width: w, height: h} = armed ?? preview?.rect ?? r;
        if (preview || armed) border.add_style_class_name('snapin-window-preview');
        else border.remove_style_class_name('snapin-window-preview');
        place(masks[0], 0, 0, bounds.width, y);
        place(masks[1], 0, y, x, h);
        place(masks[2], x + w, y, bounds.width - x - w, h);
        place(masks[3], 0, y + h, bounds.width, bounds.height - y - h);
        place(border, x, y, w, h);
        place(canvas, x, y, full ? w : 0, h);
        handles.forEach((handle, i) => {
            const a = anchor(r, handle);
            place(dots[i], Math.round(a.x) - 4, Math.round(a.y) - 4, full && !lockedImage ? 9 : 0, 9);
        });

        const region = crop(r, frame);
        if (editor) label.text = tr('Enter for new line   ·   Ctrl+Enter to confirm   ·   Esc to cancel text   ·   Ctrl+E for external editor');
        else if (editingPin) label.text = tr('Edit Pin   ·   Enter to apply   ·   Esc to cancel');
        else if (lockedImage) label.text = tr('Annotate Image   ·   Enter to copy   ·   F3 to pin   ·   Esc to cancel');
        else if (preview?.kind === 'window') label.text = tr('Click to select window   ·   Drag to select area   ·   Esc to cancel');
        else if (preview?.kind === 'screen') label.text = tr('Click to select screen   ·   Drag to select area   ·   Esc to cancel');
        else if (!full) label.text = tr('Drag to select   ·   F3 to pin   ·   Enter to copy   ·   Esc to cancel');
        else if (!region) label.text = tr('Select an area on a display');
        else {
            const values = [w, h, region.pixels.width, region.pixels.height];
            let captionText = tr('Logical %1 × %2   ·   PNG %3 × %4 px').replace(/%(\d)/g, (_, i) =>
                String(values[Number(i) - 1]),
            );
            if (aspectPreset !== 'free') captionText += `   ·   ${aspectPreset}`;
            if (framePreset !== 'none') captionText += `   ·   ${tr('Backdrop Frame')}: ${framePresetLabel(framePreset, tr)}`;
            label.text = captionText;
        }

        const showBar = full && !drag && (lockedImage || Boolean(region));
        toolbar.visible = showBar;
        const [, lw] = label.get_preferred_width(-1);
        const [, lh] = label.get_preferred_height(-1);
        const left = full ? x : m.x + (m.width - lw) / 2;
        // Keep the caption off both the selection and the toolbar, including tiny corner selections.
        let top = m.y + 46;
        if (full) {
            const above = y - lh - 14;
            const below = y + h + 14;
            const barFitsBelow = below + 52 <= m.y + m.height;
            if (above >= m.y && (!showBar || barFitsBelow)) top = above;
            else if (showBar && !barFitsBelow && above - 58 >= m.y) top = above - 58;
            else if (!showBar && below + lh <= m.y + m.height) top = below;
            else if (showBar && barFitsBelow && below + 58 + lh <= m.y + m.height) top = below + 58;
            else top = y + 10;
        }
        label.set_position(
            Math.round(clamp(left, m.x, m.x + m.width - lw)),
            Math.round(clamp(top, m.y, m.y + m.height - lh)),
        );
        if (repeatBar) {
            const showRepeat = !full && !drag && !lockedImage;
            repeatBar.visible = showRepeat;
            if (showRepeat) {
                const [, rw] = repeatBar.get_preferred_width(-1);
                const [, rh] = repeatBar.get_preferred_height(rw);
                repeatBar.set_position(
                    Math.round(clamp(m.x + (m.width - rw) / 2, m.x + 8, m.x + m.width - rw - 8)),
                    Math.round(clamp(label.y + lh + 10, m.y + 8, m.y + m.height - rh - 8)),
                );
            }
        }
        repaint();
    }

    function insideSelection(p: Point): boolean {
        return r.width > 0 && r.height > 0 && p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;
    }

    const pinModifiers = Clutter.ModifierType.CONTROL_MASK | Clutter.ModifierType.SHIFT_MASK |
        Clutter.ModifierType.MOD1_MASK | Clutter.ModifierType.SUPER_MASK;

    function isUiOverlayEvent(e: Clutter.Event): boolean {
        const target = eventActor(e);
        if (!target) return false;
        if (editor && (target === editor.entry || editor.entry.contains(target))) return true;
        if (controls.contains(target)) return true;
        if (repeatBar && repeatBar.visible && (target === repeatBar || repeatBar.contains(target))) return true;
        if (contextMenu && (target === contextMenu || contextMenu.contains(target))) return true;
        return false;
    }

    function listen(signal: string, fn: (e: Clutter.Event) => boolean | void) {
        root.connect(signal, (_, e: Clutter.Event) => {
            try {
                if (ocr) {
                    if (signal === 'key-press-event') {
                        if (root.has_key_focus()) ocr.key(e);
                        return Clutter.EVENT_STOP;
                    }
                    const target = eventActor(e);
                    return target && ocr.panel.contains(target) ? Clutter.EVENT_PROPAGATE : Clutter.EVENT_STOP;
                }
                if (qrPanel) {
                    if (signal === 'key-press-event') {
                        qrPanel.key(e);
                        return Clutter.EVENT_STOP;
                    }
                    const target = eventActor(e);
                    return target && qrPanel.panel.contains(target) ? Clutter.EVENT_PROPAGATE : Clutter.EVENT_STOP;
                }
                if (busy) {
                    if (signal === 'key-press-event' && e.get_key_symbol() === Clutter.KEY_Escape) stop();
                    return Clutter.EVENT_STOP;
                }
                if (signal !== 'key-press-event' && isUiOverlayEvent(e)) return Clutter.EVENT_PROPAGATE;
                if (editor) {
                    // Text input owns all keys until confirmed, including IME Enter/Esc.
                    if (signal === 'button-press-event') finishText(true);
                    return Clutter.EVENT_STOP;
                }
                const res = fn(e);
                return res === false ? Clutter.EVENT_PROPAGATE : Clutter.EVENT_STOP;
            } catch {
                fail();
                return Clutter.EVENT_STOP;
            }
        });
    }

    listen('button-press-event', e => {
        pointer = point(e);
        if (controls.dismiss()) return;
        const btn = e.get_button();
        if (btn === 3) {
            if (r.width > 0 && r.height > 0) openContextMenu(pointer.x, pointer.y);
            else stop();
            return;
        }
        if (btn !== 1) return;
        closeContextMenu();

        if (tool === 'picker') {
            if (e.get_state() & Clutter.ModifierType.SHIFT_MASK) {
                void pickColor(pointer.x, pointer.y).then(hex => {
                    if (!destroyed && hex) {
                        contrastAnchorHex = hex;
                        lastPickedHex = hex;
                        updateMagnifier();
                    }
                });
            } else {
                void sampleColorAt(pointer.x, pointer.y);
            }
            return;
        }

        const local: Point = {x: pointer.x - r.x, y: pointer.y - r.y};

        if (r.width > 0 && r.height > 0 && tool !== 'select' && insideSelection(pointer)) {
            if (tool === 'text') {
                const hit = hitAnnotation(history.items, local);
                openTextEditor(local, hit?.type === 'text' ? hit : undefined);
                return;
            }
            if (tool === 'step') {
                const hitStep = hitAnnotation(history.items, local);
                if (hitStep?.type === 'step') {
                    openTextEditor(local, undefined, hitStep);
                    return;
                }
                const id = nextAnnId++;
                const ann: Annotation = {
                    id,
                    type: 'step',
                    x: local.x,
                    y: local.y,
                    number: nextStepNumber(history.items),
                    radius: 14,
                    color,
                };
                history.commit([...history.items, ann]);
                selectedId = id;
                repaint();
                return;
            }
            const id = nextAnnId++;
            if (tool === 'rect') {
                draft = {id, type: 'rect', x: local.x, y: local.y, width: 0, height: 0, color, strokeWidth};
            } else if (tool === 'ellipse') {
                draft = {id, type: 'ellipse', x: local.x, y: local.y, width: 0, height: 0, color, strokeWidth};
            } else if (tool === 'arrow') {
                draft = {
                    id,
                    type: 'arrow',
                    x1: local.x,
                    y1: local.y,
                    x2: local.x,
                    y2: local.y,
                    color,
                    strokeWidth,
                    style: arrowStyle,
                    routing: arrowRouting,
                };
            } else if (tool === 'loupe') {
                draft = {id, type: 'loupe', x: local.x, y: local.y, radius: 36, zoom: 2, color, strokeWidth};
            } else if (tool === 'measure') {
                draft = {id, type: 'measure', x1: local.x, y1: local.y, x2: local.x, y2: local.y, color, strokeWidth};
            } else if (tool === 'pen') {
                draft = {id, type: 'pen', points: [local], color, strokeWidth};
            } else if (tool === 'highlighter') {
                draft = {id, type: 'highlighter', points: [local], color, strokeWidth: highlightWidth};
            } else if (tool === 'spotlight') {
                draft = {id, type: 'spotlight', x: local.x, y: local.y, width: 0, height: 0};
            } else if (tool === 'mosaic') {
                draft = {id, type: 'mosaic', x: local.x, y: local.y, width: 0, height: 0, blockSize: mosaicBlock};
            } else if (tool === 'blur') {
                draft = {id, type: 'blur', x: local.x, y: local.y, width: 0, height: 0, radius: 10};
            } else if (tool === 'redact') {
                draft = {id, type: 'redact', x: local.x, y: local.y, width: 0, height: 0, color};
            }
            repaint();
            return;
        }

        const mode = lockedImage ? 'move' : hit(r, pointer);
        if (tool === 'select' && mode === 'move' && insideSelection(pointer)) {
            if (selectedId != null) {
                const selectedAnn = history.items.find(a => a.id === selectedId);
                if (selectedAnn) {
                    const handle = hitAnnotationHandle(selectedAnn, local);
                    if (handle) {
                        resizingAnn = {
                            id: selectedAnn.id,
                            handle,
                            orig: cloneAnnotation(selectedAnn),
                            current: cloneAnnotation(selectedAnn),
                            moved: false,
                        };
                        repaint();
                        return;
                    }
                }
            }
            const hitAnn = hitAnnotation(history.items, local);
            if (hitAnn) {
                const sample: ClickSample = {timeUs: GLib.get_monotonic_time(), x: pointer.x, y: pointer.y};
                if (
                    hitAnn.type === 'text' &&
                    lastAnnClick?.id === hitAnn.id &&
                    isDoubleClick(lastAnnClick.sample, sample)
                ) {
                    lastAnnClick = undefined;
                    openTextEditor(local, hitAnn);
                    return;
                }
                if (
                    hitAnn.type === 'step' &&
                    lastAnnClick?.id === hitAnn.id &&
                    isDoubleClick(lastAnnClick.sample, sample)
                ) {
                    lastAnnClick = undefined;
                    openTextEditor(local, undefined, hitAnn);
                    return;
                }
                lastAnnClick = {id: hitAnn.id, sample};
                selectedId = hitAnn.id;
                movingAnn = {id: hitAnn.id, base: cloneAnnotation(hitAnn), fromLocal: local, moved: false};
                repaint();
                return;
            }
            selectedId = null;
        }

        if (lockedImage || (mode === 'new' && history.items.length > 0)) {
            selectedId = null;
            repaint();
            return;
        }

        selectedId = null;
        const window = !r.width && !r.height ? hoverTarget(options.windows, monitors, pointer, bounds)?.rect ?? null : null;
        drag = {r, from: pointer, mode, window};
        if (!window) r = adjust(r, drag.mode, pointer, pointer, bounds);
        draw();
    });

    function motion(e: Clutter.Event) {
        pointer = point(e);
        const shiftHeld = Boolean(e.get_state() & Clutter.ModifierType.SHIFT_MASK);
        const local: Point = {
            x: clamp(pointer.x - r.x, 0, r.width),
            y: clamp(pointer.y - r.y, 0, r.height),
        };

        if (draft) {
            setCursor(root, tool === 'text' ? 'text' : 'crosshair');
            if (
                draft.type === 'rect' ||
                draft.type === 'ellipse' ||
                draft.type === 'mosaic' ||
                draft.type === 'blur' ||
                draft.type === 'redact' ||
                draft.type === 'spotlight'
            ) {
                const startPt =
                    (draft as unknown as {_origin?: Point})._origin ??
                    ((draft as unknown as {_origin?: Point})._origin = {x: draft.x, y: draft.y});
                const nr = shiftHeld
                    ? constrainSquareRect(startPt, local, {width: r.width, height: r.height})
                    : normalizeRect(startPt, local, {width: r.width, height: r.height});
                draft.x = nr.x;
                draft.y = nr.y;
                draft.width = nr.width;
                draft.height = nr.height;
            } else if (draft.type === 'arrow' || draft.type === 'measure') {
                const pt = shiftHeld
                    ? snapAnglePoint({x: draft.x1, y: draft.y1}, local, 15, {width: r.width, height: r.height})
                    : local;
                draft.x2 = pt.x;
                draft.y2 = pt.y;
            } else if (draft.type === 'loupe') {
                const maxR = Math.max(24, Math.min(r.width, r.height) / 2);
                draft.radius = clamp(Math.round(Math.hypot(local.x - draft.x, local.y - draft.y)), 24, maxR);
            } else if (draft.type === 'pen' || draft.type === 'highlighter') {
                const last = draft.points[draft.points.length - 1];
                if (!last || Math.hypot(local.x - last.x, local.y - last.y) >= 2)
                    draft.points.push(local);
            }
            repaint(draft.type === 'mosaic' || draft.type === 'blur');
            return;
        }

        if (resizingAnn) {
            const h = resizingAnn.handle;
            setCursor(root, h === 'start' || h === 'end' || h === 'mid' || h === 'edge' ? 'crosshair' : h);
            resizingAnn.current = resizeAnnotationHandle(resizingAnn.orig, h, local, {width: r.width, height: r.height});
            resizingAnn.moved = true;
            repaint(resizingAnn.current.type === 'mosaic' || resizingAnn.current.type === 'blur');
            return;
        }

        if (movingAnn) {
            setCursor(root, 'move');
            const orig = history.items.find(a => a.id === movingAnn!.id);
            if (orig) {
                const dx = local.x - movingAnn.fromLocal.x;
                const dy = local.y - movingAnn.fromLocal.y;
                if (Math.hypot(dx, dy) > 1) movingAnn.moved = true;
                movingAnn.base = moveAnnotation(orig, dx, dy, {width: r.width, height: r.height});
                repaint(movingAnn.base.type === 'mosaic' || movingAnn.base.type === 'blur');
            }
            return;
        }

        if (tool === 'select' && selectedId != null && insideSelection(pointer)) {
            const selectedAnn = history.items.find(a => a.id === selectedId);
            const handle = selectedAnn ? hitAnnotationHandle(selectedAnn, local) : null;
            if (handle) {
                setCursor(root, handle === 'start' || handle === 'end' || handle === 'mid' || handle === 'edge' ? 'crosshair' : handle);
                updateMagnifier();
                return;
            }
        }

        if (tool !== 'select' && (insideSelection(pointer) || tool === 'picker')) {
            setCursor(root, tool === 'text' ? 'text' : 'crosshair');
        } else {
            setCursor(root, lockedImage ? 'default' : cursors[drag?.mode ?? hit(r, pointer)]);
        }

        if (!drag) {
            if (!r.width && !r.height) draw(true);
            else updateMagnifier();
            return;
        }
        // Tolerate minor hand jitter on click; exceeding the threshold always commits to a custom drag.
        if (drag.window && !isClickJitter(drag.from, pointer)) drag.window = null;
        if (!drag.window) {
            const ratio = aspectRatioValue(aspectPreset) ?? (shiftHeld ? 1 : null);
            r = ratio
                ? adjustConstrained(drag.r, drag.mode, drag.from, pointer, bounds, ratio)
                : adjust(drag.r, drag.mode, drag.from, pointer, bounds);
        }
        draw();
    }

    listen('motion-event', motion);
    listen('button-release-event', e => {
        if (e.get_button() !== 1) return;
        if (draft) {
            motion(e);
            const finished = draft;
            draft = null;
            delete (finished as unknown as {_origin?: Point})._origin;
            const valid =
                finished.type === 'pen' || finished.type === 'highlighter'
                    ? finished.points.length >= 1
                    : finished.type === 'arrow' || finished.type === 'measure'
                      ? Math.hypot(finished.x2 - finished.x1, finished.y2 - finished.y1) >= 3
                      : finished.type === 'text'
                        ? finished.text.length > 0
                        : finished.type === 'step' || finished.type === 'loupe'
                          ? true
                          : finished.width >= 2 && finished.height >= 2;
            if (valid) {
                history.commit([...history.items, finished]);
                selectedId = finished.id;
                if (
                    finished.type === 'rect' ||
                    finished.type === 'ellipse' ||
                    finished.type === 'arrow' ||
                    finished.type === 'measure' ||
                    finished.type === 'pen'
                ) {
                    rememberStyleCombo(finished.color, finished.strokeWidth);
                }
            }
            repaint();
            return;
        }
        if (resizingAnn) {
            motion(e);
            const finishedResize = resizingAnn;
            resizingAnn = null;
            if (finishedResize.moved) {
                history.commit(
                    history.items.map(a => (a.id === finishedResize.id ? finishedResize.current : a)),
                );
            }
            repaint();
            return;
        }
        if (movingAnn) {
            motion(e);
            const finishedMove = movingAnn;
            movingAnn = null;
            if (finishedMove.moved) {
                history.commit(
                    history.items.map(a => (a.id === finishedMove.id ? finishedMove.base : a)),
                );
            }
            repaint();
            return;
        }
        if (drag) {
            motion(e);
            if (drag.window) r = drag.window;
            else if (!r.width || !r.height) r = {x: 0, y: 0, width: 0, height: 0};
            drag = undefined;
            draw();
        }
    });

    listen('key-press-event', e => {
        const k = e.get_key_symbol();
        if (tool === 'picker' && !contextMenu && !drag && !draft && !movingAnn && !resizingAnn &&
            (k === Clutter.KEY_Tab || k === Clutter.KEY_ISO_Left_Tab)) {
            cycleColorFormat();
            return;
        }
        if (!contextMenu && !drag && !draft && !movingAnn && !resizingAnn &&
            controls.navigate(k, Boolean(e.get_state() & Clutter.ModifierType.SHIFT_MASK))) return;
        if (k === Clutter.KEY_Escape) {
            if (cheatSheet) {
                cheatSheet.destroy();
                cheatSheet = undefined;
                return;
            }
            if (controls.dismiss()) return;
            if (contextMenu) {
                closeContextMenu();
                return;
            }
            stop();
            return;
        }
        if (k === Clutter.KEY_question && !drag && !draft && !movingAnn && !resizingAnn) {
            toggleHelp();
            return;
        }
        if (cheatSheet) return;
        if (drag || draft || movingAnn || resizingAnn) return;

        const state = e.get_state();
        const ctrl = (state & Clutter.ModifierType.CONTROL_MASK) !== 0;
        const shift = (state & Clutter.ModifierType.SHIFT_MASK) !== 0;
        const alt = (state & Clutter.ModifierType.MOD1_MASK) !== 0;

        if (!(state & pinModifiers) && (k === Clutter.KEY_r || k === Clutter.KEY_R)) {
            restoreLastSelection();
            return;
        }
        if (!(state & pinModifiers) && (k === Clutter.KEY_o || k === Clutter.KEY_O)) {
            extractText();
            return;
        }
        if (!(state & pinModifiers) && (k === Clutter.KEY_q || k === Clutter.KEY_Q)) {
            scanQrCodes();
            return;
        }
        if (!editingPin && !(state & pinModifiers) && (k === Clutter.KEY_b || k === Clutter.KEY_B)) {
            cycleFramePreset();
            return;
        }
        if (ctrl && !shift && !alt && (k === Clutter.KEY_d || k === Clutter.KEY_D) && selectedId != null) {
            duplicateSelected();
            return;
        }
        if (!ctrl && !alt && k === Clutter.KEY_bracketleft && selectedId != null) {
            reorderSelected('backward');
            return;
        }
        if (!ctrl && !alt && k === Clutter.KEY_bracketright && selectedId != null) {
            reorderSelected('forward');
            return;
        }
        if (!lockedImage && !ctrl && !alt && (k === Clutter.KEY_c || k === Clutter.KEY_C)) {
            if (shift) {
                void pickColor(pointer.x, pointer.y).then(hex => {
                    if (!destroyed && hex) {
                        contrastAnchorHex = hex;
                        lastPickedHex = hex;
                        updateMagnifier();
                    }
                });
            } else {
                void sampleColorAt(pointer.x, pointer.y);
            }
            return;
        }
        if (options.singleKeyTools !== false && r.width > 0 && r.height > 0 && !ctrl && !alt && !shift) {
            const singleKeyTools: Record<number, ToolKind> = {
                [Clutter.KEY_v]: 'select',
                [Clutter.KEY_1]: 'rect',
                [Clutter.KEY_2]: 'ellipse',
                [Clutter.KEY_3]: 'arrow',
                [Clutter.KEY_4]: 'pen',
                [Clutter.KEY_5]: 'highlighter',
                [Clutter.KEY_6]: 'step',
                [Clutter.KEY_7]: 'text',
                [Clutter.KEY_8]: 'loupe',
                [Clutter.KEY_9]: 'measure',
                [Clutter.KEY_u]: 'redact',
                [Clutter.KEY_s]: 'spotlight',
            };
            if (k === Clutter.KEY_m) {
                setTool(tool === 'mosaic' ? 'blur' : 'mosaic');
                return;
            }
            const mappedTool = singleKeyTools[k];
            if (mappedTool) {
                setTool(mappedTool);
                return;
            }
        }
        if (ctrl && (k === Clutter.KEY_z || k === Clutter.KEY_Z)) {
            if (shift) doRedo();
            else doUndo();
            return;
        }
        if (ctrl && (k === Clutter.KEY_y || k === Clutter.KEY_Y)) {
            doRedo();
            return;
        }
        if (!ctrl && (k === Clutter.KEY_Delete || k === Clutter.KEY_BackSpace) && selectedId != null) {
            doDeleteSelected();
            return;
        }

        const delta = arrows.get(k);
        if (delta && r.width && r.height) {
            const step = shift ? 10 : 1;
            const dx = delta.x * step;
            const dy = delta.y * step;
            if (selectedId != null && !alt) {
                const orig = history.items.find(a => a.id === selectedId);
                if (orig) {
                    const moved = moveAnnotation(orig, dx, dy, {width: r.width, height: r.height});
                    history.commit(history.items.map(a => (a.id === selectedId ? moved : a)));
                    repaint();
                }
            } else if (!lockedImage) {
                r = alt ? resizeRectByDelta(r, dx, dy, bounds) : adjust(r, 'move', {x: 0, y: 0}, {x: dx, y: dy}, bounds);
                draw();
            }
            return;
        }

        if (editingPin) {
            if (k === Clutter.KEY_Return || k === Clutter.KEY_KP_Enter ||
                (k === Clutter.KEY_F3 && !(state & pinModifiers))) triggerExport('pin');
            return;
        }
        if (k === Clutter.KEY_Return || k === Clutter.KEY_KP_Enter || (ctrl && (k === Clutter.KEY_c || k === Clutter.KEY_C))) {
            triggerExport('copy');
            return;
        }
        if (ctrl && (k === Clutter.KEY_s || k === Clutter.KEY_S)) {
            triggerExport('save');
            return;
        }
        // F3 belongs to the selection while the overlay owns keyboard focus.
        if ((k === Clutter.KEY_F3 && !(state & pinModifiers)) ||
            (ctrl && (k === Clutter.KEY_t || k === Clutter.KEY_T))) {
            triggerExport('pin');
        }
    });

    root.connect('destroy', () => setCursor(root, 'default'));
    setCursor(root, lockedImage ? 'default' : 'crosshair');
    draw();

    return {
        get rect() {
            return {...r};
        },
        get lastPickedHex() {
            return lastPickedHex;
        },
        get colorFormat() {
            return colorFormat;
        },
        get arrowStyle() {
            return arrowStyle;
        },
        get arrowRouting() {
            return arrowRouting;
        },
        get textPill() {
            return textPill;
        },
        get aspectPreset() {
            return aspectPreset;
        },
        get framePreset() {
            return framePreset;
        },
        get recentStyles() {
            return recentStyles;
        },
        cycleColorFormat,
        history,
        toolbar,
        canvas,
        magnifier,
        showError(message) {
            label.text = message;
            const m = selectionMonitor(r, monitors);
            const [, lw] = label.get_preferred_width(-1);
            label.set_position(Math.round(clamp(label.x, m.x, m.x + m.width - lw)), label.y);
        },
        setTool,
        setColor,
        setArrowStyle,
        setArrowRouting,
        toggleHelp,
        toggleTextPill,
        setAspectPreset,
        setFramePreset,
        cycleFramePreset,
        duplicateSelected,
        reorderSelected,
        addAnnotation(annSpec) {
            const id = nextAnnId++;
            const ann = {...annSpec, id} as Annotation;
            history.commit([...history.items, ann]);
            selectedId = id;
            repaint();
            return id;
        },
        selectAnnotation(id) {
            selectedId = id;
            repaint();
        },
        pickAt: sampleColorAt,
        scanQr: scanQrCodes,
        undo: doUndo,
        redo: doRedo,
        deleteSelected: doDeleteSelected,
        trigger: triggerExport,
    };
}
