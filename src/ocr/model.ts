import type {Translator} from '../i18n/index.js';
import {clamp, type Rect} from '../capture/geometry.js';

export const OCR_LANGUAGES = [
    'chi_sim+eng',
    'chi_sim',
    'eng',
    'chi_tra+eng',
    'chi_tra',
    'jpn+eng',
    'jpn',
    'kor+eng',
    'kor',
    'deu+eng',
    'deu',
    'fra+eng',
    'fra',
    'spa+eng',
    'spa',
    'rus+eng',
    'rus',
    'ita+eng',
    'ita',
    'por+eng',
    'por',
] as const;
export type OcrLanguage = typeof OCR_LANGUAGES[number];

export function ocrLanguage(value: string): OcrLanguage {
    return OCR_LANGUAGES.find(lang => lang === value) ?? OCR_LANGUAGES[0];
}

export function languageLabel(language: OcrLanguage, tr: Translator): string {
    switch (language) {
        case 'chi_sim+eng': return tr('Simplified Chinese + English');
        case 'chi_sim': return tr('Simplified Chinese');
        case 'eng': return tr('English');
        case 'chi_tra+eng': return tr('Traditional Chinese + English');
        case 'chi_tra': return tr('Traditional Chinese');
        case 'jpn+eng': return tr('Japanese + English');
        case 'jpn': return tr('Japanese');
        case 'kor+eng': return tr('Korean + English');
        case 'kor': return tr('Korean');
        case 'deu+eng': return tr('German + English');
        case 'deu': return tr('German');
        case 'fra+eng': return tr('French + English');
        case 'fra': return tr('French');
        case 'spa+eng': return tr('Spanish + English');
        case 'spa': return tr('Spanish');
        case 'rus+eng': return tr('Russian + English');
        case 'rus': return tr('Russian');
        case 'ita+eng': return tr('Italian + English');
        case 'ita': return tr('Italian');
        case 'por+eng': return tr('Portuguese + English');
        case 'por': return tr('Portuguese');
    }
}

export type OcrResult =
    | {status: 'ok'; text: string}
    | {status: 'languages'; packs: OcrLanguage[]}
    | {status: 'missing' | 'timeout' | 'empty' | 'large' | 'failed'};

export function languages(report: string): OcrLanguage[] {
    const names = new Set(report.split(/\s+/));
    return OCR_LANGUAGES.filter(option => option.split('+').every(pack => names.has(pack)));
}

export function availableLanguagesLabel(packs: readonly OcrLanguage[], tr: Translator): string {
    const singles = packs.filter(pack => !pack.includes('+'));
    if (singles.length === 0) return '';
    if (packs.includes('chi_sim+eng')) {
        const rest = singles.filter(pack => pack !== 'chi_sim' && pack !== 'eng');
        return [languageLabel('chi_sim+eng', tr), ...rest.map(pack => languageLabel(pack, tr))].join(', ');
    }
    if (singles.length === 2 && singles.includes('eng')) {
        const combo = packs.find(pack => pack.includes('+'));
        if (combo) return languageLabel(combo, tr);
    }
    return singles.map(pack => languageLabel(pack, tr)).join(', ');
}

export function fallbackLanguage(requested: OcrLanguage, packs: readonly OcrLanguage[]): OcrLanguage | undefined {
    if (packs.length === 0) return undefined;
    const parts = requested.split('+');
    return packs.find(pack => parts.some(part => pack === part)) ?? packs[0];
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
