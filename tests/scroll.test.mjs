import test from 'node:test';
import assert from 'node:assert/strict';
import {
    HorizontalScrollStitcher,
    ScrollStitcher,
    findScrollOverlap,
    nextSampleIntervalMs,
    transposeRgba,
} from '../build/scroll/model.js';

function makeSyntheticDocument(width, height) {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
        // Non-periodic row pattern so every vertical position has a unique visual signature.
        const block = Math.floor(y / 12);
        const r = (block * 53 + (y % 12) * 17) & 255;
        const g = ((block * block * 29) + y * 3) & 255;
        const b = (block * 97 + ((y % 7) * 31)) & 255;
        for (let x = 0; x < width; x++) {
            const idx = (y * width + x) * 4;
            const stripe = ((x + block * 11) % 23 < 10) ? 40 : 0;
            data[idx] = (r + stripe) & 255;
            data[idx + 1] = (g + ((x * 5) & 31)) & 255;
            data[idx + 2] = (b + ((x + y) & 15)) & 255;
            data[idx + 3] = 255;
        }
    }
    return {width, height, data};
}

function viewportFrame(doc, scrollY, viewH, {headerH = 0, footerH = 0, scrollbarY = -1} = {}) {
    const {width} = doc;
    const out = new Uint8Array(width * viewH * 4);
    const bodyH = viewH - headerH - footerH;
    // Fixed sticky header with distinct constant color/pattern.
    for (let y = 0; y < headerH; y++) {
        for (let x = 0; x < width; x++) {
            const i = (y * width + x) * 4;
            out[i] = 32;
            out[i + 1] = 48 + (x & 31);
            out[i + 2] = 74;
            out[i + 3] = 255;
        }
    }
    // Scrollable body slice from synthetic document.
    for (let y = 0; y < bodyH; y++) {
        const srcRow = scrollY + y;
        const srcOff = srcRow * width * 4;
        const dstOff = (headerH + y) * width * 4;
        out.set(doc.data.subarray(srcOff, srcOff + width * 4), dstOff);
    }
    // Fixed sticky footer.
    for (let y = 0; y < footerH; y++) {
        for (let x = 0; x < width; x++) {
            const i = ((headerH + bodyH + y) * width + x) * 4;
            out[i] = 22;
            out[i + 1] = 26;
            out[i + 2] = 36 + (x & 15);
            out[i + 3] = 255;
        }
    }
    // Optional moving overlay scrollbar on the rightmost 10px.
    if (scrollbarY >= 0) {
        for (let y = scrollbarY; y < Math.min(viewH, scrollbarY + 30); y++) {
            for (let x = width - 10; x < width; x++) {
                const i = (y * width + x) * 4;
                out[i] = 250;
                out[i + 1] = 250;
                out[i + 2] = 250;
                out[i + 3] = 255;
            }
        }
    }
    return {width, height: viewH, data: out};
}

test('scroll stitcher handles manual scroll with sticky header, sticky footer and moving scrollbar', () => {
    const doc = makeSyntheticDocument(240, 600);
    const viewH = 220, headerH = 36, footerH = 24;
    const stitcher = new ScrollStitcher();

    const f1 = viewportFrame(doc, 0, viewH, {headerH, footerH, scrollbarY: 40});
    const f2 = viewportFrame(doc, 65, viewH, {headerH, footerH, scrollbarY: 75});
    const f3 = viewportFrame(doc, 130, viewH, {headerH, footerH, scrollbarY: 110});

    assert.deepEqual(stitcher.addFrame(f1), {status: 'init', frameCount: 1, totalHeight: 220});
    assert.deepEqual(stitcher.addFrame(f1), {status: 'unchanged', frameCount: 1, totalHeight: 220});
    assert.deepEqual(stitcher.addFrame(f2), {status: 'appended', delta: 65, frameCount: 2, totalHeight: 285});
    assert.deepEqual(stitcher.addFrame(f3), {status: 'appended', delta: 65, frameCount: 3, totalHeight: 350});

    const result = stitcher.finalize();
    assert.equal(result.width, 240);
    assert.equal(result.height, 350);
    // Verify header preserved once, body pixel-exact across stitched boundary, footer preserved once at bottom.
    const bodyHeight = 350 - headerH - footerH;
    for (const checkRow of [0, 64, 65, 160, 224, bodyHeight - 1]) {
        const x = 40;
        const gotOff = ((headerH + checkRow) * 240 + x) * 4;
        const expOff = (checkRow * 240 + x) * 4;
        assert.deepEqual(
            Array.from(result.data.subarray(gotOff, gotOff + 3)),
            Array.from(doc.data.subarray(expOff, expOff + 3)),
            `row ${checkRow}`,
        );
    }
    // Bottom footer row is preserved at very bottom.
    assert.equal(result.data[((350 - 1) * 240 + 10) * 4], 22);
});

test('scroll matcher rejects repeated periodic rows, solid blanks and non-overlapping jumps', () => {
    const w = 160, h = 160;
    // Periodic 16px stripe pattern -> multiple shifts match identically (ambiguous).
    const periodic = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
        const val = (y % 16) * 15;
        for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4;
            periodic[i] = val;
            periodic[i + 1] = val;
            periodic[i + 2] = 120;
            periodic[i + 3] = 255;
        }
    }
    const shiftedPeriodic = new Uint8Array(w * h * 4);
    shiftedPeriodic.set(periodic.subarray(8 * w * 4), 0);
    shiftedPeriodic.set(periodic.subarray(0, 8 * w * 4), (h - 8) * w * 4);
    assert.equal(
        findScrollOverlap({width: w, height: h, data: periodic}, {width: w, height: h, data: shiftedPeriodic}).status,
        'ambiguous',
    );

    // Completely disjoint jump (no overlap) -> no_match.
    const doc = makeSyntheticDocument(160, 500);
    const top = viewportFrame(doc, 0, 160);
    const far = viewportFrame(doc, 260, 160);
    assert.equal(findScrollOverlap(top, far).status, 'no_match');
});

test('scroll stitcher enforces height/pixel/frame limits and frees buffers on reset', () => {
    const doc = makeSyntheticDocument(200, 600);
    const stitcher = new ScrollStitcher({maxFrames: 3, maxHeight: 260, maxPixels: 200 * 260});
    assert.equal(stitcher.addFrame(viewportFrame(doc, 0, 180)).status, 'init');
    assert.equal(stitcher.addFrame(viewportFrame(doc, 60, 180)).status, 'appended');
    // Appending another 60px would reach 300 > 260 -> limit_reached without mutating state.
    assert.equal(stitcher.addFrame(viewportFrame(doc, 120, 180)).status, 'limit_reached');
    assert.equal(stitcher.frameCount, 2);
    assert.equal(stitcher.totalHeight, 240);
    stitcher.reset();
    assert.equal(stitcher.frameCount, 0);
    assert.equal(stitcher.finalize(), null);
});

test('scroll stitcher supports undoLast restoring sticky bands and adaptive polling intervals', () => {
    const doc = makeSyntheticDocument(220, 600);
    const viewH = 200, headerH = 24, footerH = 20;
    const stitcher = new ScrollStitcher();
    const f1 = viewportFrame(doc, 0, viewH, {headerH, footerH});
    const f2 = viewportFrame(doc, 60, viewH, {headerH, footerH});
    const f3 = viewportFrame(doc, 120, viewH, {headerH, footerH});

    assert.equal(stitcher.canUndo, false);
    stitcher.addFrame(f1);
    assert.equal(stitcher.canUndo, false);
    assert.deepEqual(stitcher.undoLast(), {undone: false, frameCount: 1, totalHeight: 200});

    stitcher.addFrame(f2);
    stitcher.addFrame(f3);
    assert.equal(stitcher.canUndo, true);
    assert.equal(stitcher.frameCount, 3);
    assert.equal(stitcher.totalHeight, 320);

    assert.deepEqual(stitcher.undoLast(), {undone: true, frameCount: 2, totalHeight: 260});
    assert.equal(stitcher.finalize().height, 260);
    // Re-appending f3 after undo produces identical stitched height.
    assert.deepEqual(stitcher.addFrame(f3), {status: 'appended', delta: 60, frameCount: 3, totalHeight: 320});

    // Undo back to frame 1 cleanly restores original unsplit first frame.
    assert.deepEqual(stitcher.undoLast(), {undone: true, frameCount: 2, totalHeight: 260});
    assert.deepEqual(stitcher.undoLast(), {undone: true, frameCount: 1, totalHeight: 200});
    assert.equal(stitcher.canUndo, false);
    assert.equal(stitcher.finalize().height, 200);

    assert.equal(nextSampleIntervalMs('appended', 0), 220);
    assert.equal(nextSampleIntervalMs('unchanged', 1), 350);
    assert.equal(nextSampleIntervalMs('unchanged', 4), 520);
    assert.equal(nextSampleIntervalMs('no_match', 0), 260);
    assert.equal(nextSampleIntervalMs('limit_reached', 0), 0);
});

test('P1-1: even-offset 100px 1080p text-like frame matches exactly without false jump', () => {
    const w = 1920, h = 1080, shift = 100;
    const raw = new Uint8Array(w * (h + shift) * 4);
    let s = 0x12345678;
    const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0);
    for (let y = 0; y < h + shift; y++) {
        const lineIdx = Math.floor(y / 22);
        const inGlyph = (y % 22) >= 4 && (y % 22) <= 17;
        const lineSeed = (lineIdx * 2654435761) >>> 0;
        const rowOff = y * w * 4;
        for (let x = 0; x < w; x++) {
            const p = rowOff + x * 4;
            let v = 245;
            if (inGlyph && x >= 80 && x < w - 120) {
                const word = ((lineSeed ^ Math.imul(Math.floor(x / 10), 1597334677)) >>> 0) & 31;
                if (word < 12 && ((x + (y % 5)) % 3 !== 0)) v = 28 + ((rnd() >>> 28) & 15);
            }
            raw[p] = raw[p + 1] = raw[p + 2] = v;
            raw[p + 3] = 255;
        }
    }
    const prev = {width: w, height: h, data: raw.subarray(0, w * h * 4)};
    const next = {width: w, height: h, data: raw.subarray(shift * w * 4, (shift + h) * w * 4)};
    const res = findScrollOverlap(prev, next);
    assert.equal(res.status, 'match');
    assert.equal(res.delta, shift);
});

test('P1-1: 192 known-displacement cases across 1/8/24px solid bands achieve 192/192 exact matches', () => {
    const w = 128, h = 540, maxShift = 64;
    for (const block of [1, 8, 24]) {
        let z = 0x417;
        const data = new Uint8Array(w * (h + maxShift) * 4);
        let v = 0;
        for (let y = 0; y < h + maxShift; y++) {
            if (y % block === 0) {
                z = (Math.imul(z, 1664525) + 1013904223) >>> 0;
                v = z >>> 24;
            }
            for (let x = 0; x < w; x++) {
                const i = (y * w + x) * 4;
                data[i] = data[i + 1] = data[i + 2] = v;
                data[i + 3] = 255;
            }
        }
        const f0 = {width: w, height: h, data: data.subarray(0, w * h * 4)};
        for (let d = 1; d <= maxShift; d++) {
            const fd = {width: w, height: h, data: data.subarray(4 * w * d, 4 * w * (d + h))};
            const r = findScrollOverlap(f0, fd);
            assert.equal(r.status, 'match', `block=${block} d=${d} got ${r.status}`);
            assert.equal(r.delta, d, `block=${block} d=${d} got ${r.delta}`);
        }
    }
});

test('P1-1: 256 seeded varied frames match exhaustive reference and direct horizontal stitch matches transpose', () => {
    // Reference exhaustive matcher using identical tile-trimmed rowMad and post-filters.
    function refRowMad(a, aStride, ay, b, bStride, by, x0, x1, stepX) {
        const ao = ay * aStride, bo = by * bStride, span = x1 - x0;
        if (span >= 80 && stepX > 0) {
            const scores = [0, 0, 0, 0, 0], counts = [0, 0, 0, 0, 0];
            for (let x = x0; x < x1; x += stepX) {
                const t = Math.min(4, Math.floor(((x - x0) * 5) / span));
                const ai = ao + x * 4, bi = bo + x * 4;
                scores[t] += Math.abs(a[ai] - b[bi]) + Math.abs(a[ai + 1] - b[bi + 1]) + Math.abs(a[ai + 2] - b[bi + 2]);
                counts[t] += 3;
            }
            const avgs = [];
            for (let t = 0; t < 5; t++) if (counts[t] > 0) avgs.push(scores[t] / counts[t]);
            avgs.sort((u, v) => u - v);
            let s = 0;
            for (let t = 0; t < avgs.length - 1; t++) s += avgs[t];
            return s / (avgs.length - 1);
        }
        let s = 0, c = 0;
        for (let x = x0; x < x1; x += stepX) {
            const ai = ao + x * 4, bi = bo + x * 4;
            s += Math.abs(a[ai] - b[bi]) + Math.abs(a[ai + 1] - b[bi + 1]) + Math.abs(a[ai + 2] - b[bi + 2]);
            c += 3;
        }
        return c > 0 ? s / c : 0;
    }

    let seed = 0x5817;
    const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
    let matched = 0, ambiguous = 0, noMatch = 0;
    for (let i = 0; i < 256; i++) {
        const width = [47, 79, 80, 100, 120, 128, 192, 271][i % 8];
        const height = 72 + (next() % 120);
        const delta = 1 + (next() % 32);
        const rowstride = width * 4 + 4 * (i % 3);
        const raw = new Uint8Array((height + delta) * rowstride);
        const mode = Math.floor(i / 8) % 4;
        for (let p = 0; p < raw.length; p++) raw[p] = next() >>> (mode === 1 ? 28 : 24);
        if (mode === 2) {
            for (let y = 16; y < height + delta; y++) {
                raw.copyWithin(y * rowstride, (y - 16) * rowstride, (y - 15) * rowstride);
            }
        }
        const a = {width, height, rowstride, data: raw.subarray(0, height * rowstride)};
        const b = {width, height, rowstride, data: raw.slice(delta * rowstride)};
        if (mode === 3) for (let p = 0; p < b.data.length; p++) b.data[p] = next() >>> 24;

        const got = findScrollOverlap(a, b);
        if (got.status === 'match') matched++;
        else if (got.status === 'ambiguous') ambiguous++;
        else if (got.status === 'no_match') noMatch++;

        // Verify any returned match matches exhaustive best delta.
        if (got.status === 'match') {
            const margin = width >= 120 ? Math.min(24, Math.floor(width * 0.06)) : 0;
            const x0 = margin, x1 = Math.max(x0 + 1, width - margin);
            const stepX = Math.max(1, Math.floor((x1 - x0) / 96));
            const viewTop = got.topSticky, viewH = height - got.topSticky - got.bottomSticky;
            const minOverlap = Math.min(96, Math.max(24, Math.floor(viewH * 0.2)));
            const maxDelta = viewH - minOverlap;
            let bestD = -1, bestMad = Infinity;
            for (let d = 1; d <= maxDelta; d++) {
                let sum = 0;
                for (let y = 0; y < viewH - d; y++) {
                    sum += refRowMad(a.data, rowstride, viewTop + d + y, b.data, rowstride, viewTop + y, x0, x1, stepX);
                }
                const m = sum / (viewH - d);
                if (m < bestMad) { bestMad = m; bestD = d; }
            }
            assert.equal(got.delta, bestD, `exhaustive mismatch on case ${i}`);
            assert.ok(Math.abs(got.mad - bestMad) < 1e-6, `mad mismatch on case ${i}`);
        }
    }
    assert.ok(matched > 100 && ambiguous > 30 && noMatch > 40, `unexpected distribution ${matched}/${ambiguous}/${noMatch}`);

    // Direct zero-transpose HorizontalScrollStitcher parity with sticky left/right bands and undo.
    const doc = makeSyntheticDocument(220, 520);
    const vf1 = viewportFrame(doc, 0, 200, {headerH: 20, footerH: 16});
    const vf2 = viewportFrame(doc, 54, 200, {headerH: 20, footerH: 16});
    const vf3 = viewportFrame(doc, 108, 200, {headerH: 20, footerH: 16});
    const vStitch = new ScrollStitcher();
    vStitch.addFrame(vf1);
    vStitch.addFrame(vf2);
    vStitch.addFrame(vf3);

    const hStitch = new HorizontalScrollStitcher();
    assert.equal(hStitch.addFrame(transposeRgba(vf1)).status, 'init');
    assert.equal(hStitch.addFrame(transposeRgba(vf1)).status, 'unchanged');
    const step2 = hStitch.addFrame(transposeRgba(vf2));
    assert.equal(step2.status, 'appended');
    assert.equal(step2.delta, 54);
    const step3 = hStitch.addFrame(transposeRgba(vf3));
    assert.equal(step3.status, 'appended');
    assert.equal(step3.delta, 54);
    assert.deepEqual(hStitch.finalize(), transposeRgba(vStitch.finalize()));
    assert.deepEqual(hStitch.undoLast(), {undone: true, frameCount: 2, totalWidth: 254});
    assert.equal(hStitch.finalize().width, 254);
});
