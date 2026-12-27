// GJS. Input frames and the initial stitch are prepared before timing.
import GLib from 'gi://GLib';
import { ScrollStitcher, HorizontalScrollStitcher } from './build/scroll/model.js';
import { bytesToBase64 } from './build/pin/board.js';
import { composeWipeRgba } from './build/pin/diff.js';
import { stitchImagesRgba } from './build/clipboard/stitch.js';
import { AnnotationHistory } from './build/annotation/model.js';

const [task, wide, axis, delta] = ARGV;
const width = Number(wide || 1920);
const height = width === 3840 ? 2160 : width === 960 ? 540 : 1080;
const shift = Number(delta);
function make(off) {
    const data = new Uint8Array(width * height * 4);
    let z = 0x417;
    for (let i = 0; i < off; i++) z = (Math.imul(z, 1664525) + 1013904223) >>> 0;
    const series = new Uint8Array(axis === 'x' ? width : height);
    for (let i = 0; i < series.length; i++) {
        z = (Math.imul(z, 1664525) + 1013904223) >>> 0;
        series[i] = task === 'gray' ? 180 + (z >>> 28) : z >>> 24;
    }
    for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
            const i = 4 * (y * width + x);
            if (task !== 'text') {
                data[i] = data[i + 1] = data[i + 2] = series[axis === 'x' ? x : y];
                data[i + 3] = 255;
                continue;
            }
            const py = y + off;
            const k = Math.floor(py / 22);
            const gx = Math.floor(x / 8);
            const gap = py % 22 < 5 || x < 48 || x >= width - 96 || gx % 11 > 8;
            const glyph = (Math.imul(k * 571 + gx * 109 + (py % 22) * 101, 2654435761) >>> ((x % 8) + 8)) & 7;
            const lum = !gap && glyph <= 2 ? 34 : 244;
            data[i] = data[i + 1] = data[i + 2] = lum;
            data[i + 3] = 255;
        }
    return { width, height, data };
}
function makeFrame(seed) {
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < data.length; i += 4) {
        data[i] = (i >>> 2) + seed;
        data[i + 1] = i >>> 11;
        data[i + 2] = (i >>> 7) ^ seed;
        data[i + 3] = 255;
    }
    return { width, height, data, rowstride: width * 4 };
}
function prepare() {
    if (task === 'js64' || task === 'glib64') {
        const data = new Uint8Array(4 * 1024 * 1024).fill(151);
        return task === 'js64' ? () => bytesToBase64(data).length : () => GLib.base64_encode(data).length;
    }
    if (task === 'history') {
        const points = Array.from({ length: 200 }, (_, i) => ({ x: i * 2, y: 2 * (i % 47) }));
        return () => {
            const history = new AnnotationHistory();
            for (let id = 1; id <= 80; id++)
                history.commit([
                    ...history.items,
                    { type: 'pen', id, points, strokeWidth: 3, color: '#11161f' },
                ]);
            return history.items.length;
        };
    }
    const a = makeFrame(10);
    if (task === 'vscroll' || task === 'hscroll') {
        const model = task === 'vscroll' ? new ScrollStitcher() : new HorizontalScrollStitcher();
        model.addFrame(a);
        return () => {
            const result = model.addFrame(a);
            if (result.status !== 'unchanged') throw Error(result.status);
            return result.frameCount;
        };
    }
    const b = makeFrame(31);
    if (task === 'stitch') return () => stitchImagesRgba([a, b], 'vertical').data.length;
    if (task === 'diff' || task === 'wipe')
        return () => composeWipeRgba(a, b, 0.5, task === 'diff').data.length;
    throw Error('Unknown probe');
}
function report(times, result) {
    times.sort((a, b) => a - b);
    print(
        JSON.stringify({
            task,
            width: wide ? width : undefined,
            axis,
            delta,
            result,
            medianMs: (times[9] + times[10]) / 2,
            p95Ms: times[18],
            times,
        }),
    );
}
const times = [];
if (['stripe', 'text', 'gray'].includes(task)) {
    const a = make(0),
        b = make(shift);
    const model = axis === 'x' ? new HorizontalScrollStitcher() : new ScrollStitcher();
    model.addFrame(a);
    let result;
    for (let i = -3; i < 20; i++) {
        const t = GLib.get_monotonic_time();
        result = model.addFrame(b);
        if (i >= 0) times.push((GLib.get_monotonic_time() - t) / 1000);
        if (result.status === 'appended') model.undoLast();
    }
    report(times, result);
} else {
    const run = prepare();
    let check = 0;
    for (let i = -3; i < 20; i++) {
        const t = GLib.get_monotonic_time();
        check += run();
        if (i >= 0) times.push((GLib.get_monotonic_time() - t) / 1000);
    }
    report(times, check);
}
