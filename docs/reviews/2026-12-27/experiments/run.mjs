// Run from the repository root against a fresh build of 5d81729, using Node 24.
// No desktop session, installed extension, user settings, clipboard or network is used.
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const here = import.meta.dirname;
const w = 128,
    h = 540,
    maxShift = 64;
const original = readFileSync('build/scroll/model.js', 'utf8');
const start = original.indexOf('    const overlapMad =');
const end = original.indexOf('    const best = refined[0];', start);
if (start < 0 || end <= start) throw Error('Expected the compiled matcher from 5d81729');
const scratch = mkdtempSync(join(tmpdir(), 'snapin-review-'));
const run = (command, args, cwd = scratch) => execFileSync(command, args, { cwd, stdio: 'inherit' });
try {
    writeFileSync(join(scratch, 'package.json'), '{"type":"module"}');
    const sources = {
        original,
        sparse: original
            .replace('const coarseStep = maxDelta > 240 ? 2 : 1;', 'const coarseStep = 1;')
            .replace('overlapMad(d, coarseY)', 'overlapMad(d, Math.max(1, Math.ceil((viewH - d) / 16)))'),
        bounded:
            "import {rankedCandidates} from './candidate.mjs';\n" +
            original.slice(0, start) +
            'const refined = rankedCandidates(prev,next,viewTop,viewH,maxDelta,aStride,bStride,x0,x1,stepX,rowMad,SCROLL_LIMITS);\n' +
            original.slice(end),
        exhaustive:
            original.slice(0, start) +
            `
          const refined=[];
          for(let d=1;d<=maxDelta;d++){
            let sum=0;
            for(let y=0;y<viewH-d;y++){
              sum+=rowMad(prev.data,aStride,viewTop+d+y,next.data,bStride,viewTop+y,x0,x1,stepX);
            }
            refined.push({delta:d,mad:sum/(viewH-d)});
          }
          refined.sort((a,b)=>a.mad-b.mad || a.delta-b.delta);
        ` +
            original.slice(end),
    };
    const match = {};
    for (const [name, source] of Object.entries(sources)) {
        const cwd = join(scratch, name);
        cpSync('build', join(cwd, 'build'), { recursive: true });
        const model = join(cwd, 'build/scroll/model.js');
        copyFileSync(join(here, 'candidate.mjs'), join(cwd, 'build/scroll/candidate.mjs'));
        copyFileSync(join(here, 'bench.mjs'), join(cwd, 'bench.mjs'));
        writeFileSync(model, source);
        match[name] = (await import(pathToFileURL(model))).findScrollOverlap;
    }
    run('bash', [join(here, 'render.sh')], process.cwd());
    copyFileSync(join(here, 'host.mjs'), join(scratch, 'original/host.mjs'));
    run(process.execPath, ['host.mjs', '--isolated'], join(scratch, 'original'));
    for (const block of [1, 8, 24]) {
        const input = series(0x417, block);
        for (const name of ['original', 'sparse', 'bounded']) {
            const stats = { exact: 0, wrong: 0, no_match: 0, ambiguous: 0, unchanged: 0 };
            for (let d = 1; d <= maxShift; d++) {
                const r = match[name](input(0), input(d));
                stats[r.status === 'match' ? (r.delta === d ? 'exact' : 'wrong') : r.status]++;
            }
            console.log('block', block, name, stats);
        }
    }
    compareWithExhaustive(match);
    if (process.argv.includes('--full')) {
        for (const name of ['original', 'sparse', 'bounded']) {
            console.log('GJS', name);
            const cases = [
                'stripe 1920 y 101',
                'stripe 1920 y 100',
                'stripe 3840 y 101',
                'stripe 3840 x 101',
                'text 1920 y 101',
                'text 1920 y 100',
                'gray 960 y 101',
            ];
            if (name === 'original')
                cases.push(
                    'js64',
                    'glib64',
                    'history',
                    'vscroll 1920',
                    'hscroll 1920',
                    'wipe 1920',
                    'diff 1920',
                    'stitch 1920',
                    'vscroll 3840',
                    'hscroll 3840',
                    'stitch 3840',
                );
            for (const args of cases)
                run('gjs', ['-m', 'bench.mjs', ...args.split(' ')], join(scratch, name));
        }
    }
} finally {
    rmSync(scratch, { recursive: true, force: true });
}

function compareWithExhaustive(match) {
    // Equal scores use ascending delta in both versions. Shared filters still need separate ground truth.
    let seed = 0x5817;
    const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
    const counts = {};
    for (let i = 0; i < 256; i++) {
        const width = [47, 79, 80, 100, 120, 128, 192, 271][i % 8];
        const height = 72 + (next() % 120);
        const delta = 1 + (next() % 32);
        const rowstride = width * 4 + 4 * (i % 3);
        const raw = new Uint8Array((height + delta) * rowstride);
        const mode = Math.floor(i / 8) % 4;
        for (let p = 0; p < raw.length; p++) raw[p] = next() >>> (mode === 1 ? 28 : 24);
        if (mode === 2)
            for (let y = 16; y < height + delta; y++)
                raw.copyWithin(y * rowstride, (y - 16) * rowstride, (y - 15) * rowstride);
        const a = { width, height, rowstride, data: raw.subarray(0, height * rowstride) };
        const b = { ...a, data: raw.slice(delta * rowstride) };
        if (mode === 3) for (let p = 0; p < b.data.length; p++) b.data[p] = next() >>> 24;
        const expected = match.exhaustive(a, b);
        counts[expected.status] = (counts[expected.status] ?? 0) + 1;
        assert.deepEqual(match.bounded(a, b), expected, 'exhaustive mismatch in case ' + i);
    }
    console.log('bounded vs exhaustive, 256 pairs', counts);
}
function series(seed, block) {
    let z = seed;
    const data = new Uint8Array(w * (h + maxShift) * 4);
    let v;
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
    return (shift) => ({ width: w, height: h, data: data.subarray(4 * w * shift, 4 * w * (shift + h)) });
}
