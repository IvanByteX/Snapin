import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {parseMoCatalog} from '../i18n/index.js';

// Manual overrides reuse the installed gettext catalogs. Missing translations
// fall back to the system language without blocking the Shell main loop.
export async function loadLocaleCatalog(
    extensionPath: string,
    language: string,
    cancellable: Gio.Cancellable | null = null,
): Promise<Record<string, string> | undefined> {
    if (language === 'en' || !/^[a-z]{2}(?:_[A-Z]{2})?$/.test(language)) return undefined;
    const path = GLib.build_filenamev([extensionPath, 'locale', language, 'LC_MESSAGES', 'snapin.mo']);
    const file = Gio.File.new_for_path(path);
    return new Promise(resolve => {
        file.load_contents_async(cancellable, (_, result) => {
            try {
                const [ok, bytes] = file.load_contents_finish(result);
                resolve(ok ? parseMoCatalog(bytes) : undefined);
            } catch {
                resolve(undefined);
            }
        });
    });
}
