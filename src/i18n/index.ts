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

// Pure TypeScript GNU Gettext .mo parser so manual language overrides reuse
// standard locale/<lang>/LC_MESSAGES/snapin.mo files with zero duplicate catalogs.
export function parseMoCatalog(bytes: Uint8Array): Record<string, string> {
    if (bytes.byteLength < 28) return {};
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const magic = view.getUint32(0, true);
    let littleEndian: boolean;
    if (magic === 0x950412de) littleEndian = true;
    else if (magic === 0xde120495) littleEndian = false;
    else return {};

    const count = view.getUint32(8, littleEndian);
    const origOffset = view.getUint32(12, littleEndian);
    const transOffset = view.getUint32(16, littleEndian);
    if (count > 50_000) return {};
    if (origOffset + count * 8 > bytes.byteLength || transOffset + count * 8 > bytes.byteLength) return {};

    const decoder = new TextDecoder();
    const table: Record<string, string> = {};
    for (let i = 0; i < count; i++) {
        const oLen = view.getUint32(origOffset + i * 8, littleEndian);
        const oPos = view.getUint32(origOffset + i * 8 + 4, littleEndian);
        const tLen = view.getUint32(transOffset + i * 8, littleEndian);
        const tPos = view.getUint32(transOffset + i * 8 + 4, littleEndian);
        if (oPos + oLen > bytes.byteLength || tPos + tLen > bytes.byteLength) continue;
        if (oLen === 0) continue; // Skip Gettext header entry
        const key = decoder.decode(bytes.subarray(oPos, oPos + oLen));
        const val = decoder.decode(bytes.subarray(tPos, tPos + tLen));
        if (key && val) table[key] = val;
    }
    return table;
}

export function translator(
    language: string,
    system: Translator,
    overrideTable?: Readonly<Record<string, string>>,
): Translator {
    if (language === 'en') return id => id;
    if (language !== 'system' && overrideTable) {
        return id => overrideTable[id] ?? id;
    }
    return system;
}
