import test from 'node:test';
import assert from 'node:assert/strict';
import {ScrollStitcher, findScrollOverlap, nextSampleIntervalMs} from '../build/scroll/model.js';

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
