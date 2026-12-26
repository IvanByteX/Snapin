import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import System from 'system';
import {readStdinBytes, writeStdoutText} from './stdio.js';

interface SaveDialogSpec {
    title: string;
    defaultName: string;
    filterName: string;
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

const dialog = new Gtk.FileDialog({
    title: spec.title,
    initial_name: spec.defaultName,
    modal: true,
});

const filter = new Gtk.FileFilter();
filter.set_name(spec.filterName);
filter.add_mime_type('image/png');
filter.add_pattern('*.png');
const filters = Gio.ListStore.new(Gtk.FileFilter.$gtype);
filters.append(filter);
dialog.set_filters(filters);
dialog.set_default_filter(filter);

if (spec.initialFolder) {
    const dir = Gio.File.new_for_path(spec.initialFolder);
    if (dir.query_exists(null)) dialog.set_initial_folder(dir);
}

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
    const bytes = GLib.Bytes.new(pngBytes);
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

loop.run();
if (exitCode === 0 && savedPath) await writeStdoutText(savedPath);
System.exit(exitCode);
