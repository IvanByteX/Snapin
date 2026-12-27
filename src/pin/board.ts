import {
    ARROW_ROUTINGS,
    ARROW_STYLES,
    type Annotation,
    type ArrowRouting,
    type ArrowStyle,
} from '../annotation/model.js';
import {PIN_LIMITS, type PinGeometry} from './model.js';

export const BOARD_FORMAT = 'snapin-board';
export const BOARD_VERSION = 2;
export const MAX_BOARD_BYTES = 32 * 1024 * 1024;
export const MAX_BOARD_PINS = PIN_LIMITS.maxPins;
const MAX_BOARD_ANNOTATIONS_PER_PIN = 500;
const MAX_BOARD_POINTS_PER_STROKE = 20_000;
const MAX_BOARD_POINTS_PER_PIN = 50_000;
const MAX_BOARD_TEXT_CHARS = 16_000;
const MAX_BOARD_NOTE_CHARS = 1_000;
const MAX_COORD = 65_536;
const HEX_COLOR_RE = /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i;

export type PinGroupId = 0 | 1 | 2 | 3;

export interface BoardPinRecord {
    pngBase64: string;
    basePngBase64?: string;
    vectorWidth?: number;
    vectorHeight?: number;
    annotations?: Annotation[];
    geom: PinGeometry;
    imageWidth: number;
    imageHeight: number;
    group?: PinGroupId;
    locked?: boolean;
    grayscale?: boolean;
}

export interface SnapinBoardBundle {
    format: typeof BOARD_FORMAT;
    version: typeof BOARD_VERSION;
    createdAt: string;
    pins: BoardPinRecord[];
}

export function detectImageMime(bytes: Uint8Array): 'image/png' | 'image/jpeg' | null {
    if (
        bytes.length >= 8 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47 &&
        bytes[4] === 0x0d &&
        bytes[5] === 0x0a &&
        bytes[6] === 0x1a &&
        bytes[7] === 0x0a
    ) {
        return 'image/png';
    }
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return 'image/jpeg';
    }
    return null;
}

export function utf8ByteLength(str: string): number {
    return new TextEncoder().encode(str).length;
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP = new Uint8Array(128).fill(255);
for (let i = 0; i < B64_CHARS.length; i++) B64_LOOKUP[B64_CHARS.charCodeAt(i)] = i;

const B64_CODES = new Uint8Array(64);
for (let i = 0; i < B64_CHARS.length; i++) B64_CODES[i] = B64_CHARS.charCodeAt(i);
const B64_DECODER = new TextDecoder();

// Portable base64 codec (works identically in Node 24 and GJS without Buffer or GLib).
export function bytesToBase64(bytes: Uint8Array): string {
    const len = bytes.length;
    if (len === 0) return '';
    const out = new Uint8Array(Math.ceil(len / 3) * 4);
    let p = 0;
    const full = len - (len % 3);
    for (let i = 0; i < full; i += 3) {
        const triple = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
        out[p++] = B64_CODES[(triple >> 18) & 63];
        out[p++] = B64_CODES[(triple >> 12) & 63];
        out[p++] = B64_CODES[(triple >> 6) & 63];
        out[p++] = B64_CODES[triple & 63];
    }
    const rem = len - full;
    if (rem === 1) {
        const b0 = bytes[full];
        out[p++] = B64_CODES[b0 >> 2];
        out[p++] = B64_CODES[(b0 & 3) << 4];
        out[p++] = 61;
        out[p++] = 61;
    } else if (rem === 2) {
        const triple = (bytes[full] << 16) | (bytes[full + 1] << 8);
        out[p++] = B64_CODES[(triple >> 18) & 63];
        out[p++] = B64_CODES[(triple >> 12) & 63];
        out[p++] = B64_CODES[(triple >> 6) & 63];
        out[p++] = 61;
    }
    return B64_DECODER.decode(out);
}

export function base64ToBytes(b64: string): Uint8Array | null {
    const clean = b64.replace(/\s+/g, '');
    if (!clean || clean.length % 4 !== 0) return null;
    const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
    const outLen = (clean.length / 4) * 3 - pad;
    if (outLen <= 0 || outLen > PIN_LIMITS.maxInputBytes) return null;
    const out = new Uint8Array(outLen);
    let pos = 0;
    for (let i = 0; i < clean.length; i += 4) {
        const c0 = clean.charCodeAt(i);
        const c1 = clean.charCodeAt(i + 1);
        const c2 = clean.charCodeAt(i + 2);
        const c3 = clean.charCodeAt(i + 3);
        const v0 = c0 < 128 ? B64_LOOKUP[c0] : 255;
        const v1 = c1 < 128 ? B64_LOOKUP[c1] : 255;
        const v2 = c2 === 61 ? 0 : c2 < 128 ? B64_LOOKUP[c2] : 255;
        const v3 = c3 === 61 ? 0 : c3 < 128 ? B64_LOOKUP[c3] : 255;
        if (v0 === 255 || v1 === 255 || v2 === 255 || v3 === 255) return null;
        const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
        if (pos < outLen) out[pos++] = (triple >> 16) & 0xff;
        if (pos < outLen) out[pos++] = (triple >> 8) & 0xff;
        if (pos < outLen) out[pos++] = triple & 0xff;
    }
    return out;
}

export function serializeBoardBundle(pins: readonly BoardPinRecord[], now = new Date()): string {
    const bundle: SnapinBoardBundle = {
        format: BOARD_FORMAT,
        version: BOARD_VERSION,
        createdAt: now.toISOString(),
        pins: pins.slice(0, MAX_BOARD_PINS),
    };
    return JSON.stringify(bundle);
}

export type SerializeBoardResult =
    | {ok: true; json: string; bytes: number}
    | {ok: false; reason: 'empty' | 'too_large'};

export function serializeBoardBundleChecked(
    pins: readonly BoardPinRecord[],
    now = new Date(),
): SerializeBoardResult {
    const slice = pins.slice(0, MAX_BOARD_PINS);
    if (slice.length === 0) return {ok: false, reason: 'empty'};
    // Estimate payload size before JSON.stringify so obviously oversized boards fail fast.
    let estimated = 128;
    for (const p of slice) {
        estimated += p.pngBase64.length + (p.basePngBase64?.length ?? 0) + 256;
        if (estimated > MAX_BOARD_BYTES) return {ok: false, reason: 'too_large'};
    }
    const json = serializeBoardBundle(slice, now);
    const bytes = utf8ByteLength(json);
    if (bytes > MAX_BOARD_BYTES) return {ok: false, reason: 'too_large'};
    return {ok: true, json, bytes};
}

function isFiniteCoord(v: unknown): v is number {
    return typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= MAX_COORD;
}

function isPositiveDim(v: unknown): v is number {
    return typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= MAX_COORD;
}

function isHexColor(v: unknown): v is string {
    return typeof v === 'string' && HEX_COLOR_RE.test(v);
}

function isStrokeWidth(v: unknown): v is number {
    return typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 128;
}

function pickKeysInOrder<T extends Record<string, unknown>>(source: Record<string, unknown>, validated: T): T {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(source)) {
        if (Object.prototype.hasOwnProperty.call(validated, k)) {
            out[k] = validated[k];
        }
    }
    for (const k of Object.keys(validated)) {
        if (!Object.prototype.hasOwnProperty.call(out, k)) {
            out[k] = validated[k];
        }
    }
    return out as T;
}

function validateEditableAnnotation(
    raw: unknown,
    seenIds: Set<number>,
    pointCounter: {total: number},
): Annotation | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const a = raw as Record<string, unknown>;
    if (typeof a.id !== 'number' || !Number.isInteger(a.id) || a.id <= 0 || seenIds.has(a.id)) {
        return null;
    }
    const id = a.id;
    const type = a.type;
    // Privacy tools (redact, mosaic, blur) must never appear as editable board vectors.
    if (type === 'redact' || type === 'mosaic' || type === 'blur') return null;

    switch (type) {
        case 'rect':
        case 'ellipse': {
            if (
                !isFiniteCoord(a.x) ||
                !isFiniteCoord(a.y) ||
                !isPositiveDim(a.width) ||
                !isPositiveDim(a.height) ||
                !isHexColor(a.color) ||
                !isStrokeWidth(a.strokeWidth)
            ) {
                return null;
            }
            seenIds.add(id);
            return pickKeysInOrder(a, {
                id,
                type,
                x: a.x,
                y: a.y,
                width: a.width,
                height: a.height,
                color: a.color,
                strokeWidth: a.strokeWidth,
            });
        }
        case 'arrow': {
            if (
                !isFiniteCoord(a.x1) ||
                !isFiniteCoord(a.y1) ||
                !isFiniteCoord(a.x2) ||
                !isFiniteCoord(a.y2) ||
                !isHexColor(a.color) ||
                !isStrokeWidth(a.strokeWidth)
            ) {
                return null;
            }
            if (a.style !== undefined && (typeof a.style !== 'string' || !ARROW_STYLES.includes(a.style as ArrowStyle))) {
                return null;
            }
            if (
                a.routing !== undefined &&
                (typeof a.routing !== 'string' || !ARROW_ROUTINGS.includes(a.routing as ArrowRouting))
            ) {
                return null;
            }
            if (a.cx !== undefined && !isFiniteCoord(a.cx)) return null;
            if (a.cy !== undefined && !isFiniteCoord(a.cy)) return null;
            seenIds.add(id);
            return pickKeysInOrder(a, {
                id,
                type: 'arrow' as const,
                x1: a.x1,
                y1: a.y1,
                x2: a.x2,
                y2: a.y2,
                color: a.color,
                strokeWidth: a.strokeWidth,
                ...(a.style !== undefined ? {style: a.style as ArrowStyle} : {}),
                ...(a.routing !== undefined ? {routing: a.routing as ArrowRouting} : {}),
                ...(a.cx !== undefined ? {cx: a.cx as number} : {}),
                ...(a.cy !== undefined ? {cy: a.cy as number} : {}),
            });
        }
        case 'measure': {
            if (
                !isFiniteCoord(a.x1) ||
                !isFiniteCoord(a.y1) ||
                !isFiniteCoord(a.x2) ||
                !isFiniteCoord(a.y2) ||
                !isHexColor(a.color) ||
                !isStrokeWidth(a.strokeWidth)
            ) {
                return null;
            }
            seenIds.add(id);
            return pickKeysInOrder(a, {
                id,
                type: 'measure' as const,
                x1: a.x1,
                y1: a.y1,
                x2: a.x2,
                y2: a.y2,
                color: a.color,
                strokeWidth: a.strokeWidth,
            });
        }
        case 'loupe': {
            if (
                !isFiniteCoord(a.x) ||
                !isFiniteCoord(a.y) ||
                !isPositiveDim(a.radius) ||
                typeof a.zoom !== 'number' ||
                !Number.isFinite(a.zoom) ||
                a.zoom < 1 ||
                a.zoom > 10 ||
                !isHexColor(a.color) ||
                !isStrokeWidth(a.strokeWidth)
            ) {
                return null;
            }
            seenIds.add(id);
            return pickKeysInOrder(a, {
                id,
                type: 'loupe' as const,
                x: a.x,
                y: a.y,
                radius: a.radius,
                zoom: a.zoom,
                color: a.color,
                strokeWidth: a.strokeWidth,
            });
        }
        case 'pen':
        case 'highlighter': {
            if (
                !Array.isArray(a.points) ||
                a.points.length === 0 ||
                a.points.length > MAX_BOARD_POINTS_PER_STROKE ||
                pointCounter.total + a.points.length > MAX_BOARD_POINTS_PER_PIN ||
                !isHexColor(a.color) ||
                !isStrokeWidth(a.strokeWidth)
            ) {
                return null;
            }
            const points: Array<{x: number; y: number}> = [];
            for (const pt of a.points) {
                if (!pt || typeof pt !== 'object' || Array.isArray(pt)) return null;
                const p = pt as Record<string, unknown>;
                if (!isFiniteCoord(p.x) || !isFiniteCoord(p.y)) return null;
                points.push({x: p.x, y: p.y});
            }
            pointCounter.total += points.length;
            seenIds.add(id);
            return pickKeysInOrder(a, {
                id,
                type,
                points,
                color: a.color,
                strokeWidth: a.strokeWidth,
            });
        }
        case 'spotlight': {
            if (
                !isFiniteCoord(a.x) ||
                !isFiniteCoord(a.y) ||
                !isPositiveDim(a.width) ||
                !isPositiveDim(a.height)
            ) {
                return null;
            }
            if (
                a.dimOpacity !== undefined &&
                (typeof a.dimOpacity !== 'number' || !Number.isFinite(a.dimOpacity) || a.dimOpacity <= 0 || a.dimOpacity > 1)
            ) {
                return null;
            }
            seenIds.add(id);
            return pickKeysInOrder(a, {
                id,
                type: 'spotlight' as const,
                x: a.x,
                y: a.y,
                width: a.width,
                height: a.height,
                ...(a.dimOpacity !== undefined ? {dimOpacity: a.dimOpacity as number} : {}),
            });
        }
        case 'step': {
            if (
                !isFiniteCoord(a.x) ||
                !isFiniteCoord(a.y) ||
                typeof a.number !== 'number' ||
                !Number.isInteger(a.number) ||
                a.number <= 0 ||
                a.number > 9999 ||
                !isPositiveDim(a.radius) ||
                !isHexColor(a.color)
            ) {
                return null;
            }
            if (a.note !== undefined && (typeof a.note !== 'string' || a.note.length > MAX_BOARD_NOTE_CHARS)) {
                return null;
            }
            seenIds.add(id);
            return pickKeysInOrder(a, {
                id,
                type: 'step' as const,
                x: a.x,
                y: a.y,
                number: a.number,
                radius: a.radius,
                color: a.color,
                ...(a.note !== undefined ? {note: a.note as string} : {}),
            });
        }
        case 'text': {
            if (
                !isFiniteCoord(a.x) ||
                !isFiniteCoord(a.y) ||
                typeof a.text !== 'string' ||
                a.text.length > MAX_BOARD_TEXT_CHARS ||
                !isHexColor(a.color) ||
                typeof a.fontSize !== 'number' ||
                !Number.isFinite(a.fontSize) ||
                a.fontSize < 6 ||
                a.fontSize > 256
            ) {
                return null;
            }
            if (a.pill !== undefined && typeof a.pill !== 'boolean') return null;
            seenIds.add(id);
            return pickKeysInOrder(a, {
                id,
                type: 'text' as const,
                x: a.x,
                y: a.y,
                text: a.text,
                color: a.color,
                fontSize: a.fontSize,
                ...(a.pill !== undefined ? {pill: a.pill as boolean} : {}),
            });
        }
        default:
            return null;
    }
}

export type ParseBoardResult =
    | {ok: true; bundle: SnapinBoardBundle}
    | {ok: false; reason: 'too_large' | 'invalid_json' | 'invalid_format' | 'invalid_pin'};

export function parseBoardBundle(raw: string): ParseBoardResult {
    if (typeof raw !== 'string' || raw.length === 0) return {ok: false, reason: 'invalid_json'};
    if (raw.length > MAX_BOARD_BYTES) return {ok: false, reason: 'too_large'};
    if (raw.length > MAX_BOARD_BYTES / 3 && utf8ByteLength(raw) > MAX_BOARD_BYTES) {
        return {ok: false, reason: 'too_large'};
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return {ok: false, reason: 'invalid_json'};
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {ok: false, reason: 'invalid_format'};
    }
    const obj = parsed as Partial<SnapinBoardBundle>;
    if (obj.format !== BOARD_FORMAT || obj.version !== BOARD_VERSION || !Array.isArray(obj.pins)) {
        return {ok: false, reason: 'invalid_format'};
    }
    if (obj.pins.length === 0 || obj.pins.length > MAX_BOARD_PINS) {
        return {ok: false, reason: 'invalid_pin'};
    }

    const validPins: BoardPinRecord[] = [];
    let totalPixels = 0;
    for (const item of obj.pins) {
        if (!item || typeof item !== 'object') return {ok: false, reason: 'invalid_pin'};
        if (typeof item.pngBase64 !== 'string' || item.pngBase64.length < 16) {
            return {ok: false, reason: 'invalid_pin'};
        }
        const w = item.imageWidth;
        const h = item.imageHeight;
        if (
            !Number.isInteger(w) ||
            !Number.isInteger(h) ||
            w <= 0 ||
            h <= 0 ||
            w > PIN_LIMITS.maxDimension ||
            h > PIN_LIMITS.maxDimension
        ) {
            return {ok: false, reason: 'invalid_pin'};
        }
        totalPixels += w * h;
        if (totalPixels > PIN_LIMITS.maxTotalPixels) return {ok: false, reason: 'too_large'};
        const g = item.geom;
        if (
            !g ||
            typeof g !== 'object' ||
            !Number.isFinite(g.x) ||
            !Number.isFinite(g.y) ||
            !Number.isFinite(g.baseWidth) ||
            !Number.isFinite(g.baseHeight) ||
            !Number.isFinite(g.zoom) ||
            !Number.isFinite(g.opacity)
        ) {
            return {ok: false, reason: 'invalid_pin'};
        }
        const group: PinGroupId =
            item.group === 1 || item.group === 2 || item.group === 3 ? item.group : 0;

        let layerFields:
            | {
                  basePngBase64: string;
                  vectorWidth: number;
                  vectorHeight: number;
                  annotations: Annotation[];
              }
            | undefined;
        if (item.basePngBase64 !== undefined) {
            if (typeof item.basePngBase64 !== 'string' || item.basePngBase64.length < 16) {
                return {ok: false, reason: 'invalid_pin'};
            }
            const vw = item.vectorWidth === undefined ? g.baseWidth : item.vectorWidth;
            const vh = item.vectorHeight === undefined ? g.baseHeight : item.vectorHeight;
            if (
                typeof vw !== 'number' ||
                typeof vh !== 'number' ||
                !Number.isFinite(vw) ||
                !Number.isFinite(vh) ||
                vw <= 0 ||
                vh <= 0 ||
                vw > PIN_LIMITS.maxDimension ||
                vh > PIN_LIMITS.maxDimension
            ) {
                return {ok: false, reason: 'invalid_pin'};
            }
            if (item.annotations !== undefined && !Array.isArray(item.annotations)) {
                return {ok: false, reason: 'invalid_pin'};
            }
            const rawAnns = item.annotations ?? [];
            if (rawAnns.length > MAX_BOARD_ANNOTATIONS_PER_PIN) {
                return {ok: false, reason: 'invalid_pin'};
            }
            const seenIds = new Set<number>();
            const pointCounter = {total: 0};
            const validAnns: Annotation[] = [];
            for (const rawAnn of rawAnns) {
                const validated = validateEditableAnnotation(rawAnn, seenIds, pointCounter);
                if (!validated) return {ok: false, reason: 'invalid_pin'};
                validAnns.push(validated);
            }
            layerFields = {
                basePngBase64: item.basePngBase64,
                vectorWidth: vw,
                vectorHeight: vh,
                annotations: validAnns,
            };
        } else if (item.annotations !== undefined) {
            return {ok: false, reason: 'invalid_pin'};
        }

        validPins.push({
            pngBase64: item.pngBase64,
            ...(layerFields ?? {}),
            geom: {
                x: Math.round(g.x),
                y: Math.round(g.y),
                baseWidth: Math.max(PIN_LIMITS.minSize, Math.round(g.baseWidth)),
                baseHeight: Math.max(PIN_LIMITS.minSize, Math.round(g.baseHeight)),
                zoom: Math.max(PIN_LIMITS.minZoom, Math.min(PIN_LIMITS.maxZoom, g.zoom)),
                opacity: Math.max(PIN_LIMITS.minOpacity, Math.min(PIN_LIMITS.maxOpacity, g.opacity)),
            },
            imageWidth: Math.round(w),
            imageHeight: Math.round(h),
            group,
            locked: Boolean(item.locked),
            grayscale: Boolean(item.grayscale),
        });
    }

    return {
        ok: true,
        bundle: {
            format: BOARD_FORMAT,
            version: BOARD_VERSION,
            createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : new Date().toISOString(),
            pins: validPins,
        },
    };
}
