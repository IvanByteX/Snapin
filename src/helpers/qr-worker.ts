#!@GJS@ -m
import GdkPixbuf from 'gi://GdkPixbuf';
import {decodeCodesFromRgba} from '../qr/decoder.js';
import type {QrScanResult} from '../qr/model.js';
import {readStdinBytes, writeStdoutText} from './stdio.js';

const MAX_DECODE_DIM = 1600;
const MAX_SOURCE_DIM = 16384;
const MAX_SOURCE_PIXELS = 36_000_000;

function decodeImageBytes(bytes: Uint8Array): GdkPixbuf.Pixbuf | null {
    const loader = new GdkPixbuf.PixbufLoader();
    let rejected = false;
    const sigId = loader.connect('size-prepared', (_, width: number, height: number) => {
        if (width <= 0 || height <= 0 || width > MAX_SOURCE_DIM || height > MAX_SOURCE_DIM || width * height > MAX_SOURCE_PIXELS) {
            rejected = true;
            return;
        }
        if (width > MAX_DECODE_DIM || height > MAX_DECODE_DIM) {
            const scale = Math.min(MAX_DECODE_DIM / width, MAX_DECODE_DIM / height);
            loader.set_size(Math.max(21, Math.round(width * scale)), Math.max(21, Math.round(height * scale)));
        }
    });
    let closed = false;
    try {
        for (let offset = 0; offset < bytes.length; offset += 65536) {
            loader.write(bytes.subarray(offset, Math.min(offset + 65536, bytes.length)));
            if (rejected) return null;
        }
        loader.close();
        closed = true;
        if (rejected) return null;
        let pb = loader.get_pixbuf();
        if (!pb) return null;
        pb = pb.apply_embedded_orientation() ?? pb;
        if (pb.width > MAX_DECODE_DIM || pb.height > MAX_DECODE_DIM) {
            const scale = Math.min(MAX_DECODE_DIM / pb.width, MAX_DECODE_DIM / pb.height);
            pb =
                pb.scale_simple(
                    Math.max(21, Math.round(pb.width * scale)),
                    Math.max(21, Math.round(pb.height * scale)),
                    GdkPixbuf.InterpType.BILINEAR,
                ) ?? pb;
        }
        return pb.get_has_alpha() ? pb : (pb.add_alpha(false, 0, 0, 0) ?? pb);
    } catch {
        return null;
    } finally {
        loader.disconnect(sigId);
        if (!closed) {
            try {
                loader.close();
            } catch {
                // Ignore cleanup close errors.
            }
        }
    }
}

async function main(): Promise<void> {
    const input = await readStdinBytes();
    if (!input.length) {
        await writeStdoutText(JSON.stringify({status: 'failed'} satisfies QrScanResult));
        return;
    }
    const rgba = decodeImageBytes(input);
    if (!rgba) {
        await writeStdoutText(JSON.stringify({status: 'failed'} satisfies QrScanResult));
        return;
    }
    const codes = decodeCodesFromRgba(rgba.get_pixels(), rgba.width, rgba.height, rgba.rowstride);
    const result: QrScanResult = codes.length > 0 ? {status: 'ok', codes} : {status: 'empty'};
    await writeStdoutText(JSON.stringify(result));
}

try {
    await main();
} catch {
    await writeStdoutText(JSON.stringify({status: 'failed'} satisfies QrScanResult));
}
