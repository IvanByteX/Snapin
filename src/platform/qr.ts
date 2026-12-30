import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {communicateSubprocess} from './process.js';
import type {QrScanResult} from '../qr/model.js';

// Offline-only QR/barcode scan in an isolated subprocess. Never opens URLs or executes commands.
export async function scanCodes(
    extPath: string,
    image: () => Promise<GLib.Bytes | null>,
    job: Gio.Cancellable,
): Promise<QrScanResult> {
    let expired = false;
    const timeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 6_000, () => {
        expired = true;
        job.cancel();
        return GLib.SOURCE_REMOVE;
    });
    try {
        const png = await image();
        if (!png || job.is_cancelled()) return {status: expired ? 'timeout' : 'failed'};
        if (png.get_size() > 32 * 1024 * 1024) return {status: 'large'};
        const {exitCode, stdout} = await communicateSubprocess(
            flags => Gio.Subprocess.new(['gjs', '-m', `${extPath}/helpers/qr-worker.js`], flags),
            png,
            job,
        );
        if (job.is_cancelled()) return {status: expired ? 'timeout' : 'failed'};
        if (exitCode !== 0 || !stdout || !stdout.get_size()) return {status: 'failed'};
        const raw = stdout.get_data();
        const parsed = JSON.parse(raw ? new TextDecoder().decode(raw) : '') as QrScanResult;
        return parsed && typeof parsed.status === 'string' ? parsed : {status: 'failed'};
    } catch {
        return {status: expired ? 'timeout' : 'failed'};
    } finally {
        if (!expired) GLib.Source.remove(timeout);
    }
}
