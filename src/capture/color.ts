import {clamp} from './geometry.js';

export type ColorFormat = 'hex' | 'rgb' | 'hsl' | 'oklch';

export function nextColorFormat(format: ColorFormat): ColorFormat {
    if (format === 'hex') return 'rgb';
    if (format === 'rgb') return 'hsl';
    if (format === 'hsl') return 'oklch';
    return 'hex';
}

export function formatHexColor(r: number, g: number, b: number): string {
    const hex = (v: number) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0').toUpperCase();
    return `#${hex(r)}${hex(g)}${hex(b)}`;
}

export function parseRgbHex(hex: string): {r: number; g: number; b: number} | null {
    const clean = hex.trim().replace(/^#/, '');
    if (!/^[0-9a-f]{6}$/i.test(clean)) return null;
    return {
        r: parseInt(clean.slice(0, 2), 16),
        g: parseInt(clean.slice(2, 4), 16),
        b: parseInt(clean.slice(4, 6), 16),
    };
}

function srgbToLinear(c: number): number {
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function rgbToOklch(r: number, g: number, b: number): {L: number; C: number; H: number} {
    const lr = srgbToLinear(clamp(r, 0, 255) / 255);
    const lg = srgbToLinear(clamp(g, 0, 255) / 255);
    const lb = srgbToLinear(clamp(b, 0, 255) / 255);

    // Exact Björn Ottosson sRGB -> Oklab matrix
    const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);

    const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
    const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    const bLab = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;

    const C = Math.hypot(a, bLab);
    let H = (Math.atan2(bLab, a) * 180) / Math.PI;
    if (H < 0) H += 360;
    if (C < 1e-4) H = 0;
    return {L: clamp(L, 0, 1), C, H};
}

export function formatColor(hex: string, format: ColorFormat): string {
    const rgb = parseRgbHex(hex);
    if (!rgb) return hex.toUpperCase();
    const {r, g, b} = rgb;
    if (format === 'hex') return formatHexColor(r, g, b);
    if (format === 'rgb') return `rgb(${r}, ${g}, ${b})`;
    if (format === 'oklch') {
        const {L, C, H} = rgbToOklch(r, g, b);
        const lPct = (L * 100).toFixed(1);
        const cStr = C.toFixed(3);
        const hStr = C < 1e-4 ? '0' : Math.round(H).toString();
        return `oklch(${lPct}% ${cStr} ${hStr})`;
    }
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const d = max - min;
    const l = (max + min) / 2;
    let h = 0;
    let s = 0;
    if (d !== 0) {
        s = d / (1 - Math.abs(2 * l - 1));
        if (max === rn) h = ((gn - bn) / d) % 6;
        else if (max === gn) h = (bn - rn) / d + 2;
        else h = (rn - gn) / d + 4;
        h *= 60;
        if (h < 0) h += 360;
    }
    return `hsl(${Math.round(h)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;
}

export function relativeLuminance(hex: string): number {
    const rgb = parseRgbHex(hex);
    if (!rgb) return 0;
    const lr = srgbToLinear(rgb.r / 255);
    const lg = srgbToLinear(rgb.g / 255);
    const lb = srgbToLinear(rgb.b / 255);
    return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

export interface WcagContrast {
    ratio: number;
    level: 'AAA' | 'AA' | 'AA Large' | 'Fail';
    label: string;
}

export function wcagContrastRatio(hexA: string, hexB: string): WcagContrast {
    const lumA = relativeLuminance(hexA);
    const lumB = relativeLuminance(hexB);
    const lighter = Math.max(lumA, lumB);
    const darker = Math.min(lumA, lumB);
    const ratio = Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
    const level: WcagContrast['level'] =
        ratio >= 7 ? 'AAA' : ratio >= 4.5 ? 'AA' : ratio >= 3 ? 'AA Large' : 'Fail';
    return {ratio, level, label: `${ratio.toFixed(2)}:1 · ${level}`};
}
