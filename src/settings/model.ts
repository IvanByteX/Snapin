export const SNAPIN_SETTING_KEYS = [
    'language',
    'ocr-language',
    'shortcut-capture',
    'shortcut-pin',
    'shortcut-toggle-pins',
    'shortcut-restore-clickthrough',
    'shortcut-clipboard',
    'show-magnifier',
    'default-stroke-width',
    'default-font-size',
    'default-mosaic-block',
    'save-directory',
    'default-pin-opacity',
    'click-through-opacity',
    'pin-show-border',
    'ai-enabled',
    'ai-base-url',
    'ai-model',
    'ai-api-key',
    'ai-profiles',
    'ai-active-profile',
    'ai-custom-presets',
    'recent-styles',
    'export-format',
    'filename-template',
    'save-copy-path',
    'save-notify-open-folder',
    'schema-version',
    'shortcut-record',
    'ai-vision-enabled',
    'screencast-max-seconds',
    'screencast-fps',
    'screencast-format',
    'single-key-tools',
] as const;

export type ShortcutSettingKey =
    | 'shortcut-capture'
    | 'shortcut-pin'
    | 'shortcut-toggle-pins'
    | 'shortcut-restore-clickthrough'
    | 'shortcut-clipboard'
    | 'shortcut-record';

export const DEFAULT_SHORTCUTS: Record<ShortcutSettingKey, string> = {
    'shortcut-capture': 'F1',
    'shortcut-pin': 'F3',
    'shortcut-toggle-pins': '<Shift>F3',
    'shortcut-restore-clickthrough': '<Control><Shift>F3',
    'shortcut-clipboard': '<Alt>F3',
    'shortcut-record': '',
};

const MODIFIER_RE = /^(?:<(?:Control|Shift|Alt|Super|Primary|Mod1|Mod4)>)*([A-Za-z0-9_]+)$/;

export function isValidAccelerator(accel: string): boolean {
    const trimmed = accel.trim();
    if (!trimmed) return false;
    const match = MODIFIER_RE.exec(trimmed);
    if (!match) return false;
    const key = match[1];
    if (/^(Print|Sys_Req|3270_PrintScreen)$/i.test(key)) return false;
    // Reject bare modifier keys without a main key.
    if (/^(?:Control|Shift|Alt|Super|Meta|Hyper)_[LR]$/.test(key)) return false;
    return key.length >= 1 && key.length <= 32;
}

export function formatAcceleratorLabel(accel: string): string {
    return accel
        .replace(/<Control>/g, 'Ctrl+')
        .replace(/<Primary>/g, 'Ctrl+')
        .replace(/<Shift>/g, 'Shift+')
        .replace(/<Alt>/g, 'Alt+')
        .replace(/<Super>/g, 'Super+');
}

export function resetOnlySnapinKeys(
    schemaKeys: readonly string[],
    resetFn: (key: string) => void,
): string[] {
    const allowed = new Set<string>(SNAPIN_SETTING_KEYS);
    const resetKeys: string[] = [];
    for (const key of schemaKeys) {
        if (allowed.has(key)) {
            resetFn(key);
            resetKeys.push(key);
        }
    }
    return resetKeys;
}
