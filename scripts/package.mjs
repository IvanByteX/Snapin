import { mkdirSync, rmSync, readFileSync, writeFileSync, copyFileSync, cpSync, statSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const egoMode = process.argv.includes('--ego');
const { uuid, 'version-name': version } = JSON.parse(readFileSync('metadata.json', 'utf8'));
const suffix = egoMode ? '.ego.zip' : '.shell-extension.zip';
const name = uuid + suffix;
const outDir = 'dist/v' + version + '/';
mkdirSync(outDir, { recursive: true });
rmSync(outDir + name, { force: true });

const stageDir = egoMode ? 'build-ego' : 'build';
if (egoMode) {
    rmSync(stageDir, { force: true, recursive: true });
    cpSync('build', stageDir, { recursive: true });
    // EGO review guidelines (GNOME 44+ / gnome-extensions pack):
    // 1. Do not bundle precompiled schemas/gschemas.compiled (EGO compiles .gschema.xml server-side).
    // 2. Do not bundle runtime-unused barrel files (core/index.js is for external Snapin-Desktop SDK).
    // 3. Keep standard locale/<lang>/LC_MESSAGES/snapin.mo.
    rmSync(join(stageDir, 'schemas', 'gschemas.compiled'), { force: true });
    rmSync(join(stageDir, 'core'), { force: true, recursive: true });
}

// Deterministic sorted file list for reproducible builds
function collectFiles(dir, prefix = '') {
    const out = [];
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) out.push(...collectFiles(join(dir, entry.name), rel));
        else out.push(rel);
    }
    return out;
}

const files = collectFiles(stageDir);
execFileSync('zip', ['-q', '-X', '../' + outDir + name, ...files], { cwd: stageDir });
if (egoMode) rmSync(stageDir, { force: true, recursive: true });

const archivePath = outDir + name;
const sizeBytes = statSync(archivePath).size;
if (egoMode && sizeBytes > 266_240) {
    throw Error(`EGO archive exceeds 260 KiB budget (${sizeBytes} bytes): ${archivePath}`);
}

if (!egoMode) {
    copyFileSync(archivePath, 'dist/' + name);
}

// Update SHA256SUMS for all archives present in dist/v<version>/
const archives = readdirSync(outDir)
    .filter((f) => f.endsWith('.zip'))
    .sort();
const manifest = archives
    .map((f) => `${createHash('sha256').update(readFileSync(join(outDir, f))).digest('hex')}  ${f}\n`)
    .join('');
writeFileSync(join(outDir, 'SHA256SUMS'), manifest);
console.log(`PACKAGED ${archivePath} (${(sizeBytes / 1024).toFixed(1)} KiB)`);
