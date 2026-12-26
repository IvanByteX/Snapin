// Pure TypeScript idempotent GSettings v1 -> v2 migrator and JSON self-healer.
// Free of gi:// imports so it can be unit/fuzz tested directly in Node.

export const CURRENT_SCHEMA_VERSION = 2;

export interface SettingsStoreLike {
    get_int(key: string): number;
    set_int(key: string, value: number): void;
    get_string(key: string): string;
    set_string(key: string, value: string): void;
}

const JSON_ARRAY_KEYS = ['ai-profiles', 'ai-custom-presets', 'recent-styles'] as const;

export function sanitizeJsonArrayString(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    try {
        const parsed = JSON.parse(trimmed);
        return Array.isArray(parsed) ? trimmed : '';
    } catch {
        return '';
    }
}

export function migrateSettings(store: SettingsStoreLike): {migratedFrom: number; repairedKeys: string[]} {
    let version = 1;
    try {
        version = store.get_int('schema-version');
    } catch {
        version = 1;
    }
    const repairedKeys: string[] = [];
    for (const key of JSON_ARRAY_KEYS) {
        try {
            const raw = store.get_string(key);
            const clean = sanitizeJsonArrayString(raw);
            if (raw !== clean) {
                store.set_string(key, clean);
                repairedKeys.push(key);
            }
        } catch {
            // Ignore missing keys on partial test stores.
        }
    }
    if (version < CURRENT_SCHEMA_VERSION) {
        try {
            store.set_int('schema-version', CURRENT_SCHEMA_VERSION);
        } catch {
            // Ignore read-only test stores.
        }
    }
    return {migratedFrom: version, repairedKeys};
}
