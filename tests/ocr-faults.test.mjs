import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

const GJS_BIN = execFileSync('sh', ['-c', 'command -v gjs'], {encoding: 'utf8'}).trim();

function runGjsModule(code, env = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'snapin-ocr-fault-'));
    const script = join(dir, 'run.mjs');
    writeFileSync(script, code);
    try {
        return execFileSync(GJS_BIN, ['-m', script], {
            encoding: 'utf8',
            env: {...process.env, ...env},
            timeout: 20_000,
        }).trim();
    } finally {
        rmSync(dir, {recursive: true, force: true});
    }
}

test('OCR fault injection: missing engine, single language pack, non-zero exit, empty, oversized, and 20x rapid cancel without leaked processes', () => {
    const work = mkdtempSync(join(tmpdir(), 'snapin-fake-tess-'));
    const fakeBinDir = join(work, 'bin');
    const emptyBinDir = join(work, 'empty-bin');
    const pidLog = join(work, 'pids.log');
    const ocrModuleUrl = 'file://' + resolve('build/platform/ocr.js');

    try {
        execFileSync('mkdir', ['-p', fakeBinDir, emptyBinDir]);
        const fakeTess = join(fakeBinDir, 'tesseract');
        writeFileSync(
            fakeTess,
            `#!/bin/sh
mode="\${SNAPIN_FAKE_TESS_MODE:-ok}"
if [ "$1" = "--list-langs" ]; then
  if [ "$mode" = "probe_fail" ]; then exit 2; fi
  echo "List of available languages:"
  if [ "$mode" = "eng_only" ]; then
    echo "eng"
  else
    echo "eng"
    echo "chi_sim"
  fi
  exit 0
fi
echo "$$" >> ${JSON.stringify(pidLog)}
if [ "$mode" = "hang" ]; then sleep 30; exit 0; fi
cat >/dev/null
if [ "$mode" = "crash" ]; then exit 3; fi
if [ "$mode" = "empty" ]; then printf "  \\n\\f"; exit 0; fi
if [ "$mode" = "oversized" ]; then head -c 1100000 /dev/zero | tr '\\0' 'A'; exit 0; fi
printf "Mock OCR Result\\n"
`,
        );
        chmodSync(fakeTess, 0o755);

        // 1. Missing binary (empty PATH + empty XDG_DATA_HOME)
        const missingOut = runGjsModule(
            `import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {probeOcr} from ${JSON.stringify(ocrModuleUrl)};
const loop = new GLib.MainLoop(null, false);
probeOcr(new Gio.Cancellable()).then(r => { print(JSON.stringify(r)); loop.quit(); });
loop.run();`,
            {PATH: emptyBinDir, XDG_DATA_HOME: join(work, 'no-data')},
        );
        assert.deepEqual(JSON.parse(missingOut), {status: 'missing'});

        // 2. Single language pack, crash, empty, oversized, and 20 consecutive cancellations
        const suiteOut = runGjsModule(
            `import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {recognize} from ${JSON.stringify(ocrModuleUrl)};
const loop = new GLib.MainLoop(null, false);
const img = async () => GLib.Bytes.new(new Uint8Array([137, 80, 78, 71]));
const results = {};

async function main() {
    GLib.setenv('SNAPIN_FAKE_TESS_MODE', 'eng_only', true);
    results.singlePack = await recognize(img, 'chi_sim+eng', new Gio.Cancellable());

    GLib.setenv('SNAPIN_FAKE_TESS_MODE', 'crash', true);
    results.crash = await recognize(img, 'eng', new Gio.Cancellable());

    GLib.setenv('SNAPIN_FAKE_TESS_MODE', 'empty', true);
    results.empty = await recognize(img, 'eng', new Gio.Cancellable());

    GLib.setenv('SNAPIN_FAKE_TESS_MODE', 'oversized', true);
    results.oversized = await recognize(img, 'eng', new Gio.Cancellable());

    GLib.setenv('SNAPIN_FAKE_TESS_MODE', 'hang', true);
    let cancelFailures = 0;
    for (let i = 0; i < 20; i++) {
        const job = new Gio.Cancellable();
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 25, () => { job.cancel(); return GLib.SOURCE_REMOVE; });
        const res = await recognize(img, 'eng', job);
        if (res.status !== 'failed') cancelFailures++;
    }
    results.cancelFailures = cancelFailures;
    print(JSON.stringify(results));
    loop.quit();
}
main().catch(e => { printerr(String(e)); loop.quit(); });
loop.run();`,
            {PATH: `${fakeBinDir}:/usr/bin:/bin`, XDG_DATA_HOME: join(work, 'no-data')},
        );

        const parsed = JSON.parse(suiteOut);
        assert.deepEqual(parsed.singlePack, {status: 'languages', packs: ['eng']});
        assert.deepEqual(parsed.crash, {status: 'failed'});
        assert.deepEqual(parsed.empty, {status: 'empty'});
        assert.deepEqual(parsed.oversized, {status: 'large'});
        assert.equal(parsed.cancelFailures, 0);

        // Give OS a brief moment to reap terminated children, then verify ZERO recorded fake tesseract PIDs remain alive.
        const pids = readFileSync(pidLog, 'utf8')
            .trim()
            .split('\n')
            .filter(Boolean)
            .map(Number);
        assert.ok(pids.length >= 20, `expected >= 20 spawned fake tesseract processes, got ${pids.length}`);
        let alive = 0;
        for (const pid of pids) {
            try {
                process.kill(pid, 0);
                alive++;
            } catch {
                // ESRCH = cleanly terminated.
            }
        }
        assert.equal(alive, 0, `leaked ${alive} fake tesseract process(es) after 20 rapid cancellations`);
    } finally {
        rmSync(work, {recursive: true, force: true});
    }
});
