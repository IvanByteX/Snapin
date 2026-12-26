import { mkdirSync, rmSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
const { uuid, 'version-name': version } = JSON.parse(readFileSync('metadata.json'));
const name = uuid + '.shell-extension.zip';
const path = 'dist/v' + version + '/';
mkdirSync(path, { recursive: true });
rmSync(path + name, { force: true });
execFileSync('zip', ['-qr', '../' + path + name, '.'], { cwd: 'build' });
copyFileSync(path + name, 'dist/' + name);
writeFileSync(
    path + 'SHA256SUMS',
    createHash('sha256')
        .update(readFileSync(path + name))
        .digest('hex') +
        '  ' +
        name +
        '\n',
);
