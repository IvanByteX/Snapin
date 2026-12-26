import type {Annotation} from '../annotation/model.js';
import {PIN_LIMITS, type PinGeometry} from './model.js';

export const BOARD_FORMAT = 'snapin-board';
export const BOARD_VERSION = 2;
export const MAX_BOARD_BYTES = 32 * 1024 * 1024;
export const MAX_BOARD_PINS = PIN_LIMITS.maxPins;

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

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP = new Uint8Array(128).fill(255);
for (let i = 0; i < B64_CHARS.length; i++) B64_LOOKUP[B64_CHARS.charCodeAt(i)] = i;

// Portable base64 codec (works identically in Node 24 and GJS without Buffer or GLib).
export function bytesToBase64(bytes: Uint8Array): string {
    const out: string[] = [];
    const len = bytes.length;
    for (let i = 0; i < len; i += 3) {
        const b0 = bytes[i];
        const b1 = i + 1 < len ? bytes[i + 1] : 0;
        const b2 = i + 2 < len ? bytes[i + 2] : 0;
        const triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(
            B64_CHARS[(triple >> 18) & 63],
            B64_CHARS[(triple >> 12) & 63],
            i + 1 < len ? B64_CHARS[(triple >> 6) & 63] : '=',
            i + 2 < len ? B64_CHARS[triple & 63] : '=',
        );
    }
    return out.join('');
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

export type ParseBoardResult =
    | {ok: true; bundle: SnapinBoardBundle}
    | {ok: false; reason: 'too_large' | 'invalid_json' | 'invalid_format' | 'invalid_pin'};

export function parseBoardBundle(raw: string): ParseBoardResult {
    if (typeof raw !== 'string' || raw.length === 0) return {ok: false, reason: 'invalid_json'};
    if (raw.length > MAX_BOARD_BYTES) return {ok: false, reason: 'too_large'};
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
        validPins.push({
            pngBase64: item.pngBase64,
            ...(typeof item.basePngBase64 === 'string' && item.basePngBase64.length >= 16
                ? {
                      basePngBase64: item.basePngBase64,
                      vectorWidth: Number.isFinite(item.vectorWidth) ? item.vectorWidth : g.baseWidth,
                      vectorHeight: Number.isFinite(item.vectorHeight) ? item.vectorHeight : g.baseHeight,
                      annotations: Array.isArray(item.annotations) ? item.annotations : [],
                  }
                : {}),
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
