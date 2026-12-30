// Headless GNOME Shell 50.1 v1.0 performance, idle, and memory benchmark harness.
import GLib from 'gi://GLib';
import GdkPixbuf from 'gi://GdkPixbuf';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import System from 'system';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const delay = ms => new Promise(resolve => GLib.timeout_add(0, ms, () => { resolve(); return false; }));
const nowUs = () => GLib.get_monotonic_time();

async function until(condition, message, limit = 400) {
    for (let i = 0; i < limit; i++) {
        if (condition()) return;
        await delay(5);
    }
    throw Error(message);
}

// Virtual monitors do not reliably emit presented. Report paint timing only.
function waitPaint(actor) {
    return new Promise((resolve, reject) => {
        const painted = global.stage.connect('after-paint', () => {
            if (!actor.mapped) return;
            global.stage.disconnect(painted);
            GLib.Source.remove(timer);
            resolve();
        });
        const timer = GLib.timeout_add(0, 1500, () => {
            global.stage.disconnect(painted);
            reject(Error('No paint for mapped actor'));
            return false;
        });
        actor.queue_redraw();
    });
}

function readVmRssKiB() {
    const [, raw] = GLib.file_get_contents('/proc/self/status');
    const text = new TextDecoder().decode(raw);
    const m = /^VmRSS:\s+(\d+)\s+kB/m.exec(text);
    return m ? Number(m[1]) : 0;
}

function stats(samples) {
    const sorted = samples.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    const p95Idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
    return {
        count: samples.length,
        minMs: Number(sorted[0].toFixed(2)),
        medianMs: Number(median.toFixed(2)),
        p95Ms: Number(sorted[p95Idx].toFixed(2)),
        maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
    };
}

function make1080pPng() {
    const pb = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, true, 8, 1920, 1080);
    pb.fill(0x285580ff);
    const [, buf] = pb.save_to_bufferv('png', [], []);
    return GLib.Bytes.new(buf);
}

export async function probe(ext) {
    ext.getSettings().set_string('shortcut-pin', 'F3');
    await delay(1800);
    Main.overview.hide();
    await delay(400);

    const seat = global.stage.context.get_backend().get_default_seat();
    const keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const mouse = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    const key = k => {
        keyboard.notify_keyval(nowUs(), k, Clutter.KeyState.PRESSED);
        keyboard.notify_keyval(nowUs(), k, Clutter.KeyState.RELEASED);
    };
    const move = (x, y) => mouse.notify_absolute_motion(nowUs(), x, y);
    async function drag(x, y, u, v) {
        move(x, y);
        await delay(10);
        mouse.notify_button(nowUs(), 1, Clutter.ButtonState.PRESSED);
        await delay(10);
        move(u, v);
        await delay(10);
        mouse.notify_button(nowUs(), 1, Clutter.ButtonState.RELEASED);
        await delay(10);
    }

    const clipboard = St.Clipboard.get_default();
    const type = St.ClipboardType.CLIPBOARD;
    const readPngOnce = () => new Promise(resolve =>
        clipboard.get_content(type, 'image/png', (_, data) => resolve(data ? data.get_size() : 0)),
    );

    const board = new St.Widget({width: 4480, height: 1440, style: 'background-color: #09243a;'});
    Main.uiGroup.add_child(board);
    await delay(150);

    // 1. Capture readiness (F1 callback -> selecting + paint after mapping): cold + 3 warmups + 30 samples.
    async function measureCaptureReady() {
        const t0 = nowUs();
        key(Clutter.KEY_F1);
        await until(() => ext.state === 'selecting', 'bench F1');
        await waitPaint(ext.overlay);
        const elapsedMs = (nowUs() - t0) / 1000;
        key(Clutter.KEY_Escape);
        await until(() => ext.state === 'idle', 'bench Esc');
        return elapsedMs;
    }

    const coldCaptureMs = Number((await measureCaptureReady()).toFixed(2));
    for (let i = 0; i < 3; i++) await measureCaptureReady();
    const captureSamples = [];
    for (let i = 0; i < 30; i++) captureSamples.push(await measureCaptureReady());

    // 2. Copy 1200x900 PNG (800x600 logical on right monitor @ 1.5x): cold + 3 warmups + 30 samples.
    async function measureCopy1200x900() {
        key(Clutter.KEY_F1);
        await until(() => ext.state === 'selecting', 'bench copy F1');
        await drag(2000, 200, 2800, 800);
        const t0 = nowUs();
        key(Clutter.KEY_Return);
        await until(() => ext.state === 'idle', 'bench copy idle');
        const size = await readPngOnce();
        const elapsedMs = (nowUs() - t0) / 1000;
        if (size <= 0) throw Error('empty copied png');
        return elapsedMs;
    }

    const coldCopyMs = Number((await measureCopy1200x900()).toFixed(2));
    for (let i = 0; i < 3; i++) await measureCopy1200x900();
    const copySamples = [];
    for (let i = 0; i < 30; i++) copySamples.push(await measureCopy1200x900());

    // 3. F3 1080p pin creation (existing 1080p PNG -> paint after mapping): cold + 3 warmups + 30 samples.
    const png1080 = make1080pPng();
    clipboard.set_content(type, 'image/png', png1080);
    move(2600, 400);
    await delay(40);

    async function measurePin1080p() {
        const t0 = nowUs();
        key(Clutter.KEY_F3);
        await until(() => ext.pins.count === 1, 'bench F3 pin');
        await waitPaint(ext.pins.pins[0].actor);
        const elapsedMs = (nowUs() - t0) / 1000;
        ext.pins.closeAllPins();
        await until(() => ext.pins.count === 0, 'bench close pin');
        return elapsedMs;
    }

    const coldPinMs = Number((await measurePin1080p()).toFixed(2));
    for (let i = 0; i < 3; i++) await measurePin1080p();
    const pinSamples = [];
    for (let i = 0; i < 30; i++) pinSamples.push(await measurePin1080p());

    // 4. Memory stability: 100 capture-cancel cycles + 50 pin-close cycles sampled in batches.
    const memStartKiB = readVmRssKiB();
    const captureRssBatches = [];
    for (let i = 1; i <= 100; i++) {
        key(Clutter.KEY_F1);
        await until(() => ext.state === 'selecting', 'mem cap ' + i);
        key(Clutter.KEY_Escape);
        await until(() => ext.state === 'idle', 'mem cap exit ' + i);
        if (i % 25 === 0) captureRssBatches.push({cycle: i, rssKiB: readVmRssKiB()});
    }

    const pinRssBatches = [];
    for (let i = 1; i <= 50; i++) {
        key(Clutter.KEY_F3);
        await until(() => ext.pins.count === 1, 'mem pin ' + i);
        ext.pins.closeAllPins();
        await until(() => ext.pins.count === 0, 'mem pin close ' + i);
        if (i % 10 === 0) pinRssBatches.push({cycle: i, rssKiB: readVmRssKiB()});
    }
    await delay(100);
    const memBeforeGcKiB = readVmRssKiB();
    System.gc();
    await delay(150);
    const memEndKiB = readVmRssKiB();

    // 5. Idle cleanup check.
    const idleClean =
        ext.state === 'idle' &&
        !ext.overlay &&
        !ext.cancel &&
        ext.pins.count === 0 &&
        Main.layoutManager._trackedActors.filter(a => a.actor?.has_style_class_name?.('snapin-pin')).length === 0;
    if (!idleClean) throw Error('Idle state not clean');

    const report = {
        frameBoundary: 'after-paint (virtual displays)',
        captureReadiness: {coldMs: coldCaptureMs, ...stats(captureSamples)},
        copy1200x900: {coldMs: coldCopyMs, ...stats(copySamples)},
        pin1080p: {coldMs: coldPinMs, ...stats(pinSamples)},
        memory: {
            startKiB: memStartKiB,
            captureBatches: captureRssBatches,
            pinBatches: pinRssBatches,
            beforeGcKiB: memBeforeGcKiB,
            endKiB: memEndKiB,
            deltaKiB: memEndKiB - memStartKiB,
        },
        idleClean,
    };
    console.log('SNAPIN_BENCH_JSON ' + JSON.stringify(report));
    board.destroy();
    console.log('SNAPIN_PASS');
}
