// Real Ubuntu 24.04 GNOME Shell 46 X11 end-to-end probe (injected only into isolated Xvfb test session).
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {freeze, geometry, readClipboardImage} from './platform/gnome50.js';

const delay = ms => new Promise(resolve => GLib.timeout_add(0, ms, () => { resolve(); return false; }));
function assert(cond, msg) { if (!cond) throw Error('X11_ASSERT_FAILED: ' + msg); }
async function until(cond, msg, limit = 400) {
    for (let i = 0; i < limit; i++) {
        if (cond()) return;
        await delay(15);
    }
    throw Error('X11_TIMEOUT: ' + msg);
}
function xdo(...args) {
    const proc = Gio.Subprocess.new(['xdotool', ...args], Gio.SubprocessFlags.STDERR_PIPE);
    return new Promise((resolve, reject) => proc.wait_check_async(null, (_, res) => {
        try { resolve(proc.wait_check_finish(res)); } catch (e) { reject(e); }
    }));
}
function decodePng(bytes) {
    const loader = GdkPixbuf.PixbufLoader.new_with_mime_type('image/png');
    loader.write(bytes.get_data());
    loader.close();
    const pb = loader.get_pixbuf();
    assert(pb, 'decode png');
    return pb;
}
function samplePixel(pb, x, y) {
    const px = pb.get_pixels();
    const off = y * pb.rowstride + x * pb.n_channels;
    return [px[off], px[off + 1], px[off + 2]];
}

export async function probe(ext) {
    ext.getSettings().set_string('shortcut-pin', 'F3');
    ext.getSettings().set_string('shortcut-clipboard', '<Alt>F3');
    await delay(1600);
    Main.overview.hide();
    await delay(300);

    // 1. Confirm genuine X11 session
    assert(Meta.is_wayland_compositor() === false, 'must be X11 compositor');
    assert(GLib.getenv('XDG_SESSION_TYPE') === 'x11', 'XDG_SESSION_TYPE=x11');
    console.log('SNAPIN_X11_SESSION_OK');

    const board = new St.Widget({x: 0, y: 40, width: 1920, height: 1040, style: 'background-color: #103050;'});
    board.add_child(new St.Widget({x: 300, y: 200, width: 200, height: 200, style: 'background-color: #ff2020;'}));
    board.add_child(new St.Widget({x: 700, y: 200, width: 200, height: 200, style: 'background-color: #20cc40;'}));
    Main.uiGroup.add_child(board);
    await delay(150);

    // 2. Freeze & geometry check
    const snap = await freeze();
    const fr = geometry(snap);
    assert(fr.bounds.width === 1920 && fr.bounds.height === 1080 && fr.width === 1920 && fr.height === 1080, '1920x1080 X11 geometry');
    console.log('SNAPIN_X11_FREEZE_OK', `${fr.width}x${fr.height}@${fr.scale}`);

    // 3. Top-bar panel button click via real X11 pointer
    board.hide();
    await delay(100);
    const [ix, iy] = ext.indicator.button.get_transformed_position();
    await xdo('mousemove', '--sync', String(Math.round(ix + ext.indicator.button.width / 2)), String(Math.round(iy + ext.indicator.button.height / 2)));
    await delay(40);
    await xdo('click', '1');
    await until(() => ext.indicator.menu.isOpen, 'open panel menu by X11 click');
    await xdo('key', 'Escape');
    await until(() => !ext.indicator.menu.isOpen, 'close panel menu');
    console.log('SNAPIN_X11_PANEL_OK');

    // 4. Real X11 GTK4 window hover preview & click selection
    const app = Gio.Subprocess.new(['gjs', '-m', GLib.getenv('SNAPIN_WINDOW')], 0);
    const findWin = () => global.workspace_manager.get_active_workspace().list_windows()
        .find(w => w.get_title() === 'Snapin window test');
    try {
        await until(() => findWin()?.get_frame_rect().width > 300, 'X11 GTK window mapped');
        await delay(200);
        const wr = findWin().get_frame_rect();
        await xdo('mousemove', '--sync', String(Math.round(wr.x + wr.width / 2)), String(Math.round(wr.y + wr.height / 2)));
        await delay(60);
        await xdo('key', 'F1');
        await until(() => ext.state === 'selecting', 'F1 start capture on X11');
        await delay(120);
        assert(ext.overlay.get_children().some(a => a.has_style_class_name?.('snapin-window-preview')), 'window preview shown on X11');
        await xdo('click', '1');
        await until(() => ext.session?.rect?.width > 300, 'single-click selects X11 window');
        await xdo('key', 'Escape');
        await until(() => ext.state === 'idle', 'exit after window select');
        console.log('SNAPIN_X11_WINDOW_SELECT_OK', `${wr.width}x${wr.height}`);
    } finally {
        app.force_exit();
    }
    await delay(120);

    // 5. F1 drag + Enter copy + readClipboardImage() + Desktop F3 pin from X11 clipboard
    board.show();
    await delay(150);
    await xdo('key', 'F1');
    await until(() => ext.state === 'selecting', 'F1 start for copy');
    await delay(80);
    await xdo('mousemove', '--sync', '280', '220', 'mousedown', '1', 'mousemove', '--sync', '520', '460', 'mouseup', '1');
    await until(() => ext.session?.rect?.width >= 200, 'X11 drag selection');
    await delay(80);
    await xdo('key', 'Return');
    await until(() => ext.state === 'idle', 'Enter copies to X11 clipboard');
    await delay(120);
    const readRes = await readClipboardImage();
    assert(readRes.status === 'ok' && readRes.size > 100, `X11 readClipboardImage failed: ${readRes.status}`);
    const pbCopy = decodePng(readRes.bytes);
    const [cr, cg, cb2] = samplePixel(pbCopy, 100, 100);
    assert(cr > 220 && cg < 60 && cb2 < 60, `expected red pixel in X11 copy, got ${cr},${cg},${cb2}`);
    // Verify external GTK client can read our copied PNG from X11 clipboard
    const extReader = Gio.Subprocess.new(['timeout', '3', 'gjs', '-m', GLib.getenv('SNAPIN_READER'), '/tmp/x11-read.png'], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
    const [, extOut] = await new Promise((res, rej) => extReader.communicate_async(null, null, (_, r) => {
        try { res(extReader.communicate_finish(r)); } catch (e) { rej(e); }
    }));
    const extText = extOut ? new TextDecoder().decode(extOut.get_data() ?? new Uint8Array()).trim() : '';
    assert(extText.includes('READER true') && extText.includes('image/png'), `external X11 clipboard read failed: ${extText}`);
    // Press F3 on desktop to pin directly from X11 clipboard
    await xdo('key', 'F3');
    await until(() => ext.pins.count === 1, 'Desktop F3 pins image from X11 clipboard');
    ext.pins.closeAllPins();
    console.log('SNAPIN_X11_COPY_AND_DESKTOP_F3_OK', `${pbCopy.width}x${pbCopy.height}`, `rgb=${cr},${cg},${cb2}`);

    // 6. Direct F3 Pin from selection without overwriting X11 text clipboard
    const cb = St.Clipboard.get_default();
    cb.set_text(St.ClipboardType.CLIPBOARD, 'x11-sentinel');
    await delay(80);
    await xdo('key', 'F1');
    await until(() => ext.state === 'selecting', 'F1 start for F3 pin');
    await delay(80);
    await xdo('mousemove', '--sync', '280', '220', 'mousedown', '1', 'mousemove', '--sync', '520', '460', 'mouseup', '1');
    await until(() => ext.session?.rect?.width >= 200, 'drag for F3 pin');
    await xdo('key', 'F3');
    await until(() => ext.state === 'idle' && ext.pins.count === 1, 'F3 direct pin created on X11');
    await delay(100);
    const sentinel = await new Promise(resolve => cb.get_text(St.ClipboardType.CLIPBOARD, (_, t) => resolve(t)));
    assert(sentinel === 'x11-sentinel', `F3 touched X11 clipboard: ${sentinel}`);
    console.log('SNAPIN_X11_DIRECT_F3_OK');

    // 7. Pin workbench on X11: drag, click-through (P) + restore (Ctrl+Shift+F3), compare wipe (D->E->redact->apply), board round-trip
    const pin1 = ext.pins.pins[0];
    const [origX, origY] = pin1.actor.get_transformed_position();
    const mx = Math.round(origX + pin1.actor.width / 2), my = Math.round(origY + pin1.actor.height / 2);
    await xdo('mousemove', '--sync', String(mx), String(my), 'mousedown', '1', 'mousemove', '--sync', String(mx + 120), String(my + 80), 'mouseup', '1');
    await delay(120);
    const [movedX, movedY] = pin1.actor.get_transformed_position();
    assert(Math.abs(movedX - (origX + 120)) < 15 && Math.abs(movedY - (origY + 80)) < 15, `X11 pin drag failed: ${origX},${origY} -> ${movedX},${movedY}`);

    await xdo('key', 'p');
    await until(() => pin1.clickThrough === true, 'P enables click-through on X11');
    assert(ext.indicator.restore.row.visible, 'panel restore indicator visible on X11');
    await xdo('key', 'ctrl+shift+F3');
    await until(() => pin1.clickThrough === false, 'Ctrl+Shift+F3 restores click-through on X11');

    // Second pin (green region) + Compare Wipe (D) + Edit (E) + Redact (u) + Apply (F3)
    await xdo('key', 'F1');
    await until(() => ext.state === 'selecting', 'F1 start for second pin');
    await delay(80);
    await xdo('mousemove', '--sync', '680', '220', 'mousedown', '1', 'mousemove', '--sync', '920', '460', 'mouseup', '1');
    await until(() => ext.session?.rect?.width >= 200, 'drag second pin');
    await xdo('key', 'F3');
    await until(() => ext.state === 'idle' && ext.pins.count === 2, 'second pin created');
    await delay(100);
    const pin2 = ext.pins.pins[1];
    ext.pins.focusPin(pin2, 0);
    await delay(60);
    await xdo('key', 'd');
    await until(() => ext.pins.count === 3 && Boolean(ext.pins.pins[2].compare), 'D opens compare pin on X11');
    const cpin = ext.pins.pins[2];
    ext.pins.focusPin(cpin, 0);
    ext.getSettings().set_boolean('single-key-tools', true);
    await xdo('key', 'e');
    await until(() => ext.state === 'selecting', 'E edits compare pin on X11');
    await xdo('key', 'u'); // redact tool
    const pr = ext.session.rect;
    await xdo('mousemove', '--sync', String(Math.round(pr.x + 20)), String(Math.round(pr.y + 20)),
              'mousedown', '1', 'mousemove', '--sync', String(Math.round(pr.x + pr.width - 20)), String(Math.round(pr.y + pr.height - 20)), 'mouseup', '1');
    await until(() => ext.session.history.items.length === 1 && ext.session.history.items[0].type === 'redact', 'redact drawn on compare pin');
    await xdo('key', 'F3');
    await until(() => ext.state === 'idle' && !cpin.compare, 'apply converts compare pin atomically on X11');
    const pbRedacted = decodePng(cpin.bytes);
    const [rr, rg, rb] = samplePixel(pbRedacted, Math.floor(pbRedacted.width / 2), Math.floor(pbRedacted.height / 2));
    // Default annotation color is #ff3b30 (255, 59, 48); must replace underlying compare divider (#38bdf8).
    assert(rr === 255 && rg === 59 && rb === 48, `expected redact color 255,59,48 got ${rr},${rg},${rb}`);

    const json = ext.pins.exportBoardJson();
    assert(json && json.length > 100, 'board export on X11');
    ext.pins.closeAllPins();
    const imported = ext.pins.importBoardJson(json);
    assert(imported === 3 && ext.pins.count === 3, `board import on X11: ${JSON.stringify(imported)}`);
    ext.pins.closeAllPins();
    console.log('SNAPIN_X11_PIN_WORKBENCH_OK');

    // 8. Privacy redaction (u) + loupe (8) + inline text (7) on X11 (over green #20cc40 region so #ff3b30 redact is unmistakable)
    await xdo('key', 'F1');
    await until(() => ext.state === 'selecting', 'F1 for privacy+text');
    await delay(80);
    await xdo('mousemove', '--sync', '680', '220', 'mousedown', '1', 'mousemove', '--sync', '920', '460', 'mouseup', '1');
    await until(() => ext.session?.rect?.width >= 200, 'drag for privacy');
    await xdo('key', 'u');
    await xdo('mousemove', '--sync', '710', '250', 'mousedown', '1', 'mousemove', '--sync', '890', '430', 'mouseup', '1');
    await until(() => ext.session.history.items.length === 1 && ext.session.history.items[0].type === 'redact', 'redact drawn');
    await xdo('key', '8');
    await xdo('mousemove', '--sync', '800', '340', 'mousedown', '1', 'mousemove', '--sync', '845', '340', 'mouseup', '1');
    await until(() => ext.session.history.items.length === 2 && ext.session.history.items[1].type === 'loupe', 'loupe drawn');
    await xdo('key', '7');
    await xdo('mousemove', '--sync', '700', '240', 'click', '1');
    await delay(100);
    await xdo('type', '--delay', '15', 'X11Test');
    await delay(80);
    await xdo('key', 'ctrl+Return');
    await until(() => ext.session.history.items.length === 3 && ext.session.history.items[2].text === 'X11Test', 'inline text committed on X11');
    await xdo('key', 'Return');
    await until(() => ext.state === 'idle', 'copy privacy+loupe+text');
    await delay(120);
    const privRes = await readClipboardImage();
    assert(privRes.status === 'ok', 'read privacy png from X11 clipboard');
    const pbPriv = decodePng(privRes.bytes);
    const [lr, lg, lb] = samplePixel(pbPriv, 120, 120);
    assert(lr === 255 && lg === 59 && lb === 48, `loupe leaked green pixel on X11: ${lr},${lg},${lb}`);
    console.log('SNAPIN_X11_PRIVACY_AND_TEXT_OK');

    // 9. Screenshot Clipboard panel (Alt+F3) on X11
    await xdo('key', 'alt+F3');
    await until(() => ext.state === 'clipboard' && Boolean(ext.clipboardPanel), 'Alt+F3 opens clipboard panel on X11');
    await delay(80);
    await xdo('key', 'Escape');
    await until(() => ext.state === 'idle', 'Esc closes clipboard panel on X11');
    console.log('SNAPIN_X11_CLIPBOARD_PANEL_OK');

    // 10. Scroll Capture session on X11
    await xdo('key', 'F1');
    await until(() => ext.state === 'selecting', 'F1 for scroll');
    await delay(80);
    await xdo('mousemove', '--sync', '280', '220', 'mousedown', '1', 'mousemove', '--sync', '620', '520', 'mouseup', '1');
    await until(() => ext.session?.rect?.width >= 300, 'drag for scroll');
    ext.session.trigger('scroll');
    await until(() => ext.scroll && ext.scroll.stitcher.frameCount >= 1, 'ScrollSession captured frame 1 on X11');
    ext.scroll.abort();
    await until(() => !ext.scroll && ext.state === 'idle', 'ScrollSession abort clean on X11');
    console.log('SNAPIN_X11_SCROLL_OK');

    // 11. GTK4 Preferences on X11 across 5 locales & 1.0x-1.5x scaling
    const prefsProc = Gio.Subprocess.new([
        'env',
        'GI_TYPELIB_PATH=/usr/lib/gnome-shell/girepository-1.0:/usr/lib64/gnome-shell/girepository-1.0',
        'LD_LIBRARY_PATH=/usr/lib/gnome-shell:/usr/lib64/gnome-shell',
        'gjs', '-m', GLib.getenv('SNAPIN_PREFS_CHECK'), ext.path,
    ], 0);
    await new Promise((resolve, reject) => prefsProc.wait_check_async(null, (_, res) => {
        try { resolve(prefsProc.wait_check_finish(res)); } catch (e) { reject(e); }
    }));
    console.log('SNAPIN_X11_PREFS_OK');

    // 12. Disable/re-enable lifecycle on X11
    board.destroy();
    ext.disable();
    ext.enable();
    await delay(150);
    assert(ext.state === 'idle' && ext.indicator?.button?.visible, 're-enable clean on X11');
    console.log('SNAPIN_X11_LIFECYCLE_OK');
    console.log('SNAPIN_X11_PASS');
}
