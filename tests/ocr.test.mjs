import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {execFile} from 'node:child_process';
import {
    availableLanguagesLabel,
    decodeResult,
    fallbackLanguage,
    languageLabel,
    languages,
    ocrLanguage,
    placeResult,
    resolveTesseractLanguage,
    resolvedAutoLabel,
    resultMonitor,
    visibleOcrOptions,
} from '../build/ocr/model.js';
import {formatMarkdown, formatParagraphs} from '../build/ocr/format.js';
import {buildChatEndpoint, buildChatPayload, extractChatContent, isAiConfigured} from '../build/ocr/ai.js';

test('OCR requires exact language names and offers only installed options', () => {
    assert.deepEqual(languages('List of available languages (2):\neng\nchi_sim\n'), [
        'chi_sim+eng',
        'chi_sim',
        'eng',
    ]);
    assert.deepEqual(languages('chi_sim_vert\neng\n'), ['eng']);
    assert.deepEqual(languages('osd\n'), []);
    assert.deepEqual(languages('eng\njpn\nkor\ndeu\n'), [
        'eng',
        'jpn+eng',
        'jpn',
        'kor+eng',
        'kor',
        'deu+eng',
        'deu',
    ]);
    assert.equal(ocrLanguage('auto'), 'auto');
    assert.equal(ocrLanguage('jpn+eng'), 'jpn+eng');
    assert.equal(ocrLanguage('unknown'), 'auto');
    const id = s => s;
    const zhEn = languages('chi_sim\neng\n');
    assert.deepEqual(visibleOcrOptions(zhEn, 'auto'), ['auto', 'chi_sim+eng', 'chi_sim', 'eng']);
    assert.deepEqual(visibleOcrOptions(zhEn, 'jpn+eng'), ['auto', 'chi_sim+eng', 'chi_sim', 'eng', 'jpn+eng']);
    assert.equal(resolveTesseractLanguage('auto', zhEn, 'en_US'), 'chi_sim+eng');
    assert.equal(resolveTesseractLanguage('auto', languages('eng\n'), 'zh_CN'), 'eng');
    assert.equal(resolveTesseractLanguage('auto', languages('chi_sim\neng\njpn\n'), 'ja_JP'), 'jpn+chi_sim+eng');
    assert.equal(resolvedAutoLabel(zhEn, id, 'en_US'), 'Simplified Chinese + English');
    assert.equal(
        availableLanguagesLabel(languages('chi_sim\neng\njpn\n'), id),
        'Simplified Chinese + English, Japanese',
    );
    assert.equal(availableLanguagesLabel(languages('jpn\neng\n'), id), 'Japanese + English');
    assert.equal(fallbackLanguage('jpn+eng', ['jpn']), 'jpn');
    assert.equal(fallbackLanguage('jpn+eng', ['chi_sim', 'eng']), 'eng');
    assert.equal(languageLabel('kor+eng', id), 'Korean + English');
});

test('OCR preserves indentation, code spaces and UTF-8, discards page separators and empty output', () => {
    const decode = (s) => decodeResult(new TextEncoder().encode(s));
    assert.deepEqual(decode('你好  ABC\r\n  return 2\n\f'), {status: 'ok', text: '你好  ABC\n  return 2'});
    assert.deepEqual(decode(' \n\f'), {status: 'empty'});
});

test('OCR panel follows the greatest visible overlap, flips above, and avoids the gap', () => {
    const a = {x: 0, y: 0, width: 2560, height: 1440},
        b = {x: 2560, y: 0, width: 1920, height: 1080};
    const r = {x: 2500, y: 870, width: 800, height: 315};
    assert.equal(resultMonitor(r, [a, b]), b);
    assert.deepEqual(placeResult(r, b, 510, 250), {x: 2645, y: 606});
    assert.deepEqual(placeResult({...r, x: 4400, y: 10, height: 80}, b, 510, 250), {x: 3960, y: 104});
    assert.deepEqual(placeResult(a, a, 510, 250), {x: 1025, y: 1180});
});

test('OCR paragraph cleanup fixes Chinese/English wraps and keeps code indentation, tables, numbers and URLs intact', () => {
    const raw = [
        '截 图 文 字 提 取 在 跨 行 时',
        '会自动合并为完整段落，数字 3.14、1e-4 和 2026-12-27 保持不变。',
        '',
        'Offline recogni-',
        'tion keeps https://example.com/a/b as plain text.',
        '',
        'function calc(x) {',
        '  const y = x + 2;',
        '  return y;',
        '}',
        '',
        '项目      耗时 ms    通过率',
        'F1 冻结   17.20     100%',
        '1080p 贴图  18.08     100%',
    ].join('\n');

    const cleaned = formatParagraphs(raw);
    assert.ok(cleaned.includes('截图文字提取在跨行时会自动合并为完整段落，数字 3.14、1e-4 和 2026-12-27 保持不变。'));
    assert.ok(cleaned.includes('Offline recognition keeps https://example.com/a/b as plain text.'));
    assert.ok(cleaned.includes('function calc(x) {\n  const y = x + 2;\n  return y;\n}'));
    assert.ok(cleaned.includes('项目  耗时 ms  通过率\nF1 冻结  17.20  100%'));

    const md = formatMarkdown(raw);
    assert.ok(md.includes('```\nfunction calc(x) {\n  const y = x + 2;\n  return y;\n}\n```'));
    assert.ok(md.includes('| 项目 | 耗时 ms | 通过率 |\n| --- | --- | --- |\n| F1 冻结 | 17.20 | 100% |\n| 1080p 贴图 | 18.08 | 100% |'));
    // Plain text URLs are never auto-linked or executed.
    assert.ok(md.includes('https://example.com/a/b') && !md.includes('[https://example.com/a/b]'));
    // Repeated Markdown formatting stays idempotent.
    assert.equal(formatMarkdown(md), md);
});

test('AI endpoint normalization, config validation and response extraction handle local and cloud providers', () => {
    assert.equal(buildChatEndpoint('http://127.0.0.1:11434'), 'http://127.0.0.1:11434/v1/chat/completions');
    assert.equal(buildChatEndpoint('http://127.0.0.1:11434/v1/'), 'http://127.0.0.1:11434/v1/chat/completions');
    assert.equal(
        buildChatEndpoint('https://dashscope.aliyuncs.com/compatible-mode/v1'),
        'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
    );
    assert.equal(
        buildChatEndpoint('https://example.local/custom/chat/completions'),
        'https://example.local/custom/chat/completions',
    );
    assert.equal(buildChatEndpoint('file:///etc/passwd'), null);
    assert.equal(buildChatEndpoint(''), null);

    assert.equal(isAiConfigured({enabled: true, baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b', apiKey: ''}), true);
    assert.equal(isAiConfigured({enabled: false, baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b', apiKey: ''}), false);
    assert.equal(isAiConfigured({enabled: true, baseUrl: 'http://127.0.0.1:11434/v1', model: '  ', apiKey: ''}), false);

    assert.equal(
        extractChatContent(JSON.stringify({choices: [{message: {content: '<think>plan</think>\n整理后的正文'}}]}), 'tidy'),
        '整理后的正文',
    );
    assert.equal(
        extractChatContent(
            JSON.stringify({choices: [{message: {content: '```markdown\n| A | B |\n| --- | --- |\n| 1 | 2 |\n```'}}]}),
            'markdown',
        ),
        '| A | B |\n| --- | --- |\n| 1 | 2 |',
    );
    assert.equal(
        extractChatContent(
            JSON.stringify({choices: [{message: {content: '', reasoning_content: 'We should reply OK'}}]}),
            'test',
        ),
        'OK',
    );
    assert.equal(
        extractChatContent(
            JSON.stringify({choices: [{message: {content: '', reasoning_content: 'Only thinking'}}]}),
            'tidy',
        ),
        null,
    );
    assert.equal(buildChatPayload('qwen2.5', 'test', 'ping').max_tokens, 128);
});

test('ai-worker subprocess talks OpenAI chat completions over Soup 3.0 to a local loopback server', async () => {
    let lastAuth = '';
    let lastModel = '';
    const server = http.createServer((req, res) => {
        lastAuth = req.headers.authorization ?? '';
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
            const parsed = JSON.parse(body);
            lastModel = parsed.model;
            if (lastAuth === 'Bearer bad-key') {
                res.writeHead(401, {'Content-Type': 'application/json'});
                res.end(JSON.stringify({error: 'unauthorized'}));
                return;
            }
            res.writeHead(200, {'Content-Type': 'application/json'});
            res.end(JSON.stringify({choices: [{message: {content: '# 整理结果\n\n第一段完整文字。'}}]}));
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const {port} = server.address();
    const runWorker = spec =>
        new Promise((resolve, reject) => {
            const child = execFile('gjs', ['-m', 'build/helpers/ai-worker.js'], (err, stdout) => {
                if (err) reject(err);
                else resolve(JSON.parse(stdout));
            });
            child.stdin.end(JSON.stringify(spec));
        });
    try {
        const ok = await runWorker({
            endpoint: `http://127.0.0.1:${port}/v1/chat/completions`,
            model: 'local-test-model',
            apiKey: 'secret-token',
            mode: 'markdown',
            text: '原 始 断 行\n文字',
            timeoutMs: 5000,
        });
        assert.deepEqual(ok, {status: 'ok', text: '# 整理结果\n\n第一段完整文字。'});
        assert.equal(lastAuth, 'Bearer secret-token');
        assert.equal(lastModel, 'local-test-model');

        const authErr = await runWorker({
            endpoint: `http://127.0.0.1:${port}/v1/chat/completions`,
            model: 'local-test-model',
            apiKey: 'bad-key',
            mode: 'tidy',
            text: 'hello',
            timeoutMs: 5000,
        });
        assert.deepEqual(authErr, {status: 'auth', code: 401});
    } finally {
        server.close();
    }
});
