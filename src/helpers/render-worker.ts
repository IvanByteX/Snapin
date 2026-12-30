#!@GJS@ -m
import Cairo from 'cairo';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {clamp} from '../capture/geometry.js';
import {
    computeBoxBlurRgba,
    computeMosaicTiles,
    parseHexColor,
    parseWorkerPayload,
    partitionPrivacyStages,
    type SpotlightAnnotation,
} from '../annotation/model.js';
import {drawAnnotation, drawSpotlightLayer} from '../annotation/render.js';
import {FRAME_PRESETS, framedDimensions, normalizeFramePreset} from '../export/frame.js';
import {readStdinBytes, writeStdoutBytes} from './stdio.js';

// Dynamically import Gdk 3.0 only inside this separate worker process (never in GNOME Shell).
interface Gdk3Api {
    cairo_set_source_pixbuf(cr: Cairo.Context, pixbuf: GdkPixbuf.Pixbuf, x: number, y: number): void;
    pixbuf_get_from_surface(surface: Cairo.Surface, x: number, y: number, width: number, height: number): GdkPixbuf.Pixbuf | null;
}

const Gdk3 = (await import('gi://Gdk?version=3.0' as string)).default as Gdk3Api;

function roundedRect(cr: Cairo.Context, x: number, y: number, w: number, h: number, radius: number) {
    const r = Math.min(radius, w / 2, h / 2);
    cr.newSubPath();
    cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    cr.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
    cr.closePath();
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

const input = await readStdinBytes();
const {spec, pngBytes} = parseWorkerPayload(input);
const base = decodeBase(pngBytes, spec.inputMime);
const width = base.width;
const height = base.height;

const surface = new Cairo.ImageSurface(Cairo.Format.ARGB32, width, height);
const cr = new Cairo.Context(surface);
// Keep uncovered monitor gaps transparent for both the base image and all annotations.
if (spec.visible) {
    for (const r of spec.visible) cr.rectangle(r.x, r.y, r.width, r.height);
    cr.clip();
}
Gdk3.cairo_set_source_pixbuf(cr, base, 0, 0);
cr.paint();

const {redacts, filters, vectors} = partitionPrivacyStages(spec.annotations);
const spotlights = vectors.filter((a): a is SpotlightAnnotation => a.type === 'spotlight');
const canvasSize = {width: spec.selectionWidth, height: spec.selectionHeight};
let spotlightRendered = false;

// Stage 1: Burn all solid opaque redactions first using outward integer output-pixel bounds.
for (const ann of redacts) {
    const rx = clamp(Math.floor(ann.x * spec.scaleX), 0, width);
    const ry = clamp(Math.floor(ann.y * spec.scaleY), 0, height);
    const rx2 = clamp(Math.ceil((ann.x + ann.width) * spec.scaleX), 0, width);
    const ry2 = clamp(Math.ceil((ann.y + ann.height) * spec.scaleY), 0, height);
    const rw = rx2 - rx;
    const rh = ry2 - ry;
    if (rw <= 0 || rh <= 0) continue;
    const c = parseHexColor(ann.color);
    cr.save();
    cr.setSourceRGBA(c.r, c.g, c.b, 1);
    cr.rectangle(rx, ry, rw, rh);
    cr.fill();
    cr.restore();
}

// Stage 2: Apply mosaic and blur strictly against the post-redaction surface.
for (const ann of filters) {
    const rx = clamp(Math.floor(ann.x * spec.scaleX), 0, width);
    const ry = clamp(Math.floor(ann.y * spec.scaleY), 0, height);
    const rw = clamp(Math.ceil((ann.x + ann.width) * spec.scaleX), 0, width) - rx;
    const rh = clamp(Math.ceil((ann.y + ann.height) * spec.scaleY), 0, height) - ry;
    if (rw <= 0 || rh <= 0) continue;
    surface.flush();
    const sub = Gdk3.pixbuf_get_from_surface(surface, rx, ry, rw, rh);
    if (!sub) throw Error('Privacy filter sampling failed');
    if (ann.type === 'mosaic') {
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
        drawAnnotation(cr, ann, spec.scaleX, spec.scaleY, tiles, canvasSize);
    } else {
        const radiusPx = Math.max(2, Math.round((ann.radius || 10) * Math.max(spec.scaleX, spec.scaleY)));
        const blurred = computeBoxBlurRgba(
            sub.get_pixels(),
            sub.width,
            sub.height,
            sub.rowstride,
            sub.n_channels,
            radiusPx,
            2,
        );
        const blurredPb = GdkPixbuf.Pixbuf.new_from_bytes(
            GLib.Bytes.new(blurred),
            GdkPixbuf.Colorspace.RGB,
            true,
            8,
            sub.width,
            sub.height,
            sub.width * 4,
        );
        cr.save();
        cr.rectangle(rx, ry, rw, rh);
        cr.clip();
        Gdk3.cairo_set_source_pixbuf(cr, blurredPb, rx, ry);
        cr.paint();
        cr.restore();
    }
}

// Snapshot the privacy-sanitized surface so loupes can never sample raw unredacted pixels.
const hasLoupe = vectors.some(a => a.type === 'loupe');
let sanitizedSurface: Cairo.ImageSurface | null = null;
if (hasLoupe) {
    surface.flush();
    sanitizedSurface = new Cairo.ImageSurface(Cairo.Format.ARGB32, width, height);
    const sanCr = new Cairo.Context(sanitizedSurface);
    sanCr.setOperator(Cairo.Operator.SOURCE);
    sanCr.setSourceSurface(surface, 0, 0);
    sanCr.paint();
    sanitizedSurface.flush();
}

try {
    // Stage 3: Render editable vector annotations on top of the sanitized base.
    for (const ann of vectors) {
        if (ann.type === 'spotlight') {
            if (!spotlightRendered) {
                drawSpotlightLayer(cr, spotlights, canvasSize, spec.scaleX, spec.scaleY);
                spotlightRendered = true;
            }
        } else if (ann.type === 'loupe') {
            if (!sanitizedSurface) throw Error('Missing sanitized base for loupe');
            const cx = ann.x * spec.scaleX;
            const cy = ann.y * spec.scaleY;
            const rad = ann.radius * ((spec.scaleX + spec.scaleY) / 2);
            const zoom = Math.max(1.5, Math.min(5, ann.zoom || 2));
            surface.flush();
            cr.save();
            cr.arc(cx, cy, rad, 0, Math.PI * 2);
            cr.clip();
            cr.translate(cx, cy);
            cr.scale(zoom, zoom);
            cr.translate(-cx, -cy);
            cr.setSourceSurface(sanitizedSurface, 0, 0);
            cr.paint();
            cr.restore();

            const c = parseHexColor(ann.color);
            const sw = Math.max(1.5, ann.strokeWidth * ((spec.scaleX + spec.scaleY) / 2));
            cr.save();
            cr.setSourceRGBA(1, 1, 1, 0.94);
            cr.setLineWidth(sw + 2.5);
            cr.arc(cx, cy, rad, 0, Math.PI * 2);
            cr.stroke();
            cr.setSourceRGBA(c.r, c.g, c.b, 0.98);
            cr.setLineWidth(sw);
            cr.arc(cx, cy, rad, 0, Math.PI * 2);
            cr.stroke();
            cr.restore();
        } else {
            drawAnnotation(cr, ann, spec.scaleX, spec.scaleY, undefined, canvasSize, {
                x: spec.scaleX,
                y: spec.scaleY,
            });
        }
    }
} finally {
    sanitizedSurface?.finish();
}

surface.flush();

async function writeSurfacePngToStdout(imgSurface: Cairo.ImageSurface, w: number, h: number): Promise<void> {
    imgSurface.flush();
    const pb = Gdk3.pixbuf_get_from_surface(imgSurface, 0, 0, w, h);
    if (!pb) throw Error('Failed to extract rendered surface');
    const out = Gio.MemoryOutputStream.new_resizable();
    pb.save_to_streamv(out, 'png', null, null, null);
    out.close(null);
    const data = out.steal_as_bytes().get_data();
    if (!data || data.length === 0) throw Error('Failed to encode output PNG');
    await writeStdoutBytes(data);
}

const presetId = normalizeFramePreset(spec.framePreset ?? 'none');
if (presetId !== 'none') {
    const preset = FRAME_PRESETS[presetId];
    const scale = Math.max(spec.scaleX, spec.scaleY);
    const dims = framedDimensions(width, height, presetId, scale);
    const outer = new Cairo.ImageSurface(Cairo.Format.ARGB32, dims.width, dims.height);
    const ocr = new Cairo.Context(outer);

    const grad = new Cairo.LinearGradient(0, 0, dims.width, dims.height);
    grad.addColorStopRGB(0, preset.startRgb[0], preset.startRgb[1], preset.startRgb[2]);
    grad.addColorStopRGB(1, preset.endRgb[0], preset.endRgb[1], preset.endRgb[2]);
    ocr.setSource(grad);
    ocr.rectangle(0, 0, dims.width, dims.height);
    ocr.fill();

    // Soft multi-pass rounded shadow beneath the screenshot
    const layers = 8;
    const spread = preset.shadowSpread * scale;
    const offY = preset.shadowOffsetY * scale;
    for (let i = layers; i >= 1; i--) {
        const expand = (spread * i) / layers;
        const alpha = 0.045 * (1 - (i - 1) / layers);
        ocr.setSourceRGBA(0.02, 0.04, 0.08, alpha);
        roundedRect(
            ocr,
            dims.pad - expand * 0.45,
            dims.pad + offY * (i / layers) - expand * 0.2,
            width + expand * 0.9,
            height + expand * 0.9,
            dims.radius + expand * 0.3,
        );
        ocr.fill();
    }

    // Clip and paint the rounded screenshot surface
    ocr.save();
    roundedRect(ocr, dims.pad, dims.pad, width, height, dims.radius);
    ocr.clip();
    ocr.setSourceSurface(surface, dims.pad, dims.pad);
    ocr.paint();
    ocr.restore();

    // Subtle crisp inner frame border
    ocr.setSourceRGBA(
        preset.borderRgba[0],
        preset.borderRgba[1],
        preset.borderRgba[2],
        preset.borderRgba[3],
    );
    ocr.setLineWidth(Math.max(1, scale));
    roundedRect(ocr, dims.pad, dims.pad, width, height, dims.radius);
    ocr.stroke();

    try {
        await writeSurfacePngToStdout(outer, dims.width, dims.height);
    } finally {
        outer.finish();
        surface.finish();
    }
} else {
    try {
        await writeSurfacePngToStdout(surface, width, height);
    } finally {
        surface.finish();
    }
}
