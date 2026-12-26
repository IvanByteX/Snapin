#!/usr/bin/env node
// V12-02: Synthetic 60-sample offline OCR benchmark (CER by category + 30-run P95 latency).
// Generates deterministic PNG fixtures in a temporary directory and cleans up automatically.

import {execFileSync} from 'node:child_process';
import {existsSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {homedir, tmpdir} from 'node:os';
import {join} from 'node:path';

function findTesseract() {
    for (const candidate of [
        join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'snapin', 'ocr', 'tesseract'),
        '/usr/bin/tesseract',
        '/usr/local/bin/tesseract',
    ]) {
        if (existsSync(candidate)) return candidate;
    }
    try {
        return execFileSync('which', ['tesseract'], {encoding: 'utf8'}).trim();
    } catch {
        return null;
    }
}

function normalize(s) {
    return s.replace(/\r\n/g, '\n').replace(/\s+/g, ' ').trim();
}

function levenshtein(a, b) {
    const m = a.length, n = b.length;
    if (m === 0) return n;
    if (n === 0) return m;
    let prev = new Uint32Array(n + 1);
    let cur = new Uint32Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
        cur[0] = i;
        const ca = a.charCodeAt(i - 1);
        for (let j = 1; j <= n; j++) {
            const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
            cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        }
        [prev, cur] = [cur, prev];
    }
    return prev[n];
}

function cer(ref, hyp) {
    const r = normalize(ref);
    const h = normalize(hyp);
    if (!r.length) return h.length === 0 ? 0 : 1;
    return levenshtein(r, h) / r.length;
}

const SAMPLES = [
    // 10 Chinese samples
    ...Array.from({length: 10}, (_, i) => ({
        category: 'zh',
        lang: 'chi_sim+eng',
        bg: '#ffffff',
        fg: '#111827',
        font: 'Noto Sans CJK SC 24',
        text: [
            '本地离线文字识别测试样例',
            '桌面截图后直接提取段落内容',
            '所有图像数据均保留在当前设备',
            '支持多屏幕混合缩放与窗口捕捉',
            '快捷键按下后即时冻结画面状态',
            '贴图支持原图分辨率二次标注',
            '滚动长截图自动跳过固定顶栏',
            '内存截图剪贴板锁屏自动清空',
            '高对比度界面与多语言完整适配',
            '保持系统原生截图按键不被抢占',
        ][i],
    })),
    // 10 English samples
    ...Array.from({length: 10}, (_, i) => ({
        category: 'en',
        lang: 'eng',
        bg: '#ffffff',
        fg: '#111827',
        font: 'Sans 24',
        text: [
            'Offline screenshot text recognition benchmark sample.',
            'Capture, annotate, extract text and pin on Wayland.',
            'Zero background clipboard polling or silent file writes.',
            'Native GNOME Shell extension for Ubuntu 24.04 to 26.04.',
            'Press F3 directly to pin without altering the clipboard.',
            'Secondary annotation renders cleanly at original resolution.',
            'Magnetic edge alignment snaps floating reference pins.',
            'Color picker cycles between HEX, RGB and HSL formats.',
            'Manual scrolling capture detects sticky headers reliably.',
            'System Print shortcut is preserved in every workflow.',
        ][i],
    })),
    // 10 Mixed zh+en samples
    ...Array.from({length: 10}, (_, i) => ({
        category: 'mixed',
        lang: 'chi_sim+eng',
        bg: '#ffffff',
        fg: '#111827',
        font: 'Noto Sans CJK SC 22',
        text: [
            'Snapin 支持 Ubuntu 24.04 与 26.04 桌面环境',
            '按下 F1 框选区域，按 Enter 复制 PNG 图片',
            '使用 Alt+F3 打开内存截图剪贴板面板',
            '离线 OCR 基于 Tesseract 5 引擎运行',
            '取色器按 Tab 切换 HEX 与 RGB 格式',
            '贴图按 R 旋转 90 度，按 Ctrl+S 保存',
            '支持 Wayland 混合缩放 4K 150% 与 1080p',
            '按 Ctrl+Z 撤销标注，按 Ctrl+Y 重做操作',
            '可选 AI 整理支持本地 Ollama 与 OpenAI 接口',
            '锁屏后自动清空敏感截图与贴图缓存',
        ][i],
    })),
    // 10 Code samples
    ...Array.from({length: 10}, (_, i) => ({
        category: 'code',
        lang: 'eng',
        bg: '#f8fafc',
        fg: '#0f172a',
        font: 'Monospace 20',
        text: [
            'const total = items.reduce((a, b) => a + b, 0);',
            'export function clamp(v: number, lo: number, hi: number)',
            'if (exitCode !== 0) throw Error("Worker failed");',
            'return { width: 1920, height: 1080, scale: 1.5 };',
            'for (let i = 0; i < list.length; i++) sum += list[i];',
            'const endpoint = baseUrl + "/v1/chat/completions";',
            'assert.deepEqual(snap.guides.length, 2);',
            'pnpm typecheck && pnpm test && pnpm run package',
            'git tag -a v1.2.0 -m "Release Snapin 1.2.0"',
            'SELECT id, width, height FROM captures WHERE ok = 1;',
        ][i],
    })),
    // 10 Dark small-text samples
    ...Array.from({length: 10}, (_, i) => ({
        category: 'dark_small',
        lang: 'eng',
        bg: '#181c24',
        fg: '#f1f5f9',
        font: 'Sans 16',
        text: [
            'Status: Ready on Wayland GNOME Shell 50',
            'Memory budget: 8 items / 24 MiB max',
            'Frame count: 12 frames · 2840 px height',
            'Clipboard preserved during direct F3 pin',
            'Hover pin to zoom, rotate, edit or save',
            'Delayed capture: 3 s countdown active',
            'High contrast focus borders enabled',
            'Offline mode: zero external requests',
            'Pixel readout: rgb(250, 152, 46)',
            'Press Esc at any time to cancel cleanly',
        ][i],
    })),
    // 10 Blank / Redacted samples (expected empty)
    ...Array.from({length: 10}, (_, i) => ({
        category: 'blank_redacted',
        lang: 'eng',
        bg: i % 2 === 0 ? '#ffffff' : '#11161f',
        fg: '#11161f',
        font: 'Sans 20',
        text: '',
        redact: i >= 5,
    })),
];

const engine = findTesseract();
if (!engine) {
    console.error('Tesseract not found in PATH or ~/.local/share/snapin/ocr/tesseract.');
    process.exit(2);
}

const work = mkdtempSync(join(tmpdir(), 'snapin-ocr-bench-'));
try {
    const manifestPath = join(work, 'manifest.json');
    writeFileSync(manifestPath, JSON.stringify(SAMPLES));
    const genScript = join(work, 'render.js');
    writeFileSync(
        genScript,
        `const Cairo = imports.cairo;
const Pango = imports.gi.Pango;
const PangoCairo = imports.gi.PangoCairo;
const GLib = imports.gi.GLib;
const [ok, raw] = GLib.file_get_contents(${JSON.stringify(manifestPath)});
const samples = JSON.parse(new TextDecoder().decode(raw));
function hex(c) {
  const s = c.replace('#', '');
  return [parseInt(s.slice(0,2),16)/255, parseInt(s.slice(2,4),16)/255, parseInt(s.slice(4,6),16)/255];
}
samples.forEach((s, i) => {
  const surf = new Cairo.ImageSurface(Cairo.Format.ARGB32, 860, 120);
  const cr = new Cairo.Context(surf);
  const bg = hex(s.bg);
  cr.setSourceRGB(bg[0], bg[1], bg[2]);
  cr.paint();
  if (s.redact) {
    cr.setSourceRGB(0.06, 0.08, 0.12);
    cr.rectangle(40, 30, 620, 56);
    cr.fill();
  } else if (s.text) {
    const fg = hex(s.fg);
    cr.setSourceRGB(fg[0], fg[1], fg[2]);
    const layout = PangoCairo.create_layout(cr);
    layout.set_font_description(Pango.FontDescription.from_string(s.font));
    layout.set_text(s.text, -1);
    cr.moveTo(32, 38);
    PangoCairo.show_layout(cr, layout);
  }
  surf.flush();
  surf.writeToPNG(${JSON.stringify(work)} + '/s' + i + '.png');
  surf.finish();
});
`,
    );
    execFileSync('gjs', [genScript], {stdio: 'inherit'});

    const stats = {};
    const times = [];
    for (let i = 0; i < SAMPLES.length; i++) {
        const s = SAMPLES[i];
        const png = join(work, `s${i}.png`);
        const t0 = performance.now();
        const out = execFileSync(engine, [png, 'stdout', '-l', s.lang, '--psm', '6'], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        });
        const dt = performance.now() - t0;
        if (i >= 5 && times.length < 30) times.push(dt);
        const err = cer(s.text, out);
        (stats[s.category] ??= []).push(err);
    }

    times.sort((a, b) => a - b);
    const p95 = times[Math.min(times.length - 1, Math.floor(times.length * 0.95))];
    console.log(`Engine: ${engine}`);
    console.log(`Samples: ${SAMPLES.length} (6 categories x 10)`);
    for (const [cat, errs] of Object.entries(stats)) {
        const avg = (errs.reduce((a, b) => a + b, 0) / errs.length) * 100;
        console.log(`  ${cat.padEnd(15)} avg CER = ${avg.toFixed(2)}%`);
    }
    console.log(`Warmed 30-run P95 latency: ${p95.toFixed(1)} ms`);
} finally {
    rmSync(work, {recursive: true, force: true});
}
