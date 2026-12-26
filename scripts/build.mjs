import { execFileSync } from 'node:child_process';
import { cpSync, rmSync } from 'node:fs';
rmSync('build', { force: true, recursive: true });
await import('./catalog.mjs');
for (const f of ['icons', 'metadata.json', 'schemas', 'stylesheet.css', 'LICENSE', 'COPYING.md'])
    cpSync(f, 'build/' + f, { recursive: true });
execFileSync('glib-compile-schemas', ['--strict', 'build/schemas'], { stdio: 'inherit' });
execFileSync('tsc', [], { stdio: 'inherit' });
