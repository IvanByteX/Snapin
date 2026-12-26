import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import {buildChatPayload, extractChatContent, type AiResult, type AiWorkerSpec} from '../ocr/ai.js';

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

function readStdinText(): string {
    const stdin = new GioUnix.InputStream({fd: 0, close_fd: false});
    const mem = Gio.MemoryOutputStream.new_resizable();
    mem.splice(stdin, Gio.OutputStreamSpliceFlags.NONE, null);
    mem.close(null);
    const raw = mem.steal_as_bytes().get_data();
    return raw ? new TextDecoder().decode(raw) : '';
}

function writeResult(result: AiResult): void {
    const out = new GioUnix.OutputStream({fd: 1, close_fd: false});
    const encoded = new TextEncoder().encode(JSON.stringify(result));
    out.write_all(encoded, null);
    out.flush(null);
}

try {
    const spec = JSON.parse(readStdinText()) as AiWorkerSpec;
    const msg = Soup.Message.new('POST', spec.endpoint);
    if (!msg) {
        writeResult({status: 'invalid_url'});
    } else {
        if (spec.apiKey.trim()) {
            msg.request_headers.append('Authorization', `Bearer ${spec.apiKey.trim()}`);
        }
        const body = JSON.stringify(buildChatPayload(spec.model, spec.mode, spec.text));
        msg.set_request_body_from_bytes('application/json', GLib.Bytes.new(new TextEncoder().encode(body)));
        const session = new Soup.Session();
        session.timeout = Math.max(5, Math.ceil((spec.timeoutMs || 25_000) / 1000));
        const responseBytes = session.send_and_read(msg, null);
        const status = msg.status_code;
        if (status === 401 || status === 403) {
            writeResult({status: 'auth', code: status});
        } else if (status < 200 || status >= 300) {
            writeResult({status: 'http_error', code: status});
        } else {
            const raw = responseBytes.get_data();
            const json = raw ? new TextDecoder().decode(raw) : '';
            const content = extractChatContent(json, spec.mode);
            writeResult(content ? {status: 'ok', text: content} : {status: 'empty'});
        }
    }
} catch {
    writeResult({status: 'failed'});
}
