import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

// Automated 20-rule extensions.gnome.org (EGO) review compliance + Snapin-Desktop portable core audit.
const errors = [];
const warnings = [];

const fail = (msg) => errors.push(msg);
const warn = (msg) => warnings.push(msg);

// 1. Metadata validation
const meta = JSON.parse(readFileSync('metadata.json', 'utf8'));
for (const key of ['uuid', 'name', 'description', 'shell-version', 'settings-schema', 'gettext-domain', 'url']) {
    if (!meta[key]) fail(`metadata.json missing required field: ${key}`);
}
if (!/^[a-z0-9._-]+@[a-z0-9._-]+$/i.test(meta.uuid ?? '')) {
    fail(`metadata.json invalid uuid format: ${meta.uuid}`);
}
if (/@gnome\.org$/i.test(meta.uuid ?? '') || /\.local$/i.test(meta.uuid ?? '')) {
    fail(`metadata.json uuid must not use @gnome.org or .local domain for EGO: ${meta.uuid}`);
}
if (!String(meta['settings-schema'] ?? '').startsWith('org.gnome.shell.extensions.')) {
    fail(`metadata.json settings-schema must start with org.gnome.shell.extensions.: ${meta['settings-schema']}`);
}
if (!Array.isArray(meta['shell-version']) || meta['shell-version'].some((v) => !/^\d{2}$/.test(String(v)))) {
    fail('metadata.json shell-version must contain numeric major versions (e.g. "46".."50")');
}
if (Array.isArray(meta['session-modes']) && meta['session-modes'].includes('unlock-dialog')) {
    fail('metadata.json must not request unlock-dialog session mode');
}
if (!String(meta.url ?? '').startsWith('https://')) {
    fail('metadata.json url must be an https:// repository URL');
}

if (!/clipboard/i.test(meta.description) || !/AI/.test(meta.description)) {
    fail('metadata.json must disclose clipboard access and optional AI use');
}

// 2. Source code EGO compliance checks
const srcFiles = readdirSync('src', { recursive: true })
    .filter((f) => f.endsWith('.ts'))
    .map((f) => 'src/' + f)
    .sort();

const SHELL_ONLY_IMPORTS = /\bfrom\s+['"](?:resource:\/\/\/org\/gnome\/shell\/|gi:\/\/(?:Meta|Shell|St|Clutter|Cogl))['"]/;
const GTK_IMPORTS = /\bfrom\s+['"]gi:\/\/(?:Gtk|Adw|Gdk)(?:\?[^'"]*)?['"]/;

for (const file of srcFiles) {
    const content = readFileSync(file, 'utf8');
    if (/\.load_contents\s*\(|\bGLib\.file_get_contents\s*\(/.test(content)) {
        fail(`${file}: use asynchronous file reads`);
    }
    // Rule: No legacy GJS imports.* syntax
    if (/\bimports\.[A-Za-z_]/.test(content)) {
        fail(`${file}: uses legacy GJS imports.* syntax instead of ESM`);
    }
    // Rule: No synchronous spawn or blocking command execution
    if (/\bGLib\.spawn_command_line_sync\b|\bGLib\.spawn_sync\b/.test(content)) {
        fail(`${file}: synchronous process spawn blocks main loop`);
    }
    // Rule: No global prototype mutation via Gio._promisify
    if (/\bGio\._promisify\b/.test(content)) {
        fail(`${file}: must not mutate global prototypes with Gio._promisify`);
    }
    // Rule: No dynamic eval / new Function / privileged escalation commands
    if (/\beval\s*\(|\bnew\s+Function\s*\(/.test(content)) {
        fail(`${file}: dynamic code execution (eval/Function) is forbidden`);
    }
    if (/['"](?:pkexec|sudo|su)['"]/.test(content)) {
        fail(`${file}: privileged command invocation is forbidden`);
    }
    // Rule: No deprecated GJS Mainloop / Lang / ByteArray modules
    if (/\bfrom\s+['"](?:mainloop|lang|byteArray)['"]|\bimports\.(?:mainloop|lang|byteArray)\b/.test(content)) {
        fail(`${file}: deprecated GJS module used`);
    }
    // Rule: No routine console.log spam in production code
    if (/\bconsole\.log\s*\(/.test(content)) {
        fail(`${file}: remove console.log() to keep user journal clean for EGO review`);
    }
    // Rule: No Shell imports in prefs.ts
    if (file === 'src/prefs.ts' && SHELL_ONLY_IMPORTS.test(content)) {
        fail(`${file}: prefs.ts must never import GNOME Shell/Clutter/Meta/St modules`);
    }
    // Rule: No GTK/Adw imports in Shell runtime (only prefs.ts and helpers/ may use GTK/Gdk)
    if (file !== 'src/prefs.ts' && !file.startsWith('src/helpers/') && GTK_IMPORTS.test(content)) {
        fail(`${file}: GNOME Shell runtime must never import GTK/Adw/Gdk`);
    }
    // Rule: No hardcoded remote URLs in src/
    if (/https?:\/\/[A-Za-z0-9]/.test(content)) {
        fail(`${file}: hardcoded remote URL found`);
    }
    // Rule: No clipboard background history monitoring
    if (/\bowner-changed\b/.test(content)) {
        fail(`${file}: forbidden clipboard owner-changed listener`);
    }
    // Rule: No networking outside opt-in ai-worker.ts
    if (file !== 'src/helpers/ai-worker.ts' && /gi:\/\/Soup|\bfetch\s*\(|SocketClient/.test(content)) {
        fail(`${file}: networking API found outside opt-in ai-worker.ts`);
    }
    // Rule: No Print shortcut interception
    if (/grab_accelerator\(['"]Print|['"]<.*>Print['"]/.test(content)) {
        fail(`${file}: Print shortcut must remain untouched`);
    }
    // Rule: No sensitive payload logging
    if (/console\.(log|info|warn|error).*(bytes|pixels|text|clipboard|apiKey)/i.test(content)) {
        fail(`${file}: potential sensitive payload logging`);
    }
    // Rule: Keep version-fragile Meta/Shell.Screenshot APIs confined to src/platform/ and src/extension.ts
    if (!file.startsWith('src/platform/') && file !== 'src/extension.ts' && /\bMeta\.\w+|\bShell\.Screenshot\b/.test(content)) {
        fail(`${file}: fragile Meta/Shell.Screenshot API must stay isolated in src/platform/`);
    }
}

// 3. Extension lifecycle & zero module-scope mutable state in extension.ts
const extSrc = readFileSync('src/extension.ts', 'utf8');
if (!/export default class \w+ extends Extension\b/.test(extSrc)) {
    fail('src/extension.ts must export default class extending Extension');
}
if (!/\benable\s*\(/.test(extSrc) || !/\bdisable\s*\(/.test(extSrc)) {
    fail('src/extension.ts must implement both enable() and disable()');
}
if (/^let\s+\w+/m.test(extSrc)) {
    fail('src/extension.ts must not keep module-scope mutable let state across disable()');
}

const prefsSrc = readFileSync('src/prefs.ts', 'utf8');
if (!/export default class \w+ extends ExtensionPreferences\b/.test(prefsSrc)) {
    fail('src/prefs.ts must export default class extending ExtensionPreferences');
}

// 4. CSS selector namespace isolation check (every selector must be scoped under .snapin-*)
const css = readFileSync('stylesheet.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
for (const block of css.split('}')) {
    const brace = block.indexOf('{');
    if (brace < 0) continue;
    const selectorGroup = block.slice(0, brace).trim();
    if (!selectorGroup || selectorGroup.startsWith('@')) continue;
    for (const sel of selectorGroup.split(',')) {
        const s = sel.trim();
        if (!s) continue;
        if (!/^\.snapin-[a-z0-9_-]/i.test(s)) {
            fail(`stylesheet.css selector must be namespaced with .snapin-*: ${s}`);
        }
    }
}

// 5. Snapin-Desktop portable core isolation check (22 zero-gi:// modules)
const PORTABLE_CORE_MODULES = [
    'src/capture/geometry.ts',
    'src/capture/color.ts',
    'src/selection/model.ts',
    'src/annotation/model.ts',
    'src/pin/model.ts',
    'src/pin/diff.ts',
    'src/pin/board.ts',
    'src/clipboard/model.ts',
    'src/clipboard/stitch.ts',
    'src/ocr/model.ts',
    'src/ocr/format.ts',
    'src/ocr/table.ts',
    'src/ocr/ai.ts',
    'src/scroll/model.ts',
    'src/screencast/model.ts',
    'src/qr/model.ts',
    'src/qr/decoder.ts',
    'src/export/model.ts',
    'src/export/frame.ts',
    'src/settings/model.ts',
    'src/settings/migrate.ts',
    'src/platform/compat.ts',
    'src/core/index.ts',
];
for (const file of PORTABLE_CORE_MODULES) {
    if (!existsSync(file)) {
        fail(`Missing portable core module: ${file}`);
        continue;
    }
    const content = readFileSync(file, 'utf8');
    if (/\b(?:from\s+['"]|import\s*\(\s*['"])(?:gi:\/\/|resource:\/\/|cairo\b|system\b)/.test(content)) {
        fail(`Portable core module ${file} must remain free of GJS/GNOME runtime imports`);
    }
}

// 6. Packaged ZIP audits (GitHub offline ZIP + EGO Store ZIP if built)
function auditArchive(zipPath, isEgo) {
    const listing = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' })
        .split('\n')
        .filter(Boolean);
    const required = [
        'metadata.json',
        'extension.js',
        'prefs.js',
        'stylesheet.css',
        'schemas/org.gnome.shell.extensions.snapin.gschema.xml',
        'locale/zh_CN/LC_MESSAGES/snapin.mo',
    ];
    if (!isEgo) required.push('schemas/gschemas.compiled');

    for (const r of required) {
        if (!listing.includes(r)) fail(`${zipPath} missing required entry: ${r}`);
    }
    const readEntry = (entry) => execFileSync('unzip', ['-p', zipPath, entry], {encoding: 'utf8'});
    const schema = readEntry('schemas/org.gnome.shell.extensions.snapin.gschema.xml');
    for (const key of ['shortcut-pin', 'shortcut-clipboard']) {
        const value = schema.split(`<key name="${key}"`)[1]?.split('</key>')[0];
        if (!value?.includes("<default>''</default>"))
            fail(`${zipPath}: unexpected default for ${key}`);
    }
    if (isEgo) {
        const helpers = listing.filter(entry => /^helpers\/.*-(worker|dialog)\.js$/.test(entry));
        const launchers = listing.filter(entry => /^platform\/.*\.js$/.test(entry)).map(readEntry).join('\n');
        for (const entry of helpers) {
            if (!readEntry(entry).startsWith('#!@GJS@ -m\n') || !launchers.includes('/' + entry))
                fail(`${zipPath}: missing GJS header or launcher for ${entry}`);
        }
        if (listing.includes('schemas/gschemas.compiled')) {
            fail(`${zipPath} must not bundle precompiled schemas/gschemas.compiled for EGO`);
        }
        if (listing.some((e) => e.startsWith('core/'))) {
            fail(`${zipPath} must not include runtime-unused core/ barrel files for EGO`);
        }
        const sizeBytes = statSync(zipPath).size;
        if (sizeBytes > 266_240) {
            fail(`${zipPath} exceeds 260 KiB EGO size ceiling (${sizeBytes} bytes)`);
        }
    }
    for (const entry of listing) {
        if (
            entry.endsWith('.ts') ||
            entry.endsWith('.map') ||
            entry.startsWith('.git') ||
            entry.includes('node_modules') ||
            entry.includes('.DS_Store') ||
            entry === 'i18n/catalogs.js' ||
            entry === 'i18n/zh.js'
        ) {
            fail(`${zipPath} contains disallowed or dead artifact: ${entry}`);
        }
    }
}

const requireArchives = process.argv.includes('--require-archives');
const ghZip = `dist/v${meta['version-name']}/${meta.uuid}.shell-extension.zip`;
const egoZip = `dist/v${meta['version-name']}/${meta.uuid}.ego.zip`;
const sumsPath = `dist/v${meta['version-name']}/SHA256SUMS`;

if (existsSync(ghZip)) {
    auditArchive(ghZip, false);
    execFileSync('unzip', ['-tq', ghZip], { stdio: 'ignore' });
} else if (requireArchives) {
    fail(`Required GitHub archive missing: ${ghZip}`);
} else {
    warn(`GitHub archive not present yet (${ghZip}); run pnpm run package for full archive audit.`);
}

if (existsSync(egoZip)) {
    auditArchive(egoZip, true);
    execFileSync('unzip', ['-tq', egoZip], { stdio: 'ignore' });
} else if (requireArchives) {
    fail(`Required EGO archive missing: ${egoZip}`);
}

if (requireArchives) {
    if (!existsSync(sumsPath)) {
        fail(`Required SHA256SUMS missing: ${sumsPath}`);
    } else {
        const sums = readFileSync(sumsPath, 'utf8');
        for (const base of [`${meta.uuid}.shell-extension.zip`, `${meta.uuid}.ego.zip`]) {
            if (!sums.includes(base)) fail(`${sumsPath} missing checksum entry for ${base}`);
        }
    }
}

if (warnings.length) {
    for (const w of warnings) console.warn('EGO_AUDIT_WARN:', w);
}
if (errors.length) {
    for (const e of errors) console.error('EGO_AUDIT_FAIL:', e);
    process.exit(1);
}
console.log(
    `EGO_AUDIT_PASS (${srcFiles.length} source files, ${PORTABLE_CORE_MODULES.length} portable core modules)`,
);
