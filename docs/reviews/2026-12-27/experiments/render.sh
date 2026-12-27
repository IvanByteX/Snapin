#!/usr/bin/env bash
# Run from the project root after building. Only the temporary worker copy changes.
set -euo pipefail
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
cp -R build "$scratch/build"
cd "$scratch"
node --input-type=module <<'JS'
import {readFileSync,writeFileSync} from 'node:fs';
const file='build/helpers/render-worker.js';
const source=readFileSync(file,'utf8');
const start=source.indexOf('const input = await readStdinBytes();');
const end=source.indexOf('const width = base.width;');
const finish=source.indexOf('const presetId = normalizeFramePreset');
if (start<0 || end<=start || finish<=end) throw Error('Unsupported worker version');
const init=`
const base = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, true, 8, 128, 128);
base.fill(0xff0000ff);
const redact = {id:1, type:'redact', x:30, y:30, width:68, height:68, color:'#11161f'};
const loupe = {id:2, type:'loupe', x:64, y:64, radius:30, zoom:2, color:'#ffffff', strokeWidth:3};
for (const annotations of [[redact], [redact, loupe], [loupe, redact]]) {
const spec={scaleX:1, scaleY:1, selectionWidth:128, selectionHeight:128, annotations};
`;
const sample=`
const pb=Gdk3.pixbuf_get_from_surface(surface,0,0,128,128);
const i=64*pb.rowstride+64*pb.n_channels;
print(annotations.map(a=>a.type).join('/'), Array.from(pb.get_pixels().subarray(i,i+3)).join(','));
surface.finish();
}
`;
writeFileSync('build/helpers/render-check.js',source.slice(0,start)+init+source.slice(end,finish)+sample);
JS
gjs -m build/helpers/render-check.js
