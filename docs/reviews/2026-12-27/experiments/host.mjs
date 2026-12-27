// Diagnostic fixtures only. The runner copies this file to a private temporary build directory.
if (process.cwd() !== import.meta.dirname || process.argv[2] !== '--isolated') throw Error('Use run.mjs');
import { readFileSync, writeFileSync } from 'node:fs';
const load = async (file, bindings) => {
    const source = readFileSync('build/' + file + '.js', 'utf8').replace(/^import .*;$/gm, '');
    const local = './' + file.replaceAll('/', '-') + '-isolated.mjs';
    writeFileSync(local, bindings + '\n' + source);
    return await import(local);
};
const { default: Ext, events } = await load(
    'extension',
    `
import {ClipHistory} from './build/clipboard/model.js';
import {stitchImagesRgba} from './build/clipboard/stitch.js';
import {configuredAiProfiles, isLocalAiEndpoint, profileDisplayName} from './build/ocr/ai.js';
const Extension=class {}, Gio={Cancellable:class {}};
export const events=[];
const data=new Uint8Array(16);
const decodeRgbaForMosaic=()=>({width:2,height:2,data});
const copy=()=>events.push('copy');const decodeThumbnail=()=>null;
export let complete;
const encodeRgbaPng=()=>new Promise(res=>{complete=()=>res({get_size:()=>1})});
const settings={enabled:false,visionEnabled:true,activeIndex:0,profiles:[{baseUrl:'http://localhost',model:'A',name:'A'},{baseUrl:'https://remote.invalid',model:'B',name:'B'}]};
const readAiSettings=()=>settings;const saveAiProfiles=(_,p,i)=>settings.activeIndex=i;
const readAiConfig=(_,i)=>settings.profiles[i];
const runAiCleanup=(_,c)=>events.push(isLocalAiEndpoint(c.baseUrl)?'Local':'Remote');
`,
);
const ext = new Ext();
ext.translate = () => (x) => x;
ext.settings = {};
const ai = ext.buildAiContext(async () => null);
ai.onSelectProfile(1);
ai.run('vision_latex', '', {}, { profileIndex: 1 });
console.log({ visionEnabled: ai.visionEnabled, badge: ai.visionHostBadge, actual: events.pop() });
for (const id of [1, 2]) ext.clips.add({ width: 2, height: 2, id, size: 1 });
const pending = ext.combineLatestClips('vertical');
ext.disable();
console.log('after disable', ext.clips.count, events.length);
const mod = await import('./extension-isolated.mjs');
mod.complete();
console.log('after callback', await pending, ext.clips.count, events);
const pm = await load(
    'pin/manager',
    `
import {checkPinBudget,pinBox} from './build/pin/model.js';
import {clamp} from './build/capture/geometry.js';
import {composeWipeRgba} from './build/pin/diff.js';
const Gio={Cancellable:class {}};
export const queue=[];
const encodeRgbaPng=f=>new Promise(done=>queue.push(()=>done({f,get_size:()=>10})));
const decodeImage=b=>({status:'ok',content:b.f,width:32,height:32});
`,
);
const fake = (c) => ({ width: 32, height: 32, data: new Uint8Array(32 * 32 * 4).fill(c) });
const pin = {
    geom: { baseWidth: 32, baseHeight: 32, zoom: 1, x: 0, y: 0 },
    image: { content: fake(99) },
    bytes: {},
    imageWidth: 32,
    imageHeight: 32,
    compare: { frameA: fake(64), frameB: fake(128), split: 0.5, showDiff: false },
};
const manager = Object.create(pm.PinManager.prototype);
manager.pins = [pin];
manager.preparePin = () => true;
manager.edit = (src) => console.log('apply mask', src.apply({ f: fake(0), get_size: () => 10 }, null));
manager.editPin(pin);
console.log('pixel x8 after apply', pin.image.content.data[4 * 8]);
const left = manager.updateComparePin(pin, 0.6, false);
pm.queue[0]();
await left;
console.log('same pixel after wipe', pin.image.content.data[4 * 8]);
const p1 = manager.updateComparePin(pin, 0.3, false),
    p2 = manager.updateComparePin(pin, 0.7, false);
pm.queue[2]();
await p2;
pm.queue[1]();
await p1;
console.log('split requested', pin.compare.split, '@x16 expected 64 got', pin.image.content.data[4 * 16]);
const rec = await load(
    'screencast/session',
    `
import {isSafeRuntimeBufferPath} from './build/screencast/model.js';
export const calls=[];
export let reply;
const Gio={DBusCallFlags:{NONE:0},DBus:{session:{call:(a,b,c,method,...rest)=>{calls.push(method); reply=()=>rest.at(-1)(null,{});},call_finish:()=>({deep_unpack:()=>[true,'/runtime/snapin-rec/clip.webm']})}},File:{new_for_path:()=>({query_exists:()=>true,delete:()=>calls.push('unlink')})}};
const GLib={build_filenamev:s=>s.join('/'),mkdir_with_parents:()=>{},get_monotonic_time:()=>0,Variant:{new_int32:x=>x,new_boolean:x=>x,new:(a,b)=>b}};
const removePinChrome=()=>{};
`,
);
for (const action of ['abort', 'finish']) {
    const r = Object.create(rec.ScreencastSession.prototype);
    Object.assign(r, {
        runtimeDir: '/runtime',
        rect: { x: 0, y: 0, width: 64, height: 64 },
        fps: 15,
        recording: false,
        recordedPath: '',
        hud: { destroy() {} },
        border: { destroy() {} },
        cancel: { cancel() {} },
        tr: (x) => x,
        stopBtn: {},
        status: {},
        positionHud() {},
        callbacks: {
            onFinish: () => rec.calls.push('onFinish'),
            onCancel: () => rec.calls.push('onCancel'),
            onError: () => rec.calls.push('onError'),
        },
    });
    rec.calls.length = 0;
    const start = r.startRecording();
    await r[action]();
    rec.reply();
    await start;
    console.log('record late reply', action, rec.calls);
}
