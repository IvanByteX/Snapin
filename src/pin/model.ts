import {clamp, type Rect} from '../capture/geometry.js';
import type {Point} from '../selection/model.js';

export const PIN_LIMITS = {
    maxInputBytes: 20 * 1024 * 1024,
    maxDimension: 8192,
    maxPinPixels: 16_000_000,
    maxTotalPixels: 16_000_000,
    maxPins: 12,
    minZoom: 0.1,
    maxZoom: 8,
    minSize: 32,
    minOpacity: 0.2,
    maxOpacity: 1,
    minClickThroughOpacity: 0.15,
    maxClickThroughOpacity: 0.75,
    defaultClickThroughOpacity: 0.35,
    zoomStep: 1.1,
    opacityStep: 0.1,
    margin: 16,
    cascadeStep: 24,
} as const;

export interface PinGeometry {
    x: number;
    y: number;
    baseWidth: number;
    baseHeight: number;
    zoom: number;
    opacity: number;
}

export interface PinBox {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface MonitorInfo extends Rect {
    scale: number;
}

export type BudgetResult =
    | {ok: true}
    | {ok: false; reason: 'too_large' | 'budget_exhausted'};

export function checkInputSize(inputBytes: number): BudgetResult {
    if (!Number.isFinite(inputBytes) || inputBytes <= 0)
        return {ok: false, reason: 'too_large'};
    if (inputBytes > PIN_LIMITS.maxInputBytes)
        return {ok: false, reason: 'too_large'};
    return {ok: true};
}

export function checkImageDimensions(width: number, height: number): BudgetResult {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)
        return {ok: false, reason: 'too_large'};
    if (width > PIN_LIMITS.maxDimension || height > PIN_LIMITS.maxDimension)
        return {ok: false, reason: 'too_large'};
    if (width * height > PIN_LIMITS.maxPinPixels)
        return {ok: false, reason: 'too_large'};
    return {ok: true};
}

export function checkPinBudget(
    existingPixels: number,
    existingCount: number,
    width: number,
    height: number,
    inputBytes: number,
): BudgetResult {
    const size = checkInputSize(inputBytes);
    if (!size.ok) return size;
    const dims = checkImageDimensions(width, height);
    if (!dims.ok) return dims;
    if (existingCount >= PIN_LIMITS.maxPins)
        return {ok: false, reason: 'budget_exhausted'};
    if (existingPixels + width * height > PIN_LIMITS.maxTotalPixels)
        return {ok: false, reason: 'budget_exhausted'};
    return {ok: true};
}

// Pre-decode budget check for A/B compare pins before allocating RGBA frames or output buffers.
export function checkCompareBudget(
    existingPixels: number,
    existingCount: number,
    widthA: number,
    heightA: number,
    widthB: number,
    heightB: number,
    inFlightPixels = 0,
    inFlightCount = 0,
    existingCompareBufferPixels = 0,
    inFlightCompareBufferPixels = 0,
): BudgetResult {
    const dimA = checkImageDimensions(widthA, heightA);
    if (!dimA.ok) return dimA;
    const dimB = checkImageDimensions(widthB, heightB);
    if (!dimB.ok) return dimB;
    const outW = Math.max(widthA, widthB);
    const outH = Math.max(heightA, heightB);
    const outDim = checkImageDimensions(outW, outH);
    if (!outDim.ok) return outDim;
    const outPixels = outW * outH;
    if (existingCount + inFlightCount >= PIN_LIMITS.maxPins) {
        return {ok: false, reason: 'budget_exhausted'};
    }
    if (existingPixels + inFlightPixels + outPixels > PIN_LIMITS.maxTotalPixels) {
        return {ok: false, reason: 'budget_exhausted'};
    }
    const totalRetainedPixels =
        existingPixels +
        inFlightPixels +
        outPixels +
        existingCompareBufferPixels +
        inFlightCompareBufferPixels +
        widthA * heightA +
        widthB * heightB;
    if (totalRetainedPixels > PIN_LIMITS.maxTotalPixels * 2) {
        return {ok: false, reason: 'budget_exhausted'};
    }
    return {ok: true};
}

// Reserve a caption above and room for both toolbar rows below the image.
export function pinEditorRect(width: number, height: number, monitor: Rect): Rect {
    const availableHeight = Math.max(1, monitor.height - 240);
    const scale = Math.min(1, Math.max(1, monitor.width - 64) / width, availableHeight / height);
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    return {
        x: monitor.x + Math.round((monitor.width - w) / 2),
        y: monitor.y + 68 + Math.round((availableHeight - h) / 2),
        width: w,
        height: h,
    };
}

export function pinSize(baseWidth: number, baseHeight: number, zoom: number): {width: number; height: number} {
    const width = Math.max(1, Math.round(baseWidth * zoom));
    const height = Math.max(1, Math.round(baseHeight * zoom));
    return {width, height};
}

export function pinBox(pin: PinGeometry): PinBox {
    const {width, height} = pinSize(pin.baseWidth, pin.baseHeight, pin.zoom);
    return {x: Math.round(pin.x), y: Math.round(pin.y), width, height};
}

export function findMonitor(monitors: MonitorInfo[], pointer: Point): MonitorInfo {
    return (
        monitors.find(
            m =>
                pointer.x >= m.x &&
                pointer.x < m.x + m.width &&
                pointer.y >= m.y &&
                pointer.y < m.y + m.height,
        ) ?? monitors[0]
    );
}

export function placePin(
    imageWidth: number,
    imageHeight: number,
    pointer: Point,
    monitor: MonitorInfo,
    existingPositions: Point[] = [],
): PinGeometry {
    const scale = Number.isFinite(monitor.scale) && monitor.scale > 0 ? monitor.scale : 1;
    const baseWidth = imageWidth / scale;
    const baseHeight = imageHeight / scale;
    const pad = PIN_LIMITS.margin;
    const maxW = Math.max(1, monitor.width - pad * 2);
    const maxH = Math.max(1, monitor.height - pad * 2);
    const fitZoom = Math.min(1, maxW / baseWidth, maxH / baseHeight);
    const zoom = clamp(fitZoom, PIN_LIMITS.minZoom, PIN_LIMITS.maxZoom);
    const {width, height} = pinSize(baseWidth, baseHeight, zoom);

    const minX = width <= maxW ? monitor.x + pad : monitor.x;
    const maxX = Math.max(minX, width <= maxW ? monitor.x + monitor.width - pad - width : monitor.x + monitor.width - width);
    const minY = height <= maxH ? monitor.y + pad : monitor.y;
    const maxY = Math.max(minY, height <= maxH ? monitor.y + monitor.height - pad - height : monitor.y + monitor.height - height);

    let x = clamp(Math.round(pointer.x - width / 2), minX, maxX);
    let y = clamp(Math.round(pointer.y - height / 2), minY, maxY);

    for (let attempt = 0; attempt < PIN_LIMITS.maxPins; attempt++) {
        const collides = existingPositions.some(p => Math.abs(p.x - x) < 8 && Math.abs(p.y - y) < 8);
        if (!collides) break;
        const nextX = x + PIN_LIMITS.cascadeStep;
        const nextY = y + PIN_LIMITS.cascadeStep;
        x = nextX <= maxX ? nextX : minX;
        y = nextY <= maxY ? nextY : minY;
    }

    return {x, y, baseWidth, baseHeight, zoom, opacity: 1};
}

export function dragPin(origin: Point, grabStart: Point, pointer: Point): Point {
    return {
        x: Math.round(origin.x + (pointer.x - grabStart.x)),
        y: Math.round(origin.y + (pointer.y - grabStart.y)),
    };
}

export function zoomPinAt(pin: PinGeometry, steps: number, anchor: Point): PinGeometry {
    if (!Number.isFinite(steps) || steps === 0) return pin;
    const minZoomForSize = Math.min(
        1,
        Math.max(
            PIN_LIMITS.minZoom,
            PIN_LIMITS.minSize / Math.max(pin.baseWidth, pin.baseHeight),
        ),
    );
    const factor = Math.pow(PIN_LIMITS.zoomStep, steps);
    const nextZoom = clamp(pin.zoom * factor, minZoomForSize, PIN_LIMITS.maxZoom);
    if (nextZoom === pin.zoom) return pin;

    const oldSize = pinSize(pin.baseWidth, pin.baseHeight, pin.zoom);
    const newSize = pinSize(pin.baseWidth, pin.baseHeight, nextZoom);
    const rx = oldSize.width > 0 ? (anchor.x - pin.x) / oldSize.width : 0.5;
    const ry = oldSize.height > 0 ? (anchor.y - pin.y) / oldSize.height : 0.5;
    return {
        ...pin,
        zoom: nextZoom,
        x: Math.round(anchor.x - rx * newSize.width),
        y: Math.round(anchor.y - ry * newSize.height),
    };
}

export function resetPinZoom(pin: PinGeometry, stageBounds?: Rect): PinGeometry {
    const oldSize = pinSize(pin.baseWidth, pin.baseHeight, pin.zoom);
    const newSize = pinSize(pin.baseWidth, pin.baseHeight, 1);
    let x = Math.round(pin.x + (oldSize.width - newSize.width) / 2);
    let y = Math.round(pin.y + (oldSize.height - newSize.height) / 2);
    if (stageBounds) {
        const minX = stageBounds.x - newSize.width + PIN_LIMITS.minSize;
        const maxX = stageBounds.x + stageBounds.width - PIN_LIMITS.minSize;
        const minY = stageBounds.y - newSize.height + PIN_LIMITS.minSize;
        const maxY = stageBounds.y + stageBounds.height - PIN_LIMITS.minSize;
        x = clamp(x, minX, maxX);
        y = clamp(y, minY, maxY);
    }
    return {...pin, zoom: 1, x, y};
}

export function adjustPinOpacity(opacity: number, steps: number): number {
    if (!Number.isFinite(steps) || steps === 0) return opacity;
    const next = Math.round((opacity + steps * PIN_LIMITS.opacityStep) * 100) / 100;
    return clamp(next, PIN_LIMITS.minOpacity, PIN_LIMITS.maxOpacity);
}

export function toggleCompareOpacity(
    current: number,
    saved?: number,
    compareLevel = 0.5,
): {opacity: number; savedOpacity: number | undefined} {
    if (Math.abs(current - compareLevel) <= 0.03) {
        const restored = clamp(saved ?? 1, PIN_LIMITS.minOpacity, PIN_LIMITS.maxOpacity);
        return {opacity: restored, savedOpacity: undefined};
    }
    return {opacity: compareLevel, savedOpacity: current};
}

export function setPinZoomLevel(pin: PinGeometry, targetZoom: number, stageBounds?: Rect): PinGeometry {
    const minZoomForSize = Math.min(
        1,
        Math.max(
            PIN_LIMITS.minZoom,
            PIN_LIMITS.minSize / Math.max(pin.baseWidth, pin.baseHeight),
        ),
    );
    const nextZoom = clamp(targetZoom, minZoomForSize, PIN_LIMITS.maxZoom);
    const oldSize = pinSize(pin.baseWidth, pin.baseHeight, pin.zoom);
    const newSize = pinSize(pin.baseWidth, pin.baseHeight, nextZoom);
    let x = Math.round(pin.x + (oldSize.width - newSize.width) / 2);
    let y = Math.round(pin.y + (oldSize.height - newSize.height) / 2);
    if (stageBounds) {
        const minX = stageBounds.x - newSize.width + PIN_LIMITS.minSize;
        const maxX = stageBounds.x + stageBounds.width - PIN_LIMITS.minSize;
        const minY = stageBounds.y - newSize.height + PIN_LIMITS.minSize;
        const maxY = stageBounds.y + stageBounds.height - PIN_LIMITS.minSize;
        x = clamp(x, minX, maxX);
        y = clamp(y, minY, maxY);
    }
    return {...pin, zoom: nextZoom, x, y};
}

export function fitPinZoom(pin: PinGeometry, monitor: Rect, margin = 32): PinGeometry {
    const availW = Math.max(PIN_LIMITS.minSize, monitor.width - margin * 2);
    const availH = Math.max(PIN_LIMITS.minSize, monitor.height - margin * 2);
    const fitZoom = clamp(
        Math.min(availW / pin.baseWidth, availH / pin.baseHeight),
        PIN_LIMITS.minZoom,
        PIN_LIMITS.maxZoom,
    );
    const {width, height} = pinSize(pin.baseWidth, pin.baseHeight, fitZoom);
    return {
        ...pin,
        zoom: fitZoom,
        x: Math.round(monitor.x + (monitor.width - width) / 2),
        y: Math.round(monitor.y + (monitor.height - height) / 2),
    };
}

export interface PinVisibilityState {
    desiredVisible: boolean[];
    inOverview: boolean;
    capturing: boolean;
    locked: boolean;
}

export function effectiveVisibility(state: PinVisibilityState): boolean[] {
    if (state.inOverview || state.capturing || state.locked)
        return state.desiredVisible.map(() => false);
    return state.desiredVisible.slice();
}

export function toggleDesiredVisibility(desiredVisible: boolean[]): boolean[] {
    const anyVisible = desiredVisible.some(Boolean);
    return desiredVisible.map(() => !anyVisible);
}

export function hideAllForLock(desiredVisible: boolean[]): boolean[] {
    return desiredVisible.map(() => false);
}

export interface ClickSample {
    timeUs: number;
    x: number;
    y: number;
}

export function isDoubleClick(prev: ClickSample | undefined, next: ClickSample, maxIntervalMs = 400, maxDistancePx = 8): boolean {
    if (!prev) return false;
    const dtUs = next.timeUs - prev.timeUs;
    if (dtUs < 0 || dtUs > maxIntervalMs * 1000) return false;
    return Math.hypot(next.x - prev.x, next.y - prev.y) <= maxDistancePx;
}

export function rotatePinGeometry(pin: PinGeometry): PinGeometry {
    const oldSize = pinSize(pin.baseWidth, pin.baseHeight, pin.zoom);
    const nextBaseW = pin.baseHeight;
    const nextBaseH = pin.baseWidth;
    const newSize = pinSize(nextBaseW, nextBaseH, pin.zoom);
    return {
        ...pin,
        baseWidth: nextBaseW,
        baseHeight: nextBaseH,
        x: Math.round(pin.x + (oldSize.width - newSize.width) / 2),
        y: Math.round(pin.y + (oldSize.height - newSize.height) / 2),
    };
}

export interface SnapGuide {
    axis: 'x' | 'y';
    pos: number;
    start: number;
    end: number;
}

export function snapPinPosition(
    moving: PinBox,
    others: readonly PinBox[],
    threshold = 10,
): {x: number; y: number; guides: SnapGuide[]} {
    let bestDx = 0;
    let bestDistX = threshold + 1;
    let guideX: SnapGuide | null = null;

    let bestDy = 0;
    let bestDistY = threshold + 1;
    let guideY: SnapGuide | null = null;

    const mLeft = moving.x;
    const mCenterX = moving.x + moving.width / 2;
    const mRight = moving.x + moving.width;
    const mTop = moving.y;
    const mCenterY = moving.y + moving.height / 2;
    const mBottom = moving.y + moving.height;

    for (const o of others) {
        const oLeft = o.x;
        const oCenterX = o.x + o.width / 2;
        const oRight = o.x + o.width;
        const xPairs: [number, number][] = [
            [mLeft, oLeft],
            [mLeft, oRight],
            [mCenterX, oCenterX],
            [mRight, oLeft],
            [mRight, oRight],
        ];
        for (const [mv, target] of xPairs) {
            const dist = Math.abs(target - mv);
            if (dist < bestDistX) {
                bestDistX = dist;
                bestDx = Math.round(target - mv);
                guideX = {
                    axis: 'x',
                    pos: Math.round(target),
                    start: Math.min(mTop, o.y),
                    end: Math.max(mBottom, o.y + o.height),
                };
            }
        }

        const oTop = o.y;
        const oCenterY = o.y + o.height / 2;
        const oBottom = o.y + o.height;
        const yPairs: [number, number][] = [
            [mTop, oTop],
            [mTop, oBottom],
            [mCenterY, oCenterY],
            [mBottom, oTop],
            [mBottom, oBottom],
        ];
        for (const [mv, target] of yPairs) {
            const dist = Math.abs(target - mv);
            if (dist < bestDistY) {
                bestDistY = dist;
                bestDy = Math.round(target - mv);
                guideY = {
                    axis: 'y',
                    pos: Math.round(target),
                    start: Math.min(mLeft, o.x),
                    end: Math.max(mRight, o.x + o.width),
                };
            }
        }
    }

    const guides: SnapGuide[] = [];
    if (guideX) {
        guides.push({
            ...guideX,
            start: Math.min(guideX.start, mTop + bestDy),
            end: Math.max(guideX.end, mBottom + bestDy),
        });
    }
    if (guideY) {
        guides.push({
            ...guideY,
            start: Math.min(guideY.start, mLeft + bestDx),
            end: Math.max(guideY.end, mRight + bestDx),
        });
    }
    return {x: moving.x + bestDx, y: moving.y + bestDy, guides};
}

export function arrangePinsGrid(boxes: readonly PinBox[], monitor: Rect, gap = 12): Point[] {
    if (!boxes.length) return [];
    const marginX = 16;
    const startX = monitor.x + marginX;
    const startY = monitor.y + 44;
    const limitX = monitor.x + monitor.width - marginX;
    const limitY = monitor.y + monitor.height - 16;

    let cursorX = startX;
    let cursorY = startY;
    let rowHeight = 0;
    const positions: Point[] = [];

    for (const b of boxes) {
        if (cursorX > startX && cursorX + b.width > limitX) {
            cursorX = startX;
            cursorY += rowHeight + gap;
            rowHeight = 0;
        }
        const x = clamp(cursorX, startX, Math.max(startX, limitX - b.width));
        const y = clamp(cursorY, startY, Math.max(startY, limitY - b.height));
        positions.push({x: Math.round(x), y: Math.round(y)});
        cursorX += b.width + gap;
        rowHeight = Math.max(rowHeight, b.height);
    }
    return positions;
}

// Compute translucent display opacity when a pin enters click-through mode so the
// user can see and interact with windows behind it while the pin stays legible.
export function clickThroughDisplayOpacity(
    currentOpacity: number,
    targetOpacity: number = PIN_LIMITS.defaultClickThroughOpacity,
): number {
    const safeTarget = clamp(
        Number.isFinite(targetOpacity) ? targetOpacity : PIN_LIMITS.defaultClickThroughOpacity,
        PIN_LIMITS.minClickThroughOpacity,
        PIN_LIMITS.maxClickThroughOpacity,
    );
    const safeCurrent = clamp(
        Number.isFinite(currentOpacity) ? currentOpacity : PIN_LIMITS.maxOpacity,
        PIN_LIMITS.minOpacity,
        PIN_LIMITS.maxOpacity,
    );
    return Math.round(Math.min(safeCurrent, safeTarget) * 100) / 100;
}

export type DockEdge = 'left' | 'right' | 'top';

// Detects whether a pin box sits on a true outer perimeter edge of the desktop
// (never triggering on an internal shared seam between adjacent monitors).
export function detectOuterDockEdge(
    box: PinBox,
    monitors: readonly Rect[],
    threshold = 14,
): DockEdge | null {
    if (!monitors.length) return null;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const mon = findMonitor(
        monitors.map(m => ({...m, scale: 1})),
        {x: cx, y: cy},
    );
    const hasLeftNeighbor = monitors.some(
        m => m !== mon && Math.abs(m.x + m.width - mon.x) <= 2 && cy >= m.y && cy <= m.y + m.height,
    );
    const hasRightNeighbor = monitors.some(
        m => m !== mon && Math.abs(m.x - (mon.x + mon.width)) <= 2 && cy >= m.y && cy <= m.y + m.height,
    );
    const hasTopNeighbor = monitors.some(
        m => m !== mon && Math.abs(m.y + m.height - mon.y) <= 2 && cx >= m.x && cx <= m.x + m.width,
    );

    if (!hasLeftNeighbor && box.x <= mon.x + threshold) return 'left';
    if (!hasRightNeighbor && box.x + box.width >= mon.x + mon.width - threshold) return 'right';
    if (!hasTopNeighbor && box.y <= mon.y + threshold) return 'top';
    return null;
}

export function dockedStripRect(
    box: PinBox,
    edge: DockEdge,
    monitor: Rect,
    stripThickness = 10,
    stripLength = 80,
): Rect {
    if (edge === 'left') {
        const y = clamp(
            Math.round(box.y + (box.height - stripLength) / 2),
            monitor.y + 44,
            Math.max(monitor.y + 44, monitor.y + monitor.height - stripLength - 16),
        );
        return {x: monitor.x, y, width: stripThickness, height: stripLength};
    }
    if (edge === 'right') {
        const y = clamp(
            Math.round(box.y + (box.height - stripLength) / 2),
            monitor.y + 44,
            Math.max(monitor.y + 44, monitor.y + monitor.height - stripLength - 16),
        );
        return {x: monitor.x + monitor.width - stripThickness, y, width: stripThickness, height: stripLength};
    }
    const x = clamp(
        Math.round(box.x + (box.width - stripLength) / 2),
        monitor.x + 16,
        Math.max(monitor.x + 16, monitor.x + monitor.width - stripLength - 16),
    );
    return {x, y: monitor.y, width: stripLength, height: stripThickness};
}
