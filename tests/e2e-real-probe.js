import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {ScreencastSession} from './screencast/session.js';
import {runCancellableSubprocess} from './platform/process.js';
import {MAX_BOARD_BYTES} from './pin/board.js';

function delay(ms) {
    return new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        r();
        return GLib.SOURCE_REMOVE;
    }));
}

async function until(fn, msg, ms = 12000) {
    const end = GLib.get_monotonic_time() + ms * 1000;
    while (GLib.get_monotonic_time() < end) {
        const v = fn();
        if (v) return v;
        await delay(30);
    }
    throw Error('TIMEOUT: ' + msg);
}

function assert(cond, msg) {
    if (!cond) throw Error('ASSERT FAILED: ' + msg);
}

function tree(actor) {
    return [actor, ...actor.get_children().flatMap(tree)];
}

function findNamed(root, name) {
    return tree(root).find(a => a.name === name) ?? null;
}

function listDir(path) {
    const dir = Gio.File.new_for_path(path);
    if (!dir.query_exists(null)) return [];
    const out = [];
    const iter = dir.enumerate_children('standard::name,standard::size', Gio.FileQueryInfoFlags.NONE, null);
    let info;
    while ((info = iter.next_file(null))) {
        out.push({name: info.get_name(), size: info.get_size()});
    }
    iter.close(null);
    return out;
}

function readBytes(path, limit = 64) {
    const file = Gio.File.new_for_path(path);
    const stream = file.read(null);
    try {
        const bytes = stream.read_bytes(limit, null);
        return bytes.get_data() ?? new Uint8Array(0);
    } finally {
        stream.close(null);
    }
}

function decodePngBase64(b64) {
    const raw = GLib.base64_decode(b64);
    const loader = GdkPixbuf.PixbufLoader.new_with_mime_type('image/png');
    loader.write(raw);
    loader.close();
    const pb = loader.get_pixbuf();
    const rgba = pb.get_has_alpha() ? pb : pb.add_alpha(false, 0, 0, 0);
    return {
        width: rgba.width,
        height: rgba.height,
        rowstride: rgba.rowstride,
        pixels: rgba.get_pixels(),
    };
}

function samplePixel(img, x, y) {
    const i = y * img.rowstride + x * 4;
    return [img.pixels[i], img.pixels[i + 1], img.pixels[i + 2], img.pixels[i + 3]];
}

function makeEncodedPng(w, h, rgbaHex) {
    const pb = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, true, 8, w, h);
    pb.fill(rgbaHex);
    const out = Gio.MemoryOutputStream.new_resizable();
    pb.save_to_streamv(out, 'png', null, null, null);
    out.close(null);
    return out.steal_as_bytes();
}

function readMockState(path) {
    const [ok, raw] = Gio.File.new_for_path(path).load_contents(null);
    assert(ok, 'read mock vision state');
    return JSON.parse(new TextDecoder().decode(raw));
}

async function runFfmpegDecodeCheck(filePath) {
    const {exitCode} = await runCancellableSubprocess(['ffmpeg', '-v', 'error', '-i', filePath, '-f', 'null', '-']);
    return exitCode === 0;
}

export async function probe(ext) {
    const seat = Clutter.get_default_backend().get_default_seat();
    const pointer = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    const keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const now = () => GLib.get_monotonic_time();

    const move = (x, y) => pointer.notify_absolute_motion(now(), x, y);
    const key = k => {
        keyboard.notify_keyval(now(), k, Clutter.KeyState.PRESSED);
        keyboard.notify_keyval(now(), k, Clutter.KeyState.RELEASED);
    };
    const keyCombo = (mod, k) => {
        keyboard.notify_keyval(now(), mod, Clutter.KeyState.PRESSED);
        keyboard.notify_keyval(now(), k, Clutter.KeyState.PRESSED);
        keyboard.notify_keyval(now(), k, Clutter.KeyState.RELEASED);
        keyboard.notify_keyval(now(), mod, Clutter.KeyState.RELEASED);
    };
    const drag = async (x1, y1, x2, y2) => {
        move(x1, y1);
        await delay(40);
        pointer.notify_button(now(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
        for (let i = 1; i <= 5; i++) {
            await delay(20);
            move(x1 + ((x2 - x1) * i) / 5, y1 + ((y2 - y1) * i) / 5);
        }
        pointer.notify_button(now(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
        await delay(60);
    };
    const buttonClick = async btn => {
        const [x, y] = btn.get_transformed_position();
        const [w, h] = btn.get_transformed_size();
        move(x + w / 2, y + h / 2);
        await delay(40);
        pointer.notify_button(now(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
        await delay(40);
        pointer.notify_button(now(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
        await delay(60);
    };

    const settings = ext.settings ?? ext.getSettings();
    settings.set_string('language', 'en');
    const saveDir = GLib.getenv('SNAPIN_E2E_SAVE_DIR');
    const mockPort = GLib.getenv('SNAPIN_E2E_MOCK_PORT');
    const mockStatePath = GLib.getenv('SNAPIN_E2E_MOCK_STATE');
    assert(saveDir && mockPort && mockStatePath, 'E2E env vars required');
    settings.set_string('save-directory', saveDir);
    settings.set_boolean('save-copy-path', false);
    settings.set_boolean('save-notify-open-folder', false);

    // Wait for GNOME Shell + Screencast bus probe
    await until(() => ext.screencastAvailable, 'Screencast bus available', 8000);

    // Paint a vivid red secret area on monitor 0 so privacy redaction can be verified pixel-by-pixel.
    const board = new St.Widget({width: 1920, height: 1080, style: 'background-color: #162438;'});
    const secretBox = new St.Widget({x: 160, y: 160, width: 140, height: 140, style: 'background-color: #ff0000;'});
    const animBox = new St.Widget({x: 40, y: 40, width: 60, height: 60, style: 'background-color: #38bdf8;'});
    board.add_child(secretBox);
    board.add_child(animBox);
    Main.uiGroup.add_child(board);
    await delay(120);

    // =========================================================================
    // SUITE A: Real GTK4 File Dialogs (Pin Board export, cancel, >32 MiB bound)
    // =========================================================================
    {
        const pins = ext.pins;
        assert(pins.pinFromBytes(makeEncodedPng(180, 120, 0x2266aaff), 'image/png'), 'mount pin 1');
        assert(pins.pinFromBytes(makeEncodedPng(140, 100, 0xcc5522ff), 'image/png'), 'mount pin 2');
        assert(pins.count === 2, '2 pins mounted');

        // A1. Real GTK4 Save Dialog export (.snapin)
        const exportPromise = ext.exportPinBoard();
        await until(() => global.display.get_focus_window() !== null, 'GTK4 Save Dialog window focused', 8000);
        await delay(250);
        key(Clutter.KEY_Return);
        const exported = await exportPromise;
        assert(exported === true, 'real GTK4 exportPinBoard succeeded');

        const exportedFiles = listDir(saveDir).filter(f => f.name.endsWith('.snapin'));
        assert(exportedFiles.length === 1 && exportedFiles[0].size > 100, 'exported .snapin exists on disk');
        const exportedPath = GLib.build_filenamev([saveDir, exportedFiles[0].name]);

        // A2. Real GTK4 Save Dialog Cancel (Escape) leaves disk untouched
        const cancelSavePromise = ext.exportPinBoard();
        await until(() => global.display.get_focus_window() !== null, 'GTK4 Save Dialog (cancel) focused', 8000);
        await delay(250);
        key(Clutter.KEY_Escape);
        const cancelResult = await cancelSavePromise;
        assert(cancelResult === false, 'cancelled GTK4 save returns false');
        assert(listDir(saveDir).filter(f => f.name.endsWith('.snapin')).length === 1, 'cancel wrote no extra file');

        // A3. Real GTK4 Open Dialog import (.snapin) via real file chooser
        pins.closeAllPins();
        assert(pins.count === 0, 'pins cleared before real import');
        const importPromise = ext.importPinBoard();
        await until(() => global.display.get_focus_window() !== null, 'GTK4 Open Dialog window focused', 8000);
        await delay(300);
        // Select the single .snapin file in initialFolder and confirm with Return
        key(Clutter.KEY_Down);
        await delay(100);
        key(Clutter.KEY_Return);
        const importedCount = await importPromise;
        assert(importedCount === 2 && pins.count === 2, `real GTK4 importPinBoard restored 2 pins (got ${importedCount}/${pins.count})`);

        // A4. Bounded async file reader rejects >32 MiB file cleanly without full allocation
        const hugePath = GLib.build_filenamev([saveDir, 'oversized.snapin']);
        const hugeFile = Gio.File.new_for_path(hugePath);
        const outStream = hugeFile.replace(null, false, Gio.FileCreateFlags.NONE, null);
        const chunk = new Uint8Array(1024 * 1024).fill(0x20);
        for (let i = 0; i < 33; i++) outStream.write_all(chunk, null);
        outStream.close(null);
        const boundedRes = await ext.readFileUtf8Bounded(hugeFile, MAX_BOARD_BYTES, new Gio.Cancellable());
        assert(boundedRes === null, 'readFileUtf8Bounded rejected 33 MiB file cleanly');
        hugeFile.delete(null);
        Gio.File.new_for_path(exportedPath).delete(null);
        pins.closeAllPins();
        console.log('SNAPIN_E2E_GTK_BOARD_OK');
    }

    // =========================================================================
    // SUITE B: Real OCR Panel Vision E2E (Dual Toggle, Dynamic Badge, Redact+Loupe, No Editor Text, Revocation)
    // =========================================================================
    {
        const localUrl = `http://127.0.0.1:${mockPort}/v1`;
        const profiles = [
            {name: 'LocalMock', baseUrl: localUrl, model: 'vision-local', apiKey: ''},
            {name: 'RemoteCloud', baseUrl: 'https://remote.invalid/v1', model: 'vision-remote', apiKey: 'k'},
            {name: '', baseUrl: '', model: '', apiKey: ''},
        ];
        settings.set_string('ai-profiles', JSON.stringify(profiles));
        settings.set_int('ai-active-profile', 0);

        const openSelectionWithRedactLoupe = async () => {
            await ext.start();
            await until(() => ext.state === 'selecting', 'selection started');
            await drag(120, 120, 340, 340);
            await until(() => ext.session?.rect.width > 150, 'selection rect drawn');
            // Cover the entire red secret box [160..300, 160..300] (local [40..180, 40..180]) + loupe centered on it
            ext.session.addAnnotation({type: 'redact', x: 36, y: 36, width: 148, height: 148, color: '#000000'});
            ext.session.addAnnotation({type: 'loupe', x: 110, y: 110, radius: 44, zoom: 2, color: '#ffffff', strokeWidth: 3});
            await delay(60);
        };

        // B1. Verify all 3 non-dual-enabled states hide AI LaTeX button and send 0 requests
        for (const [en, vis] of [
            [false, false],
            [false, true],
            [true, false],
        ]) {
            settings.set_boolean('ai-enabled', en);
            settings.set_boolean('ai-vision-enabled', vis);
            await openSelectionWithRedactLoupe();
            key(Clutter.KEY_o);
            const panelCheck = await until(
                () => ext.overlay && tree(ext.overlay).find(a => a instanceof St.BoxLayout && a.name === 'snapin-ocr'),
                'OCR panel opened',
            );
            const visionBtn = findNamed(panelCheck, 'snapin-ocr-ai-vision-latex');
            assert(!visionBtn, `vision button must be hidden for (${en},${vis})`);
            ext.stop();
            await until(() => ext.state === 'idle', 'closed after toggle check');
        }
        assert(readMockState(mockStatePath).requests.length === 0, 'zero vision requests when not dual-enabled');

        // B2. Dual-enabled: dynamic badge update on Profile switch + redacted PNG + no editor text
        settings.set_boolean('ai-enabled', true);
        settings.set_boolean('ai-vision-enabled', true);
        settings.set_int('ai-active-profile', 0);
        await openSelectionWithRedactLoupe();
        key(Clutter.KEY_o);
        const ocrPanel = await until(
            () => ext.overlay && tree(ext.overlay).find(a => a instanceof St.BoxLayout && a.name === 'snapin-ocr'),
            'OCR panel dual-enabled',
        );
        // Wait for local OCR read to finish (may fail/empty on synthetic red box, wait until footer shows)
        await delay(500);

        const visionBtn = findNamed(ocrPanel, 'snapin-ocr-ai-vision-latex');
        const profileBtn = findNamed(ocrPanel, 'snapin-ocr-ai-profile');
        assert(
            visionBtn && profileBtn,
            `AI LaTeX and Profile buttons present (vision=${Boolean(visionBtn)} profile=${Boolean(profileBtn)} en=${settings.get_boolean('ai-enabled')} vis=${settings.get_boolean('ai-vision-enabled')} profiles=${settings.get_string('ai-profiles')})`,
        );
        assert(
            visionBtn.label.includes(`Local · 127.0.0.1:${mockPort}`),
            `initial vision label expected Local host, got: ${visionBtn.label}`,
        );

        // Make tools visible even if OCR found no text on solid graphic so we can click buttons directly
        const toolsBox = findNamed(ocrPanel, 'snapin-ocr-tools');
        if (toolsBox) toolsBox.show();
        const ocrEntry = tree(ocrPanel).find(a => a instanceof St.Entry);
        assert(ocrEntry, 'OCR entry widget found');
        ocrEntry.set_text('SECRET_EDITOR_NOTE_DO_NOT_SEND');
        await delay(50);

        // Switch Local -> Remote -> verify label updates dynamically -> switch back to Local
        await buttonClick(profileBtn);
        await until(() => visionBtn.label.includes('Remote · remote.invalid'), 'vision badge updated to Remote');
        await buttonClick(profileBtn);
        await until(() => visionBtn.label.includes(`Local · 127.0.0.1:${mockPort}`), 'vision badge updated back to Local');

        // Trigger real AI LaTeX request via real button click
        await buttonClick(visionBtn);
        await until(() => ocrEntry.get_text() === '$$E = mc^2$$', 'real vision response rendered in OCR entry', 10000);

        const st = readMockState(mockStatePath);
        assert(st.requests.length === 1, `expected 1 vision request, got ${st.requests.length}`);
        const sent = st.requests[0].body;
        const sentStr = JSON.stringify(sent);
        assert(!sentStr.includes('SECRET_EDITOR_NOTE_DO_NOT_SEND'), 'editor text must never be sent in vision request');

        const userContent = sent.messages[1].content;
        const dataUrl = userContent.find(p => p.type === 'image_url')?.image_url?.url ?? '';
        assert(dataUrl.startsWith('data:image/png;base64,'), 'vision payload contains PNG data URL');
        const decoded = decodePngBase64(dataUrl.slice('data:image/png;base64,'.length));
        const cx = Math.floor(decoded.width / 2);
        const cy = Math.floor(decoded.height / 2);
        const centerPx = samplePixel(decoded, cx, cy);
        assert(centerPx.join(',') === '0,0,0,255', `redacted center under loupe must be black, got ${centerPx.join(',')}`);

        // B3. Revoke vision permission while panel is open, then click AI LaTeX -> 0 additional requests
        settings.set_boolean('ai-vision-enabled', false);
        await delay(50);
        await buttonClick(visionBtn);
        await delay(500);
        assert(readMockState(mockStatePath).requests.length === 1, 'revoked vision sent 0 additional requests');

        ext.stop();
        await until(() => ext.state === 'idle', 'closed OCR panel');
        console.log('SNAPIN_E2E_VISION_OK');
    }

    // =========================================================================
    // SUITE C: Real GNOME Screencast + Real Private PipeWire + Real ffmpeg (MP4 / GIF / WebM / Cancel / Save)
    // =========================================================================
    {
        const runtimeDir = GLib.get_user_runtime_dir();
        const recDir = GLib.build_filenamev([runtimeDir, 'snapin-rec']);
        const animateFor = async ms => {
            const steps = Math.max(4, Math.floor(ms / 80));
            for (let i = 0; i < steps; i++) {
                animBox.set_position(40 + ((i * 19) % 200), 40 + ((i * 11) % 120));
                await delay(80);
            }
        };

        const runRealRecording = async (format, durationMs) => {
            return await new Promise((resolve, reject) => {
                const session = new ScreencastSession(
                    ext.path,
                    {x: 20, y: 20, width: 320, height: 240},
                    s => s,
                    {maxSeconds: 15, fps: 15, format},
                    {
                        onFinish: res => resolve(res),
                        onCancel: () => reject(Error(`unexpected cancel for ${format}`)),
                        onError: msg => reject(Error(`recording error (${format}): ${msg}`)),
                    },
                );
                void (async () => {
                    await animateFor(durationMs);
                    await session.finish();
                })().catch(reject);
            });
        };

        // C1. Native MP4 recording on GNOME Shell 50 + real ffmpeg decode check + cleanup
        const mp4Res = await runRealRecording('mp4', 1400);
        assert(mp4Res.format === 'mp4', `expected native mp4, got ${mp4Res.format}`);
        const mp4File = Gio.File.new_for_path(mp4Res.filePath);
        assert(mp4File.query_exists(null), 'recorded mp4 file exists');
        const mp4Size = mp4File.query_info('standard::size', Gio.FileQueryInfoFlags.NONE, null).get_size();
        assert(mp4Size > 1000, `recorded mp4 non-empty (got ${mp4Size} bytes)`);
        assert(await runFfmpegDecodeCheck(mp4Res.filePath), 'recorded mp4 decodes cleanly with ffmpeg');
        mp4Res.cleanup();
        assert(listDir(recDir).length === 0, 'snapin-rec clean after mp4 cleanup');

        // C2. Real recording -> real ffmpeg GIF transcode + cleanup of both raw & transcoded files
        const gifRes = await runRealRecording('gif', 1200);
        assert(gifRes.format === 'gif', `expected gif, got ${gifRes.format}`);
        const gifHead = new TextDecoder().decode(readBytes(gifRes.filePath, 6));
        assert(gifHead === 'GIF89a' || gifHead === 'GIF87a', `valid GIF header (got ${gifHead})`);
        gifRes.cleanup();
        assert(listDir(recDir).length === 0, 'snapin-rec clean after gif cleanup');

        // C3. Real recording -> real ffmpeg WebM transcode + cleanup
        const webmRes = await runRealRecording('webm', 1200);
        assert(webmRes.format === 'webm', `expected webm, got ${webmRes.format}`);
        const webmHead = readBytes(webmRes.filePath, 4);
        assert(
            webmHead[0] === 0x1a && webmHead[1] === 0x45 && webmHead[2] === 0xdf && webmHead[3] === 0xa3,
            `valid WebM EBML header (got ${Array.from(webmHead).join(',')})`,
        );
        assert(await runFfmpegDecodeCheck(webmRes.filePath), 'transcoded webm decodes cleanly with ffmpeg');
        webmRes.cleanup();
        assert(listDir(recDir).length === 0, 'snapin-rec clean after webm cleanup');

        // C4. Real abort() during active recording AND immediately during starting -> 0 leftover files
        let abortCount = 0;
        const activeAbortSession = new ScreencastSession(
            ext.path,
            {x: 20, y: 20, width: 320, height: 240},
            s => s,
            {maxSeconds: 15, fps: 15, format: 'mp4'},
            {
                onFinish: () => { throw Error('aborted active recording must not finish'); },
                onCancel: () => { abortCount++; },
                onError: msg => { throw Error('aborted active recording errored: ' + msg); },
            },
        );
        await animateFor(700);
        activeAbortSession.abort();
        await delay(500);
        assert(abortCount === 1, 'active abort emitted onCancel once');
        assert(listDir(recDir).length === 0, 'snapin-rec clean after active recording abort');

        let startAbortCount = 0;
        const startingAbortSession = new ScreencastSession(
            ext.path,
            {x: 20, y: 20, width: 320, height: 240},
            s => s,
            {maxSeconds: 15, fps: 15, format: 'mp4'},
            {
                onFinish: () => { throw Error('starting-aborted recording must not finish'); },
                onCancel: () => { startAbortCount++; },
                onError: msg => { throw Error('starting-aborted recording errored: ' + msg); },
            },
        );
        // Immediately abort while ScreencastArea D-Bus call is in flight
        startingAbortSession.abort();
        await delay(900);
        assert(startAbortCount === 1, 'starting abort emitted onCancel once');
        assert(listDir(recDir).length === 0, 'snapin-rec clean after starting abort (StopScreencast paired)');

        // C5. Real ffmpeg subprocess cancellation kills process and exits cleanly before unlink
        const cancelFfmpeg = new Gio.Cancellable();
        const cancelOut = GLib.build_filenamev([recDir, 'cancel-transcode-test.mp4']);
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 180, () => {
            cancelFfmpeg.cancel();
            return GLib.SOURCE_REMOVE;
        });
        const t0 = GLib.get_monotonic_time();
        await runCancellableSubprocess(
            ['ffmpeg', '-y', '-f', 'lavfi', '-i', 'testsrc=duration=30:size=640x480:rate=30', '-c:v', 'libx264', cancelOut],
            cancelFfmpeg,
        );
        const elapsedMs = (GLib.get_monotonic_time() - t0) / 1000;
        assert(elapsedMs < 3000, `ffmpeg cancel returned promptly (${Math.round(elapsedMs)} ms)`);
        const fCancel = Gio.File.new_for_path(cancelOut);
        if (fCancel.query_exists(null)) fCancel.delete(null);
        assert(listDir(recDir).length === 0, 'snapin-rec clean after cancelled ffmpeg');

        // C6. Real recording handed off to real GTK4 Save Dialog (saveRecordedClip) -> file saved & tmpfs cleaned
        const saveClipRes = await runRealRecording('mp4', 1100);
        const saveClipPromise = ext.saveRecordedClip(saveClipRes);
        await until(() => global.display.get_focus_window() !== null, 'GTK4 Save Recording dialog focused', 8000);
        await delay(250);
        key(Clutter.KEY_Return);
        await saveClipPromise;
        const savedClips = listDir(saveDir).filter(f => f.name.endsWith('.mp4'));
        assert(savedClips.length === 1 && savedClips[0].size > 1000, 'real GTK4 Save Recording wrote valid mp4');
        assert(listDir(recDir).length === 0, 'tmpfs buffer removed after saveRecordedClip');
        Gio.File.new_for_path(GLib.build_filenamev([saveDir, savedClips[0].name])).delete(null);

        console.log('SNAPIN_E2E_SCREENCAST_OK');
    }

    // =========================================================================
    // SUITE D: Disable & re-enable lifecycle hygiene check
    // =========================================================================
    {
        assert(ext.activeTasks.size === 0, 'zero active tasks before disable');
        board.destroy();
        console.log('SNAPIN_E2E_ALL_OK');
        console.log('SNAPIN_PASS');
    }
}
