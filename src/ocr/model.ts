import type {Translator} from '../i18n/index.js';
import {clamp, type Rect} from '../capture/geometry.js';

export const OCR_LANGUAGES = ['chi_sim+eng', 'chi_sim', 'eng'] as const;
export type OcrLanguage = typeof OCR_LANGUAGES[number];

export function ocrLanguage(value: string): OcrLanguage {
    return OCR_LANGUAGES.find(lang => lang === value) ?? OCR_LANGUAGES[0];
}

export function languageLabel(language: OcrLanguage, tr: Translator): string {
    if (language === 'chi_sim') return tr('Simplified Chinese');
    if (language === 'eng') return tr('English');
    return tr('Simplified Chinese + English');
}

export type OcrResult =
    | {status: 'ok'; text: string}
    | {status: 'languages'; packs: OcrLanguage[]}
    | {status: 'missing' | 'timeout' | 'empty' | 'large' | 'failed'};

export function languages(report: string): OcrLanguage[] {
    const names = new Set(report.split(/\s+/));
    const result: OcrLanguage[] = [];
    if (names.has('chi_sim')) result.push('chi_sim');
    if (names.has('eng')) result.push('eng');
    if (result.length === 2) result.unshift('chi_sim+eng');
    return result;
}

export function decodeResult(bytes: Uint8Array): OcrResult {
    const text = new TextDecoder().decode(bytes).replace(/\r\n?/g, '\n').replace(/\f/g, '').replace(/\n+$/, '');
    return text.trim() ? {status: 'ok', text} : {status: 'empty'};
}

export {selectionMonitor as resultMonitor} from '../capture/geometry.js';

export function placeResult(rect: Rect, screen: Rect, width: number, height: number) {
    const gap = 14,
        edge = 10;
    const right = screen.x + screen.width - width - edge;
    const bottom = screen.y + screen.height - height - edge;
    const below = rect.y + rect.height + gap;
    const above = rect.y - gap - height;
    const x = clamp(rect.x + (rect.width - width) / 2, screen.x + edge, right);
    const y = below <= bottom ? below : above >= screen.y + edge ? above : bottom;
    return {x: Math.round(x), y: Math.round(y)};
}
