import {readFileSync, readdirSync, existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';

// Automated extensions.gnome.org (EGO) review compliance + Snapin-Desktop portable core audit.
const errors = [];
const warnings = [];

const fail = msg => errors.push(msg);
const warn = msg => warnings.push(msg);

// 1. Metadata validation
const meta = JSON.parse(readFileSync('metadata.json', 'utf8'));
for (const key of ['uuid', 'name', 'description', 'shell-version', 'settings-schema', 'gettext-domain', 'url']) {
    if (!meta[key]) fail(`metadata.json missing required field: ${key}`);
}
if (!/^[a-z0-9._-]+@[a-z0-9._-]+$/i.test(meta.uuid ?? '')) {
    fail(`metadata.json invalid uuid format: ${meta.uuid}`);
}
if (!Array.isArray(meta['shell-version']) || meta['shell-version'].some(v => !/^\d{2}$/.test(String(v)))) {
    fail('metadata.json shell-version must contain numeric major versions (e.g. "46".."50")');
}
if (!String(meta.url ?? '').startsWith('https://')) {
    fail('metadata.json url must be an https:// repository URL');
}

// 2. Source code EGO compliance checks
const srcFiles = readdirSync('src', {recursive: true})
    .filter(f => f.endsWith('.ts'))
    .map(f => 'src/' + f)
    .sort();

const SHELL_ONLY_IMPORTS = /\bfrom\s+['"](?:resource:\/\/\/org\/gnome\/shell\/|gi:\/\/(?:Meta|Shell|St|Clutter|Cogl))['"]/;
const GTK_IMPORTS = /\bfrom\s+['"]gi:\/\/(?:Gtk|Adw|Gdk)(?:\?[^'"]*)?['"]/;

for (const file of srcFiles) {
    const content = readFileSync(file, 'utf8');
    // No legacy GJS `imports.` syntax
    if (/\bimports\.[A-Za-z_]/.test(content)) {
        fail(`${file}: uses legacy GJS imports.* syntax instead of ESM`);
    }
    // No synchronous spawn or blocking command execution
    if (/\bGLib\.spawn_command_line_sync\b|\bGLib\.spawn_sync\b/.test(content)) {
        fail(`${file}: synchronous process spawn blocks main loop`);
    }
    // No Shell imports in prefs.ts
    if (file === 'src/prefs.ts' && SHELL_ONLY_IMPORTS.test(content)) {
        fail(`${file}: prefs.ts must never import GNOME Shell/Clutter/Meta/St modules`);
    }
    // No GTK/Adw imports in Shell runtime (only prefs.ts and helpers/ may use GTK/Gdk)
    if (file !== 'src/prefs.ts' && !file.startsWith('src/helpers/') && GTK_IMPORTS.test(content)) {
        fail(`${file}: GNOME Shell runtime must never import GTK/Adw/Gdk`);
    }
    // No hardcoded remote URLs in src/
    if (/https?:\/\/[A-Za-z0-9]/.test(content)) {
        fail(`${file}: hardcoded remote URL found`);
    }
    // No clipboard background history monitoring
    if (/\bowner-changed\b/.test(content)) {
        fail(`${file}: forbidden clipboard owner-changed listener`);
    }
    // No networking outside opt-in ai-worker.ts
    if (file !== 'src/helpers/ai-worker.ts' && /gi:\/\/Soup|\bfetch\s*\(|SocketClient/.test(content)) {
        fail(`${file}: networking API found outside opt-in ai-worker.ts`);
    }
    // No Print shortcut interception
    if (/grab_accelerator\(['"]Print|['"]<.*>Print['"]/.test(content)) {
        fail(`${file}: Print shortcut must remain untouched`);
    }
    // No sensitive payload logging
    if (/console\.(log|info|warn|error).*(bytes|pixels|text|clipboard|apiKey)/i.test(content)) {
        fail(`${file}: potential sensitive payload logging`);
    }
}

// 3. Extension lifecycle checks
const extSrc = readFileSync('src/extension.ts', 'utf8');
if (!/export default class \w+ extends Extension\b/.test(extSrc)) {
    fail('src/extension.ts must export default class extending Extension');
}
if (!/\benable\s*\(/.test(extSrc) || !/\bdisable\s*\(/.test(extSrc)) {
    fail('src/extension.ts must implement both enable() and disable()');
}

const prefsSrc = readFileSync('src/prefs.ts', 'utf8');
if (!/export default class \w+ extends ExtensionPreferences\b/.test(prefsSrc)) {
    fail('src/prefs.ts must export default class extending ExtensionPreferences');
}

// 4. Snapin-Desktop portable core isolation check (V13-08)
const PORTABLE_CORE_MODULES = [
    'src/capture/geometry.ts',
    'src/selection/model.ts',
    'src/annotation/model.ts',
    'src/pin/model.ts',
    'src/clipboard/model.ts',
    'src/clipboard/stitch.ts',
    'src/ocr/model.ts',
    'src/ocr/format.ts',
    'src/ocr/ai.ts',
    'src/scroll/model.ts',
    'src/qr/model.ts',
    'src/qr/decoder.ts',
    'src/export/model.ts',
    'src/export/frame.ts',
    'src/settings/model.ts',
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

// 5. Optional packaged zip audit (if built)
const zipPath = `dist/v${meta['version-name']}/${meta.uuid}.shell-extension.zip`;
if (existsSync(zipPath)) {
    const listing = execFileSync('unzip', ['-Z1', zipPath], {encoding: 'utf8'})
        .split('\n')
        .filter(Boolean);
    const required = [
        'metadata.json',
        'extension.js',
        'prefs.js',
        'stylesheet.css',
        'schemas/gschemas.compiled',
        'schemas/org.gnome.shell.extensions.snapin.gschema.xml',
        'locale/zh_CN/LC_MESSAGES/snapin.mo',
    ];
    for (const r of required) {
        if (!listing.includes(r)) fail(`Package missing required entry: ${r}`);
    }
    for (const entry of listing) {
        if (
            entry.endsWith('.ts') ||
            entry.endsWith('.map') ||
            entry.startsWith('.git') ||
            entry.includes('node_modules') ||
            entry.includes('.DS_Store')
        ) {
            fail(`Package contains disallowed artifact: ${entry}`);
        }
    }
} else {
    warn(`Zip archive not present yet (${zipPath}); run pnpm run package for full archive audit.`);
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
