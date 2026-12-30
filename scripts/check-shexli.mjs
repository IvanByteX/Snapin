import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';

const meta = JSON.parse(readFileSync('metadata.json', 'utf8'));
const archive = process.argv[2] ?? `dist/v${meta['version-name']}/${meta.uuid}.ego.zip`;

// Shexli exits successfully even when it reports errors. Inspect the findings
// and keep the expected clipboard review visible in CI.
const {findings} = JSON.parse(execFileSync('shexli', ['--format', 'json', archive], {encoding: 'utf8'}));
for (const finding of findings) {
    const {severity, rule_id, message, evidence} = finding;
    console.log(`${severity} ${rule_id}: ${message}`);
    for (const {path, line} of evidence) console.log('  ' + path + (line ? ':' + line : ''));
    if (severity !== 'manual_review' || rule_id !== 'EGO-A-005') process.exitCode = 1;
}
if (!process.exitCode) console.log('Shexli passed with no errors or warnings.');
