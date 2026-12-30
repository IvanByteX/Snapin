import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {communicateSubprocess, streamSubprocessLines} from './process.js';
import {
    AI_MAX_INPUT_CHARS,
    AI_MAX_PROFILES,
    AI_MAX_VISION_BASE64_CHARS,
    AI_TEST_TIMEOUT_MS,
    AI_TIMEOUT_MS,
    buildChatEndpoint,
    isVisionMode,
    parseAiCustomPresets,
    parseAiProfiles,
    serializeAiCustomPresets,
    serializeAiProfiles,
    type AiConfig,
    type AiCustomPreset,
    type AiMode,
    type AiProfile,
    type AiResult,
    type AiStreamEvent,
    type AiWorkerSpec,
} from '../ocr/ai.js';

export interface AiSettingsState {
    enabled: boolean;
    visionEnabled: boolean;
    activeIndex: number;
    profiles: AiProfile[];
    customPresets: AiCustomPreset[];
}

export function readAiSettings(settings?: Gio.Settings): AiSettingsState {
    if (!settings) {
        return {
            enabled: false,
            visionEnabled: false,
            activeIndex: 0,
            profiles: parseAiProfiles(''),
            customPresets: [],
        };
    }
    const legacy = {
        baseUrl: settings.get_string('ai-base-url'),
        model: settings.get_string('ai-model'),
        apiKey: settings.get_string('ai-api-key'),
    };
    const rawProfiles = settings.get_string('ai-profiles');
    const profiles = parseAiProfiles(rawProfiles, legacy);
    const activeIndex = Math.max(0, Math.min(AI_MAX_PROFILES - 1, settings.get_int('ai-active-profile')));
    // If legacy fields were edited directly (e.g. via gsettings or tests) without touching ai-profiles,
    // honor the legacy values for the active profile so tests and CLI overrides stay consistent.
    if (!rawProfiles.trim()) {
        profiles[activeIndex] = {...profiles[activeIndex], ...legacy};
    }
    let visionEnabled = false;
    try {
        visionEnabled = settings.get_boolean('ai-vision-enabled');
    } catch {
        visionEnabled = false;
    }
    return {
        enabled: settings.get_boolean('ai-enabled'),
        visionEnabled,
        activeIndex,
        profiles,
        customPresets: parseAiCustomPresets(settings.get_string('ai-custom-presets')),
    };
}

export function saveAiProfiles(settings: Gio.Settings, profiles: readonly AiProfile[], activeIndex: number): void {
    const idx = Math.max(0, Math.min(AI_MAX_PROFILES - 1, activeIndex));
    const active = profiles[idx] ?? {name: '', baseUrl: '', model: '', apiKey: ''};
    settings.set_string('ai-profiles', serializeAiProfiles(profiles));
    if (settings.get_int('ai-active-profile') !== idx) settings.set_int('ai-active-profile', idx);
    if (settings.get_string('ai-base-url') !== active.baseUrl) settings.set_string('ai-base-url', active.baseUrl);
    if (settings.get_string('ai-model') !== active.model) settings.set_string('ai-model', active.model);
    if (settings.get_string('ai-api-key') !== active.apiKey) settings.set_string('ai-api-key', active.apiKey);
}

export function saveAiCustomPresets(settings: Gio.Settings, presets: readonly AiCustomPreset[]): void {
    settings.set_string('ai-custom-presets', serializeAiCustomPresets(presets));
}

export function readAiConfig(settings?: Gio.Settings, profileIndex?: number): AiConfig {
    const state = readAiSettings(settings);
    const idx =
        profileIndex === undefined
            ? state.activeIndex
            : Math.max(0, Math.min(AI_MAX_PROFILES - 1, profileIndex));
    const active = state.profiles[idx];
    return {
        enabled: state.enabled,
        visionEnabled: state.visionEnabled,
        baseUrl: active?.baseUrl ?? '',
        model: active?.model ?? '',
        apiKey: active?.apiKey ?? '',
        profileName: active?.name ?? '',
    };
}

export interface AiCleanupOptions {
    customPrompt?: string;
    imageBase64?: string;
    onProgress?: (preview: string, totalChars: number, thinking: boolean) => void;
}

// Opt-in only: spawns an isolated helper subprocess when explicitly triggered by the user.
export async function runAiCleanup(
    extPath: string,
    config: AiConfig,
    mode: AiMode,
    text: string,
    job: Gio.Cancellable,
    options?: AiCleanupOptions,
): Promise<AiResult> {
    if (isVisionMode(mode) && (!config.enabled || !config.visionEnabled)) return {status: 'unconfigured'};
    if (mode !== 'test' && !isVisionMode(mode) && !config.enabled) return {status: 'unconfigured'};
    const endpoint = buildChatEndpoint(config.baseUrl);
    const model = config.model.trim();
    if (!config.baseUrl.trim() || !model) return {status: 'unconfigured'};
    if (!endpoint) return {status: 'invalid_url'};
    if (text.length > AI_MAX_INPUT_CHARS) return {status: 'too_large'};
    if (options?.imageBase64 && options.imageBase64.length > AI_MAX_VISION_BASE64_CHARS) {
        return {status: 'too_large'};
    }

    const timeoutMs = mode === 'test' ? AI_TEST_TIMEOUT_MS : AI_TIMEOUT_MS;
    const useStream = Boolean(options?.onProgress && mode !== 'test');
    const spec: AiWorkerSpec = {
        endpoint,
        model,
        apiKey: config.apiKey,
        mode,
        customPrompt: options?.customPrompt,
        text,
        ...(isVisionMode(mode) && options?.imageBase64 ? {imageBase64: options.imageBase64} : {}),
        timeoutMs,
        stream: useStream,
    };

    let expired = false;
    const timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, timeoutMs, () => {
        expired = true;
        job.cancel();
        return GLib.SOURCE_REMOVE;
    });
    try {
        const payload = GLib.Bytes.new(new TextEncoder().encode(JSON.stringify(spec)));
        if (useStream) {
            let finalResult: AiResult | undefined;
            const {exitCode} = await streamSubprocessLines(
                flags => Gio.Subprocess.new(['gjs', '-m', `${extPath}/helpers/ai-worker.js`], flags),
                payload,
                line => {
                    if (!line.trim() || job.is_cancelled()) return;
                    try {
                        const ev = JSON.parse(line) as AiStreamEvent;
                        if (ev.type === 'delta') {
                            options?.onProgress?.(ev.preview, ev.totalChars, Boolean(ev.thinking));
                        } else if (ev.type === 'done' && ev.result && typeof ev.result.status === 'string') {
                            finalResult = ev.result;
                        }
                    } catch {
                        // Ignore malformed line fragments.
                    }
                },
                job,
            );
            if (job.is_cancelled()) return {status: expired ? 'timeout' : 'failed'};
            if (finalResult) return finalResult;
            return exitCode === 0 ? {status: 'empty'} : {status: 'failed'};
        }
        const {exitCode, stdout} = await communicateSubprocess(
            flags => Gio.Subprocess.new(['gjs', '-m', `${extPath}/helpers/ai-worker.js`], flags),
            payload,
            job,
        );
        if (job.is_cancelled()) return {status: expired ? 'timeout' : 'failed'};
        if (exitCode !== 0 || !stdout || stdout.get_size() === 0) return {status: 'failed'};
        const raw = stdout.get_data();
        const parsed = JSON.parse(raw ? new TextDecoder().decode(raw) : '') as AiResult;
        return parsed && typeof parsed.status === 'string' ? parsed : {status: 'failed'};
    } catch {
        return {status: expired ? 'timeout' : 'failed'};
    } finally {
        if (!expired) GLib.Source.remove(timer);
    }
}
