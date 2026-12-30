#!@GJS@ -m
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {
    buildChatPayload,
    extractChatContent,
    extractStreamChunk,
    previewStreamingText,
    sanitizeAiOutput,
    type AiResult,
    type AiStreamEvent,
    type AiWorkerSpec,
} from '../ocr/ai.js';
import {createStdoutWriter, readStdinText, writeStdoutText} from './stdio.js';

// Dynamically import Soup 3.0 only inside this opt-in subprocess (never in GNOME Shell).
interface SoupHeaders {
    append(name: string, value: string): void;
    get_one(name: string): string | null;
}
interface SoupMessage {
    readonly status_code: number;
    readonly request_headers: SoupHeaders;
    readonly response_headers: SoupHeaders;
    set_request_body_from_bytes(contentType: string, bytes: GLib.Bytes): void;
}
interface SoupSession {
    timeout: number;
    send_and_read(msg: SoupMessage, cancellable: Gio.Cancellable | null): GLib.Bytes;
    send_async(
        msg: SoupMessage,
        ioPriority: number,
        cancellable: Gio.Cancellable | null,
        callback: (_source: unknown, res: Gio.AsyncResult) => void,
    ): void;
    send_finish(res: Gio.AsyncResult): Gio.InputStream;
}
interface SoupApi {
    Session: new () => SoupSession;
    Message: {new: (method: string, uri: string) => SoupMessage | null};
}

const Soup = (await import('gi://Soup?version=3.0' as string)).default as SoupApi;

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_LINE_BYTES = 256 * 1024;
const MAX_ACCUMULATED_CHARS = 512 * 1024;

async function readStreamBounded(stream: Gio.InputStream, maxBytes: number): Promise<Uint8Array | null> {
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
        const chunk = await new Promise<GLib.Bytes>((resolve, reject) => {
            stream.read_bytes_async(65536, GLib.PRIORITY_DEFAULT, null, (_, res) => {
                try {
                    resolve(stream.read_bytes_finish(res));
                } catch (e) {
                    reject(e);
                }
            });
        });
        const size = chunk.get_size();
        if (size === 0) break;
        total += size;
        if (total > maxBytes) return null;
        const data = chunk.get_data();
        if (data && data.length > 0) chunks.push(data.slice());
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
        out.set(c, offset);
        offset += c.length;
    }
    return out;
}

async function readLineAsync(reader: Gio.DataInputStream): Promise<Uint8Array | null> {
    return await new Promise<Uint8Array | null>((resolve, reject) => {
        reader.read_line_async(GLib.PRIORITY_DEFAULT, null, (_, res) => {
            try {
                const [bytes] = reader.read_line_finish(res);
                resolve(bytes ?? null);
            } catch (e) {
                reject(e);
            }
        });
    });
}

async function runStreaming(spec: AiWorkerSpec): Promise<void> {
    const writeLine = await createStdoutWriter();
    const emit = (ev: AiStreamEvent) => writeLine(JSON.stringify(ev));
    const msg = Soup.Message.new('POST', spec.endpoint);
    if (!msg) {
        emit({type: 'done', result: {status: 'invalid_url'}});
        return;
    }
    const apiKey = (spec.apiKey ?? '').trim();
    if (apiKey) {
        msg.request_headers.append('Authorization', `Bearer ${apiKey}`);
    }
    msg.request_headers.append('Accept', 'text/event-stream, application/json');
    const body = JSON.stringify(
        buildChatPayload(spec.model, spec.mode, spec.text, {
            customPrompt: spec.customPrompt,
            imageBase64: spec.imageBase64,
            stream: true,
        }),
    );
    msg.set_request_body_from_bytes('application/json', GLib.Bytes.new(new TextEncoder().encode(body)));
    const session = new Soup.Session();
    session.timeout = Math.max(5, Math.ceil((spec.timeoutMs || 25_000) / 1000));

    const inputStream = await new Promise<Gio.InputStream>((resolve, reject) => {
        session.send_async(msg, GLib.PRIORITY_DEFAULT, null, (_, res) => {
            try {
                resolve(session.send_finish(res));
            } catch (e) {
                reject(e);
            }
        });
    });
    const status = msg.status_code;
    if (status === 401 || status === 403) {
        emit({type: 'done', result: {status: 'auth', code: status}});
        return;
    }
    if (status < 200 || status >= 300) {
        emit({type: 'done', result: {status: 'http_error', code: status}});
        return;
    }

    const contentType = (msg.response_headers.get_one('Content-Type') ?? '').toLowerCase();
    const reader = Gio.DataInputStream.new(inputStream);
    const decoder = new TextDecoder();
    if (!contentType.includes('text/event-stream')) {
        // Fallback when provider ignores stream=true and returns a regular JSON payload.
        const lines: string[] = [];
        let totalBytes = 0;
        let overflowed = false;
        while (true) {
            const raw = await readLineAsync(reader);
            if (raw === null) break;
            totalBytes += raw.length + 1;
            if (raw.length > MAX_LINE_BYTES || totalBytes > MAX_RESPONSE_BYTES) {
                overflowed = true;
                break;
            }
            lines.push(decoder.decode(raw));
        }
        if (overflowed) {
            emit({type: 'done', result: {status: 'failed'}});
            return;
        }
        const joined = lines.join('\n');
        // Some servers omit text/event-stream header while still sending SSE `data:` lines.
        if (joined.trimStart().startsWith('data:')) {
            let acc = '';
            for (const line of lines) {
                const chunk = extractStreamChunk(line);
                if (chunk?.done) break;
                if (chunk?.delta && acc.length < MAX_ACCUMULATED_CHARS) {
                    acc += chunk.delta.slice(0, MAX_ACCUMULATED_CHARS - acc.length);
                }
            }
            const cleaned = sanitizeAiOutput(acc, spec.mode);
            emit({type: 'done', result: cleaned ? {status: 'ok', text: cleaned} : {status: 'empty'}});
            return;
        }
        const content = extractChatContent(joined, spec.mode);
        emit({type: 'done', result: content ? {status: 'ok', text: content} : {status: 'empty'}});
        return;
    }

    let accumulated = '';
    let reasoningChars = 0;
    let totalBytes = 0;
    let lastEmitUs = 0;
    while (true) {
        const raw = await readLineAsync(reader);
        if (raw === null) break;
        totalBytes += raw.length + 1;
        if (raw.length > MAX_LINE_BYTES || totalBytes > MAX_RESPONSE_BYTES) break;
        const line = decoder.decode(raw);
        const chunk = extractStreamChunk(line);
        if (!chunk) continue;
        if (chunk.done) break;
        if (chunk.delta) {
            const remaining = MAX_ACCUMULATED_CHARS - accumulated.length;
            if (remaining <= 0) break;
            accumulated += chunk.delta.slice(0, remaining);
        }
        if (chunk.reasoning) reasoningChars += chunk.reasoning.length;
        const nowUs = GLib.get_monotonic_time();
        if (nowUs - lastEmitUs >= 50_000) {
            lastEmitUs = nowUs;
            const {preview, thinking} = previewStreamingText(accumulated);
            emit({
                type: 'delta',
                preview,
                totalChars: preview.length || reasoningChars,
                thinking: thinking || (!preview && reasoningChars > 0),
            });
        }
    }
    const cleaned = sanitizeAiOutput(accumulated, spec.mode);
    emit({type: 'done', result: cleaned ? {status: 'ok', text: cleaned} : {status: 'empty'}});
}

async function runSingle(spec: AiWorkerSpec): Promise<void> {
    const writeResult = async (result: AiResult) => await writeStdoutText(JSON.stringify(result));
    const msg = Soup.Message.new('POST', spec.endpoint);
    if (!msg) {
        await writeResult({status: 'invalid_url'});
        return;
    }
    const apiKey = (spec.apiKey ?? '').trim();
    if (apiKey) {
        msg.request_headers.append('Authorization', `Bearer ${apiKey}`);
    }
    const body = JSON.stringify(
        buildChatPayload(spec.model, spec.mode, spec.text, {
            customPrompt: spec.customPrompt,
            imageBase64: spec.imageBase64,
        }),
    );
    msg.set_request_body_from_bytes('application/json', GLib.Bytes.new(new TextEncoder().encode(body)));
    const session = new Soup.Session();
    session.timeout = Math.max(5, Math.ceil((spec.timeoutMs || 25_000) / 1000));
    const inputStream = await new Promise<Gio.InputStream>((resolve, reject) => {
        session.send_async(msg, GLib.PRIORITY_DEFAULT, null, (_, res) => {
            try {
                resolve(session.send_finish(res));
            } catch (e) {
                reject(e);
            }
        });
    });
    const status = msg.status_code;
    if (status === 401 || status === 403) {
        await writeResult({status: 'auth', code: status});
    } else if (status < 200 || status >= 300) {
        await writeResult({status: 'http_error', code: status});
    } else {
        const raw = await readStreamBounded(inputStream, MAX_RESPONSE_BYTES);
        if (!raw) {
            await writeResult({status: 'failed'});
            return;
        }
        const json = new TextDecoder().decode(raw);
        const content = extractChatContent(json, spec.mode);
        await writeResult(content ? {status: 'ok', text: content} : {status: 'empty'});
    }
}

try {
    const spec = JSON.parse(await readStdinText()) as AiWorkerSpec;
    if (spec.stream && spec.mode !== 'test') await runStreaming(spec);
    else await runSingle(spec);
} catch {
    try {
        await writeStdoutText(JSON.stringify({status: 'failed'} satisfies AiResult));
    } catch {
        // Ignore broken stdout on abrupt cancel.
    }
}
