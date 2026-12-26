import GLib from 'gi://GLib';
import type Gio from 'gi://Gio';
import {buildChatPayload, extractChatContent, type AiResult, type AiWorkerSpec} from '../ocr/ai.js';
import {readStdinText, writeStdoutText} from './stdio.js';

// Dynamically import Soup 3.0 only inside this opt-in subprocess (never in GNOME Shell).
interface SoupHeaders {
    append(name: string, value: string): void;
}
interface SoupMessage {
    readonly status_code: number;
    readonly request_headers: SoupHeaders;
    set_request_body_from_bytes(contentType: string, bytes: GLib.Bytes): void;
}
interface SoupSession {
    timeout: number;
    send_and_read(msg: SoupMessage, cancellable: Gio.Cancellable | null): GLib.Bytes;
}
interface SoupApi {
    Session: new () => SoupSession;
    Message: {new: (method: string, uri: string) => SoupMessage | null};
}

const Soup = (await import('gi://Soup?version=3.0' as string)).default as SoupApi;

async function writeResult(result: AiResult): Promise<void> {
    await writeStdoutText(JSON.stringify(result));
}

try {
    const spec = JSON.parse(await readStdinText()) as AiWorkerSpec;
    const msg = Soup.Message.new('POST', spec.endpoint);
    if (!msg) {
        await writeResult({status: 'invalid_url'});
    } else {
        const apiKey = (spec.apiKey ?? '').trim();
        if (apiKey) {
            msg.request_headers.append('Authorization', `Bearer ${apiKey}`);
        }
        const body = JSON.stringify(buildChatPayload(spec.model, spec.mode, spec.text));
        msg.set_request_body_from_bytes('application/json', GLib.Bytes.new(new TextEncoder().encode(body)));
        const session = new Soup.Session();
        session.timeout = Math.max(5, Math.ceil((spec.timeoutMs || 25_000) / 1000));
        const responseBytes = session.send_and_read(msg, null);
        const status = msg.status_code;
        if (status === 401 || status === 403) {
            await writeResult({status: 'auth', code: status});
        } else if (status < 200 || status >= 300) {
            await writeResult({status: 'http_error', code: status});
        } else {
            const raw = responseBytes.get_data();
            const json = raw ? new TextDecoder().decode(raw) : '';
            const content = extractChatContent(json, spec.mode);
            await writeResult(content ? {status: 'ok', text: content} : {status: 'empty'});
        }
    }
} catch {
    await writeResult({status: 'failed'});
}
