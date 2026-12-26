import type {Translator} from '../i18n/index.js';
import {clamp, type Rect} from '../capture/geometry.js';

export const CONCRETE_OCR_LANGUAGES = [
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

export const OCR_LANGUAGES = ['auto', ...CONCRETE_OCR_LANGUAGES] as const;
export type ConcreteOcrLanguage = typeof CONCRETE_OCR_LANGUAGES[number];
export type OcrLanguage = typeof OCR_LANGUAGES[number];

export function ocrLanguage(value: string): OcrLanguage {
    return OCR_LANGUAGES.find(lang => lang === value) ?? 'auto';
}

export function languageLabel(language: OcrLanguage, tr: Translator): string {
    switch (language) {
        case 'auto': return tr('Auto');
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
    | {status: 'ok'; text: string; packs?: OcrLanguage[]}
    | {status: 'languages'; packs: OcrLanguage[]}
    | {status: 'missing' | 'timeout' | 'empty' | 'large' | 'failed'; packs?: OcrLanguage[]};

export function languages(report: string): ConcreteOcrLanguage[] {
    const names = new Set(report.split(/\s+/));
    return CONCRETE_OCR_LANGUAGES.filter(option => option.split('+').every(pack => names.has(pack)));
}

function localePreferredPack(locale?: string): ConcreteOcrLanguage | null {
    const low = (locale ?? '').toLowerCase();
    if (!low) return null;
    if (low.startsWith('zh_tw') || low.startsWith('zh_hk') || low.includes('hant')) return 'chi_tra';
    if (low.startsWith('zh')) return 'chi_sim';
    if (low.startsWith('ja')) return 'jpn';
    if (low.startsWith('ko')) return 'kor';
    if (low.startsWith('de')) return 'deu';
    if (low.startsWith('fr')) return 'fra';
    if (low.startsWith('es')) return 'spa';
    if (low.startsWith('ru')) return 'rus';
    if (low.startsWith('it')) return 'ita';
    if (low.startsWith('pt')) return 'por';
    if (low.startsWith('en')) return 'eng';
    return null;
}

/**
 * Resolves the effective Tesseract `-l` argument for `'auto'` or an explicit choice.
 * For `'auto'`, combines up to 3 installed base packs (prioritizing system locale + English
 * + other installed languages) so mixed-language desktops work without manual switching.
 */
export function resolveTesseractLanguage(
    requested: OcrLanguage,
    packs: readonly OcrLanguage[],
    locale?: string,
): string | null {
    if (requested !== 'auto') {
        return packs.includes(requested) ? requested : null;
    }
    const singles = packs.filter(p => p !== 'auto' && !p.includes('+')) as ConcreteOcrLanguage[];
    if (singles.length === 0) return null;
    const preferred = localePreferredPack(locale);
    const ordered: ConcreteOcrLanguage[] = [];
    const pushIf = (code: ConcreteOcrLanguage | null) => {
        if (code && singles.includes(code) && !ordered.includes(code)) ordered.push(code);
    };
    if (preferred && preferred !== 'eng') pushIf(preferred);
    // Keep non-English installed packs ahead of English so CJK recognition stays primary.
    for (const s of singles) if (s !== 'eng') pushIf(s);
    pushIf('eng');
    return ordered.slice(0, 3).join('+');
}

export function resolvedAutoLabel(packs: readonly OcrLanguage[], tr: Translator, locale?: string): string {
    const resolved = resolveTesseractLanguage('auto', packs, locale);
    if (!resolved) return '';
    const exact = OCR_LANGUAGES.find(opt => opt === resolved);
    if (exact) return languageLabel(exact, tr);
    return resolved
        .split('+')
        .map(part => {
            const match = OCR_LANGUAGES.find(opt => opt === part);
            return match ? languageLabel(match, tr) : part;
        })
        .join(' + ');
}

/**
 * Returns only `auto` + installed language options (plus `selected` if explicitly saved while unavailable)
 * so the Preferences dropdown stays concise instead of showing dozens of uninstalled languages.
 */
export function visibleOcrOptions(packs: readonly OcrLanguage[], selected: OcrLanguage): OcrLanguage[] {
    const options: OcrLanguage[] = ['auto'];
    for (const pack of packs) {
        if (pack !== 'auto' && !options.includes(pack)) options.push(pack);
    }
    if (selected !== 'auto' && !options.includes(selected)) options.push(selected);
    return options;
}

export function ocrQuickSwitchOptions(packs: readonly OcrLanguage[], selected: OcrLanguage, limit = 5): OcrLanguage[] {
    const all = visibleOcrOptions(packs, selected);
    if (all.length <= limit) return all;
    const picked = all.slice(0, limit);
    if (!picked.includes(selected)) picked[picked.length - 1] = selected;
    return picked;
}

export function availableLanguagesLabel(packs: readonly OcrLanguage[], tr: Translator): string {
    const singles = packs.filter(pack => pack !== 'auto' && !pack.includes('+'));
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
    const concrete = packs.filter(p => p !== 'auto');
    if (concrete.length === 0) return undefined;
    if (requested === 'auto') return concrete[0];
    const parts = requested.split('+');
    return concrete.find(pack => parts.some(part => pack === part)) ?? concrete[0];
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
