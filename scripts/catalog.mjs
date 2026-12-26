import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import gettext from 'gettext-parser';

const read = (p) => readFileSync(p, 'utf8');
const files = readdirSync('src', { recursive: true })
    .filter((f) => f.endsWith('.ts') && !f.endsWith('zh.ts') && !f.endsWith('catalogs.ts'))
    .map((f) => 'src/' + f)
    .filter((f) => /\btr\('/.test(read(f)))
    .sort();
const ids = [
    ...new Set(files.flatMap((f) => Array.from(read(f).matchAll(/\btr\('([^']+)'\)/g), (m) => m[1]))),
].sort();
const params = (s) => JSON.stringify(s.match(/%\d+/g)?.sort() ?? []);

const locales = readdirSync('po')
    .filter((f) => f.endsWith('.po'))
    .map((f) => f.slice(0, -3))
    .sort();
if (!locales.includes('zh_CN')) throw Error('Missing required po/zh_CN.po');

const catalogs = {};
for (const locale of locales) {
    const po = gettext.po.parse(read(`po/${locale}.po`));
    const entries = po.translations[''];
    const table = {};
    for (const id of ids) {
        const translation = entries[id]?.msgstr[0];
        if (!translation || params(id) !== params(translation))
            throw Error(`Invalid translation [${locale}]: ${id}`);
        table[id] = translation;
    }
    catalogs[locale] = table;
    mkdirSync(`build/locale/${locale}/LC_MESSAGES`, { recursive: true });
    writeFileSync(`build/locale/${locale}/LC_MESSAGES/snapin.mo`, gettext.mo.compile(po));
}

writeFileSync('po/POTFILES.in', files.join('\n') + '\n');
writeFileSync(
    'po/snapin.pot',
    'msgid ""\nmsgstr ""\n"Content-Type: text/plain; charset=UTF-8\\n"\n' +
        ids.map((id) => '\nmsgid ' + JSON.stringify(id) + '\nmsgstr ""\n').join(''),
);
writeFileSync(
    'src/i18n/catalogs.ts',
    'export const catalogs: Record<string, Record<string, string>> = ' + JSON.stringify(catalogs, null, 2) + ';\n',
);
