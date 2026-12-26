import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {parseMoCatalog} from '../i18n/index.js';

const VALID_LOCALE_RE = /^[a-z]{2}(?:_[A-Z]{2})?$/;

// Loads standard GNU Gettext .mo catalog on demand when the user selects a
// manual UI language override. Avoids duplicate JSON or generated JS catalogs.
export function loadLocaleCatalog(
    extensionPath: string,
    language: string,
    cache?: Map<string, Record<string, string>>,
): Record<string, string> | undefined {
    if (!language || language === 'system' || language === 'en') return undefined;
    if (!VALID_LOCALE_RE.test(language)) return undefined;
    const cached = cache?.get(language);
    if (cached) return cached;
    try {
        const filePath = GLib.build_filenamev([
            extensionPath,
            'locale',
            language,
            'LC_MESSAGES',
            'snapin.mo',
        ]);
        const file = Gio.File.new_for_path(filePath);
        if (!file.query_exists(null)) return undefined;
        const [ok, bytes] = file.load_contents(null);
        if (!ok || !bytes) return undefined;
        const table = parseMoCatalog(bytes);
        cache?.set(language, table);
        return table;
    } catch {
        return undefined;
    }
}
