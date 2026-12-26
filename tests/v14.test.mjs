import test from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../build/core/index.js';

test('v1.4 V14-01: aspect ratio selection constraints, fitRectToAspect, resizeRectByDelta, square & 15-deg snap', () => {
    const bounds = {x: 0, y: 0, width: 1920, height: 1080};
    assert.equal(core.aspectRatioValue('16:9'), 16 / 9);
    assert.equal(core.aspectRatioValue('1:1'), 1);
    assert.equal(core.aspectRatioValue('free'), null);

    // Dragging a new 1:1 square
    const sq = core.adjustConstrained(
        {x: 0, y: 0, width: 0, height: 0},
        'new',
        {x: 100, y: 100},
        {x: 340, y: 220},
        bounds,
        1,
    );
    assert.equal(sq.width, sq.height);
    assert.equal(sq.width, 240);

    // Resizing an existing selection with 16:9 ratio
    const wide = core.fitRectToAspect({x: 100, y: 100, width: 400, height: 400}, 16 / 9, bounds);
    assert.equal(wide.width, 400);
    assert.equal(wide.height, 225);

    // Alt+Arrow width/height delta clamping inside bounds
    const expanded = core.resizeRectByDelta({x: 1890, y: 100, width: 20, height: 40}, 50, -10, bounds);
    assert.deepEqual(expanded, {x: 1890, y: 100, width: 30, height: 30});

    // Square shape constraint and 15-degree arrow/ruler snap
    const shapeSq = core.constrainSquareRect({x: 50, y: 50}, {x: 170, y: 90}, {width: 400, height: 300});
    assert.equal(shapeSq.width, 120);
    assert.equal(shapeSq.height, 120);

    const snapped = core.snapAnglePoint({x: 100, y: 100}, {x: 200, y: 108}, 15, {width: 400, height: 300});
    assert.equal(snapped.y, 100); // snapped to 0 degrees
    assert.ok(snapped.x >= 198 && snapped.x <= 202);
});

test('v1.4 V14-02: pixel ruler, separable box blur, text pill, duplicateAnnotation, and z-order reorder', () => {
    const ruler = {id: 1, type: 'measure', x1: 20, y1: 30, x2: 120, y2: 30, color: '#32ade6', strokeWidth: 3};
    assert.equal(core.measureDistanceLabel(ruler, 1.5, 1.5), '150 px');
    const diag = {id: 2, type: 'measure', x1: 0, y1: 0, x2: 30, y2: 40, color: '#32ade6', strokeWidth: 3};
    assert.equal(core.measureDistanceLabel(diag, 1, 1), '50 px (30×40)');
    assert.equal(core.hitTestAnnotation(ruler, {x: 70, y: 31}), true);
    assert.equal(core.annotationHandles(ruler).length, 2);

    // Separable O(N) box blur softens a sharp black-to-white step edge smoothly
    const w = 32, h = 16;
    const sharp = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const v = x < 16 ? 20 : 240;
            const i = (y * w + x) * 4;
            sharp[i] = v; sharp[i + 1] = v; sharp[i + 2] = v; sharp[i + 3] = 255;
        }
    }
    const blurred = core.computeBoxBlurRgba(sharp, w, h, w * 4, 4, 4, 2);
    const edgeMid = blurred[(8 * w + 16) * 4];
    assert.ok(edgeMid > 90 && edgeMid < 180, `blur softened step edge to midtone: ${edgeMid}`);

    // Duplicate annotation with bounds clamping + z-order reorder
    const rect = {id: 10, type: 'rect', x: 10, y: 10, width: 60, height: 40, color: '#ff3b30', strokeWidth: 3};
    const dup = core.duplicateAnnotation(rect, 11, {width: 200, height: 200}, 16);
    assert.equal(dup.id, 11);
    assert.deepEqual({x: dup.x, y: dup.y}, {x: 26, y: 26});

    const list = [rect, dup, {id: 12, type: 'blur', x: 5, y: 5, width: 30, height: 30, radius: 8}];
    const movedFwd = core.reorderAnnotation(list, 10, 'forward');
    assert.deepEqual(movedFwd.map(a => a.id), [11, 10, 12]);
    const movedBack = core.reorderAnnotation(movedFwd, 12, 'back');
    assert.deepEqual(movedBack.map(a => a.id), [12, 11, 10]);
    assert.equal(core.reorderAnnotation(movedBack, 12, 'backward'), null);
});

test('v1.4 V14-03: pin 50% compare opacity toggle, zoom presets, and fit-to-monitor', () => {
    const c1 = core.toggleCompareOpacity(1.0);
    assert.deepEqual(c1, {opacity: 0.5, savedOpacity: 1.0});
    const c2 = core.toggleCompareOpacity(c1.opacity, c1.savedOpacity);
    assert.deepEqual(c2, {opacity: 1.0, savedOpacity: undefined});

    const pin = {x: 200, y: 150, baseWidth: 400, baseHeight: 300, zoom: 1, opacity: 1};
    const z2 = core.setPinZoomLevel(pin, 2, {x: 0, y: 0, width: 1920, height: 1080});
    assert.equal(z2.zoom, 2);
    assert.equal(z2.x, 0); // centered expansion from 200 -> 200 + (400-800)/2 = 0

    const fit = core.fitPinZoom(pin, {x: 0, y: 0, width: 1920, height: 1080}, 40);
    assert.ok(fit.zoom > 3 && fit.zoom < 3.5);
    assert.ok(fit.x >= 0 && fit.y >= 40);
});

test('v1.4 V14-04: beautify backdrop frame presets and scaled output dimensions', () => {
    assert.equal(core.nextFramePreset('none'), 'ocean');
    assert.equal(core.nextFramePreset('paper'), 'none');
    assert.equal(core.normalizeFramePreset('invalid'), 'none');
    const dNone = core.framedDimensions(600, 400, 'none', 1.5);
    assert.deepEqual(dNone, {width: 600, height: 400, pad: 0, radius: 0});
    const dOcean = core.framedDimensions(600, 400, 'ocean', 1.5);
    assert.equal(dOcean.pad, 60);
    assert.equal(dOcean.width, 720);
    assert.equal(dOcean.height, 520);
    assert.equal(dOcean.radius, 21);
});

test('v1.4 V14-05/V14-06: multi-image RGBA stitcher, OCR single-line & stats, and portable core barrel', () => {
    const mk = (w, h, r, g, b) => {
        const data = new Uint8Array(w * h * 4);
        for (let i = 0; i < data.length; i += 4) {
            data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
        }
        return {width: w, height: h, rowstride: w * 4, data};
    };
    const a = mk(40, 20, 250, 10, 10);
    const b = mk(60, 30, 10, 200, 250);

    const vert = core.stitchImagesRgba([a, b], 'vertical', 10);
    assert.equal(vert.width, 60);
    assert.equal(vert.height, 60); // 20 + 10 + 30
    // Image `a` is horizontally centered at x=10..50, y=0..20
    assert.equal(vert.data[(5 * 60 + 20) * 4], 250);
    // Gap row at y=25 is background [24,28,36,255]
    assert.equal(vert.data[(25 * 60 + 20) * 4], 24);
    // Image `b` at y=30..60
    assert.equal(vert.data[(40 * 60 + 20) * 4 + 2], 250);

    const horiz = core.stitchImagesRgba([a, b], 'horizontal', 12);
    assert.equal(horiz.width, 112); // 40 + 12 + 60
    assert.equal(horiz.height, 30);

    assert.equal(core.formatSingleLine('第一行\n第二行\nHello\nworld'), '第一行第二行Hello world');
    assert.deepEqual(core.countOcrTextStats('你好\nWorld'), {chars: 8, lines: 2});
    assert.deepEqual(core.countOcrTextStats('   '), {chars: 0, lines: 0});
});
