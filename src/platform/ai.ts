import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {communicateSubprocess} from './process.js';
import {
    AI_MAX_INPUT_CHARS,
    AI_TEST_TIMEOUT_MS,
    AI_TIMEOUT_MS,
    buildChatEndpoint,
    type AiConfig,
    type AiMode,
    type AiResult,
    type AiWorkerSpec,
} from '../ocr/ai.js';

export function readAiConfig(settings?: Gio.Settings): AiConfig {
    if (!settings) return {enabled: false, baseUrl: '', model: '', apiKey: ''};
    return {
        enabled: settings.get_boolean('ai-enabled'),
        baseUrl: settings.get_string('ai-base-url'),
        model: settings.get_string('ai-model'),
        apiKey: settings.get_string('ai-api-key'),
    };
}

// Opt-in only: spawns an isolated helper subprocess when explicitly triggered by the user.
export async function runAiCleanup(
    extPath: string,
    config: AiConfig,
    mode: AiMode,
    text: string,
    job: Gio.Cancellable,
): Promise<AiResult> {
    if (mode !== 'test' && !config.enabled) return {status: 'unconfigured'};
    const endpoint = buildChatEndpoint(config.baseUrl);
    const model = config.model.trim();
    if (!config.baseUrl.trim() || !model) return {status: 'unconfigured'};
    if (!endpoint) return {status: 'invalid_url'};
    if (text.length > AI_MAX_INPUT_CHARS) return {status: 'too_large'};

    const timeoutMs = mode === 'test' ? AI_TEST_TIMEOUT_MS : AI_TIMEOUT_MS;
    const spec: AiWorkerSpec = {
        endpoint,
        model,
        apiKey: config.apiKey,
        mode,
        text,
        timeoutMs,
    };

    let expired = false;
    const timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, timeoutMs, () => {
        expired = true;
        job.cancel();
        return GLib.SOURCE_REMOVE;
    });
    try {
        const payload = GLib.Bytes.new(new TextEncoder().encode(JSON.stringify(spec)));
        const {exitCode, stdout} = await communicateSubprocess(
            ['gjs', '-m', `${extPath}/helpers/ai-worker.js`],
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
