export type AiBuiltinMode = 'tidy' | 'markdown' | 'translate' | 'extract' | 'vision_latex' | 'vision_table';
export type AiMode = AiBuiltinMode | 'custom' | 'test';

export interface AiProfile {
    name: string;
    baseUrl: string;
    model: string;
    apiKey: string;
}

export interface AiCustomPreset {
    id: string;
    label: string;
    prompt: string;
}

export interface AiConfig {
    enabled: boolean;
    visionEnabled?: boolean;
    baseUrl: string;
    model: string;
    apiKey: string;
    profileName?: string;
}

export interface AiWorkerSpec {
    endpoint: string;
    model: string;
    apiKey: string;
    mode: AiMode;
    customPrompt?: string;
    text: string;
    imageBase64?: string;
    timeoutMs: number;
    stream?: boolean;
}

export type AiResult =
    | {status: 'ok'; text: string}
    | {
          status: 'unconfigured' | 'invalid_url' | 'too_large' | 'auth' | 'timeout' | 'http_error' | 'empty' | 'failed';
          code?: number;
      };

export type AiStreamEvent =
    | {type: 'delta'; preview: string; totalChars: number; thinking?: boolean}
    | {type: 'done'; result: AiResult};

export const AI_MAX_PROFILES = 3;
export const AI_MAX_CUSTOM_PRESETS = 4;
export const AI_MAX_INPUT_CHARS = 32_000;
export const AI_MAX_VISION_BYTES = 4 * 1024 * 1024;
export const AI_MAX_VISION_BASE64_CHARS = Math.ceil(AI_MAX_VISION_BYTES / 3) * 4;
export const AI_TIMEOUT_MS = 45_000;
export const AI_TEST_TIMEOUT_MS = 15_000;

const VALID_URL = /^https?:\/\/[^/\s]+(?:\/[^\s]*)?$/i;

export function isLocalAiEndpoint(baseUrl: string): boolean {
    const trimmed = baseUrl.trim().toLowerCase();
    return /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(?::\d+)?(?:\/|$)/.test(trimmed);
}

export function aiEndpointHost(baseUrl: string): string {
    const endpoint = buildChatEndpoint(baseUrl);
    if (!endpoint) return '';
    const match = endpoint.match(/^https?:\/\/([^/\s?#]+)/i);
    return match ? match[1] : '';
}

export function isVisionMode(mode: AiMode): boolean {
    return mode === 'vision_latex' || mode === 'vision_table';
}

export function buildChatEndpoint(baseUrl: string): string | null {
    const trimmed = baseUrl.trim().replace(/\/+$/, '');
    if (!trimmed || !VALID_URL.test(trimmed)) return null;
    if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
    const slash = trimmed.indexOf('/', trimmed.indexOf('://') + 3);
    if (slash < 0) return `${trimmed}/v1/chat/completions`;
    return `${trimmed}/chat/completions`;
}

export function isAiProfileConfigured(profile: Pick<AiProfile, 'baseUrl' | 'model'>): boolean {
    return Boolean(buildChatEndpoint(profile.baseUrl) && profile.model.trim());
}

export function isAiConfigured(config: AiConfig): boolean {
    return Boolean(config.enabled && isAiProfileConfigured(config));
}

export function isAiVisionAuthorized(
    config: Pick<AiConfig, 'enabled' | 'visionEnabled' | 'baseUrl' | 'model'>,
): boolean {
    return Boolean(config.enabled && config.visionEnabled && isAiProfileConfigured(config));
}

export function emptyAiProfile(): AiProfile {
    return {name: '', baseUrl: '', model: '', apiKey: ''};
}

export function parseAiProfiles(
    raw: string,
    legacyFallback: Pick<AiProfile, 'baseUrl' | 'model' | 'apiKey'> = {baseUrl: '', model: '', apiKey: ''},
): AiProfile[] {
    const slots: AiProfile[] = Array.from({length: AI_MAX_PROFILES}, () => emptyAiProfile());
    let parsedAny = false;
    if (raw.trim()) {
        try {
            const arr = JSON.parse(raw);
            if (Array.isArray(arr)) {
                for (let i = 0; i < Math.min(AI_MAX_PROFILES, arr.length); i++) {
                    const item = arr[i];
                    if (item && typeof item === 'object') {
                        const rec = item as Record<string, unknown>;
                        slots[i] = {
                            name: typeof rec.name === 'string' ? rec.name.slice(0, 48) : '',
                            baseUrl: typeof rec.baseUrl === 'string' ? rec.baseUrl.slice(0, 512) : '',
                            model: typeof rec.model === 'string' ? rec.model.slice(0, 128) : '',
                            apiKey: typeof rec.apiKey === 'string' ? rec.apiKey.slice(0, 512) : '',
                        };
                        parsedAny = true;
                    }
                }
            }
        } catch {
            // Fall through to legacy fallback.
        }
    }
    if (!parsedAny && (legacyFallback.baseUrl.trim() || legacyFallback.model.trim() || legacyFallback.apiKey.trim())) {
        slots[0] = {
            name: '',
            baseUrl: legacyFallback.baseUrl,
            model: legacyFallback.model,
            apiKey: legacyFallback.apiKey,
        };
    }
    return slots;
}

export function serializeAiProfiles(profiles: readonly AiProfile[]): string {
    const normalized = Array.from({length: AI_MAX_PROFILES}, (_, i) => {
        const p = profiles[i];
        return p
            ? {
                  name: p.name.slice(0, 48),
                  baseUrl: p.baseUrl.slice(0, 512),
                  model: p.model.slice(0, 128),
                  apiKey: p.apiKey.slice(0, 512),
              }
            : emptyAiProfile();
    });
    return JSON.stringify(normalized);
}

export function configuredAiProfiles(profiles: readonly AiProfile[]): Array<{index: number; profile: AiProfile}> {
    const out: Array<{index: number; profile: AiProfile}> = [];
    for (let i = 0; i < Math.min(AI_MAX_PROFILES, profiles.length); i++) {
        if (isAiProfileConfigured(profiles[i])) out.push({index: i, profile: profiles[i]});
    }
    return out;
}

export function profileDisplayName(profile: AiProfile, index: number, defaultLabel: string): string {
    const name = profile.name.trim();
    if (name) return name;
    const model = profile.model.trim();
    if (model) return model;
    return defaultLabel.replace('%1', String(index + 1));
}

export function parseAiCustomPresets(raw: string): AiCustomPreset[] {
    if (!raw.trim()) return [];
    try {
        const arr = JSON.parse(raw);
        if (!Array.isArray(arr)) return [];
        const out: AiCustomPreset[] = [];
        for (let i = 0; i < arr.length && out.length < AI_MAX_CUSTOM_PRESETS; i++) {
            const item = arr[i];
            if (!item || typeof item !== 'object') continue;
            const rec = item as Record<string, unknown>;
            const label = typeof rec.label === 'string' ? rec.label.trim().slice(0, 32) : '';
            const prompt = typeof rec.prompt === 'string' ? rec.prompt.trim().slice(0, 2000) : '';
            if (!label || !prompt) continue;
            const id =
                typeof rec.id === 'string' && rec.id.trim()
                    ? rec.id.trim().slice(0, 32)
                    : `custom-${out.length + 1}`;
            out.push({id, label, prompt});
        }
        return out;
    } catch {
        return [];
    }
}

export function serializeAiCustomPresets(presets: readonly AiCustomPreset[]): string {
    const cleaned: AiCustomPreset[] = [];
    for (const item of presets) {
        if (cleaned.length >= AI_MAX_CUSTOM_PRESETS) break;
        const label = item.label.trim().slice(0, 32);
        const prompt = item.prompt.trim().slice(0, 2000);
        if (!label || !prompt) continue;
        cleaned.push({
            id: item.id.trim().slice(0, 32) || `custom-${cleaned.length + 1}`,
            label,
            prompt,
        });
    }
    return JSON.stringify(cleaned);
}

const TIDY_PROMPT =
    'You clean up raw OCR text extracted from a screenshot. ' +
    'Fix broken line wraps (especially Chinese/Japanese/Korean and English), remove spurious spaces between CJK characters, ' +
    'fix obvious OCR character or punctuation errors, and preserve code indentation, numbers, dates, URLs, lists, and exact original meaning. ' +
    'Do not translate, summarize, add commentary, or wrap the reply in extra quotes or code fences unless code was actually present. ' +
    'Return only the cleaned text.';

const MARKDOWN_PROMPT =
    'You convert raw OCR text extracted from a screenshot into clean, well-structured Markdown. ' +
    'Fix broken line wraps and obvious OCR typos, use headings and lists where appropriate, ' +
    'format tabular data as GitHub-flavored Markdown tables, and wrap code snippets in fenced code blocks preserving exact indentation. ' +
    'Preserve all numbers, technical terms, URLs, and original language without inventing content, translating, or adding explanations. ' +
    'Return only the Markdown.';

const TRANSLATE_PROMPT =
    'You translate OCR text extracted from a screenshot between Simplified Chinese and English. ' +
    'If the text is primarily Chinese, translate it into clear, natural English. ' +
    'Otherwise translate it into clear, natural Simplified Chinese. ' +
    'Preserve code identifiers, numbers, dates, URLs, lists, and structure. ' +
    'Do not add notes or explanations. Return only the translation.';

const EXTRACT_PROMPT =
    'You extract structured code snippets and/or tabular data from raw OCR text taken from a screenshot. ' +
    'Output code in fenced code blocks preserving exact indentation, and output tables as GitHub-flavored Markdown tables. ' +
    'Omit unrelated UI chrome or surrounding prose. Preserve all numbers, symbols, and identifiers accurately. ' +
    'Return only the extracted code or tables.';

const VISION_LATEX_PROMPT =
    'Extract the mathematical formula(s) from this screenshot image into clean, accurate LaTeX. ' +
    'Use $$...$$ for display equations or $...$ for inline formulas. ' +
    'Do not add commentary or explanations. Return only the LaTeX.';

const VISION_TABLE_PROMPT =
    'Extract the table(s) from this screenshot image into a clean GitHub-flavored Markdown table. ' +
    'Preserve all cell values, numbers, units, and alignment accurately. ' +
    'Do not add commentary. Return only the Markdown table.';

export function systemPromptForMode(mode: AiMode, customPrompt?: string): string {
    if (mode === 'custom' && customPrompt?.trim()) {
        return (
            customPrompt.trim() +
            '\nReturn only the transformed text without extra commentary.'
        );
    }
    if (mode === 'vision_latex') return VISION_LATEX_PROMPT;
    if (mode === 'vision_table') return VISION_TABLE_PROMPT;
    if (mode === 'markdown') return MARKDOWN_PROMPT;
    if (mode === 'translate') return TRANSLATE_PROMPT;
    if (mode === 'extract') return EXTRACT_PROMPT;
    return TIDY_PROMPT;
}

export function buildChatPayload(
    model: string,
    mode: AiMode,
    text: string,
    options?: {customPrompt?: string; imageBase64?: string; stream?: boolean},
): Record<string, unknown> {
    if (mode === 'test') {
        return {
            model: model.trim(),
            temperature: 0,
            max_tokens: 128,
            messages: [
                {role: 'system', content: 'Reply with OK.'},
                {role: 'user', content: 'ping'},
            ],
        };
    }
    if (isVisionMode(mode) && options?.imageBase64) {
        const visionPayload: Record<string, unknown> = {
            model: model.trim(),
            temperature: 0.1,
            messages: [
                {role: 'system', content: systemPromptForMode(mode, options.customPrompt)},
                {
                    role: 'user',
                    content: [
                        {type: 'text', text: text.trim() || 'Extract accurately from this image.'},
                        {
                            type: 'image_url',
                            image_url: {url: `data:image/png;base64,${options.imageBase64}`},
                        },
                    ],
                },
            ],
        };
        if (options.stream) visionPayload.stream = true;
        return visionPayload;
    }
    const payload: Record<string, unknown> = {
        model: model.trim(),
        temperature: 0.1,
        messages: [
            {role: 'system', content: systemPromptForMode(mode, options?.customPrompt)},
            {role: 'user', content: text},
        ],
    };
    if (options?.stream) payload.stream = true;
    return payload;
}

export function sanitizeAiOutput(raw: string, mode: AiMode = 'tidy'): string | null {
    let text = raw.replace(/^\s*<think>[\s\S]*?<\/think>\s*/i, '');
    text = text.replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '');

    // If Markdown mode returned the entire answer wrapped in a single ```markdown ... ``` fence, unwrap it.
    if (mode === 'markdown') {
        const wrapped = text.match(/^```(?:markdown|md)\n([\s\S]*)\n```$/i);
        if (wrapped) text = wrapped[1].replace(/^\n+|\n+$/g, '');
    }
    return text.trim() ? text : null;
}

export function previewStreamingText(raw: string): {preview: string; thinking: boolean} {
    const trimmed = raw.trimStart();
    if (trimmed.startsWith('<think>')) {
        const end = trimmed.indexOf('</think>');
        if (end < 0) return {preview: '', thinking: true};
        return {preview: trimmed.slice(end + 8).replace(/^\s+/, ''), thinking: false};
    }
    return {preview: raw.replace(/\r\n?/g, '\n'), thinking: false};
}

export function extractStreamChunk(
    line: string,
): {delta?: string; reasoning?: string; done?: boolean} | null {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(':')) return null;
    if (!trimmed.startsWith('data:')) return null;
    const data = trimmed.slice(5).trim();
    if (!data) return null;
    if (data === '[DONE]') return {done: true};
    let parsed: unknown;
    try {
        parsed = JSON.parse(data);
    } catch {
        return null;
    }
    const choices = (parsed as {choices?: unknown[]})?.choices;
    if (!Array.isArray(choices) || choices.length === 0) return null;
    const choice = choices[0] as {
        delta?: {content?: unknown; reasoning_content?: unknown};
        message?: {content?: unknown; reasoning_content?: unknown};
    };
    const src = choice.delta ?? choice.message;
    if (!src) return null;
    const out: {delta?: string; reasoning?: string} = {};
    if (typeof src.content === 'string' && src.content.length > 0) {
        out.delta = src.content;
    } else if (Array.isArray(src.content)) {
        const joined = src.content
            .map(part => (typeof part === 'object' && part && 'text' in part ? String((part as {text: unknown}).text) : ''))
            .join('');
        if (joined) out.delta = joined;
    }
    if (typeof src.reasoning_content === 'string' && src.reasoning_content.length > 0) {
        out.reasoning = src.reasoning_content;
    }
    return out.delta || out.reasoning ? out : null;
}

export function extractChatContent(rawJson: string, mode: AiMode = 'tidy'): string | null {
    let parsed: unknown;
    try {
        parsed = JSON.parse(rawJson);
    } catch {
        return null;
    }
    const choices = (parsed as {choices?: unknown[]})?.choices;
    if (!Array.isArray(choices) || choices.length === 0) return null;
    const message = (choices[0] as {message?: {content?: unknown; reasoning_content?: unknown}})?.message;
    const content = message?.content;
    let text = '';
    if (typeof content === 'string') {
        text = content;
    } else if (Array.isArray(content)) {
        text = content
            .map(part => (typeof part === 'object' && part && 'text' in part ? String((part as {text: unknown}).text) : ''))
            .join('');
    }
    if (!text) {
        // Reasoning/thinking models (e.g. deepseek-flash, deepseek-reasoner) may spend test tokens in reasoning_content.
        if (mode === 'test' && typeof message?.reasoning_content === 'string' && message.reasoning_content.trim()) {
            return 'OK';
        }
        return null;
    }
    return sanitizeAiOutput(text, mode);
}
