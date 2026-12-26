import test from 'node:test';
import assert from 'node:assert/strict';
import {
    availableLanguagesLabel,
    decodeResult,
    fallbackLanguage,
    languageLabel,
    languages,
    ocrLanguage,
    placeResult,
    resultMonitor,
} from '../build/ocr/model.js';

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
    assert.equal(ocrLanguage('jpn+eng'), 'jpn+eng');
    assert.equal(ocrLanguage('unknown'), 'chi_sim+eng');
    const id = s => s;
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
