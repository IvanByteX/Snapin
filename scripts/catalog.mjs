import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import gettext from 'gettext-parser';
const read = (p) => readFileSync(p, 'utf8');
const files = readdirSync('src', { recursive: true })
    .filter((f) => f.endsWith('.ts') && !f.endsWith('zh.ts'))
    .map((f) => 'src/' + f)
    .filter((f) => /\btr\('/.test(read(f)))
    .sort();
const ids = [
    ...new Set(files.flatMap((f) => Array.from(read(f).matchAll(/\btr\('([^']+)'\)/g), (m) => m[1]))),
].sort();
const po = gettext.po.parse(read('po/zh_CN.po'));
const entries = po.translations[''];
const zh = {};
const params = (s) => JSON.stringify(s.match(/%\d+/g)?.sort() ?? []);
for (const id of ids) {
    const translation = entries[id]?.msgstr[0];
    if (!translation || params(id) !== params(translation)) throw Error('Invalid translation: ' + id);
    zh[id] = translation;
}
writeFileSync('po/POTFILES.in', files.join('\n') + '\n');
writeFileSync(
    'po/snapin.pot',
    'msgid ""\nmsgstr ""\n"Content-Type: text/plain; charset=UTF-8\\n"\n' +
        ids.map((id) => '\nmsgid ' + JSON.stringify(id) + '\nmsgstr ""\n').join(''),
);
writeFileSync('src/i18n/zh.ts', 'export const zh: Record<string,string> = ' + JSON.stringify(zh, null, 2) + ';\n');
mkdirSync('build/locale/zh_CN/LC_MESSAGES', { recursive: true });
writeFileSync('build/locale/zh_CN/LC_MESSAGES/snapin.mo', gettext.mo.compile(po));
