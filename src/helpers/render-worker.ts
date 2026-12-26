import Cairo from 'cairo';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import {clamp} from '../capture/geometry.js';
import {computeMosaicTiles, parseWorkerPayload} from '../annotation/model.js';
import {drawAnnotation} from '../annotation/render.js';

// Dynamically import Gdk 3.0 only inside this separate worker process (never in GNOME Shell).
interface Gdk3Api {
    cairo_set_source_pixbuf(cr: Cairo.Context, pixbuf: GdkPixbuf.Pixbuf, x: number, y: number): void;
    pixbuf_get_from_surface(surface: Cairo.Surface, x: number, y: number, width: number, height: number): GdkPixbuf.Pixbuf | null;
}

const Gdk3 = (await import('gi://Gdk?version=3.0' as string)).default as Gdk3Api;

function readStdinAll(): Uint8Array {
    const stdin = new GioUnix.InputStream({fd: 0, close_fd: false});
    const mem = Gio.MemoryOutputStream.new_resizable();
    mem.splice(stdin, Gio.OutputStreamSpliceFlags.NONE, null);
    mem.close(null);
    const bytes = mem.steal_as_bytes();
    return bytes.get_data() ?? new Uint8Array(0);
}

function decodeBase(bytes: Uint8Array, mime = 'image/png'): GdkPixbuf.Pixbuf {
    const loader = GdkPixbuf.PixbufLoader.new_with_mime_type(mime);
    try {
        for (let offset = 0; offset < bytes.length; offset += 65536) {
            loader.write(bytes.subarray(offset, Math.min(offset + 65536, bytes.length)));
        }
        loader.close();
        const decoded = loader.get_pixbuf();
        if (!decoded) throw Error('Failed to decode image');
        const pb = decoded.apply_embedded_orientation() ?? decoded;
        return pb.get_has_alpha() ? pb : (pb.add_alpha(false, 0, 0, 0) ?? pb);
    } catch (e) {
        try {
            loader.close();
        } catch {
            // Ignore cleanup close error.
        }
        throw e;
    }
}

const input = readStdinAll();
const {spec, pngBytes} = parseWorkerPayload(input);
const base = decodeBase(pngBytes, spec.inputMime);
const width = base.width;
const height = base.height;

const surface = new Cairo.ImageSurface(Cairo.Format.ARGB32, width, height);
const cr = new Cairo.Context(surface);
Gdk3.cairo_set_source_pixbuf(cr, base, 0, 0);
cr.paint();

// Keep uncovered monitor gaps transparent even under solid annotations.
if (spec.visible) {
    for (const r of spec.visible) cr.rectangle(r.x, r.y, r.width, r.height);
    cr.clip();
}
for (const ann of spec.annotations) {
    if (ann.type === 'mosaic') {
        // Read only the mosaic bounding region in chunks from the current composited surface.
        const rx = clamp(Math.floor(ann.x * spec.scaleX), 0, width);
        const ry = clamp(Math.floor(ann.y * spec.scaleY), 0, height);
        const rw = clamp(Math.ceil((ann.x + ann.width) * spec.scaleX), 0, width) - rx;
        const rh = clamp(Math.ceil((ann.y + ann.height) * spec.scaleY), 0, height) - ry;
        if (rw > 0 && rh > 0) {
            surface.flush();
            const sub = Gdk3.pixbuf_get_from_surface(surface, rx, ry, rw, rh);
            if (sub) {
                const blockPx = Math.max(2, Math.round(ann.blockSize * Math.max(spec.scaleX, spec.scaleY)));
                const tiles = computeMosaicTiles(
                    sub.get_pixels(),
                    sub.width,
                    sub.height,
                    sub.rowstride,
                    sub.n_channels,
                    {x: 0, y: 0, width: sub.width, height: sub.height},
                    blockPx,
                ).map(t => ({...t, x: t.x + rx, y: t.y + ry}));
                drawAnnotation(cr, ann, spec.scaleX, spec.scaleY, tiles);
            }
        }
    } else {
        drawAnnotation(cr, ann, spec.scaleX, spec.scaleY);
    }
}

surface.flush();
surface.writeToPNG('/dev/stdout');
surface.finish();
