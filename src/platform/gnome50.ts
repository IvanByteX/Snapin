import {communicateSubprocess} from './process.js';
import {
    type CursorKind,
    isTextPreediting,
    resolveEventActor,
    setActorCursor,
    setImageContentBytes,
} from './compat.js';
declare const console: {warn(...args:string[]):void};
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import type {ExportFormat} from '../export/model.js';
import {type Rect, type Frame, crop, validFrame} from '../capture/geometry.js';
import {
    type MosaicAnnotation,
    type MosaicTile,
    type RenderJobSpec,
    computeMosaicTiles,
    formatHexColor,
    frameWorkerPayload,
} from '../annotation/model.js';
import {thumbSize} from '../clipboard/model.js';
import {type BudgetResult, type MonitorInfo, PIN_LIMITS, checkInputSize} from '../pin/model.js';
import type {RgbaFrame} from '../scroll/model.js';

const CLIPBOARD_IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/jpg'] as const;
const DECODE_CHUNK_BYTES = 65536;

export function bind(accelerator: string, start: () => void) {
    const display = global.display;
    const action = display.grab_accelerator(accelerator, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT);
    if (!action) return null;
    const name = Meta.external_binding_name_for_action(action);
    Main.wm.allowKeybinding(name, Shell.ActionMode.NORMAL);
    const signal = display.connect('accelerator-activated', (_, id) => {
        if (id === action && Number(Main.actionMode) === Shell.ActionMode.NORMAL) start();
    });
    return () => {
        display.disconnect(signal);
        Main.wm.allowKeybinding(name, Shell.ActionMode.NONE);
        display.ungrab_accelerator(action);
    };
}

export async function freeze() {
    const shooter = new Shell.Screenshot();
    const [content, scale] = await shooter.screenshot_stage_to_content();
    const texture = (content as Clutter.TextureContent).get_texture();
    return {content, scale, texture};
}

export function geometry({texture, scale}: Awaited<ReturnType<typeof freeze>>): Frame {
    const frame = {
        bounds: {x: 0, y: 0, width: global.stage.width, height: global.stage.height},
        monitors: Main.layoutManager.monitors.map(({x, y, width, height}) => ({x, y, width, height})),
        scale,
        width: texture.get_width(),
        height: texture.get_height(),
    };
    if (!validFrame(frame)) {
        console.warn('Snapin: invalid geometry', JSON.stringify(frame));
        throw Error('Invalid capture transform');
    }
    return frame;
}

export function monitorsInfo(): MonitorInfo[] {
    return Main.layoutManager.monitors.map((m, index) => {
        const scale = global.display.get_monitor_scale(index);
        return {
            x: m.x,
            y: m.y,
            width: m.width,
            height: m.height,
            scale: Number.isFinite(scale) && scale > 0 ? scale : 1,
        };
    });
}

// Retain only geometry for this frozen frame. Never store window titles or app IDs.
export function windowFrames(): Rect[] {
    const workspace = global.workspace_manager.get_active_workspace();
    const visible = workspace.list_windows().filter(win => {
        const type = win.get_window_type();
        return (type === Meta.WindowType.NORMAL || type === Meta.WindowType.DIALOG ||
            type === Meta.WindowType.MODAL_DIALOG || type === Meta.WindowType.UTILITY) &&
            !win.minimized && win.showing_on_its_workspace();
    });
    return global.display.sort_windows_by_stacking(visible).reverse().map(win => {
        const {x, y, width, height} = win.get_frame_rect();
        return {x, y, width, height};
    });
}

export function stageBounds(): Rect {
    return {x: 0, y: 0, width: global.stage.width, height: global.stage.height};
}

export function present(root: St.Widget) {
    Main.uiGroup.add_child(root);
    return Main.pushModal(root);
}

export function release(grab: Clutter.Grab) {
    Main.popModal(grab);
}

export function suspendOverlay(root: St.Widget, grab: Clutter.Grab) {
    release(grab);
    root.reactive = false;
    root.hide();
}

export function resumeOverlay(root: St.Widget) {
    root.reactive = true;
    root.show();
    return Main.pushModal(root);
}

function frameBinaryJson(spec: unknown, body: Uint8Array): Uint8Array {
    const json = new TextEncoder().encode(JSON.stringify(spec));
    const out = new Uint8Array(4 + json.length + body.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, json.length, false);
    out.set(json, 4);
    out.set(body, 4 + json.length);
    return out;
}

export async function runRenderWorker(
    extPath: string,
    spec: RenderJobSpec,
    baseImage: GLib.Bytes,
    cancel?: Gio.Cancellable,
): Promise<GLib.Bytes> {
    const raw = baseImage.get_data();
    if (!raw || raw.length === 0) throw Error('Empty base image');
    const payload = frameWorkerPayload(spec, raw);
    const {exitCode, stdout} = await communicateSubprocess(
        flags => Gio.Subprocess.new(['gjs', '-m', `${extPath}/helpers/render-worker.js`], flags),
        GLib.Bytes.new(payload),
        cancel,
    );
    if (exitCode !== 0 || !stdout || stdout.get_size() === 0) {
        console.warn('Snapin: render worker failed', String(exitCode));
        throw Error('Render worker failed');
    }
    return stdout;
}

export async function runTextDialog(
    extPath: string,
    config: {
        title: string;
        hint: string;
        confirmLabel: string;
        cancelLabel: string;
        initialText: string;
    },
    cancel?: Gio.Cancellable,
): Promise<string | null> {
    const payload = new TextEncoder().encode(JSON.stringify(config));
    const {exitCode, stdout} = await communicateSubprocess(
        flags => Gio.Subprocess.new(['gjs', '-m', `${extPath}/helpers/text-dialog.js`], flags),
        GLib.Bytes.new(payload),
        cancel,
    );
    if (exitCode === 10) return null;
    if (exitCode !== 0) throw Error('Text dialog failed');
    const raw = stdout?.get_data();
    return raw ? new TextDecoder().decode(raw) : '';
}

export type SaveDialogOutcome =
    | {status: 'ok'; path: string}
    | {status: 'canceled'}
    | {status: 'unsupported_format'};

export async function runSaveDialog(
    extPath: string,
    spec: {
        title: string;
        defaultName: string;
        filterName: string;
        format?: ExportFormat;
        textMode?: boolean;
        rawMode?: boolean;
        rawMime?: string;
        rawPatterns?: string[];
        sourceFilePath?: string;
        filterNames?: {png: string; jpeg: string; webp: string};
        initialFolder?: string;
    },
    pngBytes: GLib.Bytes,
    cancel?: Gio.Cancellable,
): Promise<SaveDialogOutcome> {
    const raw = pngBytes.get_data() ?? new Uint8Array(0);
    if (!spec.sourceFilePath && raw.length === 0) throw Error('Empty payload to save');
    const payload = frameBinaryJson(spec, raw);
    const {exitCode, stdout} = await communicateSubprocess(
        flags => Gio.Subprocess.new(['gjs', '-m', `${extPath}/helpers/save-dialog.js`], flags),
        GLib.Bytes.new(payload),
        cancel,
    );
    if (exitCode === 10) return {status: 'canceled'};
    if (exitCode === 11) return {status: 'unsupported_format'};
    if (exitCode !== 0) throw Error('Save dialog failed');
    const out = stdout?.get_data();
    return {status: 'ok', path: out ? new TextDecoder().decode(out).trim() : ''};
}

export async function runOpenDialog(
    extPath: string,
    spec: {
        title: string;
        filterName: string;
        rawMime?: string;
        rawPatterns?: string[];
        initialFolder?: string;
    },
    cancel?: Gio.Cancellable,
): Promise<{status: 'ok'; path: string} | {status: 'canceled'}> {
    const payload = frameBinaryJson({...spec, defaultName: '', openMode: true}, new Uint8Array(0));
    const {exitCode, stdout} = await communicateSubprocess(
        flags => Gio.Subprocess.new(['gjs', '-m', `${extPath}/helpers/save-dialog.js`], flags),
        GLib.Bytes.new(payload),
        cancel,
    );
    if (exitCode === 10) return {status: 'canceled'};
    if (exitCode !== 0) throw Error('Open dialog failed');
    const out = stdout?.get_data();
    const path = out ? new TextDecoder().decode(out).trim() : '';
    return path ? {status: 'ok', path} : {status: 'canceled'};
}

export function notifySavedWithOpenFolder(
    title: string,
    body: string,
    openFolderLabel: string,
    filePath: string,
): void {
    const dirPath = GLib.path_get_dirname(filePath);
    try {
        const source = MessageTray.getSystemSource();
        const notification = new MessageTray.Notification({
            source,
            title,
            body,
            isTransient: true,
        });
        if (dirPath) {
            notification.addAction(openFolderLabel, () => {
                try {
                    const uri = GLib.filename_to_uri(dirPath, null);
                    Gio.AppInfo.launch_default_for_uri(uri, null);
                } catch {
                    // Ignore when desktop file manager portal is unavailable.
                }
            });
        }
        source.addNotification(notification);
    } catch {
        Main.notify(title, body);
    }
}

export async function encode(
    {texture, scale}: Awaited<ReturnType<typeof freeze>>,
    pixels: Rect,
    visible: Rect[],
    cancel: Gio.Cancellable,
) {
    const {x, y, width, height} = pixels;
    const stream = Gio.MemoryOutputStream.new_resizable();
    // GNOME 50's screenshot.js promisifies this static method at Shell startup.
    const pixbuf = await (
        Shell.Screenshot.composite_to_stream as unknown as (...args: unknown[]) => Promise<GdkPixbuf.Pixbuf>
    )(texture, x, y, width, height, scale, null, 0, 0, 1, stream);
    stream.close(null);
    const bytes = stream.steal_as_bytes();
    if (cancel.is_cancelled() || visible.reduce((sum, r) => sum + r.width * r.height, 0) === width * height)
        return bytes;

    // The stage may contain opaque pixels outside the monitor union.
    const masked = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, true, 8, width, height);
    masked.fill(0);
    for (const r of visible) {
        const dx = r.x - x,
            dy = r.y - y;
        pixbuf.copy_area(dx, dy, r.width, r.height, masked, dx, dy);
    }
    const output = Gio.MemoryOutputStream.new_resizable();
    await new Promise<void>((resolve, reject) => {
        masked.save_to_streamv_async(output, 'png', null, null, cancel, (_, result) => {
            try {
                GdkPixbuf.Pixbuf.save_to_stream_finish(result);
                resolve();
            } catch (e) {
                reject(e);
            }
        });
    });
    output.close(null);
    return output.steal_as_bytes();
}

export async function captureRegionRgba(rect: Rect, cancel: Gio.Cancellable): Promise<RgbaFrame | null> {
    if (cancel.is_cancelled()) return null;
    const snapshot = await freeze();
    if (cancel.is_cancelled()) return null;
    const frame = geometry(snapshot);
    const region = crop(rect, frame);
    if (!region) return null;
    const {x, y, width, height} = region.pixels;
    const stream = Gio.MemoryOutputStream.new_resizable();
    const pixbuf = await (
        Shell.Screenshot.composite_to_stream as unknown as (...args: unknown[]) => Promise<GdkPixbuf.Pixbuf>
    )(snapshot.texture, x, y, width, height, snapshot.scale, null, 0, 0, 1, stream);
    stream.close(null);
    if (cancel.is_cancelled() || !pixbuf) return null;
    const rgba = pixbuf.get_has_alpha() ? pixbuf : pixbuf.add_alpha(false, 0, 0, 0);
    if (!rgba) return null;
    const data = rgba.get_pixels();
    return {
        width: rgba.width,
        height: rgba.height,
        rowstride: rgba.rowstride,
        data: data.slice(),
    };
}

export async function encodeRgbaPng(frame: RgbaFrame, cancel: Gio.Cancellable): Promise<GLib.Bytes> {
    const pixbuf = GdkPixbuf.Pixbuf.new_from_bytes(
        GLib.Bytes.new(frame.data),
        GdkPixbuf.Colorspace.RGB,
        true,
        8,
        frame.width,
        frame.height,
        frame.rowstride ?? frame.width * 4,
    );
    const output = Gio.MemoryOutputStream.new_resizable();
    await new Promise<void>((resolve, reject) => {
        pixbuf.save_to_streamv_async(output, 'png', null, null, cancel, (_, result) => {
            try {
                GdkPixbuf.Pixbuf.save_to_stream_finish(result);
                resolve();
            } catch (e) {
                reject(e);
            }
        });
    });
    output.close(null);
    return output.steal_as_bytes();
}

export function copy(bytes: GLib.Bytes, mime = 'image/png') {
    St.Clipboard.get_default().set_content(St.ClipboardType.CLIPBOARD, mime, bytes);
}

export function copyText(text: string) {
    St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
}

export async function sampleSnapshotMosaic(
    {texture, scale}: Awaited<ReturnType<typeof freeze>>,
    frame: Frame,
    selectionRect: Rect,
    ann: MosaicAnnotation,
): Promise<MosaicTile[]> {
    if (ann.width < 2 || ann.height < 2) return [];
    const region = crop(selectionRect, frame);
    if (!region || selectionRect.width <= 0 || selectionRect.height <= 0) return [];
    const scaleX = region.pixels.width / selectionRect.width;
    const scaleY = region.pixels.height / selectionRect.height;
    const px = Math.max(0, Math.min(frame.width - 1, Math.floor(region.pixels.x + ann.x * scaleX)));
    const py = Math.max(0, Math.min(frame.height - 1, Math.floor(region.pixels.y + ann.y * scaleY)));
    const pw = Math.max(1, Math.min(frame.width - px, Math.ceil(ann.width * scaleX)));
    const ph = Math.max(1, Math.min(frame.height - py, Math.ceil(ann.height * scaleY)));
    try {
        const stream = Gio.MemoryOutputStream.new_resizable();
        const pixbuf = await (
            Shell.Screenshot.composite_to_stream as unknown as (...args: unknown[]) => Promise<GdkPixbuf.Pixbuf>
        )(texture, px, py, pw, ph, scale, null, 0, 0, 1, stream);
        stream.close(null);
        if (!pixbuf) return [];
        const pixels = pixbuf.get_pixels();
        const blockPx = Math.max(2, Math.round(ann.blockSize * Math.max(scaleX, scaleY)));
        return computeMosaicTiles(
            pixels,
            pixbuf.width,
            pixbuf.height,
            pixbuf.rowstride,
            pixbuf.n_channels,
            {x: 0, y: 0, width: pixbuf.width, height: pixbuf.height},
            blockPx,
        ).map(t => ({
            ...t,
            x: ann.x + t.x / scaleX,
            y: ann.y + t.y / scaleY,
            width: t.width / scaleX,
            height: t.height / scaleY,
        }));
    } catch {
        return [];
    }
}

export function decodeRgbaForMosaic(bytes: GLib.Bytes, mime: 'image/png' | 'image/jpeg'): RgbaFrame | null {
    const data = bytes.get_data();
    if (!data || data.length === 0) return null;
    let loader: GdkPixbuf.PixbufLoader;
    try {
        loader = GdkPixbuf.PixbufLoader.new_with_mime_type(mime);
    } catch {
        return null;
    }
    let closed = false;
    try {
        for (let offset = 0; offset < data.length; offset += DECODE_CHUNK_BYTES) {
            loader.write(data.subarray(offset, Math.min(offset + DECODE_CHUNK_BYTES, data.length)));
        }
        loader.close();
        closed = true;
        let pb = loader.get_pixbuf();
        if (!pb) return null;
        pb = pb.apply_embedded_orientation() ?? pb;
        const rgba = pb.get_has_alpha() ? pb : pb.add_alpha(false, 0, 0, 0);
        if (!rgba) return null;
        return {
            width: rgba.width,
            height: rgba.height,
            rowstride: rgba.rowstride,
            data: rgba.get_pixels().slice(),
        };
    } catch {
        return null;
    } finally {
        if (!closed) {
            try {
                loader.close();
            } catch {
                // Ignore cleanup close error.
            }
        }
    }
}

export function sampleRgbaMosaic(
    source: RgbaFrame,
    selectionRect: Rect,
    ann: MosaicAnnotation,
): MosaicTile[] {
    if (ann.width < 2 || ann.height < 2 || selectionRect.width <= 0 || selectionRect.height <= 0) return [];
    const scaleX = source.width / selectionRect.width;
    const scaleY = source.height / selectionRect.height;
    const blockPx = Math.max(2, Math.round(ann.blockSize * Math.max(scaleX, scaleY)));
    return computeMosaicTiles(
        source.data,
        source.width,
        source.height,
        source.rowstride ?? source.width * 4,
        4,
        {
            x: ann.x * scaleX,
            y: ann.y * scaleY,
            width: ann.width * scaleX,
            height: ann.height * scaleY,
        },
        blockPx,
    ).map(t => ({
        ...t,
        x: t.x / scaleX,
        y: t.y / scaleY,
        width: t.width / scaleX,
        height: t.height / scaleY,
    }));
}

export async function pickColorFromSnapshot(
    {texture, scale}: Awaited<ReturnType<typeof freeze>>,
    frame: Frame,
    x: number,
    y: number,
): Promise<string | null> {
    try {
        const px = Math.max(0, Math.min(frame.width - 1, Math.round((x - frame.bounds.x) * scale)));
        const py = Math.max(0, Math.min(frame.height - 1, Math.round((y - frame.bounds.y) * scale)));
        const stream = Gio.MemoryOutputStream.new_resizable();
        const pixbuf = await (
            Shell.Screenshot.composite_to_stream as unknown as (...args: unknown[]) => Promise<GdkPixbuf.Pixbuf>
        )(texture, px, py, 1, 1, scale, null, 0, 0, 1, stream);
        stream.close(null);
        const data = pixbuf?.get_pixels();
        if (!data || data.length < 3) return null;
        return formatHexColor(data[0], data[1], data[2]);
    } catch {
        return null;
    }
}

export type ClipboardReadResult =
    | {status: 'ok'; mime: 'image/png' | 'image/jpeg'; bytes: GLib.Bytes; size: number}
    | {status: 'empty'}
    | {status: 'too_large'};

export async function readClipboardImage(): Promise<ClipboardReadResult> {
    const clipboard = St.Clipboard.get_default();
    const type = St.ClipboardType.CLIPBOARD;
    const available = clipboard.get_mimetypes(type);
    const chosen = CLIPBOARD_IMAGE_MIMES.find(m => available.includes(m));
    if (!chosen) return {status: 'empty'};

    // Prefer Meta.Selection.transfer_async over St.Clipboard.get_content:
    // on GNOME Shell 46 X11, St.Clipboard.get_content can pass a freed GBytes* to JS
    // causing bogus sizes or SIGBUS, while transfer_async streams bounded bytes safely on both X11 and Wayland.
    const selection = (global.display as unknown as {
        get_selection?: () => {
            transfer_async: (
                selType: Meta.SelectionType,
                mimetype: string,
                size: number,
                output: Gio.OutputStream,
                cancellable: Gio.Cancellable | null,
                cb: (_src: unknown, res: Gio.AsyncResult) => void,
            ) => void;
            transfer_finish: (res: Gio.AsyncResult) => boolean;
        } | null;
    }).get_selection?.();

    if (selection && typeof selection.transfer_async === 'function') {
        const stream = Gio.MemoryOutputStream.new_resizable();
        try {
            const ok = await new Promise<boolean>(resolve => {
                selection.transfer_async(
                    Meta.SelectionType.SELECTION_CLIPBOARD,
                    chosen,
                    PIN_LIMITS.maxInputBytes + 1,
                    stream,
                    null,
                    (_, res) => {
                        try {
                            resolve(Boolean(selection.transfer_finish(res)));
                        } catch {
                            resolve(false);
                        }
                    },
                );
            });
            stream.close(null);
            if (!ok) return {status: 'empty'};
            const bytes = stream.steal_as_bytes();
            const size = bytes.get_size();
            if (size <= 0) return {status: 'empty'};
            if (!checkInputSize(size).ok) return {status: 'too_large'};
            const mime: 'image/png' | 'image/jpeg' = chosen === 'image/png' ? 'image/png' : 'image/jpeg';
            return {status: 'ok', mime, bytes, size};
        } catch {
            try {
                stream.close(null);
            } catch {
                // Ignore stream cleanup error.
            }
            return {status: 'empty'};
        }
    }

    const copied = await new Promise<Uint8Array | 'too_large' | null>(resolve => {
        clipboard.get_content(type, chosen, (_, data) => {
            if (!data) {
                resolve(null);
                return;
            }
            const size = data.get_size();
            if (size <= 0) {
                resolve(null);
                return;
            }
            if (!checkInputSize(size).ok) {
                resolve('too_large');
                return;
            }
            const raw = data.get_data();
            resolve(raw && raw.length > 0 ? raw.slice() : null);
        });
    });
    if (copied === 'too_large') return {status: 'too_large'};
    if (!copied || copied.length === 0) return {status: 'empty'};

    const mime: 'image/png' | 'image/jpeg' = chosen === 'image/png' ? 'image/png' : 'image/jpeg';
    return {status: 'ok', mime, bytes: GLib.Bytes.new(copied), size: copied.length};
}

export type DecodeImageResult =
    | {status: 'ok'; content: St.ImageContent; width: number; height: number}
    | {status: 'too_large'}
    | {status: 'budget_exhausted'}
    | {status: 'decode_error'};

export function decodeImage(
    bytes: GLib.Bytes,
    mime: 'image/png' | 'image/jpeg',
    checkDimensions: (width: number, height: number) => BudgetResult,
): DecodeImageResult {
    const data = bytes.get_data();
    if (!data || data.length === 0) return {status: 'decode_error'};

    let loader: GdkPixbuf.PixbufLoader;
    try {
        loader = GdkPixbuf.PixbufLoader.new_with_mime_type(mime);
    } catch {
        return {status: 'decode_error'};
    }

    let dimFailure: 'too_large' | 'budget_exhausted' | null = null;
    const sigId = loader.connect('size-prepared', (_, width: number, height: number) => {
        const result = checkDimensions(width, height);
        if (!result.ok) {
            dimFailure = result.reason;
            loader.set_size(1, 1);
        }
    });

    let closed = false;
    try {
        for (let offset = 0; offset < data.length; offset += DECODE_CHUNK_BYTES) {
            const chunk = data.subarray(offset, Math.min(offset + DECODE_CHUNK_BYTES, data.length));
            loader.write(chunk);
            if (dimFailure) break;
        }
        if (dimFailure) return {status: dimFailure};
        loader.close();
        closed = true;
        if (dimFailure) return {status: dimFailure};

        let pixbuf = loader.get_pixbuf();
        if (!pixbuf) return {status: 'decode_error'};
        pixbuf = pixbuf.apply_embedded_orientation() ?? pixbuf;
        const postCheck = checkDimensions(pixbuf.width, pixbuf.height);
        if (!postCheck.ok) return {status: postCheck.reason};

        const rgba = pixbuf.get_has_alpha() ? pixbuf : pixbuf.add_alpha(false, 0, 0, 0);
        if (!rgba) return {status: 'decode_error'};

        const pixels = rgba.read_pixel_bytes();
        const content = St.ImageContent.new_with_preferred_size(rgba.width, rgba.height) as St.ImageContent;
        const ok = setImageContentBytes(
            content as unknown as {set_bytes: (...args: unknown[]) => boolean},
            global.stage as unknown as {context?: {get_backend?: () => {get_cogl_context?: () => unknown}}},
            pixels,
            Cogl.PixelFormat.RGBA_8888,
            rgba.width,
            rgba.height,
            rgba.rowstride,
        );
        if (!ok) return {status: 'decode_error'};
        return {status: 'ok', content, width: rgba.width, height: rgba.height};
    } catch {
        return dimFailure ? {status: dimFailure} : {status: 'decode_error'};
    } finally {
        loader.disconnect(sigId);
        if (!closed) {
            try {
                loader.close();
            } catch {
                // Ignore loader close errors during failure cleanup.
            }
        }
    }
}

export function decodeThumbnail(bytes: GLib.Bytes, maxW = 196, maxH = 112): St.ImageContent | null {
    const data = bytes.get_data();
    if (!data || data.length === 0) return null;
    let loader: GdkPixbuf.PixbufLoader;
    try {
        loader = GdkPixbuf.PixbufLoader.new_with_mime_type('image/png');
    } catch {
        return null;
    }
    const sigId = loader.connect('size-prepared', (_, width: number, height: number) => {
        const sized = thumbSize(width, height, maxW, maxH);
        loader.set_size(sized.width, sized.height);
    });
    let closed = false;
    try {
        for (let offset = 0; offset < data.length; offset += DECODE_CHUNK_BYTES) {
            loader.write(data.subarray(offset, Math.min(offset + DECODE_CHUNK_BYTES, data.length)));
        }
        loader.close();
        closed = true;
        const pixbuf = loader.get_pixbuf();
        if (!pixbuf) return null;
        const rgba = pixbuf.get_has_alpha() ? pixbuf : pixbuf.add_alpha(false, 0, 0, 0);
        if (!rgba) return null;
        const content = St.ImageContent.new_with_preferred_size(rgba.width, rgba.height) as St.ImageContent;
        const ok = setImageContentBytes(
            content as unknown as {set_bytes: (...args: unknown[]) => boolean},
            global.stage as unknown as {context?: {get_backend?: () => {get_cogl_context?: () => unknown}}},
            rgba.read_pixel_bytes(),
            Cogl.PixelFormat.RGBA_8888,
            rgba.width,
            rgba.height,
            rgba.rowstride,
        );
        return ok ? content : null;
    } catch {
        return null;
    } finally {
        loader.disconnect(sigId);
        if (!closed) {
            try {
                loader.close();
            } catch {
                // Ignore loader close errors during cleanup.
            }
        }
    }
}

export function rgbaToImageContent(rgba: {
    width: number;
    height: number;
    data: Uint8Array;
    rowstride?: number;
}): St.ImageContent | null {
    if (rgba.width <= 0 || rgba.height <= 0 || rgba.data.length === 0) return null;
    const rowstride = rgba.rowstride ?? rgba.width * 4;
    try {
        const content = St.ImageContent.new_with_preferred_size(rgba.width, rgba.height) as St.ImageContent;
        const ok = setImageContentBytes(
            content as unknown as {set_bytes: (...args: unknown[]) => boolean},
            global.stage as unknown as {context?: {get_backend?: () => {get_cogl_context?: () => unknown}}},
            GLib.Bytes.new(rgba.data),
            Cogl.PixelFormat.RGBA_8888,
            rgba.width,
            rgba.height,
            rowstride,
        );
        return ok ? content : null;
    } catch {
        return null;
    }
}

export function fastBase64Encode(raw: Uint8Array): string {
    return raw.length > 0 ? GLib.base64_encode(raw) : '';
}

export type PinTransformOp = 'none' | 'rotate90' | 'flipH' | 'flipV';

export function transformPinImage(
    bytes: GLib.Bytes,
    mime: 'image/png' | 'image/jpeg',
    op: PinTransformOp,
): {bytes: GLib.Bytes; content: St.ImageContent; width: number; height: number} | null {
    const data = bytes.get_data();
    if (!data || data.length === 0) return null;
    let loader: GdkPixbuf.PixbufLoader;
    try {
        loader = GdkPixbuf.PixbufLoader.new_with_mime_type(mime);
    } catch {
        return null;
    }
    let closed = false;
    try {
        for (let offset = 0; offset < data.length; offset += DECODE_CHUNK_BYTES) {
            loader.write(data.subarray(offset, Math.min(offset + DECODE_CHUNK_BYTES, data.length)));
        }
        loader.close();
        closed = true;
        let pb = loader.get_pixbuf();
        if (!pb) return null;
        pb = pb.apply_embedded_orientation() ?? pb;
        if (op === 'rotate90') pb = pb.rotate_simple(GdkPixbuf.PixbufRotation.CLOCKWISE) ?? pb;
        else if (op === 'flipH') pb = pb.flip(true) ?? pb;
        else if (op === 'flipV') pb = pb.flip(false) ?? pb;

        const rgba = pb.get_has_alpha() ? pb : pb.add_alpha(false, 0, 0, 0);
        if (!rgba) return null;
        const out = Gio.MemoryOutputStream.new_resizable();
        rgba.save_to_streamv(out, 'png', null, null, null);
        out.close(null);
        const pngBytes = out.steal_as_bytes();
        const content = St.ImageContent.new_with_preferred_size(rgba.width, rgba.height) as St.ImageContent;
        const ok = setImageContentBytes(
            content as unknown as {set_bytes: (...args: unknown[]) => boolean},
            global.stage as unknown as {context?: {get_backend?: () => {get_cogl_context?: () => unknown}}},
            rgba.read_pixel_bytes(),
            Cogl.PixelFormat.RGBA_8888,
            rgba.width,
            rgba.height,
            rgba.rowstride,
        );
        if (!ok) return null;
        return {bytes: pngBytes, content, width: rgba.width, height: rgba.height};
    } catch {
        return null;
    } finally {
        if (!closed) {
            try {
                loader.close();
            } catch {
                // Ignore cleanup close error.
            }
        }
    }
}

export function nextFrame(cancel?: Gio.Cancellable): Promise<void> {
    if (cancel?.is_cancelled()) return Promise.resolve();
    return new Promise<void>(resolve => {
        let done = false;
        let paintId = 0;
        let timeoutId = 0;
        let cancelId = 0;
        const finish = () => {
            if (done) return;
            done = true;
            if (paintId) global.stage.disconnect(paintId);
            if (timeoutId) GLib.Source.remove(timeoutId);
            if (cancel && cancelId) cancel.disconnect(cancelId);
            resolve();
        };
        paintId = global.stage.connect('after-paint', () => finish());
        timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => {
            timeoutId = 0;
            finish();
            return GLib.SOURCE_REMOVE;
        });
        if (cancel) cancelId = cancel.connect(() => {
            // Gio.Cancellable.disconnect waits for a running callback, including itself.
            cancelId = 0;
            finish();
        });
        global.stage.queue_redraw();
    });
}

export function addPinChrome(actor: St.Widget) {
    Main.layoutManager.addChrome(actor, {
        affectsStruts: false,
        trackFullscreen: false,
    });
}

export function removePinChrome(actor: St.Widget) {
    try {
        Main.layoutManager.removeChrome(actor);
    } catch {
        if (actor.get_parent() === Main.uiGroup) Main.uiGroup.remove_child(actor);
    }
}

export function setPinClickThrough(actor: St.Widget, enabled: boolean) {
    if (enabled) {
        try {
            Main.layoutManager.removeChrome(actor);
        } catch {
            // Already untracked.
        }
        actor.reactive = false;
        actor.can_focus = false;
        if (actor.get_parent() !== Main.uiGroup) Main.uiGroup.add_child(actor);
        raisePinChrome(actor);
    } else {
        if (actor.get_parent() === Main.uiGroup) Main.uiGroup.remove_child(actor);
        actor.reactive = true;
        actor.can_focus = true;
        addPinChrome(actor);
    }
}

export function raisePinChrome(actor: St.Widget) {
    if (actor.get_parent() !== Main.uiGroup) return;
    if (Main.uiGroup.contains(global.top_window_group))
        Main.uiGroup.set_child_below_sibling(actor, global.top_window_group);
    else Main.uiGroup.set_child_above_sibling(actor, null);
}

export function focusPinActor(actor: St.Widget, timestamp?: number) {
    if (!Main.overview.visible)
        global.display.unset_input_focus(timestamp ?? global.get_current_time());
    actor.grab_key_focus();
}

export function blurPinActor(actor: St.Widget, restoreWindow = false) {
    if (global.stage.get_key_focus() === actor)
        global.stage.set_key_focus(null);
    if (restoreWindow && !Main.overview.visible && !global.display.get_focus_window())
        global.display.focus_default_window(global.get_current_time());
}

export function isSessionLocked(): boolean {
    return Boolean(
        Main.sessionMode.isLocked ||
            Main.sessionMode.isGreeter ||
            !Main.sessionMode.hasWindows ||
            Main.screenShield?.locked ||
            Main.screenShield?.active,
    );
}

export function setCursor(actor: Clutter.Actor | null | undefined, kind: CursorKind): void {
    setActorCursor(
        actor as unknown as {set_cursor_type?: (cursor: number) => void},
        global.display as unknown as {set_cursor?: (cursor: number) => void},
        kind,
        (Clutter as unknown as {CursorType?: Record<string, number>}).CursorType,
        (Meta as unknown as {Cursor?: Record<string, number>}).Cursor,
    );
}

export function eventActor(event: Clutter.Event): Clutter.Actor | null {
    return resolveEventActor<Clutter.Actor>(
        global.stage as unknown as {get_event_actor?: (ev: unknown) => Clutter.Actor | null},
        event as unknown as {get_source?: () => Clutter.Actor | null},
    );
}

export function hasPreedit(text: Clutter.Text | null | undefined): boolean {
    return isTextPreediting(
        text as unknown as {
            has_preedit?: () => boolean;
            get_text?: () => string;
            get_layout?: () => {get_text?: () => string} | null;
        },
    );
}
