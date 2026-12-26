import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {communicateSubprocess} from './process.js';
import {
    type OcrLanguage,
    type OcrResult,
    decodeResult,
    languages,
    resolveTesseractLanguage,
} from '../ocr/model.js';

export type OcrEngine =
    | {status: 'ready'; engine: string; packs: OcrLanguage[]}
    | {status: 'missing' | 'failed'};

// Safe to import in GTK preferences as well as GNOME Shell. Only lists language data.
export async function probeOcr(job: Gio.Cancellable): Promise<OcrEngine> {
    const local = GLib.build_filenamev([GLib.get_user_data_dir(), 'snapin', 'ocr', 'tesseract']);
    const engine = GLib.find_program_in_path('tesseract') ??
        (GLib.file_test(local, GLib.FileTest.IS_EXECUTABLE) ? local : null);
    if (!engine) return {status: 'missing'};
    try {
        const available = await communicateSubprocess(
            [engine, '--list-langs'],
            GLib.Bytes.new(new Uint8Array()),
            job,
        );
        if (available.exitCode !== 0 || !available.stdout) return {status: 'failed'};
        const packs = languages(new TextDecoder().decode(available.stdout.get_data() ?? new Uint8Array()));
        return {status: 'ready', engine, packs};
    } catch {
        return {status: 'failed'};
    }
}

// One job per panel. The caller owns the cancellable, including while the crop
// is being encoded. Both subprocesses terminate on cancellation or timeout.
export async function recognize(
    image: () => Promise<GLib.Bytes | null>,
    language: OcrLanguage,
    job: Gio.Cancellable,
    locale?: string,
): Promise<OcrResult> {
    let expired = false;
    const timeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 10_000, () => {
        expired = true;
        job.cancel();
        return GLib.SOURCE_REMOVE;
    });
    try {
        const probe = await probeOcr(job);
        if (job.is_cancelled()) return {status: expired ? 'timeout' : 'failed'};
        if (probe.status !== 'ready') return probe;
        const {engine, packs} = probe;
        const tesseractLang = resolveTesseractLanguage(language, packs, locale ?? GLib.get_language_names()[0]);
        if (!tesseractLang) return {status: 'languages', packs};
        const png = await image();
        if (!png || job.is_cancelled()) return {status: expired ? 'timeout' : 'failed'};
        const result = await communicateSubprocess(
            [engine, 'stdin', 'stdout', '-l', tesseractLang, '--psm', '6'],
            png,
            job,
        );
        if (result.exitCode !== 0) return {status: 'failed'};
        if (!result.stdout?.get_size()) return {status: 'empty'};
        if (result.stdout.get_size() > 1024 * 1024) return {status: 'large'};
        const decoded = decodeResult(result.stdout.get_data() ?? new Uint8Array());
        return decoded.status === 'ok' ? {...decoded, packs} : decoded;
    } catch {
        return {status: expired ? 'timeout' : 'failed'};
    } finally {
        if (!expired) GLib.Source.remove(timeout);
    }
}
