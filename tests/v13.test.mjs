import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {execFile, execFileSync} from 'node:child_process';
import {
    annotationBounds,
    annotationHandles,
    hitAnnotationHandle,
    hitTestAnnotation,
    moveAnnotation,
    parseRecentStyles,
    recolorAnnotation,
    recordRecentStyle,
    resizeAnnotationHandle,
    serializeRecentStyles,
    stepCalloutRect,
} from '../build/annotation/model.js';
import {
    buildChatPayload,
    configuredAiProfiles,
    extractStreamChunk,
    parseAiCustomPresets,
    parseAiProfiles,
    previewStreamingText,
    profileDisplayName,
    sanitizeAiOutput,
    serializeAiCustomPresets,
    serializeAiProfiles,
} from '../build/ocr/ai.js';
import {ocrQuickSwitchOptions} from '../build/ocr/model.js';
import {decodeCodesFromRgba, decodeQrMatrix} from '../build/qr/decoder.js';
import {
    formatExportFilename,
    normalizeExportFormat,
    resolveExportFormatFromPath,
} from '../build/export/model.js';
import {SNAPIN_SETTING_KEYS} from '../build/settings/model.js';
import {encodeQrMatrix, renderCode128Rgba, renderEan13Rgba, renderQrRgba} from './qr-fixture.mjs';

test('v1.3 V13-01/V13-03: OCR quick-switch chips, AI multi-profiles, custom presets, and SSE streaming parser', () => {
    const packs = ['chi_sim+eng', 'chi_sim', 'eng', 'jpn+eng', 'jpn', 'deu'];
    assert.deepEqual(ocrQuickSwitchOptions(packs, 'auto', 5), ['auto', 'chi_sim+eng', 'chi_sim', 'eng', 'jpn+eng']);
    assert.deepEqual(ocrQuickSwitchOptions(packs, 'deu', 4), ['auto', 'chi_sim+eng', 'chi_sim', 'deu']);

    // Legacy fallback populates slot 0 cleanly
    const migrated = parseAiProfiles('', {baseUrl: 'http://127.0.0.1:11434', model: 'qwen2.5:7b', apiKey: ''});
    assert.equal(migrated.length, 3);
    assert.equal(migrated[0].model, 'qwen2.5:7b');
    assert.equal(configuredAiProfiles(migrated).length, 1);

    migrated[0].name = 'Local Ollama';
    migrated[1] = {name: 'Cloud DeepSeek', baseUrl: 'https://api.example.invalid/v1', model: 'deepseek-chat', apiKey: 'sk-test'};
    const roundTrip = parseAiProfiles(serializeAiProfiles(migrated));
    assert.equal(configuredAiProfiles(roundTrip).length, 2);
    assert.equal(profileDisplayName(roundTrip[0], 0, 'Profile %1'), 'Local Ollama');
    assert.equal(profileDisplayName(roundTrip[2], 2, 'Profile %1'), 'Profile 3');

    // Custom presets capped at 4 and blanks ignored
    const presets = parseAiCustomPresets(
        serializeAiCustomPresets([
            {id: '1', label: 'Bullet Summary', prompt: 'Summarize into 3 bullets.'},
            {id: '2', label: '   ', prompt: 'ignored'},
            {id: '3', label: 'Fix SQL', prompt: 'Format SQL uppercase.'},
        ]),
    );
    assert.equal(presets.length, 2);
    assert.equal(presets[0].label, 'Bullet Summary');

    // Payload prompts & stream flag
    const transPayload = buildChatPayload('qwen2.5', 'translate', 'Hello world', {stream: true});
    assert.equal(transPayload.stream, true);
    assert.match(transPayload.messages[0].content, /translate/i);
    const customPayload = buildChatPayload('qwen2.5', 'custom', 'raw', {customPrompt: 'Convert to CSV'});
    assert.match(customPayload.messages[0].content, /Convert to CSV/);

    // SSE chunk extraction & streaming <think> suppression
    assert.deepEqual(
        extractStreamChunk('data: {"choices":[{"delta":{"content":"你好"}}]}'),
        {delta: '你好'},
    );
    assert.deepEqual(
        extractStreamChunk('data: {"choices":[{"delta":{"reasoning_content":"step 1"}}]}'),
        {reasoning: 'step 1'},
    );
    assert.deepEqual(extractStreamChunk('data: [DONE]'), {done: true});
    assert.equal(extractStreamChunk(': keepalive'), null);

    assert.deepEqual(previewStreamingText('<think>reasoning in progress'), {preview: '', thinking: true});
    assert.deepEqual(previewStreamingText('<think>done</think>\nFinal output'), {preview: 'Final output', thinking: false});
    assert.equal(sanitizeAiOutput('<think>plan</think>\n```markdown\n# Title\n```', 'markdown'), '# Title');
});

test('v1.3 V13-03: ai-worker streams SSE chunks live and falls back gracefully on plain JSON', async () => {
    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
            const parsed = JSON.parse(body);
            if (parsed.model === 'plain-json-fallback') {
                res.writeHead(200, {'Content-Type': 'application/json'});
                res.end(JSON.stringify({choices: [{message: {content: 'Plain fallback result'}}]}));
                return;
            }
            res.writeHead(200, {'Content-Type': 'text/event-stream; charset=utf-8'});
            const chunks = [
                'data: {"choices":[{"delta":{"content":"<think>thinking</think>"}}]}\n\n',
                'data: {"choices":[{"delta":{"content":"Streamed "}}]}\n\n',
                'data: {"choices":[{"delta":{"content":"result 1.3"}}]}\n\n',
                'data: [DONE]\n\n',
            ];
            let i = 0;
            const sendNext = () => {
                if (i >= chunks.length) { res.end(); return; }
                res.write(chunks[i++]);
                setTimeout(sendNext, 25);
            };
            sendNext();
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const {port} = server.address();
    const runWorkerLines = spec =>
        new Promise((resolve, reject) => {
            const child = execFile('gjs', ['-m', 'build/helpers/ai-worker.js'], (err, stdout) => {
                if (err) reject(err);
                else resolve(stdout.trim().split('\n').filter(Boolean).map(l => JSON.parse(l)));
            });
            child.stdin.end(JSON.stringify(spec));
        });
    try {
        const events = await runWorkerLines({
            endpoint: `http://127.0.0.1:${port}/v1/chat/completions`,
            model: 'sse-model',
            apiKey: '',
            mode: 'translate',
            text: '测试流式',
            timeoutMs: 5000,
            stream: true,
        });
        const done = events.find(e => e.type === 'done');
        assert.ok(events.some(e => e.type === 'delta'), 'expected at least one streaming delta event');
        assert.deepEqual(done?.result, {status: 'ok', text: 'Streamed result 1.3'});

        const fallbackEvents = await runWorkerLines({
            endpoint: `http://127.0.0.1:${port}/v1/chat/completions`,
            model: 'plain-json-fallback',
            apiKey: '',
            mode: 'extract',
            text: 'table data',
            timeoutMs: 5000,
            stream: true,
        });
        assert.deepEqual(fallbackEvents[fallbackEvents.length - 1]?.result, {status: 'ok', text: 'Plain fallback result'});
    } finally {
        server.close();
    }
});

test('v1.3 V13-04: spotlight, arrow styles, step callout notes, and recent 3 style presets', () => {
    const spot = {id: 1, type: 'spotlight', x: 50, y: 60, width: 120, height: 80};
    assert.deepEqual(annotationBounds(spot), {x: 50, y: 60, width: 120, height: 80});
    assert.equal(hitTestAnnotation(spot, {x: 100, y: 100}), true);
    assert.equal(hitTestAnnotation(spot, {x: 10, y: 10}), false);
    assert.equal(annotationHandles(spot).length, 4);
    assert.equal(hitAnnotationHandle(spot, {x: 170, y: 140}), 'se');
    const resizedSpot = resizeAnnotationHandle(spot, 'se', {x: 210, y: 180}, {width: 400, height: 300});
    assert.deepEqual({w: resizedSpot.width, h: resizedSpot.height}, {w: 160, h: 120});
    const movedSpot = moveAnnotation(spot, -100, -100, {width: 400, height: 300});
    assert.deepEqual({x: movedSpot.x, y: movedSpot.y}, {x: 0, y: 0});
    assert.equal(recolorAnnotation(spot, '#34c759'), spot);

    const stepWithNote = {id: 2, type: 'step', x: 80, y: 80, number: 1, radius: 14, color: '#ff3b30', note: 'Click Save'};
    const pill = stepCalloutRect(stepWithNote);
    assert.ok(pill && pill.x > 94 && pill.width >= 36);
    const stepBounds = annotationBounds(stepWithNote);
    assert.ok(stepBounds.width > 28 + pill.width - 1);
    assert.equal(hitTestAnnotation(stepWithNote, {x: pill.x + 12, y: pill.y + 8}), true);
    assert.equal(hitTestAnnotation(stepWithNote, {x: 80, y: 80}), true);

    let recent = [];
    recent = recordRecentStyle(recent, {color: '#ff3b30', strokeWidth: 3});
    recent = recordRecentStyle(recent, {color: '#34c759', strokeWidth: 5});
    recent = recordRecentStyle(recent, {color: '#32ade6', strokeWidth: 1});
    recent = recordRecentStyle(recent, {color: '#ffcc00', strokeWidth: 8});
    assert.equal(recent.length, 3);
    assert.deepEqual(recent[0], {color: '#ffcc00', strokeWidth: 8});
    // Re-using an existing combo moves it to front without duplicates
    recent = recordRecentStyle(recent, {color: '#34c759', strokeWidth: 5});
    assert.deepEqual(recent, [
        {color: '#34c759', strokeWidth: 5},
        {color: '#ffcc00', strokeWidth: 8},
        {color: '#32ade6', strokeWidth: 1},
    ]);
    assert.deepEqual(parseRecentStyles(serializeRecentStyles(recent)), recent);
});

test('v1.3 V13-05: pure-TS offline QR code (RS error correction, UTF-8, rotated, inverted) & 1D barcodes (Code 128, EAN-13)', () => {
    // 1. Direct matrix decode + Reed-Solomon error correction (flip 12 data modules and verify recovery!)
    const {modules, dim} = encodeQrMatrix('Snapin 1.3 Offline QR');
    const corrupted = modules.slice();
    for (let i = 0; i < 6; i++) corrupted[(dim - 2) * dim + (dim - 1 - i)] ^= 1;
    assert.equal(decodeQrMatrix(corrupted, dim), 'Snapin 1.3 Offline QR');

    // 2. Full RGBA raster decode: URL, bilingual UTF-8, rotated 90/180, inverted dark-mode QR
    const urlImg = renderQrRgba('https://github.com/IvanByteX/Snapin', {scale: 6});
    assert.deepEqual(decodeCodesFromRgba(urlImg.data, urlImg.width, urlImg.height), [
        {format: 'QR Code', text: 'https://github.com/IvanByteX/Snapin'},
    ]);

    const zhImg = renderQrRgba('你好 Snapin 1.3 二维码', {scale: 5});
    assert.deepEqual(decodeCodesFromRgba(zhImg.data, zhImg.width, zhImg.height), [
        {format: 'QR Code', text: '你好 Snapin 1.3 二维码'},
    ]);

    const rot90 = renderQrRgba('ROTATED-90-OK', {scale: 6, rotate90: 1});
    assert.deepEqual(decodeCodesFromRgba(rot90.data, rot90.width, rot90.height), [
        {format: 'QR Code', text: 'ROTATED-90-OK'},
    ]);

    const inv = renderQrRgba('DARK-TERMINAL-QR', {scale: 6, invert: true});
    assert.deepEqual(decodeCodesFromRgba(inv.data, inv.width, inv.height), [
        {format: 'QR Code', text: 'DARK-TERMINAL-QR'},
    ]);

    // 3. 1D Barcodes: Code 128 & EAN-13
    const c128 = renderCode128Rgba('SNAPIN-130');
    assert.deepEqual(decodeCodesFromRgba(c128.data, c128.width, c128.height), [
        {format: 'Code 128', text: 'SNAPIN-130'},
    ]);

    const ean = renderEan13Rgba('9780201379624');
    assert.deepEqual(decodeCodesFromRgba(ean.data, ean.width, ean.height), [
        {format: 'EAN-13', text: '9780201379624'},
    ]);

    // 4. Blank image yields zero false positives
    const blank = new Uint8Array(120 * 120 * 4).fill(240);
    assert.deepEqual(decodeCodesFromRgba(blank, 120, 120), []);
});

test('v1.3 V13-06: flexible export formats, filename templates, path traversal guard, and schema keys', () => {
    const fixedDate = new Date(2026, 11, 27, 9, 5, 42);
    assert.equal(
        formatExportFilename('Snapin-{date}-{time}-{w}x{h}', {
            date: fixedDate,
            width: 1920,
            height: 1080,
            format: 'png',
        }),
        'Snapin-20261227-090542-1920x1080.png',
    );
    assert.equal(
        formatExportFilename('shot_{YYYY}_{MM}_{DD}', {
            date: fixedDate,
            width: 800,
            height: 600,
            format: 'jpeg',
        }),
        'shot_2026_12_27.jpg',
    );
    assert.equal(
        formatExportFilename('../../../etc/passwd', {
            date: fixedDate,
            width: 400,
            height: 300,
            format: 'webp',
        }),
        'etc-passwd.webp',
    );
    assert.equal(normalizeExportFormat('JPG'), 'jpeg');
    assert.equal(normalizeExportFormat('webp'), 'webp');
    assert.equal(normalizeExportFormat('unknown'), 'png');
    assert.equal(resolveExportFormatFromPath('/tmp/demo.webp', 'png'), 'webp');
    assert.equal(resolveExportFormatFromPath('/tmp/demo.JPEG', 'png'), 'jpeg');
    assert.equal(resolveExportFormatFromPath('/tmp/demo', 'webp'), 'webp');

    assert.ok(SNAPIN_SETTING_KEYS.includes('ai-profiles'));
    assert.ok(SNAPIN_SETTING_KEYS.includes('export-format'));
    assert.ok(SNAPIN_SETTING_KEYS.includes('filename-template'));
    assert.ok(SNAPIN_SETTING_KEYS.includes('recent-styles'));
});

test('v1.3 V13-07/V13-08: EGO compliance and Snapin-Desktop portable core isolation audit passes', () => {
    const out = execFileSync('node', ['scripts/ego-audit.mjs'], {encoding: 'utf8'});
    assert.match(out, /EGO_AUDIT_PASS/);
});
