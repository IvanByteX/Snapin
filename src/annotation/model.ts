import {clamp, selectionMonitor, type Rect} from '../capture/geometry.js';
import {
    type ColorFormat,
    formatColor,
    formatHexColor,
    nextColorFormat,
    wcagContrastRatio,
} from '../capture/color.js';
import type {FramePresetId} from '../export/frame.js';
import type {Point} from '../selection/model.js';

export {type ColorFormat, formatColor, formatHexColor, nextColorFormat, wcagContrastRatio};

export type ToolKind =
    | 'select'
    | 'rect'
    | 'ellipse'
    | 'arrow'
    | 'measure'
    | 'loupe'
    | 'pen'
    | 'highlighter'
    | 'spotlight'
    | 'step'
    | 'text'
    | 'mosaic'
    | 'blur'
    | 'redact'
    | 'picker';

export type ArrowStyle = 'solid' | 'dashed' | 'double';
export const ARROW_STYLES: readonly ArrowStyle[] = ['solid', 'dashed', 'double'] as const;
export type ArrowRouting = 'straight' | 'curved' | 'elbow';
export const ARROW_ROUTINGS: readonly ArrowRouting[] = ['straight', 'curved', 'elbow'] as const;

export interface StylePreset {
    color: string;
    strokeWidth: number;
}
export const MAX_RECENT_STYLES = 3;

export const PALETTE = [
    '#ff3b30',
    '#ff9500',
    '#ffcc00',
    '#34c759',
    '#32ade6',
    '#ffffff',
    '#11161f',
] as const;

export const DEFAULT_COLOR = PALETTE[0];
export const DEFAULT_STROKE_WIDTH = 3;
export const DEFAULT_FONT_SIZE = 18;
export const DEFAULT_MOSAIC_BLOCK = 12;

export interface RectAnnotation {
    id: number;
    type: 'rect';
    x: number;
    y: number;
    width: number;
    height: number;
    color: string;
    strokeWidth: number;
}

export interface EllipseAnnotation {
    id: number;
    type: 'ellipse';
    x: number;
    y: number;
    width: number;
    height: number;
    color: string;
    strokeWidth: number;
}

export interface ArrowAnnotation {
    id: number;
    type: 'arrow';
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    color: string;
    strokeWidth: number;
    style?: ArrowStyle;
    routing?: ArrowRouting;
    cx?: number;
    cy?: number;
}

export interface LoupeAnnotation {
    id: number;
    type: 'loupe';
    x: number;
    y: number;
    radius: number;
    zoom: number;
    color: string;
    strokeWidth: number;
}

export interface MeasureAnnotation {
    id: number;
    type: 'measure';
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    color: string;
    strokeWidth: number;
}

export interface PenAnnotation {
    id: number;
    type: 'pen';
    points: Point[];
    color: string;
    strokeWidth: number;
}

export interface HighlighterAnnotation {
    id: number;
    type: 'highlighter';
    points: Point[];
    color: string;
    strokeWidth: number;
}

export interface StepAnnotation {
    id: number;
    type: 'step';
    x: number;
    y: number;
    number: number;
    radius: number;
    color: string;
    note?: string;
}

export interface SpotlightAnnotation {
    id: number;
    type: 'spotlight';
    x: number;
    y: number;
    width: number;
    height: number;
    dimOpacity?: number;
}

export interface TextAnnotation {
    id: number;
    type: 'text';
    x: number;
    y: number;
    text: string;
    color: string;
    fontSize: number;
    pill?: boolean;
}

export interface MosaicAnnotation {
    id: number;
    type: 'mosaic';
    x: number;
    y: number;
    width: number;
    height: number;
    blockSize: number;
}

export interface BlurAnnotation {
    id: number;
    type: 'blur';
    x: number;
    y: number;
    width: number;
    height: number;
    radius: number;
}

export interface RedactAnnotation {
    id: number;
    type: 'redact';
    x: number;
    y: number;
    width: number;
    height: number;
    color: string;
}

export type Annotation =
    | RectAnnotation
    | EllipseAnnotation
    | ArrowAnnotation
    | MeasureAnnotation
    | LoupeAnnotation
    | PenAnnotation
    | HighlighterAnnotation
    | SpotlightAnnotation
    | StepAnnotation
    | TextAnnotation
    | MosaicAnnotation
    | BlurAnnotation
    | RedactAnnotation;

export interface MosaicTile {
    x: number;
    y: number;
    width: number;
    height: number;
    r: number;
    g: number;
    b: number;
    a: number;
}

export interface RenderJobSpec {
    inputMime?: 'image/png' | 'image/jpeg';
    /** Monitor union relative to the crop, in output pixels. */
    visible?: Rect[];
    framePreset?: FramePresetId;
    annotations: Annotation[];
    selectionWidth: number;
    selectionHeight: number;
    scaleX: number;
    scaleY: number;
}

export function cloneAnnotation(ann: Annotation): Annotation {
    if (ann.type === 'pen' || ann.type === 'highlighter')
        return {...ann, points: ann.points.map(p => ({x: p.x, y: p.y}))};
    return {...ann};
}

export function arrowControlPoint(ann: Pick<ArrowAnnotation, 'x1' | 'y1' | 'x2' | 'y2' | 'routing' | 'cx' | 'cy'>): Point {
    if (typeof ann.cx === 'number' && typeof ann.cy === 'number' && Number.isFinite(ann.cx) && Number.isFinite(ann.cy)) {
        return {x: ann.cx, y: ann.cy};
    }
    const mx = (ann.x1 + ann.x2) / 2;
    const my = (ann.y1 + ann.y2) / 2;
    if (ann.routing === 'curved') {
        const dx = ann.x2 - ann.x1;
        const dy = ann.y2 - ann.y1;
        const len = Math.hypot(dx, dy);
        if (len > 4) {
            const bulge = clamp(len * 0.24, 18, 90);
            return {x: mx - (dy / len) * bulge, y: my + (dx / len) * bulge};
        }
    }
    return {x: mx, y: my};
}

export function elbowArrowPoints(ann: Pick<ArrowAnnotation, 'x1' | 'y1' | 'x2' | 'y2'>): [Point, Point, Point] {
    const dx = Math.abs(ann.x2 - ann.x1);
    const dy = Math.abs(ann.y2 - ann.y1);
    const corner: Point = dx >= dy ? {x: ann.x2, y: ann.y1} : {x: ann.x1, y: ann.y2};
    return [{x: ann.x1, y: ann.y1}, corner, {x: ann.x2, y: ann.y2}];
}

export function nextStepNumber(list: Annotation[]): number {
    let max = 0;
    for (const ann of list) {
        if (ann.type === 'step' && ann.number > max) max = ann.number;
    }
    return max + 1;
}

export function placeMagnifier(
    pointer: Point,
    size: {width: number; height: number},
    monitors: Rect[],
    offset = 20,
    margin = 8,
): Point {
    const m =
        monitors.find(
            mon =>
                pointer.x >= mon.x &&
                pointer.x < mon.x + mon.width &&
                pointer.y >= mon.y &&
                pointer.y < mon.y + mon.height,
        ) ?? monitors[0];
    let x = pointer.x + offset;
    let y = pointer.y + offset;
    if (x + size.width + margin > m.x + m.width) x = pointer.x - size.width - offset;
    if (y + size.height + margin > m.y + m.height) y = pointer.y - size.height - offset;
    return {
        x: Math.round(clamp(x, m.x + margin, Math.max(m.x + margin, m.x + m.width - size.width - margin))),
        y: Math.round(clamp(y, m.y + margin, Math.max(m.y + margin, m.y + m.height - size.height - margin))),
    };
}

export function normalizeRect(a: Point, b: Point, bounds?: {width: number; height: number}): Rect {
    const x1 = bounds ? clamp(a.x, 0, bounds.width) : a.x;
    const y1 = bounds ? clamp(a.y, 0, bounds.height) : a.y;
    const x2 = bounds ? clamp(b.x, 0, bounds.width) : b.x;
    const y2 = bounds ? clamp(b.y, 0, bounds.height) : b.y;
    return {
        x: Math.min(x1, x2),
        y: Math.min(y1, y2),
        width: Math.abs(x2 - x1),
        height: Math.abs(y2 - y1),
    };
}

export function constrainSquareRect(a: Point, b: Point, bounds?: {width: number; height: number}): Rect {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const sx = dx < 0 ? -1 : 1;
    const sy = dy < 0 ? -1 : 1;
    let side = Math.max(Math.abs(dx), Math.abs(dy));
    if (bounds) {
        const maxX = sx > 0 ? bounds.width - a.x : a.x;
        const maxY = sy > 0 ? bounds.height - a.y : a.y;
        side = Math.min(side, Math.max(0, maxX), Math.max(0, maxY));
    }
    return normalizeRect(a, {x: a.x + sx * side, y: a.y + sy * side}, bounds);
}

export function snapAnglePoint(
    origin: Point,
    target: Point,
    stepDeg = 15,
    bounds?: {width: number; height: number},
): Point {
    const dx = target.x - origin.x;
    const dy = target.y - origin.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1) return {...origin};
    const stepRad = (stepDeg * Math.PI) / 180;
    const snapped = Math.round(Math.atan2(dy, dx) / stepRad) * stepRad;
    let x = origin.x + Math.cos(snapped) * dist;
    let y = origin.y + Math.sin(snapped) * dist;
    if (bounds) {
        x = clamp(x, 0, bounds.width);
        y = clamp(y, 0, bounds.height);
    }
    return {x: Math.round(x), y: Math.round(y)};
}

export function measureDistanceLabel(
    ann: Pick<MeasureAnnotation, 'x1' | 'y1' | 'x2' | 'y2'>,
    scaleX = 1,
    scaleY = 1,
): string {
    const dx = Math.abs(ann.x2 - ann.x1) * scaleX;
    const dy = Math.abs(ann.y2 - ann.y1) * scaleY;
    const len = Math.round(Math.hypot(dx, dy));
    const rx = Math.round(dx);
    const ry = Math.round(dy);
    if (rx <= 1 || ry <= 1) return `${len} px`;
    return `${len} px (${rx}×${ry})`;
}

export function parseHexColor(hex: string): {r: number; g: number; b: number; a: number} {
    const clean = hex.replace('#', '');
    if (clean.length === 6) {
        const r = parseInt(clean.slice(0, 2), 16) / 255;
        const g = parseInt(clean.slice(2, 4), 16) / 255;
        const b = parseInt(clean.slice(4, 6), 16) / 255;
        if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b))
            return {r, g, b, a: 1};
    }
    return {r: 1, g: 0.23, b: 0.19, a: 1};
}

export function arrowHead(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    strokeWidth: number,
): {tip: Point; left: Point; right: Point; shaftEnd: Point} | null {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 1) return null;
    const angle = Math.atan2(dy, dx);
    const headLen = Math.min(len * 0.6, Math.max(12, strokeWidth * 4.5));
    const spread = Math.PI / 6.5;
    return {
        tip: {x: x2, y: y2},
        left: {x: x2 - headLen * Math.cos(angle - spread), y: y2 - headLen * Math.sin(angle - spread)},
        right: {x: x2 - headLen * Math.cos(angle + spread), y: y2 - headLen * Math.sin(angle + spread)},
        shaftEnd: {
            x: x2 - headLen * 0.72 * Math.cos(angle),
            y: y2 - headLen * 0.72 * Math.sin(angle),
        },
    };
}

export function recordRecentStyle(
    recent: readonly StylePreset[],
    next: StylePreset,
    limit = MAX_RECENT_STYLES,
): StylePreset[] {
    const color = next.color.toLowerCase();
    const strokeWidth = clamp(Math.round(next.strokeWidth), 1, 16);
    if (!/^#[0-9a-f]{6}$/.test(color)) return recent.slice(0, limit);
    const filtered = recent.filter(item => !(item.color.toLowerCase() === color && item.strokeWidth === strokeWidth));
    return [{color, strokeWidth}, ...filtered].slice(0, limit);
}

export function parseRecentStyles(raw: string, limit = MAX_RECENT_STYLES): StylePreset[] {
    if (!raw.trim()) return [];
    try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        const out: StylePreset[] = [];
        for (const item of parsed) {
            if (out.length >= limit) break;
            if (!item || typeof item !== 'object') continue;
            const rec = item as {color?: unknown; strokeWidth?: unknown};
            const color = typeof rec.color === 'string' ? rec.color.trim().toLowerCase() : '';
            const strokeWidth = typeof rec.strokeWidth === 'number' && Number.isFinite(rec.strokeWidth)
                ? clamp(Math.round(rec.strokeWidth), 1, 16)
                : 0;
            if (!/^#[0-9a-f]{6}$/.test(color) || !strokeWidth) continue;
            if (!out.some(p => p.color === color && p.strokeWidth === strokeWidth)) out.push({color, strokeWidth});
        }
        return out;
    } catch {
        return [];
    }
}

export function serializeRecentStyles(list: readonly StylePreset[]): string {
    return JSON.stringify(list.slice(0, MAX_RECENT_STYLES));
}

export function stepCalloutRect(ann: StepAnnotation): Rect | null {
    const text = ann.note?.trim();
    if (!text) return null;
    const fontSize = Math.max(12, Math.round(ann.radius * 0.92));
    let units = 0;
    for (const ch of text) units += ch.charCodeAt(0) > 0xff ? 1 : 0.62;
    const width = Math.max(36, Math.ceil(units * fontSize * 1.02) + 18);
    const height = Math.max(ann.radius * 2 - 2, Math.ceil(fontSize * 1.6) + 6);
    return {
        x: Math.round(ann.x + ann.radius + 6),
        y: Math.round(ann.y - height / 2),
        width,
        height,
    };
}

export function estimateTextBounds(ann: TextAnnotation): Rect {
    const lines = ann.text.split('\n');
    let maxUnits = 1;
    for (const line of lines) {
        let units = 0;
        for (const ch of line) units += ch.charCodeAt(0) > 0xff ? 1 : 0.6;
        if (units > maxUnits) maxUnits = units;
    }
    const width = Math.max(24, Math.ceil(maxUnits * ann.fontSize * 1.05));
    const height = Math.max(ann.fontSize * 1.35, Math.ceil(lines.length * ann.fontSize * 1.45));
    return {x: ann.x, y: ann.y, width, height};
}

export function annotationBounds(ann: Annotation): Rect {
    switch (ann.type) {
        case 'rect':
        case 'ellipse':
        case 'mosaic':
        case 'blur':
        case 'redact':
        case 'spotlight':
            return {x: ann.x, y: ann.y, width: ann.width, height: ann.height};
        case 'loupe':
            return {
                x: ann.x - ann.radius,
                y: ann.y - ann.radius,
                width: ann.radius * 2,
                height: ann.radius * 2,
            };
        case 'step': {
            const left = ann.x - ann.radius;
            const top = ann.y - ann.radius;
            const right = ann.x + ann.radius;
            const bottom = ann.y + ann.radius;
            const pill = stepCalloutRect(ann);
            if (!pill) return {x: left, y: top, width: ann.radius * 2, height: ann.radius * 2};
            const x0 = Math.min(left, pill.x);
            const y0 = Math.min(top, pill.y);
            const x1 = Math.max(right, pill.x + pill.width);
            const y1 = Math.max(bottom, pill.y + pill.height);
            return {x: x0, y: y0, width: x1 - x0, height: y1 - y0};
        }
        case 'arrow': {
            const xs = [ann.x1, ann.x2];
            const ys = [ann.y1, ann.y2];
            if (ann.routing === 'curved') {
                const cp = arrowControlPoint(ann);
                xs.push(cp.x);
                ys.push(cp.y);
            }
            const x = Math.min(...xs);
            const y = Math.min(...ys);
            return {
                x,
                y,
                width: Math.max(1, Math.max(...xs) - x),
                height: Math.max(1, Math.max(...ys) - y),
            };
        }
        case 'measure': {
            const x = Math.min(ann.x1, ann.x2);
            const y = Math.min(ann.y1, ann.y2);
            return {
                x,
                y,
                width: Math.max(1, Math.abs(ann.x2 - ann.x1)),
                height: Math.max(1, Math.abs(ann.y2 - ann.y1)),
            };
        }
        case 'pen':
        case 'highlighter': {
            if (ann.points.length === 0) return {x: 0, y: 0, width: 0, height: 0};
            let minX = ann.points[0].x;
            let maxX = minX;
            let minY = ann.points[0].y;
            let maxY = minY;
            for (const p of ann.points) {
                if (p.x < minX) minX = p.x;
                if (p.x > maxX) maxX = p.x;
                if (p.y < minY) minY = p.y;
                if (p.y > maxY) maxY = p.y;
            }
            return {x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY)};
        }
        case 'text':
            return estimateTextBounds(ann);
    }
}

function pointToSegmentDistance(p: Point, a: Point, b: Point): number {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
    const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq, 0, 1);
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function hitTestAnnotation(ann: Annotation, p: Point, tolerance = 8): boolean {
    switch (ann.type) {
        case 'rect': {
            const left = ann.x;
            const right = ann.x + ann.width;
            const top = ann.y;
            const bottom = ann.y + ann.height;
            const t = Math.max(tolerance, ann.strokeWidth / 2 + 4);
            const inOuter = p.x >= left - t && p.x <= right + t && p.y >= top - t && p.y <= bottom + t;
            if (!inOuter) return false;
            const inInner = p.x > left + t && p.x < right - t && p.y > top + t && p.y < bottom - t;
            return !inInner;
        }
        case 'ellipse': {
            const rx = ann.width / 2;
            const ry = ann.height / 2;
            if (rx < 1 || ry < 1) return false;
            const cx = ann.x + rx;
            const cy = ann.y + ry;
            const t = Math.max(tolerance, ann.strokeWidth / 2 + 4);
            const nxOut = (p.x - cx) / (rx + t);
            const nyOut = (p.y - cy) / (ry + t);
            if (nxOut * nxOut + nyOut * nyOut > 1) return false;
            const irx = Math.max(0.5, rx - t);
            const iry = Math.max(0.5, ry - t);
            if (rx <= t || ry <= t) return true;
            const nxIn = (p.x - cx) / irx;
            const nyIn = (p.y - cy) / iry;
            return nxIn * nxIn + nyIn * nyIn >= 1;
        }
        case 'loupe':
            return Math.hypot(p.x - ann.x, p.y - ann.y) <= ann.radius + Math.max(tolerance, ann.strokeWidth + 4);
        case 'step': {
            if (Math.hypot(p.x - ann.x, p.y - ann.y) <= ann.radius + 4) return true;
            const pill = stepCalloutRect(ann);
            return Boolean(
                pill &&
                    p.x >= pill.x - 3 &&
                    p.x <= pill.x + pill.width + 3 &&
                    p.y >= pill.y - 3 &&
                    p.y <= pill.y + pill.height + 3,
            );
        }
        case 'mosaic':
        case 'blur':
        case 'redact':
        case 'spotlight':
            return (
                p.x >= ann.x - 2 &&
                p.x <= ann.x + ann.width + 2 &&
                p.y >= ann.y - 2 &&
                p.y <= ann.y + ann.height + 2
            );
        case 'arrow': {
            const tol = Math.max(tolerance, ann.strokeWidth + 6);
            if (ann.routing === 'elbow') {
                const [p0, corner, p2] = elbowArrowPoints(ann);
                return (
                    pointToSegmentDistance(p, p0, corner) <= tol ||
                    pointToSegmentDistance(p, corner, p2) <= tol
                );
            }
            if (ann.routing === 'curved') {
                const cp = arrowControlPoint(ann);
                let prev: Point = {x: ann.x1, y: ann.y1};
                for (let i = 1; i <= 12; i++) {
                    const t = i / 12;
                    const mt = 1 - t;
                    const cur: Point = {
                        x: mt * mt * ann.x1 + 2 * mt * t * cp.x + t * t * ann.x2,
                        y: mt * mt * ann.y1 + 2 * mt * t * cp.y + t * t * ann.y2,
                    };
                    if (pointToSegmentDistance(p, prev, cur) <= tol) return true;
                    prev = cur;
                }
                return false;
            }
            return pointToSegmentDistance(p, {x: ann.x1, y: ann.y1}, {x: ann.x2, y: ann.y2}) <= tol;
        }
        case 'measure':
            return (
                pointToSegmentDistance(p, {x: ann.x1, y: ann.y1}, {x: ann.x2, y: ann.y2}) <=
                Math.max(tolerance, ann.strokeWidth + 6)
            );
        case 'pen':
        case 'highlighter': {
            const t = Math.max(tolerance, ann.strokeWidth + 4);
            if (ann.points.length === 1)
                return Math.hypot(p.x - ann.points[0].x, p.y - ann.points[0].y) <= t;
            for (let i = 1; i < ann.points.length; i++) {
                if (pointToSegmentDistance(p, ann.points[i - 1], ann.points[i]) <= t) return true;
            }
            return false;
        }
        case 'text': {
            const b = estimateTextBounds(ann);
            return p.x >= b.x - 4 && p.x <= b.x + b.width + 4 && p.y >= b.y - 4 && p.y <= b.y + b.height + 4;
        }
    }
}

export function hitAnnotation(list: Annotation[], p: Point): Annotation | null {
    for (let i = list.length - 1; i >= 0; i--) {
        if (hitTestAnnotation(list[i], p)) return list[i];
    }
    return null;
}

export function moveAnnotation(ann: Annotation, dx: number, dy: number, bounds?: {width: number; height: number}): Annotation {
    const b = annotationBounds(ann);
    let clampedDx = dx;
    let clampedDy = dy;
    if (bounds) {
        const minDx = -b.x;
        const maxDx = bounds.width - (b.x + b.width);
        const minDy = -b.y;
        const maxDy = bounds.height - (b.y + b.height);
        clampedDx = minDx <= maxDx ? clamp(dx, minDx, maxDx) : clamp(dx, maxDx, minDx);
        clampedDy = minDy <= maxDy ? clamp(dy, minDy, maxDy) : clamp(dy, maxDy, minDy);
    }
    switch (ann.type) {
        case 'rect':
        case 'ellipse':
        case 'mosaic':
        case 'blur':
        case 'redact':
        case 'spotlight':
        case 'text':
        case 'step':
        case 'loupe':
            return {...ann, x: ann.x + clampedDx, y: ann.y + clampedDy};
        case 'arrow':
            return {
                ...ann,
                x1: ann.x1 + clampedDx,
                y1: ann.y1 + clampedDy,
                x2: ann.x2 + clampedDx,
                y2: ann.y2 + clampedDy,
                ...(typeof ann.cx === 'number' ? {cx: ann.cx + clampedDx} : {}),
                ...(typeof ann.cy === 'number' ? {cy: ann.cy + clampedDy} : {}),
            };
        case 'measure':
            return {
                ...ann,
                x1: ann.x1 + clampedDx,
                y1: ann.y1 + clampedDy,
                x2: ann.x2 + clampedDx,
                y2: ann.y2 + clampedDy,
            };
        case 'pen':
        case 'highlighter':
            return {
                ...ann,
                points: ann.points.map(pt => ({x: pt.x + clampedDx, y: pt.y + clampedDy})),
            };
    }
}

export function recolorAnnotation(ann: Annotation, color: string): Annotation {
    if (ann.type === 'mosaic' || ann.type === 'blur' || ann.type === 'spotlight') return ann;
    return {...ann, color};
}

export function duplicateAnnotation(
    ann: Annotation,
    nextId: number,
    bounds?: {width: number; height: number},
    offset = 16,
): Annotation {
    const cloned = cloneAnnotation(ann);
    const moved = moveAnnotation(cloned, offset, offset, bounds);
    return {...moved, id: nextId} as Annotation;
}

export type LayerDirection = 'forward' | 'backward' | 'front' | 'back';

export function reorderAnnotation(
    list: readonly Annotation[],
    id: number,
    direction: LayerDirection,
): Annotation[] | null {
    const idx = list.findIndex(a => a.id === id);
    if (idx < 0) return null;
    const next = list.slice();
    if (direction === 'forward') {
        if (idx >= next.length - 1) return null;
        [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
    } else if (direction === 'backward') {
        if (idx <= 0) return null;
        [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
    } else if (direction === 'front') {
        if (idx >= next.length - 1) return null;
        const [item] = next.splice(idx, 1);
        next.push(item);
    } else {
        if (idx <= 0) return null;
        const [item] = next.splice(idx, 1);
        next.unshift(item);
    }
    return next;
}

export type AnnotationHandleId = 'nw' | 'ne' | 'sw' | 'se' | 'start' | 'end' | 'mid' | 'edge';

export interface AnnotationHandle {
    id: AnnotationHandleId;
    x: number;
    y: number;
}

export function annotationHandles(ann: Annotation): AnnotationHandle[] {
    if (ann.type === 'arrow') {
        const list: AnnotationHandle[] = [
            {id: 'start', x: ann.x1, y: ann.y1},
            {id: 'end', x: ann.x2, y: ann.y2},
        ];
        if (ann.routing !== 'elbow') {
            const cp = arrowControlPoint(ann);
            list.push({id: 'mid', x: cp.x, y: cp.y});
        }
        return list;
    }
    if (ann.type === 'measure') {
        return [
            {id: 'start', x: ann.x1, y: ann.y1},
            {id: 'end', x: ann.x2, y: ann.y2},
        ];
    }
    if (ann.type === 'loupe') {
        return [{id: 'edge', x: ann.x + ann.radius, y: ann.y}];
    }
    if (
        ann.type === 'rect' ||
        ann.type === 'ellipse' ||
        ann.type === 'mosaic' ||
        ann.type === 'blur' ||
        ann.type === 'redact' ||
        ann.type === 'spotlight'
    ) {
        return [
            {id: 'nw', x: ann.x, y: ann.y},
            {id: 'ne', x: ann.x + ann.width, y: ann.y},
            {id: 'sw', x: ann.x, y: ann.y + ann.height},
            {id: 'se', x: ann.x + ann.width, y: ann.y + ann.height},
        ];
    }
    return [];
}

export function hitAnnotationHandle(ann: Annotation, p: Point, radius = 9): AnnotationHandleId | null {
    for (const h of annotationHandles(ann)) {
        if (Math.hypot(p.x - h.x, p.y - h.y) <= radius) return h.id;
    }
    return null;
}

export function resizeAnnotationHandle(
    ann: Annotation,
    handle: AnnotationHandleId,
    target: Point,
    bounds: {width: number; height: number},
): Annotation {
    const tx = clamp(target.x, 0, bounds.width);
    const ty = clamp(target.y, 0, bounds.height);
    if (ann.type === 'arrow') {
        if (handle === 'start') return {...ann, x1: tx, y1: ty};
        if (handle === 'end') return {...ann, x2: tx, y2: ty};
        if (handle === 'mid') return {...ann, routing: 'curved', cx: tx, cy: ty};
        return ann;
    }
    if (ann.type === 'measure') {
        if (handle === 'start') return {...ann, x1: tx, y1: ty};
        if (handle === 'end') return {...ann, x2: tx, y2: ty};
        return ann;
    }
    if (ann.type === 'loupe' && handle === 'edge') {
        const maxR = Math.max(24, Math.min(bounds.width, bounds.height) / 2);
        const radius = clamp(Math.round(Math.hypot(tx - ann.x, ty - ann.y)), 24, maxR);
        return {...ann, radius};
    }
    if (
        ann.type === 'rect' ||
        ann.type === 'ellipse' ||
        ann.type === 'mosaic' ||
        ann.type === 'blur' ||
        ann.type === 'redact' ||
        ann.type === 'spotlight'
    ) {
        const left = ann.x;
        const right = ann.x + ann.width;
        const top = ann.y;
        const bottom = ann.y + ann.height;
        const anchor: Point =
            handle === 'nw'
                ? {x: right, y: bottom}
                : handle === 'ne'
                  ? {x: left, y: bottom}
                  : handle === 'sw'
                    ? {x: right, y: top}
                    : {x: left, y: top};
        const nr = normalizeRect(anchor, {x: tx, y: ty}, bounds);
        return {
            ...ann,
            x: nr.x,
            y: nr.y,
            width: Math.max(4, nr.width),
            height: Math.max(4, nr.height),
        };
    }
    return ann;
}

const MAX_HISTORY_SNAPSHOTS = 100;
const MAX_HISTORY_UNIQUE_POINTS = 120_000;

function annotationWeight(ann: Annotation): number {
    if (ann.type === 'pen' || ann.type === 'highlighter') return Math.max(1, ann.points.length);
    return 1;
}

export class AnnotationHistory {
    private past: Annotation[][] = [];
    private present: Annotation[] = [];
    private future: Annotation[][] = [];
    private initialSnapshot: Annotation[];

    constructor(initial: readonly Annotation[] = []) {
        if (initial.length > 0) this.present = initial.map(cloneAnnotation);
        this.initialSnapshot = this.present;
    }

    get items(): Annotation[] {
        return this.present;
    }

    get canUndo(): boolean {
        return this.past.length > 0;
    }

    get canRedo(): boolean {
        return this.future.length > 0;
    }

    // Decoupled from canUndo so history budget trimming never falsely reports unmodified state.
    get isModified(): boolean {
        return this.present !== this.initialSnapshot;
    }

    private uniquePointCount(): number {
        const seen = new Set<Annotation>();
        let points = 0;
        const countList = (list: readonly Annotation[]) => {
            for (const a of list) {
                if (seen.has(a)) continue;
                seen.add(a);
                points += annotationWeight(a);
            }
        };
        countList(this.present);
        for (const snap of this.past) countList(snap);
        for (const snap of this.future) countList(snap);
        return points;
    }

    private trimPast(): void {
        while (
            this.past.length > MAX_HISTORY_SNAPSHOTS ||
            (this.past.length > 1 && this.uniquePointCount() > MAX_HISTORY_UNIQUE_POINTS)
        ) {
            this.past.shift();
        }
    }

    commit(next: Annotation[]): void {
        // Copy-on-write: committed annotations already in `present` are immutable and shared by reference;
        // only newly added or modified annotation objects are cloned once on commit.
        const currentSet = new Set<Annotation>(this.present);
        const committed = next.map(a => (currentSet.has(a) ? a : cloneAnnotation(a)));
        this.past.push(this.present);
        this.present = committed;
        this.future = [];
        this.trimPast();
    }

    undo(): Annotation[] | null {
        const prev = this.past.pop();
        if (!prev) return null;
        this.future.push(this.present);
        this.present = prev;
        return this.present;
    }

    redo(): Annotation[] | null {
        const next = this.future.pop();
        if (!next) return null;
        this.past.push(this.present);
        this.present = next;
        return this.present;
    }

    clear(): void {
        this.past = [];
        this.present = [];
        this.future = [];
        this.initialSnapshot = this.present;
    }
}

export function placeToolbar(
    selection: Rect,
    toolbar: {width: number; height: number},
    monitors: Rect[],
    gap = 10,
    margin = 8,
): Point {
    const monitor = selectionMonitor(selection, monitors);
    const minX = monitor.x + margin;
    const maxX = Math.max(minX, monitor.x + monitor.width - toolbar.width - margin);
    const desiredX = selection.x + (selection.width - toolbar.width) / 2;
    const x = Math.round(clamp(desiredX, minX, maxX));

    const minY = monitor.y + margin;
    const maxY = Math.max(minY, monitor.y + monitor.height - toolbar.height - margin);
    const belowY = selection.y + selection.height + gap;
    if (belowY <= maxY) return {x, y: Math.round(clamp(belowY, minY, maxY))};

    const aboveY = selection.y - toolbar.height - gap;
    if (aboveY >= minY) return {x, y: Math.round(clamp(aboveY, minY, maxY))};

    // Insufficient room below and above: place inside the visible monitor near selection bottom/top.
    const insideBottom = Math.min(selection.y + selection.height - toolbar.height - gap, maxY);
    return {x, y: Math.round(clamp(insideBottom, minY, maxY))};
}

/**
 * Computes averaged RGBA tiles for a mosaic region in chunks (one row of blocks at a time).
 * Coordinates are in target pixel space.
 */
export function computeMosaicTiles(
    pixels: Uint8Array,
    imageWidth: number,
    imageHeight: number,
    rowstride: number,
    channels: number,
    rectPx: Rect,
    blockSizePx: number,
): MosaicTile[] {
    const block = Math.max(2, Math.round(blockSizePx));
    const x0 = clamp(Math.floor(rectPx.x), 0, imageWidth);
    const y0 = clamp(Math.floor(rectPx.y), 0, imageHeight);
    const x1 = clamp(Math.ceil(rectPx.x + rectPx.width), 0, imageWidth);
    const y1 = clamp(Math.ceil(rectPx.y + rectPx.height), 0, imageHeight);
    if (x1 <= x0 || y1 <= y0) return [];

    const tiles: MosaicTile[] = [];
    for (let by = y0; by < y1; by += block) {
        const bh = Math.min(block, y1 - by);
        for (let bx = x0; bx < x1; bx += block) {
            const bw = Math.min(block, x1 - bx);
            let sr = 0;
            let sg = 0;
            let sb = 0;
            let sa = 0;
            let count = 0;
            for (let py = by; py < by + bh; py++) {
                const row = py * rowstride;
                for (let px = bx; px < bx + bw; px++) {
                    const idx = row + px * channels;
                    sr += pixels[idx];
                    sg += pixels[idx + 1];
                    sb += pixels[idx + 2];
                    sa += channels >= 4 ? pixels[idx + 3] : 255;
                    count++;
                }
            }
            if (count > 0) {
                tiles.push({
                    x: bx,
                    y: by,
                    width: bw,
                    height: bh,
                    r: sr / (count * 255),
                    g: sg / (count * 255),
                    b: sb / (count * 255),
                    a: sa / (count * 255),
                });
            }
        }
    }
    return tiles;
}

/**
 * Separable multi-pass O(N) box blur approximating Gaussian blur on a tight RGBA/RGB buffer.
 * Returns a fresh tightly-packed RGBA Uint8Array (width * height * 4).
 */
export function computeBoxBlurRgba(
    pixels: Uint8Array,
    width: number,
    height: number,
    rowstride: number,
    channels: number,
    radius: number,
    passes = 2,
): Uint8Array {
    const out = new Uint8Array(width * height * 4);
    if (width <= 0 || height <= 0) return out;
    for (let y = 0; y < height; y++) {
        const srcRow = y * rowstride;
        const dstRow = y * width * 4;
        for (let x = 0; x < width; x++) {
            const s = srcRow + x * channels;
            const d = dstRow + x * 4;
            out[d] = pixels[s];
            out[d + 1] = pixels[s + 1];
            out[d + 2] = pixels[s + 2];
            out[d + 3] = channels >= 4 ? pixels[s + 3] : 255;
        }
    }
    const r = clamp(Math.round(radius), 1, 48);
    const tmp = new Uint8Array(out.length);
    const span = r * 2 + 1;

    for (let pass = 0; pass < passes; pass++) {
        // Horizontal pass: out -> tmp
        for (let y = 0; y < height; y++) {
            const row = y * width * 4;
            let sr = 0, sg = 0, sb = 0, sa = 0;
            for (let k = -r; k <= r; k++) {
                const cx = clamp(k, 0, width - 1);
                const idx = row + cx * 4;
                sr += out[idx];
                sg += out[idx + 1];
                sb += out[idx + 2];
                sa += out[idx + 3];
            }
            for (let x = 0; x < width; x++) {
                const dst = row + x * 4;
                tmp[dst] = Math.round(sr / span);
                tmp[dst + 1] = Math.round(sg / span);
                tmp[dst + 2] = Math.round(sb / span);
                tmp[dst + 3] = Math.round(sa / span);
                const addX = clamp(x + r + 1, 0, width - 1);
                const remX = clamp(x - r, 0, width - 1);
                const addIdx = row + addX * 4;
                const remIdx = row + remX * 4;
                sr += out[addIdx] - out[remIdx];
                sg += out[addIdx + 1] - out[remIdx + 1];
                sb += out[addIdx + 2] - out[remIdx + 2];
                sa += out[addIdx + 3] - out[remIdx + 3];
            }
        }
        // Vertical pass: tmp -> out
        for (let x = 0; x < width; x++) {
            let sr = 0, sg = 0, sb = 0, sa = 0;
            for (let k = -r; k <= r; k++) {
                const cy = clamp(k, 0, height - 1);
                const idx = (cy * width + x) * 4;
                sr += tmp[idx];
                sg += tmp[idx + 1];
                sb += tmp[idx + 2];
                sa += tmp[idx + 3];
            }
            for (let y = 0; y < height; y++) {
                const dst = (y * width + x) * 4;
                out[dst] = Math.round(sr / span);
                out[dst + 1] = Math.round(sg / span);
                out[dst + 2] = Math.round(sb / span);
                out[dst + 3] = Math.round(sa / span);
                const addY = clamp(y + r + 1, 0, height - 1);
                const remY = clamp(y - r, 0, height - 1);
                const addIdx = (addY * width + x) * 4;
                const remIdx = (remY * width + x) * 4;
                sr += tmp[addIdx] - tmp[remIdx];
                sg += tmp[addIdx + 1] - tmp[remIdx + 1];
                sb += tmp[addIdx + 2] - tmp[remIdx + 2];
                sa += tmp[addIdx + 3] - tmp[remIdx + 3];
            }
        }
    }
    return out;
}

export function frameWorkerPayload(spec: RenderJobSpec, pngBytes: Uint8Array): Uint8Array {
    const json = new TextEncoder().encode(JSON.stringify(spec));
    const out = new Uint8Array(4 + json.length + pngBytes.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, json.length, false);
    out.set(json, 4);
    out.set(pngBytes, 4 + json.length);
    return out;
}

export function parseWorkerPayload(buf: Uint8Array): {spec: RenderJobSpec; pngBytes: Uint8Array} {
    if (buf.length < 4) throw Error('Invalid worker payload');
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const jsonLen = view.getUint32(0, false);
    if (4 + jsonLen > buf.length) throw Error('Truncated worker payload');
    const jsonStr = new TextDecoder().decode(buf.subarray(4, 4 + jsonLen));
    const spec = JSON.parse(jsonStr) as RenderJobSpec;
    const pngBytes = buf.subarray(4 + jsonLen);
    return {spec, pngBytes};
}

// Privacy mask annotations are irreversibly burned into base raster pixels on commit.
export function isPrivacyAnnotation(
    ann: Annotation,
): ann is MosaicAnnotation | BlurAnnotation | RedactAnnotation {
    return ann.type === 'redact' || ann.type === 'mosaic' || ann.type === 'blur';
}

export type VectorAnnotation = Exclude<Annotation, RedactAnnotation | MosaicAnnotation | BlurAnnotation>;

export interface PrivacyRenderStages {
    redacts: RedactAnnotation[];
    filters: Array<BlurAnnotation | MosaicAnnotation>;
    vectors: VectorAnnotation[];
}

// Canonical 3-stage privacy-first render order:
// 1. Solid opaque redactions cover source pixels first.
// 2. Blur and mosaic filters sample only the post-redaction surface.
// 3. Vector annotations (including loupe) render on top and sample only the sanitized base.
export function partitionPrivacyStages(annotations: readonly Annotation[]): PrivacyRenderStages {
    const redacts: RedactAnnotation[] = [];
    const filters: Array<BlurAnnotation | MosaicAnnotation> = [];
    const vectors: VectorAnnotation[] = [];
    for (const ann of annotations) {
        if (ann.type === 'redact') redacts.push(cloneAnnotation(ann) as RedactAnnotation);
        else if (ann.type === 'blur' || ann.type === 'mosaic')
            filters.push(cloneAnnotation(ann) as BlurAnnotation | MosaicAnnotation);
        else vectors.push(cloneAnnotation(ann) as VectorAnnotation);
    }
    return {redacts, filters, vectors};
}

export function partitionAnnotationsForCommit(annotations: readonly Annotation[]): {
    privacy: Annotation[];
    vectors: Annotation[];
} {
    const {redacts, filters, vectors} = partitionPrivacyStages(annotations);
    return {privacy: [...redacts, ...filters], vectors};
}

export function scaleAnnotations(
    annotations: readonly Annotation[],
    scaleX: number,
    scaleY: number,
): Annotation[] {
    if (!Number.isFinite(scaleX) || !Number.isFinite(scaleY) || scaleX <= 0 || scaleY <= 0) {
        return annotations.map(cloneAnnotation);
    }
    if (Math.abs(scaleX - 1) < 1e-6 && Math.abs(scaleY - 1) < 1e-6) {
        return annotations.map(cloneAnnotation);
    }
    const uniform = (scaleX + scaleY) / 2;
    return annotations.map(ann => {
        switch (ann.type) {
            case 'rect':
            case 'ellipse':
                return {
                    ...ann,
                    x: ann.x * scaleX,
                    y: ann.y * scaleY,
                    width: ann.width * scaleX,
                    height: ann.height * scaleY,
                    strokeWidth: Math.max(1, Math.round(ann.strokeWidth * uniform)),
                };
            case 'mosaic':
                return {
                    ...ann,
                    x: ann.x * scaleX,
                    y: ann.y * scaleY,
                    width: ann.width * scaleX,
                    height: ann.height * scaleY,
                    blockSize: Math.max(4, Math.round(ann.blockSize * uniform)),
                };
            case 'blur':
                return {
                    ...ann,
                    x: ann.x * scaleX,
                    y: ann.y * scaleY,
                    width: ann.width * scaleX,
                    height: ann.height * scaleY,
                    radius: Math.max(2, Math.round(ann.radius * uniform)),
                };
            case 'redact':
            case 'spotlight':
                return {
                    ...ann,
                    x: ann.x * scaleX,
                    y: ann.y * scaleY,
                    width: ann.width * scaleX,
                    height: ann.height * scaleY,
                };
            case 'arrow':
                return {
                    ...ann,
                    x1: ann.x1 * scaleX,
                    y1: ann.y1 * scaleY,
                    x2: ann.x2 * scaleX,
                    y2: ann.y2 * scaleY,
                    ...(typeof ann.cx === 'number' ? {cx: ann.cx * scaleX} : {}),
                    ...(typeof ann.cy === 'number' ? {cy: ann.cy * scaleY} : {}),
                    strokeWidth: Math.max(1, Math.round(ann.strokeWidth * uniform)),
                };
            case 'measure':
                return {
                    ...ann,
                    x1: ann.x1 * scaleX,
                    y1: ann.y1 * scaleY,
                    x2: ann.x2 * scaleX,
                    y2: ann.y2 * scaleY,
                    strokeWidth: Math.max(1, Math.round(ann.strokeWidth * uniform)),
                };
            case 'loupe':
                return {
                    ...ann,
                    x: ann.x * scaleX,
                    y: ann.y * scaleY,
                    radius: Math.max(20, Math.round(ann.radius * uniform)),
                    strokeWidth: Math.max(1, Math.round(ann.strokeWidth * uniform)),
                };
            case 'pen':
            case 'highlighter':
                return {
                    ...ann,
                    points: ann.points.map(p => ({x: p.x * scaleX, y: p.y * scaleY})),
                    strokeWidth: Math.max(1, Math.round(ann.strokeWidth * uniform)),
                };
            case 'step':
                return {
                    ...ann,
                    x: ann.x * scaleX,
                    y: ann.y * scaleY,
                    radius: Math.max(8, Math.round(ann.radius * uniform)),
                };
            case 'text':
                return {
                    ...ann,
                    x: ann.x * scaleX,
                    y: ann.y * scaleY,
                    fontSize: Math.max(10, Math.round(ann.fontSize * uniform)),
                };
        }
    });
}
