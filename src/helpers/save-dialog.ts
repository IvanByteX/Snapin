#!@GJS@ -m
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import System from 'system';
import {
    normalizeExportFormat,
    resolveExportFormatFromPath,
    type ExportFormat,
} from '../export/model.js';
import {readStdinBytes, writeStdoutText} from './stdio.js';

interface SaveDialogSpec {
    title: string;
    defaultName: string;
    filterName: string;
    format?: ExportFormat;
    textMode?: boolean;
    rawMode?: boolean;
    rawMime?: string;
    rawPatterns?: string[];
    sourceFilePath?: string;
    openMode?: boolean;
    filterNames?: {png: string; jpeg: string; webp: string};
    initialFolder?: string;
}

async function readPayload(): Promise<{spec: SaveDialogSpec; pngBytes: Uint8Array}> {
    const buf = await readStdinBytes();
    if (buf.length < 4) throw Error('Invalid save payload');
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const jsonLen = view.getUint32(0, false);
    const jsonStr = new TextDecoder().decode(buf.subarray(4, 4 + jsonLen));
    const spec = JSON.parse(jsonStr) as SaveDialogSpec;
    return {spec, pngBytes: buf.subarray(4 + jsonLen)};
}

function isFormatWritable(format: ExportFormat): boolean {
    if (format === 'png') return true;
    try {
        return GdkPixbuf.Pixbuf.get_formats().some(
            f => f.get_name() === format && f.is_writable(),
        );
    } catch {
        return false;
    }
}

function transcodePng(pngBytes: Uint8Array, format: ExportFormat): GLib.Bytes | null {
    if (format === 'png') return GLib.Bytes.new(pngBytes);
    if (!isFormatWritable(format)) return null;
    const loader = GdkPixbuf.PixbufLoader.new_with_mime_type('image/png');
    let closed = false;
    try {
        for (let offset = 0; offset < pngBytes.length; offset += 65536) {
            loader.write(pngBytes.subarray(offset, Math.min(offset + 65536, pngBytes.length)));
        }
        loader.close();
        closed = true;
        const decoded = loader.get_pixbuf();
        if (!decoded) return null;
        let outPixbuf = decoded;
        if (format === 'jpeg' && decoded.get_has_alpha()) {
            // Flatten alpha against white so transparent monitor gaps never encode as black/garbage in JPEG.
            const bg = GdkPixbuf.Pixbuf.new(
                GdkPixbuf.Colorspace.RGB,
                false,
                8,
                decoded.width,
                decoded.height,
            );
            bg.fill(0xffffffff);
            decoded.composite(
                bg,
                0,
                0,
                decoded.width,
                decoded.height,
                0,
                0,
                1,
                1,
                GdkPixbuf.InterpType.NEAREST,
                255,
            );
            outPixbuf = bg;
        }
        const stream = Gio.MemoryOutputStream.new_resizable();
        const quality = format === 'jpeg' ? '92' : '90';
        outPixbuf.save_to_streamv(stream, format, ['quality'], [quality], null);
        stream.close(null);
        return stream.steal_as_bytes();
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

async function main(): Promise<void> {
    const {spec, pngBytes} = await readPayload();
    Gtk.init();

    const loop = new GLib.MainLoop(null, false);
    let exitCode = 10;
    let savedPath = '';

    const win = new Gtk.Window({
        title: spec.title,
        default_width: 1,
        default_height: 1,
        decorated: false,
        opacity: 0,
    });
    win.present();

    const defaultFormat = normalizeExportFormat(spec.format ?? 'png');
    const dialog = new Gtk.FileDialog({
        title: spec.title,
        initial_name: spec.defaultName,
        modal: true,
    });

    const mkFilter = (name: string, mime: string, patterns: string[]) => {
        const f = new Gtk.FileFilter();
        f.set_name(name);
        f.add_mime_type(mime);
        for (const p of patterns) f.add_pattern(p);
        return f;
    };
    const filters = Gio.ListStore.new(Gtk.FileFilter.$gtype);
    if (spec.rawMode || spec.openMode) {
        const rawFilter = mkFilter(
            spec.filterName,
            spec.rawMime ?? 'application/octet-stream',
            spec.rawPatterns && spec.rawPatterns.length ? spec.rawPatterns : ['*'],
        );
        filters.append(rawFilter);
        dialog.set_filters(filters);
        dialog.set_default_filter(rawFilter);
    } else if (spec.textMode) {
        const txtFilter = mkFilter(spec.filterName, 'text/plain', ['*.txt', '*.md', '*.csv']);
        filters.append(txtFilter);
        dialog.set_filters(filters);
        dialog.set_default_filter(txtFilter);
    } else {
        const pngFilter = mkFilter(spec.filterNames?.png ?? spec.filterName, 'image/png', ['*.png']);
        const jpegFilter = mkFilter(spec.filterNames?.jpeg ?? 'JPEG Image', 'image/jpeg', ['*.jpg', '*.jpeg']);
        const webpFilter = mkFilter(spec.filterNames?.webp ?? 'WebP Image', 'image/webp', ['*.webp']);
        const orderedFilters =
            defaultFormat === 'jpeg'
                ? [jpegFilter, pngFilter, webpFilter]
                : defaultFormat === 'webp'
                  ? [webpFilter, pngFilter, jpegFilter]
                  : [pngFilter, jpegFilter, webpFilter];
        for (const f of orderedFilters) filters.append(f);
        dialog.set_filters(filters);
        dialog.set_default_filter(orderedFilters[0]);
    }

    if (spec.initialFolder) {
        const dir = Gio.File.new_for_path(spec.initialFolder);
        if (dir.query_exists(null)) dialog.set_initial_folder(dir);
    }

    if (spec.openMode) {
        dialog.open(win, null, (_, res) => {
            try {
                const file = dialog.open_finish(res);
                if (file) {
                    savedPath = file.get_path() ?? '';
                    exitCode = savedPath ? 0 : 10;
                } else {
                    exitCode = 10;
                }
            } catch {
                exitCode = 10;
            }
            win.close();
            loop.quit();
        });
    } else {
        dialog.save(win, null, (_, res) => {
            let file: Gio.File | null = null;
            try {
                file = dialog.save_finish(res);
            } catch {
                // User canceled the Save-As dialog: exit 10 without writing anything to disk.
                exitCode = 10;
                win.close();
                loop.quit();
                return;
            }
            if (!file) {
                exitCode = 10;
                win.close();
                loop.quit();
                return;
            }
            const targetFile = file;
            const chosenPath = targetFile.get_path() ?? spec.defaultName;
            if (spec.sourceFilePath) {
                const srcFile = Gio.File.new_for_path(spec.sourceFilePath);
                srcFile.copy_async(
                    targetFile,
                    Gio.FileCopyFlags.OVERWRITE,
                    GLib.PRIORITY_DEFAULT,
                    null,
                    null,
                    (__, copyRes) => {
                        try {
                            srcFile.copy_finish(copyRes);
                            savedPath = targetFile.get_path() ?? '';
                            exitCode = 0;
                        } catch {
                            exitCode = 1;
                        }
                        win.close();
                        loop.quit();
                    },
                );
                return;
            }
            const bytes =
                spec.textMode || spec.rawMode
                    ? GLib.Bytes.new(pngBytes)
                    : transcodePng(pngBytes, resolveExportFormatFromPath(chosenPath, defaultFormat));
            if (!bytes) {
                exitCode = 11;
                win.close();
                loop.quit();
                return;
            }
            targetFile.replace_contents_bytes_async(
                bytes,
                null,
                false,
                Gio.FileCreateFlags.REPLACE_DESTINATION,
                null,
                (__, writeRes) => {
                    try {
                        targetFile.replace_contents_finish(writeRes);
                        savedPath = targetFile.get_path() ?? '';
                        exitCode = 0;
                    } catch {
                        exitCode = 1;
                    }
                    win.close();
                    loop.quit();
                },
            );
        });
    }

    loop.run();
    if (exitCode === 0 && savedPath) await writeStdoutText(savedPath);
    System.exit(exitCode);
}

await main();
