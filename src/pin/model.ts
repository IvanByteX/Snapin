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
