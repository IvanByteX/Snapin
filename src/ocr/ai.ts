export type AiMode = 'tidy' | 'markdown' | 'test';

export interface AiConfig {
    enabled: boolean;
    baseUrl: string;
    model: string;
    apiKey: string;
}

export interface AiWorkerSpec {
    endpoint: string;
    model: string;
    apiKey: string;
    mode: AiMode;
    text: string;
    timeoutMs: number;
}

export type AiResult =
    | {status: 'ok'; text: string}
    | {
          status: 'unconfigured' | 'invalid_url' | 'too_large' | 'auth' | 'timeout' | 'http_error' | 'empty' | 'failed';
          code?: number;
      };

export const AI_MAX_INPUT_CHARS = 32_000;
export const AI_TIMEOUT_MS = 45_000;
export const AI_TEST_TIMEOUT_MS = 15_000;

const VALID_URL = /^https?:\/\/[^/\s]+(?:\/[^\s]*)?$/i;

export function buildChatEndpoint(baseUrl: string): string | null {
    const trimmed = baseUrl.trim().replace(/\/+$/, '');
    if (!trimmed || !VALID_URL.test(trimmed)) return null;
    if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
    const slash = trimmed.indexOf('/', trimmed.indexOf('://') + 3);
    if (slash < 0) return `${trimmed}/v1/chat/completions`;
    return `${trimmed}/chat/completions`;
}

export function isAiConfigured(config: AiConfig): boolean {
    return Boolean(config.enabled && buildChatEndpoint(config.baseUrl) && config.model.trim());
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

export function buildChatPayload(model: string, mode: AiMode, text: string): Record<string, unknown> {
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
    return {
        model: model.trim(),
        temperature: 0.1,
        messages: [
            {role: 'system', content: mode === 'markdown' ? MARKDOWN_PROMPT : TIDY_PROMPT},
            {role: 'user', content: text},
        ],
    };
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

    // Strip optional reasoning blocks from thinking models (e.g. DeepSeek-R1 / QwQ).
    text = text.replace(/^\s*<think>[\s\S]*?<\/think>\s*/i, '');
    text = text.replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '');

    // If Markdown mode returned the entire answer wrapped in a single ```markdown ... ``` fence, unwrap it.
    if (mode === 'markdown') {
        const wrapped = text.match(/^```(?:markdown|md)\n([\s\S]*)\n```$/i);
        if (wrapped) text = wrapped[1].replace(/^\n+|\n+$/g, '');
    }
    return text.trim() ? text : null;
}
