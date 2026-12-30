import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as c from '../build/core/index.js';

function withTempBuild(fn) {
    const dir = mkdtempSync(join(tmpdir(), 'snapin-reg-'));
    try {
        cpSync('build', join(dir, 'build'), { recursive: true });
        return fn(dir);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

async function withTempBuildAsync(fn) {
    const dir = mkdtempSync(join(tmpdir(), 'snapin-reg-'));
    try {
        cpSync('build', join(dir, 'build'), { recursive: true });
        return await fn(dir);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

function runGjsModule(script) {
    const dir = mkdtempSync(join(tmpdir(), 'snapin-gjs-'));
    const file = join(dir, 'run.mjs');
    try {
        writeFileSync(file, script);
        return execFileSync('gjs', ['-m', file], {
            encoding: 'utf8',
            maxBuffer: 32 * 1024 * 1024,
        }).trim();
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

function makeSyntheticPngViaGjs(width, height, drawScript) {
    const script = `
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
const pb = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, true, 8, ${width}, ${height});
pb.fill(0x203040ff);
const pixels = pb.get_pixels();
const stride = pb.rowstride;
const ch = pb.n_channels;
${drawScript}
const pb2 = GdkPixbuf.Pixbuf.new_from_bytes(GLib.Bytes.new(pixels), GdkPixbuf.Colorspace.RGB, true, 8, ${width}, ${height}, stride);
const out = Gio.MemoryOutputStream.new_resizable();
pb2.save_to_streamv(out, 'png', null, null, null);
out.close(null);
const bytes = out.steal_as_bytes().get_data();
print(GLib.base64_encode(bytes));
`;
    const b64 = runGjsModule(script);
    return Uint8Array.from(Buffer.from(b64, 'base64'));
}

function runRenderWorkerPng(spec, pngBytes) {
    const framed = c.frameWorkerPayload(spec, pngBytes);
    const out = execFileSync('gjs', ['-m', 'build/helpers/render-worker.js'], {
        input: Buffer.from(framed),
        maxBuffer: 32 * 1024 * 1024,
    });
    return new Uint8Array(out);
}

function decodePngToRgbaViaGjs(pngBytes) {
    const script = `
import GdkPixbuf from 'gi://GdkPixbuf';
import GLib from 'gi://GLib';
const raw = GLib.base64_decode(${JSON.stringify(Buffer.from(pngBytes).toString('base64'))});
const loader = GdkPixbuf.PixbufLoader.new_with_mime_type('image/png');
loader.write(raw);
loader.close();
const pb = loader.get_pixbuf();
const rgba = pb.get_has_alpha() ? pb : pb.add_alpha(false, 0, 0, 0);
const px = rgba.get_pixels();
const tight = new Uint8Array(rgba.width * rgba.height * 4);
for (let y = 0; y < rgba.height; y++) {
    tight.set(px.subarray(y * rgba.rowstride, y * rgba.rowstride + rgba.width * 4), y * rgba.width * 4);
}
print(JSON.stringify({width: rgba.width, height: rgba.height, b64: GLib.base64_encode(tight)}));
`;
    const res = JSON.parse(runGjsModule(script));
    return {
        width: res.width,
        height: res.height,
        data: Uint8Array.from(Buffer.from(res.b64, 'base64')),
    };
}

test('P0-1: privacy redaction + loupe/blur/mosaic produces bit-identical output for secrets inside redact', () => {
    // Two 128x128 images identical everywhere EXCEPT inside [30..98, 30..98]
    const drawSecret = (r, g, b) => `
for (let y = 30; y < 98; y++) {
    for (let x = 30; x < 98; x++) {
        const i = y * stride + x * ch;
        pixels[i] = ${r};
        pixels[i + 1] = ${g};
        pixels[i + 2] = ${b};
        pixels[i + 3] = 255;
    }
}
`;
    const imgA = makeSyntheticPngViaGjs(128, 128, drawSecret(255, 0, 0));
    const imgB = makeSyntheticPngViaGjs(128, 128, drawSecret(0, 255, 128));

    const cases = [
        {
            name: 'redact then centered loupe (1x)',
            scale: 1,
            annotations: [
                { id: 1, type: 'redact', x: 30, y: 30, width: 68, height: 68, color: '#11161f' },
                { id: 2, type: 'loupe', x: 64, y: 64, radius: 30, zoom: 2, color: '#ffffff', strokeWidth: 3 },
            ],
        },
        {
            name: 'loupe then redact (z-order inverted)',
            scale: 1,
            annotations: [
                { id: 1, type: 'loupe', x: 64, y: 64, radius: 30, zoom: 2, color: '#ffffff', strokeWidth: 3 },
                { id: 2, type: 'redact', x: 30, y: 30, width: 68, height: 68, color: '#11161f' },
            ],
        },
        {
            name: 'offset loupe overlapping redaction edge',
            scale: 1,
            annotations: [
                { id: 1, type: 'redact', x: 30, y: 30, width: 68, height: 68, color: '#11161f' },
                { id: 2, type: 'loupe', x: 26, y: 64, radius: 24, zoom: 3, color: '#32ade6', strokeWidth: 2 },
            ],
        },
        {
            name: 'blur + mosaic + redact + loupe combined',
            scale: 1,
            annotations: [
                { id: 1, type: 'blur', x: 20, y: 20, width: 88, height: 88, radius: 8 },
                { id: 2, type: 'mosaic', x: 25, y: 25, width: 78, height: 78, blockSize: 10 },
                { id: 3, type: 'redact', x: 30, y: 30, width: 68, height: 68, color: '#11161f' },
                { id: 4, type: 'loupe', x: 64, y: 64, radius: 28, zoom: 2.5, color: '#ffffff', strokeWidth: 2 },
            ],
        },
        {
            name: 'fractional 1.5x scale outward rounding + backdrop frame',
            scale: 1.5,
            framePreset: 'ocean',
            annotations: [
                { id: 1, type: 'redact', x: 20, y: 20, width: 45.3333333, height: 45.3333333, color: '#11161f' },
                { id: 2, type: 'loupe', x: 42.6, y: 42.6, radius: 20, zoom: 2, color: '#ffffff', strokeWidth: 2 },
            ],
        },
        {
            name: '2x scale + transparent monitor gap clip',
            scale: 2,
            visible: [{ x: 0, y: 0, width: 100, height: 128 }],
            annotations: [
                { id: 1, type: 'redact', x: 15, y: 15, width: 34, height: 34, color: '#11161f' },
                { id: 2, type: 'loupe', x: 32, y: 32, radius: 15, zoom: 2, color: '#ffffff', strokeWidth: 2 },
            ],
        },
    ];

    for (const tc of cases) {
        const spec = {
            annotations: tc.annotations,
            framePreset: tc.framePreset ?? 'none',
            ...(tc.visible ? { visible: tc.visible } : {}),
            selectionWidth: 128 / tc.scale,
            selectionHeight: 128 / tc.scale,
            scaleX: tc.scale,
            scaleY: tc.scale,
        };
        const outA = decodePngToRgbaViaGjs(runRenderWorkerPng(spec, imgA));
        const outB = decodePngToRgbaViaGjs(runRenderWorkerPng(spec, imgB));
        assert.equal(outA.width, outB.width, `${tc.name}: width mismatch`);
        assert.equal(outA.height, outB.height, `${tc.name}: height mismatch`);
        assert.deepEqual(outA.data, outB.data, `${tc.name}: secret inside redaction leaked into output`);

        if (tc.visible) {
            // Uncovered gap at x=110, y=64 must stay transparent (alpha 0)
            const idx = (64 * outA.width + 110) * 4;
            assert.equal(outA.data[idx + 3], 0, `${tc.name}: monitor gap must stay transparent`);
        }
        if (tc.scale === 1 && !tc.framePreset) {
            // Center pixel (64,64) inside redact must be exact redaction color #11161f
            const idx = (64 * outA.width + 64) * 4;
            assert.deepEqual(
                [outA.data[idx], outA.data[idx + 1], outA.data[idx + 2]],
                [17, 22, 31],
                `${tc.name}: center pixel should be #11161f`,
            );
        }
    }

    // Re-edit simulation: burn privacy -> sanitizedBase, then render vector loupe on top
    const redact = { id: 1, type: 'redact', x: 30, y: 30, width: 68, height: 68, color: '#11161f' };
    const loupe = { id: 2, type: 'loupe', x: 64, y: 64, radius: 30, zoom: 2, color: '#ffffff', strokeWidth: 3 };
    const baseSpec = {
        annotations: [redact],
        selectionWidth: 128,
        selectionHeight: 128,
        scaleX: 1,
        scaleY: 1,
    };
    const vecSpec = {
        annotations: [loupe],
        selectionWidth: 128,
        selectionHeight: 128,
        scaleX: 1,
        scaleY: 1,
    };
    const sanA = runRenderWorkerPng(baseSpec, imgA);
    const sanB = runRenderWorkerPng(baseSpec, imgB);
    const reeditA = decodePngToRgbaViaGjs(runRenderWorkerPng(vecSpec, sanA));
    const reeditB = decodePngToRgbaViaGjs(runRenderWorkerPng(vecSpec, sanB));
    assert.deepEqual(reeditA.data, reeditB.data, 're-edit after privacy burn must be bit-identical');
});

test('P0-2 & P1-2: compare pin edit/transform converts atomically, serializes wipes, and pre-checks budgets', async () => {
    await withTempBuildAsync(async dir => {
        const source = readFileSync(join(dir, 'build/pin/manager.js'), 'utf8').replace(/^import .*;$/gm, '');
        const shim = `
import {checkPinBudget, checkCompareBudget, pinBox, rotatePinGeometry, PIN_LIMITS} from './build/pin/model.js';
import {clamp} from './build/capture/geometry.js';
import {composeWipeRgba} from './build/pin/diff.js';
import {base64ToBytes, bytesToBase64, parseBoardBundle, serializeBoardBundle, serializeBoardBundleChecked, detectImageMime} from './build/pin/board.js';
class FakeCancellable {
    constructor() { this._cancelled = false; }
    cancel() { this._cancelled = true; }
    is_cancelled() { return this._cancelled; }
}
const Gio = { Cancellable: FakeCancellable };
const GLib = { Bytes: { new: (a) => ({ _data: a, get_size: () => a.length, get_data: () => a }) } };
const Main = { notifyError: (...a) => errors.push(a), notify: () => {} };
export const errors = [];
export const queue = [];
export let decodeRgbaCalls = 0;
export function resetDecodeRgbaCalls() { decodeRgbaCalls = 0; }
const decodeRgbaForMosaic = () => { decodeRgbaCalls++; return { width: 32, height: 32, data: new Uint8Array(32 * 32 * 4).fill(64) }; };
const encodeRgbaPng = (f, cancel) => new Promise((done, reject) => queue.push(() => {
    if (cancel?.is_cancelled()) reject(Error('Canceled'));
    else done({ f, get_size: () => 10, get_data: () => f.data });
}));
const decodeImage = (b) => ({ status: 'ok', content: b.f, width: b.f?.width ?? 32, height: b.f?.height ?? 32 });
const rgbaToImageContent = (f) => f;
const fastBase64Encode = (raw) => bytesToBase64(raw);
const transformPinImage = (b, m, op) => ({ bytes: { f: { width: 32, height: 32, data: new Uint8Array(32 * 32 * 4).fill(42) }, get_size: () => 10 }, content: { width: 32, height: 32, data: new Uint8Array(32 * 32 * 4).fill(42) }, width: 32, height: 32 });
const copy = () => {};
`;
        const local = join(dir, 'pin-manager-test.mjs');
        writeFileSync(local, shim + '\n' + source);
        const pm = await import(local);

        const fake = val => ({ width: 32, height: 32, data: new Uint8Array(32 * 32 * 4).fill(val) });
        const makePin = (id, val, extra = {}) => ({
            id,
            revision: 1,
            geom: { baseWidth: 32, baseHeight: 32, zoom: 1, x: 0, y: 0, opacity: 1 },
            image: { content: fake(val), set_size() {} },
            actor: { visible: true, set_position() {} },
            bytes: { f: fake(val), get_size: () => 10 },
            size: 10,
            mime: 'image/png',
            imageWidth: 32,
            imageHeight: 32,
            desiredVisible: true,
            clickThrough: false,
            locked: false,
            grayscale: false,
            group: 0,
            ...extra,
        });

        const manager = Object.create(pm.PinManager.prototype);
        manager.pins = [];
        manager.disposed = false;
        manager.locked = false;
        manager.inOverview = false;
        manager.capturing = false;
        manager.inFlightComparePixels = 0;
        manager.inFlightCompareCount = 0;
        manager.inFlightCompareBufferPixels = 0;
        manager.compareCancellables = new Set();
        manager.translate = () => s => s;
        manager.preparePin = () => true;
        manager.applyGeometry = () => {};

        // 1. Out-of-order / rapid compare wipes must serialize and commit final target (0.7)
        const cpin = makePin(1, 99, {
            compare: { frameA: fake(64), frameB: fake(128), split: 0.5, showDiff: false },
        });
        manager.pins = [cpin];
        const p1 = manager.updateComparePin(cpin, 0.3, false);
        const p2 = manager.updateComparePin(cpin, 0.7, false);
        assert.equal(pm.queue.length, 1, 'rapid wipes keep only one encode in flight');
        pm.queue.shift()();
        await new Promise(r => setTimeout(r, 0));
        assert.equal(pm.queue.length, 1, 'latest target scheduled next');
        pm.queue.shift()();
        await Promise.all([p1, p2]);
        assert.equal(cpin.compare.split, 0.7);
        assert.equal(cpin.image.content.data[4 * 16], 64, 'split 0.7 means x=16 is left side (frameA=64)');

        // 2. Edit apply converts compare pin to normal pin and releases compare frames
        manager.edit = src => {
            const ok = src.apply({ f: fake(0), get_size: () => 10 }, null);
            assert.equal(ok, true, 'edit apply succeeds');
        };
        manager.editPin(cpin);
        assert.equal(cpin.compare, undefined, 'compare state released on edit apply');
        assert.equal(cpin.image.content.data[4 * 8], 0, 'edited pixel applied');
        await manager.updateComparePin(cpin, 0.6, false);
        assert.equal(pm.queue.length, 0, 'no compare encode runs after conversion');
        assert.equal(cpin.image.content.data[4 * 8], 0, 'edited pixel never reverts');

        // 3. Transform also converts compare pin to normal pin and releases compare frames
        const cpin2 = makePin(2, 99, {
            compare: { frameA: fake(64), frameB: fake(128), split: 0.5, showDiff: false },
        });
        manager.pins = [cpin2];
        manager.transformPin(cpin2, 'rotate90');
        assert.equal(cpin2.compare, undefined, 'compare state released on transform');

        // 4. Edit cancel preserves compare state while invalidating prior in-flight compare request
        const cpin3 = makePin(3, 99, {
            compare: { frameA: fake(64), frameB: fake(128), split: 0.5, showDiff: false },
        });
        manager.pins = [cpin3];
        const staleReq = manager.updateComparePin(cpin3, 0.2, false);
        assert.equal(pm.queue.length, 1);
        manager.edit = () => {}; // Simulate user opening editor and cancelling (no apply call)
        manager.editPin(cpin3);
        pm.queue.shift()();
        await staleReq;
        assert.ok(cpin3.compare, 'cancelling edit preserves compare state');
        assert.equal(cpin3.image.content.data[4 * 8], 99, 'stale in-flight compare before edit did not overwrite');

        // 5. P1-2: openCompareWipe rejects 8192x512 + 512x8192 BEFORE decoding RGBA
        const widePin = makePin(4, 10, { imageWidth: 8192, imageHeight: 512 });
        const tallPin = makePin(5, 20, { imageWidth: 512, imageHeight: 8192 });
        manager.pins = [widePin, tallPin];
        pm.resetDecodeRgbaCalls();
        const okCompare = await manager.openCompareWipe(tallPin);
        assert.equal(okCompare, false, '8192x8192 compare rejected');
        assert.equal(pm.decodeRgbaCalls, 0, 'budget pre-check prevented RGBA decode');
    });
});

test('P0-3: AI vision enforces dual-toggle, dynamic target badge, click snapshot, and no editor text leak', async () => {
    // Pure core checks
    assert.equal(
        c.isAiVisionAuthorized({ enabled: false, visionEnabled: true, baseUrl: 'http://localhost:11434', model: 'llava' }),
        false,
    );
    assert.equal(
        c.isAiVisionAuthorized({ enabled: true, visionEnabled: false, baseUrl: 'http://localhost:11434', model: 'llava' }),
        false,
    );
    assert.equal(
        c.isAiVisionAuthorized({ enabled: true, visionEnabled: true, baseUrl: 'http://localhost:11434', model: 'llava' }),
        true,
    );
    assert.equal(c.aiEndpointHost('http://localhost:11434/v1'), 'localhost:11434');
    assert.equal(c.aiEndpointHost('https://api.example.com/v1/chat/completions'), 'api.example.com');

    // Exact 4 MiB vision payload ceiling math
    const exact4MiB = Math.ceil(c.AI_MAX_VISION_BYTES / 3) * 4;
    assert.equal(exact4MiB, 5_592_408);

    // Extension AI context test with toggle combinations, profile switching, and mid-flight revocation
    await withTempBuildAsync(async dir => {
        const source = readFileSync(join(dir, 'build/extension.js'), 'utf8').replace(/^import .*;$/gm, '');
        const shim = `
import {ClipHistory} from './build/clipboard/model.js';
import {stitchImagesRgba} from './build/clipboard/stitch.js';
import {AI_MAX_VISION_BYTES, aiEndpointHost, configuredAiProfiles, isAiProfileConfigured, isAiVisionAuthorized, isLocalAiEndpoint, isVisionMode, profileDisplayName} from './build/ocr/ai.js';
import {bytesToBase64} from './build/pin/board.js';
const fastBase64Encode = (raw) => bytesToBase64(raw);
class FakeCancellable {
    constructor() { this._c = false; }
    cancel() { this._c = true; }
    is_cancelled() { return this._c; }
}
const Extension = class {};
const Gio = { Cancellable: FakeCancellable };
export const events = [];
export const state = {
    enabled: false,
    visionEnabled: true,
    activeIndex: 0,
    profiles: [
        { name: 'Local', baseUrl: 'http://127.0.0.1:11434/v1', model: 'llava', apiKey: '' },
        { name: 'Cloud', baseUrl: 'https://remote.invalid/v1', model: 'gpt-4o', apiKey: 'secret' },
    ],
    customPresets: [],
};
const readAiSettings = () => ({ ...state, profiles: state.profiles.map(p => ({ ...p })) });
const saveAiProfiles = (_, p, i) => { state.activeIndex = i; };
const readAiConfig = (_, i) => {
    const idx = i === undefined ? state.activeIndex : i;
    const p = state.profiles[idx];
    return { enabled: state.enabled, visionEnabled: state.visionEnabled, ...p };
};
const runAiCleanup = async (_, cfg, mode, text, job, opts) => {
    if (isVisionMode(mode) && (!cfg.enabled || !cfg.visionEnabled)) return { status: 'unconfigured' };
    events.push({ mode, baseUrl: cfg.baseUrl, model: cfg.model, text, hasImg: Boolean(opts?.imageBase64) });
    return { status: 'ok', text: '$$x^2$$' };
};
`;
        const local = join(dir, 'ext-vision-test.mjs');
        writeFileSync(local, shim + '\n' + source);
        const mod = await import(local);
        const ext = new mod.default();
        ext.translate = () => s => s;
        ext.settings = {};

        let captureCount = 0;
        const fakePng = { get_size: () => 16, get_data: () => new Uint8Array(16).fill(1) };

        // 1. All 4 toggle combinations
        for (const [en, vis] of [
            [false, false],
            [false, true],
            [true, false],
            [true, true],
        ]) {
            mod.state.enabled = en;
            mod.state.visionEnabled = vis;
            mod.state.activeIndex = 0;
            captureCount = 0;
            mod.events.length = 0;
            const ctx = ext.buildAiContext(async () => {
                captureCount++;
                return fakePng;
            });
            assert.equal(ctx.visionEnabled, en && vis, `visionEnabled for (${en},${vis})`);
            const res = await ctx.run('vision_latex', 'secret editor note', new (await import('node:events')).EventEmitter(), {
                profileIndex: 0,
            });
            if (!(en && vis)) {
                assert.equal(res.status, 'unconfigured');
                assert.equal(captureCount, 0, 'no capture when not dual-enabled');
                assert.equal(mod.events.length, 0, 'no request when not dual-enabled');
            }
        }

        // 2. Dynamic badge updates when switching profile Local <-> Remote
        mod.state.enabled = true;
        mod.state.visionEnabled = true;
        mod.state.activeIndex = 0;
        const ctx = ext.buildAiContext(async () => fakePng);
        assert.match(ctx.describeTarget(0).badge, /Local/);
        assert.match(ctx.describeTarget(1).badge, /Remote/);
        assert.equal(ctx.describeTarget(1).host, 'remote.invalid');

        // 3. Mid-flight revocation / URL change during capture aborts with 0 network requests
        mod.events.length = 0;
        const ctxRevoke = ext.buildAiContext(async () => {
            // Mutate URL mid-flight while capture is happening
            mod.state.profiles[0].baseUrl = 'https://hijacked.invalid/v1';
            return fakePng;
        });
        const snap = ctxRevoke.describeTarget(0);
        const b64 = await ctxRevoke.captureVisionBase64({ is_cancelled: () => false });
        assert.ok(b64);
        const resRevoked = await ctxRevoke.run('vision_latex', '', { is_cancelled: () => false }, {
            profileIndex: 0,
            imageBase64: b64,
            expectedTarget: snap,
        });
        assert.equal(resRevoked.status, 'unconfigured', 'changed URL mid-flight must abort');
        assert.equal(mod.events.length, 0, 'zero requests sent after mid-flight target change');

        // 4. Oversized PNG (> 4 MiB) rejected before base64 encoding
        mod.state.profiles[0].baseUrl = 'http://127.0.0.1:11434/v1';
        let getDataCalled = false;
        const hugePng = {
            get_size: () => c.AI_MAX_VISION_BYTES + 1,
            get_data: () => {
                getDataCalled = true;
                return new Uint8Array(10);
            },
        };
        const ctxHuge = ext.buildAiContext(async () => hugePng);
        const hugeB64 = await ctxHuge.captureVisionBase64({ is_cancelled: () => false });
        assert.equal(hugeB64, null, 'oversized vision PNG returns null');
        assert.equal(getDataCalled, false, 'get_data/base64 skipped for oversized PNG');
    });
});

test('P0-4: disable cancels in-flight clipboard stitch and screencast pairs StopScreencast cleanly', async () => {
    await withTempBuildAsync(async dir => {
        // 1. Extension disable prevents late clipboard stitch from writing clipboard or history
        const extSrc = readFileSync(join(dir, 'build/extension.js'), 'utf8').replace(/^import .*;$/gm, '');
        const extShim = `
import {ClipHistory} from './build/clipboard/model.js';
import {stitchImagesRgba} from './build/clipboard/stitch.js';
class FakeCancellable {
    constructor() { this._c = false; }
    cancel() { this._c = true; }
    is_cancelled() { return this._c; }
}
const Extension = class {};
const Gio = { Cancellable: FakeCancellable };
export const events = [];
const data = new Uint8Array(16);
const decodeRgbaForMosaic = () => ({ width: 2, height: 2, data });
const copy = () => events.push('copy');
const decodeThumbnail = () => null;
export let complete;
const encodeRgbaPng = (_, cancel) => new Promise(res => {
    complete = () => res({ get_size: () => 1, cancelled: cancel?.is_cancelled() });
});
`;
        const extFile = join(dir, 'ext-cancel-test.mjs');
        writeFileSync(extFile, extShim + '\n' + extSrc);
        const extMod = await import(extFile);
        const ext = new extMod.default();
        ext.translate = () => s => s;
        for (const id of [1, 2]) ext.clips.add({ width: 2, height: 2, id, size: 1, bytes: {} });
        const pending = ext.combineLatestClips('vertical');
        ext.disable();
        assert.equal(ext.clips.count, 0);
        extMod.complete();
        const stitchOk = await pending;
        assert.equal(stitchOk, false, 'late stitch returns false after disable');
        assert.equal(ext.clips.count, 0, 'late stitch never restores history');
        assert.deepEqual(extMod.events, [], 'late stitch never writes clipboard');

        // 2. Screencast state machine: abort/finish during starting + failure handling
        const recSrc = readFileSync(join(dir, 'build/screencast/session.js'), 'utf8').replace(/^import .*;$/gm, '');
        const recShim = `
import {SCREENCAST_LIMITS, clampScreencastDuration, clampScreencastFps, formatRecordingClock, isSafeRuntimeBufferPath, buildFfmpegGifArgs, buildFfmpegMp4Args, buildFfmpegWebmArgs, buildTranscodeOutputPath, detectRecordedFormat} from './build/screencast/model.js';
export const calls = [];
export let replyStart;
export let startOk = true;
export let startPath = '/runtime/snapin-rec/clip.webm';
class FakeCancellable {
    constructor() { this._c = false; }
    cancel() { this._c = true; }
    is_cancelled() { return this._c; }
}
const Gio = {
    Cancellable: FakeCancellable,
    DBusCallFlags: { NONE: 0 },
    DBus: {
        session: {
            call: (_a, _b, _c, method, ...rest) => {
                calls.push(method);
                const cb = rest.at(-1);
                if (method === 'ScreencastArea') {
                    replyStart = () => cb(null, { method });
                } else {
                    queueMicrotask(() => cb(null, { method }));
                }
            },
            call_finish: (res) => ({
                deep_unpack: () => res.method === 'ScreencastArea' ? [startOk, startPath] : [true],
            }),
        },
    },
    File: {
        new_for_path: (p) => ({
            query_exists: () => true,
            delete: () => calls.push('unlink:' + p),
        }),
    },
};
const GLib = {
    PRIORITY_DEFAULT: 0,
    PRIORITY_DEFAULT_IDLE: 200,
    SOURCE_REMOVE: false,
    SOURCE_CONTINUE: true,
    build_filenamev: s => s.join('/'),
    mkdir_with_parents: () => {},
    get_monotonic_time: () => 0,
    find_program_in_path: () => null,
    timeout_add: () => 1,
    idle_add: (_p, fn) => { fn(); return 0; },
    Source: { remove: () => {} },
    Variant: { new_int32: x => x, new_boolean: x => x, new: (_a, b) => b },
};
const removePinChrome = () => {};
const runCancellableSubprocess = async () => ({ exitCode: 0 });
export function setStartReply(ok, path) { startOk = ok; startPath = path; }
`;
        const recFile = join(dir, 'rec-sm-test.mjs');
        writeFileSync(recFile, recShim + '\n' + recSrc);
        const recMod = await import(recFile);

        const makeSession = () => {
            const r = Object.create(recMod.ScreencastSession.prototype);
            Object.assign(r, {
                runtimeDir: '/runtime',
                rect: { x: 0, y: 0, width: 64, height: 64 },
                maxSeconds: 15,
                fps: 15,
                preferredFormat: 'webm',
                hud: { hide() {}, destroy() {}, reactive: true },
                border: { hide() {}, destroy() {} },
                cancel: new (class { cancel() {} is_cancelled() { return false; } })(),
                tr: x => x,
                stopBtn: { reactive: true },
                status: { text: '' },
                positionHud() {},
                tickId: 0,
                startMonotonicUs: 0,
                phase: 'starting',
                pendingAction: 'none',
                terminalSent: false,
                uiDestroyed: false,
                uiCleanupIdleId: 0,
                recordedPath: '',
                transcodedPath: '',
                callbacks: {
                    onFinish: res => {
                        recMod.calls.push('onFinish:' + res.filePath);
                        res.cleanup();
                    },
                    onCancel: () => recMod.calls.push('onCancel'),
                    onError: () => recMod.calls.push('onError'),
                },
            });
            return r;
        };

        // 2a. Abort during starting -> late success MUST call StopScreencast BEFORE unlink, and onCancel once
        recMod.calls.length = 0;
        recMod.setStartReply(true, '/runtime/snapin-rec/clip.webm');
        const rAbort = makeSession();
        const startA = rAbort.startRecording();
        rAbort.abort();
        recMod.replyStart();
        await startA;
        assert.deepEqual(recMod.calls, [
            'ScreencastArea',
            'onCancel',
            'StopScreencast',
            'unlink:/runtime/snapin-rec/clip.webm',
        ]);

        // 2b. Finish during starting -> late success MUST call StopScreencast and emit onFinish once
        recMod.calls.length = 0;
        recMod.setStartReply(true, '/runtime/snapin-rec/clip2.webm');
        const rFinish = makeSession();
        const startF = rFinish.startRecording();
        const finP = rFinish.finish();
        recMod.replyStart();
        await Promise.all([startF, finP]);
        assert.deepEqual(recMod.calls, [
            'ScreencastArea',
            'StopScreencast',
            'onFinish:/runtime/snapin-rec/clip2.webm',
            'unlink:/runtime/snapin-rec/clip2.webm',
        ]);

        // 2c. Abort during starting + failed start -> MUST NOT call StopScreencast
        recMod.calls.length = 0;
        recMod.setStartReply(false, '');
        const rFailAbort = makeSession();
        const startFA = rFailAbort.startRecording();
        rFailAbort.abort();
        recMod.replyStart();
        await startFA;
        assert.deepEqual(recMod.calls, ['ScreencastArea', 'onCancel']);

        // 2d. Finish during starting + failed start -> emits onError once
        recMod.calls.length = 0;
        recMod.setStartReply(false, '');
        const rFailFin = makeSession();
        const startFF = rFailFin.startRecording();
        const finFF = rFailFin.finish();
        recMod.replyStart();
        await Promise.all([startFF, finFF]);
        assert.deepEqual(recMod.calls, ['ScreencastArea', 'onError']);
    });
});

test('P1-2: pin diff respects padded rowstride without false diffs', () => {
    // Two identical 8x2 images, one tightly packed (stride=32) and one padded (stride=36)
    const tight = new Uint8Array(8 * 2 * 4);
    const padded = new Uint8Array(36 * 2);
    for (let y = 0; y < 2; y++) {
        for (let x = 0; x < 8; x++) {
            const r = 40 + x * 20;
            const g = 80 + y * 50;
            const b = 120;
            const ti = (y * 8 + x) * 4;
            const pi = y * 36 + x * 4;
            tight[ti] = padded[pi] = r;
            tight[ti + 1] = padded[pi + 1] = g;
            tight[ti + 2] = padded[pi + 2] = b;
            tight[ti + 3] = padded[pi + 3] = 255;
        }
        // Put garbage in padding bytes of padded frame
        padded[y * 36 + 32] = 255;
        padded[y * 36 + 33] = 0;
        padded[y * 36 + 34] = 255;
        padded[y * 36 + 35] = 255;
    }
    const frameA = { width: 8, height: 2, data: tight, rowstride: 32 };
    const frameB = { width: 8, height: 2, data: padded, rowstride: 36 };
    const diff = c.computePixelDiffRgba(frameA, frameB);
    assert.equal(diff.changedPixels, 0, 'identical pixels with padded rowstride must have 0 changed pixels');

    const wipe = c.composeWipeRgba(frameA, frameB, 0.5, false);
    // Right side x=7, y=1 (beyond divider at x=3..5) should match frameB pixel (180, 130, 120, 255), NOT padding garbage
    const wi = (1 * 8 + 7) * 4;
    assert.deepEqual([wipe.data[wi], wipe.data[wi + 1], wipe.data[wi + 2], wipe.data[wi + 3]], [180, 130, 120, 255]);
});

test('P1-2: board strict annotation schema, privacy tool rejection, UTF-8 32 MiB cap, and MIME detection', () => {
    const validPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 1, 2, 3, 4]);
    const validJpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1]);
    assert.equal(c.detectImageMime(validPng), 'image/png');
    assert.equal(c.detectImageMime(validJpg), 'image/jpeg');
    assert.equal(c.detectImageMime(new Uint8Array([1, 2, 3, 4])), null);

    const pngBase64 = c.bytesToBase64(validPng);
    const makePin = annotations => ({
        pngBase64,
        basePngBase64: pngBase64,
        vectorWidth: 100,
        vectorHeight: 80,
        annotations,
        imageWidth: 100,
        imageHeight: 80,
        geom: { x: 0, y: 0, baseWidth: 100, baseHeight: 80, zoom: 1, opacity: 1 },
    });

    // Pen missing points -> rejected (previously crashed scaleAnnotations)
    assert.equal(
        c.parseBoardBundle(c.serializeBoardBundle([makePin([{ id: 1, type: 'pen', color: '#ff0000', strokeWidth: 3 }])])).ok,
        false,
    );
    // Privacy tool inside editable board annotations -> rejected
    for (const type of ['redact', 'mosaic', 'blur']) {
        assert.equal(
            c.parseBoardBundle(
                c.serializeBoardBundle([makePin([{ id: 1, type, x: 0, y: 0, width: 10, height: 10, color: '#000000', blockSize: 8, radius: 8 }])]),
            ).ok,
            false,
            `${type} must not be accepted as editable vector annotation`,
        );
    }
    // Duplicate annotation IDs -> rejected
    assert.equal(
        c.parseBoardBundle(
            c.serializeBoardBundle([
                makePin([
                    { id: 1, type: 'rect', x: 1, y: 1, width: 10, height: 10, color: '#ff0000', strokeWidth: 2 },
                    { id: 1, type: 'rect', x: 5, y: 5, width: 10, height: 10, color: '#ff0000', strokeWidth: 2 },
                ]),
            ]),
        ).ok,
        false,
    );
    // Non-finite coords -> rejected
    assert.equal(
        c.parseBoardBundle(
            JSON.stringify({
                format: 'snapin-board',
                version: 2,
                createdAt: '2026-12-27T00:00:00Z',
                pins: [makePin([{ id: 1, type: 'rect', x: 'bad', y: 1, width: 10, height: 10, color: '#ff0000', strokeWidth: 2 }])],
            }),
        ).ok,
        false,
    );
    // Valid editable vector annotations pass and scale cleanly
    const good = c.parseBoardBundle(
        c.serializeBoardBundle([
            makePin([
                { id: 1, type: 'pen', points: [{ x: 1, y: 2 }, { x: 10, y: 12 }], color: '#ff3b30', strokeWidth: 3 },
                { id: 2, type: 'text', x: 5, y: 5, text: '你好 Snapin', color: '#ffffff', fontSize: 18, pill: true },
            ]),
        ]),
    );
    assert.equal(good.ok, true);
    assert.equal(c.scaleAnnotations(good.bundle.pins[0].annotations, 2, 2).length, 2);

    // Symmetric 32 MiB UTF-8 cap on export (two large base64 payloads exceed MAX_BOARD_BYTES)
    const bigChunk = 'A'.repeat(17 * 1024 * 1024);
    const bigPin = {
        pngBase64: bigChunk,
        imageWidth: 100,
        imageHeight: 100,
        geom: { x: 0, y: 0, baseWidth: 100, baseHeight: 100, zoom: 1, opacity: 1 },
    };
    const checked = c.serializeBoardBundleChecked([bigPin, bigPin]);
    assert.equal(checked.ok, false);
    assert.equal(checked.reason, 'too_large');
});

test('P0-3: real ai-worker loopback vision request sends redacted PNG without editor text', async () => {
    const received = [];
    const server = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', ch => chunks.push(ch));
        req.on('end', () => {
            received.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ choices: [{ message: { content: '$$E = mc^2$$' } }] }));
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    try {
        const png = makeSyntheticPngViaGjs(32, 32, '');
        const b64 = c.bytesToBase64(png);
        const spec = {
            endpoint: `http://127.0.0.1:${port}/v1/chat/completions`,
            model: 'vision-test',
            apiKey: '',
            mode: 'vision_latex',
            text: '',
            imageBase64: b64,
            timeoutMs: 10000,
            stream: false,
        };
        const out = await new Promise((resolve, reject) => {
            const child = spawn('gjs', ['-m', 'build/helpers/ai-worker.js'], { stdio: ['pipe', 'pipe', 'pipe'] });
            const chunks = [];
            child.stdout.on('data', ch => chunks.push(ch));
            child.on('error', reject);
            child.on('close', () => resolve(Buffer.concat(chunks).toString('utf8')));
            child.stdin.end(JSON.stringify(spec));
        });
        const parsed = JSON.parse(out);
        assert.equal(parsed.status, 'ok');
        assert.equal(parsed.text, '$$E = mc^2$$');
        assert.equal(received.length, 1);
        const userContent = received[0].messages[1].content;
        assert.ok(Array.isArray(userContent));
        assert.equal(userContent[0].text, 'Extract accurately from this image.');
        assert.equal(userContent[1].image_url.url, `data:image/png;base64,${b64}`);
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
});

test('P1-2: PinManager board import is atomic on base mismatch and normalizes/accepts JPEG', async () => {
    await withTempBuildAsync(async dir => {
        const source = readFileSync(join(dir, 'build/pin/manager.js'), 'utf8').replace(/^import .*;$/gm, '');
        const shim = `
import {checkPinBudget, checkCompareBudget, pinBox, rotatePinGeometry, PIN_LIMITS} from './build/pin/model.js';
import {clamp} from './build/capture/geometry.js';
import {composeWipeRgba} from './build/pin/diff.js';
import {base64ToBytes, bytesToBase64, parseBoardBundle, serializeBoardBundle, serializeBoardBundleChecked, detectImageMime} from './build/pin/board.js';
class FakeCancellable { cancel() {} is_cancelled() { return false; } }
const Gio = { Cancellable: FakeCancellable };
const GLib = { Bytes: { new: (a) => ({ _data: a, get_size: () => a.length, get_data: () => a }) } };
const Main = { notifyError: () => {}, notify: () => {} };
const decodeRgbaForMosaic = () => null;
const encodeRgbaPng = async () => null;
const rgbaToImageContent = (f) => f;
const fastBase64Encode = (raw) => bytesToBase64(raw);
const pngMagic = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 1]);
// Encode width in bytes[12..13], height in bytes[14..15] for deterministic fake decodeImage
const decodeImage = (b, mime, checkDim) => {
    const raw = b.get_data();
    const w = (raw[12] << 8) | raw[13];
    const h = (raw[14] << 8) | raw[15];
    const chk = checkDim(w, h);
    if (!chk.ok) return { status: chk.reason };
    return { status: 'ok', content: { w, h, mime }, width: w, height: h };
};
const transformPinImage = (b) => {
    const raw = b.get_data();
    const out = pngMagic.slice();
    out[12] = raw[12]; out[13] = raw[13]; out[14] = raw[14]; out[15] = raw[15];
    return { bytes: GLib.Bytes.new(out), content: {}, width: (raw[12] << 8) | raw[13], height: (raw[14] << 8) | raw[15] };
};
const copy = () => {};
`;
        const local = join(dir, 'pin-board-atomic.mjs');
        writeFileSync(local, shim + '\n' + source);
        const pm = await import(local);

        const mkImg = (isJpg, w, h) => {
            const arr = isJpg
                ? new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0, 0, 0, 0, 0, 0, (w >> 8) & 255, w & 255, (h >> 8) & 255, h & 255])
                : new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, (w >> 8) & 255, w & 255, (h >> 8) & 255, h & 255]);
            return arr;
        };

        const manager = Object.create(pm.PinManager.prototype);
        manager.pins = [];
        manager.disposed = false;
        manager.translate = () => s => s;
        manager.mountPin = spec => {
            const p = { id: manager.pins.length + 1, ...spec, group: 0, locked: false, grayscale: false };
            manager.pins.push(p);
            return p;
        };
        manager.setPinGroup = () => {};
        manager.togglePinLock = () => {};
        manager.togglePinGrayscale = () => {};

        // 1. Existing pin preserved if a board contains a pin with mismatched basePngBase64 dimensions
        const existing = { id: 99, imageWidth: 50, imageHeight: 50, mime: 'image/png', bytes: { get_data: () => mkImg(false, 50, 50) }, geom: { x: 0, y: 0, baseWidth: 50, baseHeight: 50, zoom: 1, opacity: 1 } };
        manager.pins = [existing];
        const badBoard = c.serializeBoardBundle([
            {
                pngBase64: c.bytesToBase64(mkImg(false, 100, 80)),
                imageWidth: 100,
                imageHeight: 80,
                geom: { x: 0, y: 0, baseWidth: 100, baseHeight: 80, zoom: 1, opacity: 1 },
            },
            {
                pngBase64: c.bytesToBase64(mkImg(false, 100, 80)),
                basePngBase64: c.bytesToBase64(mkImg(false, 200, 80)), // Mismatched base width!
                vectorWidth: 100,
                vectorHeight: 80,
                annotations: [{ id: 1, type: 'rect', x: 1, y: 1, width: 10, height: 10, color: '#ff0000', strokeWidth: 2 }],
                imageWidth: 100,
                imageHeight: 80,
                geom: { x: 10, y: 10, baseWidth: 100, baseHeight: 80, zoom: 1, opacity: 1 },
            },
        ]);
        assert.equal(manager.importBoardJson(badBoard), 0, 'mismatched base fails whole import');
        assert.deepEqual(manager.pins, [existing], 'existing workspace untouched after rejected import');

        // 2. Legacy JPEG board imports cleanly, and exportBoardJson normalizes JPEG pin to PNG
        const jpgBoard = c.serializeBoardBundle([
            {
                pngBase64: c.bytesToBase64(mkImg(true, 120, 90)),
                imageWidth: 120,
                imageHeight: 90,
                geom: { x: 5, y: 5, baseWidth: 120, baseHeight: 90, zoom: 1, opacity: 1 },
            },
        ]);
        manager.pins = [];
        assert.equal(manager.importBoardJson(jpgBoard), 1, 'legacy JPEG pin imports cleanly');
        assert.equal(manager.pins[0].mime, 'image/jpeg');
        const exported = manager.exportBoardJson();
        assert.ok(exported);
        const reParsed = c.parseBoardBundle(exported);
        assert.equal(reParsed.ok, true);
        const exportedBytes = c.base64ToBytes(reParsed.bundle.pins[0].pngBase64);
        assert.equal(c.detectImageMime(exportedBytes), 'image/png', 'exported board normalizes JPEG to PNG');
    });
});

test('P1-2: scroll stitcher validates before copy and enforces undo byte budget', () => {
    const s = new c.ScrollStitcher({
        maxFrames: 40,
        maxHeight: 16384,
        maxPixels: 24_000_000,
        maxUndoBytes: 200_000,
    });
    // Oversized first frame rejected before copying (even with empty dummy buffer)
    const hugeRes = s.addFrame({ width: 5000, height: 5000, data: new Uint8Array(0) });
    assert.equal(hugeRes.status, 'limit_reached');

    // Push 6 frames of 200x180 (~144 KB each) with 20px scroll: undo budget of 200 KB should cap undo stack to <= 1-2 entries
    const makeFrame = start => ({
        width: 200,
        height: 180,
        data: Uint8Array.from({ length: 200 * 180 * 4 }, (_, i) =>
            Math.floor(
                128 +
                    125 *
                        Math.sin(
                            Math.floor(i / 800) +
                                start +
                                Math.floor((i % 800) / 4) * 0.17 +
                                Math.pow(Math.floor(i / 800) + start, 2) * 0.1,
                        ),
            ),
        ),
    });
    assert.equal(s.addFrame(makeFrame(0)).status, 'init');
    for (let k = 1; k <= 5; k++) {
        assert.equal(s.addFrame(makeFrame(k * 20)).status, 'appended');
    }
    let undoCount = 0;
    while (s.undoLast().undone) undoCount++;
    assert.ok(undoCount >= 1 && undoCount <= 2, `expected bounded undo steps under 200KB budget, got ${undoCount}`);
});

test('GNOME 50 Screencast format detection and non-colliding transcode output paths', () => {
    assert.equal(c.detectRecordedFormat('/run/user/1000/snapin-rec/clip-1.mp4'), 'mp4');
    assert.equal(c.detectRecordedFormat('/run/user/1000/snapin-rec/clip-1.webm'), 'webm');
    const mp4In = '/run/user/1000/snapin-rec/clip-1.mp4';
    assert.equal(c.buildTranscodeOutputPath(mp4In, 'gif'), '/run/user/1000/snapin-rec/clip-1-out.gif');
    assert.equal(c.buildTranscodeOutputPath(mp4In, 'webm'), '/run/user/1000/snapin-rec/clip-1-out.webm');
    assert.notEqual(c.buildTranscodeOutputPath(mp4In, 'mp4'), mp4In);
    assert.match(c.buildFfmpegWebmArgs(mp4In, '/run/user/1000/snapin-rec/clip-1-out.webm', 15).join(' '), /libvpx/);
});

test('P1-3: Copy-on-Write AnnotationHistory shares unchanged refs, isolates drafts, and tracks isModified across trimming', () => {
    const mkPen = (id, count) => ({
        id,
        type: 'pen',
        color: '#ff3b30',
        strokeWidth: 3,
        points: Array.from({length: count}, (_, i) => ({x: i, y: i})),
    });
    const init = [mkPen(1, 20)];
    const h = new c.AnnotationHistory(init);
    assert.equal(h.isModified, false);
    assert.equal(h.canUndo, false);

    // Mutating caller input after constructor must not corrupt history
    init[0].points[0].x = 999;
    assert.equal(h.items[0].points[0].x, 0);

    // Copy-on-write: unchanged annotation shares identical object reference across commits
    const firstRef = h.items[0];
    const draft2 = mkPen(2, 50);
    h.commit([...h.items, draft2]);
    assert.equal(h.isModified, true);
    assert.equal(h.items[0], firstRef, 'unchanged committed annotation is shared by reference');
    assert.notEqual(h.items[1], draft2, 'newly committed annotation is defensively cloned');
    draft2.points[0].x = 777;
    assert.equal(h.items[1].points[0].x, 0, 'external draft mutation cannot corrupt committed state');

    // Undo back to initial state resets isModified to false
    h.undo();
    assert.equal(h.isModified, false);
    assert.equal(h.canUndo, false);
    h.redo();
    assert.equal(h.isModified, true);

    // Trimming past snapshots past MAX_HISTORY_SNAPSHOTS (100) keeps isModified === true
    for (let i = 3; i <= 110; i++) {
        h.commit([...h.items, {id: i, type: 'rect', x: i, y: i, width: 10, height: 10, color: '#ff3b30', strokeWidth: 2}]);
    }
    assert.equal(h.isModified, true);
    let undoSteps = 0;
    while (h.undo()) undoSteps++;
    assert.ok(undoSteps <= 100, `past trimmed to budget (${undoSteps})`);
    assert.equal(h.canUndo, false);
    assert.equal(h.isModified, true, 'isModified remains true even when initial snapshot was trimmed from past');
});

test('P1-3: portable bytesToBase64 matches GLib.base64_encode byte-for-byte across edge lengths', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'snapin-b64-'));
    try {
        const script = join(tmp, 'b64.mjs');
        writeFileSync(
            script,
            `import GLib from 'gi://GLib';
import {bytesToBase64, base64ToBytes} from 'file://${join(process.cwd(), 'build/pin/board.js')}';
for (const len of [0, 1, 2, 3, 31, 1024, 65537]) {
    const arr = new Uint8Array(len);
    for (let i = 0; i < len; i++) arr[i] = (i * 131 + 17) & 255;
    const js = bytesToBase64(arr);
    const gl = len > 0 ? GLib.base64_encode(arr) : '';
    if (js !== gl) throw Error('mismatch at len ' + len);
    if (len > 0) {
        const rt = base64ToBytes(js);
        if (!rt || rt.length !== len || rt[0] !== arr[0] || rt[len - 1] !== arr[len - 1]) {
            throw Error('roundtrip failed at len ' + len);
        }
    }
}
print('B64_PARITY_OK');
`,
        );
        const out = execFileSync('gjs', ['-m', script], {encoding: 'utf8'});
        assert.match(out, /B64_PARITY_OK/);
    } finally {
        rmSync(tmp, {recursive: true, force: true});
    }
});

test('Cancelled helper requests never launch a GJS process', () => {
    const module = new URL('../build/platform/process.js', import.meta.url);
    const result = runGjsModule(`
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {communicateSubprocess, streamSubprocessLines} from '${module.href}';
const cancel = new Gio.Cancellable();
cancel.cancel();
const payload = GLib.Bytes.new(new Uint8Array([1]));
let launches = 0;
function launch() {
    launches++;
    throw Error('Unexpected launch');
}
const results = await Promise.allSettled([
    communicateSubprocess(launch, payload, cancel),
    streamSubprocessLines(launch, payload, () => {}, cancel),
]);
print(JSON.stringify([launches, ...results.map(r => r.reason?.message)]));
`);
    assert.deepEqual(JSON.parse(result), [0, 'Canceled', 'Canceled']);
});
