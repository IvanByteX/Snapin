import {catalogs} from './catalogs.js';

export type Translator = (id: string) => string;

export const INTERFACE_LANGUAGES = [
    {code: 'system', label: ''},
    {code: 'en', label: 'English'},
    {code: 'zh_CN', label: '简体中文'},
    {code: 'zh_TW', label: '繁體中文'},
    {code: 'ja', label: '日本語'},
    {code: 'ko', label: '한국어'},
    {code: 'de', label: 'Deutsch'},
    {code: 'fr', label: 'Français'},
    {code: 'es', label: 'Español'},
    {code: 'ru', label: 'Русский'},
] as const;

export type InterfaceLanguage = (typeof INTERFACE_LANGUAGES)[number]['code'];

export function translator(language: string, system: Translator): Translator {
    if (language === 'en') return id => id;
    const table = catalogs[language];
    if (table) return id => table[id] ?? id;
    return system;
}
