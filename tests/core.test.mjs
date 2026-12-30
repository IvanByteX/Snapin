import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
    getScrollVAdjustment,
    isTextPreediting,
    resolveEventActor,
    setActorCursor,
    setImageContentBytes,
    setScrollViewChild,
} from '../build/platform/compat.js';
import {crop,mapAxis,validFrame} from '../build/capture/geometry.js';
import {adjust,anchor,handles,hit,hoverTarget,isClickJitter,resolveLastSelection,windowAt} from '../build/selection/model.js';
import {ClipHistory,formatClipSize,gridColumns,moveGridSelection,thumbSize} from '../build/clipboard/model.js';
import {INTERFACE_LANGUAGES,parseMoCatalog,translator} from '../build/i18n/index.js';
import {
    PIN_LIMITS,
    adjustPinOpacity,
    arrangePinsGrid,
    checkImageDimensions,
    checkInputSize,
    checkPinBudget,
    dragPin,
    effectiveVisibility,
    findMonitor,
    hideAllForLock,
    isDoubleClick,
    pinBox,
    pinEditorRect,
    placePin,
    resetPinZoom,
    rotatePinGeometry,
    snapPinPosition,
    toggleDesiredVisibility,
    zoomPinAt,
} from '../build/pin/model.js';
import {
    AnnotationHistory,
    annotationHandles,
    arrowHead,
    computeMosaicTiles,
    formatColor,
    formatHexColor,
    frameWorkerPayload,
    hitAnnotation,
    hitAnnotationHandle,
    moveAnnotation,
    nextColorFormat,
    nextStepNumber,
    parseWorkerPayload,
    placeMagnifier,
    placeToolbar,
    recolorAnnotation,
    resizeAnnotationHandle,
} from '../build/annotation/model.js';
import {
    DEFAULT_SHORTCUTS,
    SNAPIN_SETTING_KEYS,
    formatAcceleratorLabel,
    isValidAccelerator,
    resetOnlySnapinKeys,
} from '../build/settings/model.js';

const rect=(x,y,width,height)=>({x,y,width,height});
const bounds=rect(0,0,4480,1440);
const frame={bounds,monitors:[rect(0,0,1920,1080),rect(1920,0,2560,1440)],width:6720,height:2160,scale:1.5};
const dualMonitors=[
    {x:0,y:0,width:1920,height:1080,scale:1},
    {x:1920,y:0,width:2560,height:1440,scale:1.5},
];

for(const [name,input,output] of [
    ['left',[100,100,400,200],[150,150,600,300]],
    ['right',[2000,200,800,600],[3000,300,1200,900]],
    ['seam',[1820,100,200,100],[2730,150,300,150]],
    ['odd edges',[1,1,3,3],[2,2,4,4]],
    ['bottom right',[4478,1438,2,2],[6717,2157,3,3]],
    ['gap',[100,1150,300,100],null],
    ['empty',[1,1,0,10],null],
    ['clamped',[-50,-50,60,60],[0,0,15,15]],
]){
    test(name+' and reverse drag',()=>{
        const [x,y,w,h]=input;
        for(const r of [rect(...input),rect(x+w,y+h,-w,-h)]){
            assert.deepEqual(crop(r,frame)?.pixels??null,output&&rect(...output));
        }
    });
}
test('negative origin and scale',()=>{
    assert.deepEqual(mapAxis(-20,-80,-100,1.25,90),{start:25,length:65});
    assert.deepEqual(mapAxis(8,1,0,2,100),{start:2,length:14});
});
test('gap is excluded from visible pixels',()=>{
    assert.deepEqual(crop(rect(1800,1000,300,200),frame).visible,
        [rect(2700,1500,180,120),rect(2880,1500,270,300)]);
});
test('reject inconsistent geometry',()=>{
    for(const scale of [0,-1,NaN,Infinity,1])assert.equal(validFrame({...frame,scale}),false);
    assert.throws(()=>crop(bounds,{...frame,width:6600}));
});
test('move, resize through opposite edge, and all eight handles',()=>{
    const r=rect(100,100,400,200);
    for(const h of handles)assert.equal(hit(r,anchor(r,h)),h);
    assert.equal(hit(r,{x:222,y:222}),'move');
    assert.deepEqual(adjust(r,'move',{x:120,y:200},{x:0,y:1440},bounds),rect(0,1240,400,200));
    assert.deepEqual(adjust(r,'nw',{x:100,y:100},{x:550,y:400},bounds),rect(500,300,50,100));
});
test('language modes and fallback',()=>{
    const system=()=> 'automatic';
    const loadMo=(code)=> parseMoCatalog(new Uint8Array(readFileSync(`build/locale/${code}/LC_MESSAGES/snapin.mo`)));
    const zh=loadMo('zh_CN');
    assert.equal(translator('zh_CN',system,zh)('Capture'),'截图');
    assert.equal(translator('zh_CN',system,zh)('Pin to Screen'),'贴图置顶');
    assert.equal(translator('zh_CN',system,zh)('No image on the clipboard'),'剪贴板中没有图片');
    assert.equal(translator('zh_CN',system,zh)('Save As'),'另存为');
    assert.equal(translator('zh_CN',system,zh)('Mosaic'),'马赛克');
    assert.equal(translator('zh_CN',system,zh)('Redact'),'遮挡');
    assert.equal(translator('zh_CN',system,zh)('Edit Pin'),'编辑贴图');
    assert.equal(translator('zh_CN',system,zh)('Apply'),'应用');
    assert.equal(translator('zh_CN',system,zh)('Could not edit this pin. The original is unchanged.'),'无法应用标注，原贴图已保留。');
    assert.equal(translator('zh_CN',system,zh)('Missing'),'Missing');
    assert.equal(translator('en',system)('Capture'),'Capture');
    assert.equal(translator('system',system)('Capture'),'automatic');
    for (const {code} of INTERFACE_LANGUAGES) {
        if (code === 'system' || code === 'en') continue;
        const tr = translator(code, system, loadMo(code));
        assert.notEqual(tr('Repeat Last Selection'), 'Repeat Last Selection', code);
        assert.notEqual(tr('Capture'), 'Capture', code);
    }
});

test('pin placement fits within active monitor, scales by monitor DPI, and cascades',()=>{
    const rightMon=findMonitor(dualMonitors,{x:2600,y:400});
    assert.equal(rightMon.scale,1.5);
    const p1=placePin(600,300,{x:2600,y:400},rightMon);
    const b1=pinBox(p1);
    assert.equal(b1.width,400);
    assert.equal(b1.height,200);
    assert.ok(b1.x>=rightMon.x && b1.x+b1.width<=rightMon.x+rightMon.width);
    assert.ok(b1.y>=rightMon.y && b1.y+b1.height<=rightMon.y+rightMon.height);

    const leftMon=findMonitor(dualMonitors,{x:10,y:10});
    const big=placePin(3840,2160,{x:10,y:10},leftMon);
    const bigBox=pinBox(big);
    assert.ok(bigBox.width<=leftMon.width-PIN_LIMITS.margin*2);
    assert.ok(bigBox.height<=leftMon.height-PIN_LIMITS.margin*2);
    assert.ok(bigBox.x>=leftMon.x && bigBox.y>=leftMon.y);
    assert.ok(Math.abs(bigBox.width/bigBox.height - 3840/2160) < 0.01);

    const p2=placePin(600,300,{x:2600,y:400},rightMon,[{x:p1.x,y:p1.y}]);
    assert.equal(p2.x,p1.x+PIN_LIMITS.cascadeStep);
    assert.equal(p2.y,p1.y+PIN_LIMITS.cascadeStep);
});

test('cross-monitor drag preserves grab anchor and aspect ratio',()=>{
    const leftMon=dualMonitors[0];
    const p=placePin(400,200,{x:1000,y:500},leftMon);
    const grabStart={x:p.x+120,y:p.y+75};
    const dragged=dragPin({x:p.x,y:p.y},grabStart,{x:2500,y:620});
    assert.equal(2500-dragged.x,120);
    assert.equal(620-dragged.y,75);
    const box=pinBox({...p,x:dragged.x,y:dragged.y});
    assert.equal(box.width,400);
    assert.equal(box.height,200);
});

test('pointer-centered zoom, reset zoom, and opacity bounds',()=>{
    const pin={x:200,y:100,baseWidth:400,baseHeight:200,zoom:1,opacity:1};
    const anchorPt={x:300,y:150};
    const zoomed=zoomPinAt(pin,3,anchorPt);
    assert.ok(zoomed.zoom>1);
    const zBox=pinBox(zoomed);
    assert.ok(Math.abs((anchorPt.x-zBox.x)/zBox.width - 0.25) < 0.01);
    assert.ok(Math.abs((anchorPt.y-zBox.y)/zBox.height - 0.25) < 0.01);
    assert.ok(Math.abs(zBox.width/zBox.height - 2) < 0.01);

    const reset=resetPinZoom(zoomed,bounds);
    assert.equal(reset.zoom,1);
    assert.deepEqual(pinBox(reset),{x:reset.x,y:reset.y,width:400,height:200});

    assert.equal(adjustPinOpacity(1,-1),0.9);
    assert.equal(adjustPinOpacity(0.2,-5),PIN_LIMITS.minOpacity);
    assert.equal(adjustPinOpacity(0.95,5),PIN_LIMITS.maxOpacity);
});

test('pin input, dimension, and 5x1080p budget checks',()=>{
    assert.equal(checkInputSize(0).ok,false);
    assert.equal(checkInputSize(PIN_LIMITS.maxInputBytes+1).ok,false);
    assert.equal(checkImageDimensions(PIN_LIMITS.maxDimension+1,100).ok,false);

    const one1080=1920*1080;
    let total=0;
    for(let i=0;i<5;i++){
        assert.deepEqual(checkPinBudget(total,i,1920,1080,2*1024*1024),{ok:true});
        total+=one1080;
    }
    assert.deepEqual(checkPinBudget(PIN_LIMITS.maxTotalPixels-100,5,1920,1080,1024),{
        ok:false,
        reason:'budget_exhausted',
    });
    assert.deepEqual(checkPinBudget(1000,PIN_LIMITS.maxPins,100,100,1024),{
        ok:false,
        reason:'budget_exhausted',
    });
});

test('pin visibility state machine: Shift+F3, lock/unlock, overview, capture',()=>{
    assert.deepEqual(toggleDesiredVisibility([true,false]),[false,false]);
    assert.deepEqual(toggleDesiredVisibility([false,false]),[true,true]);

    const afterLock=hideAllForLock([true,true]);
    assert.deepEqual(afterLock,[false,false]);
    assert.deepEqual(effectiveVisibility({desiredVisible:afterLock,inOverview:false,capturing:false,locked:false}),[false,false]);

    const mixed=[true,false];
    assert.deepEqual(effectiveVisibility({desiredVisible:mixed,inOverview:true,capturing:false,locked:false}),[false,false]);
    assert.deepEqual(effectiveVisibility({desiredVisible:mixed,inOverview:false,capturing:true,locked:false}),[false,false]);
    assert.deepEqual(effectiveVisibility({desiredVisible:mixed,inOverview:false,capturing:false,locked:false}),[true,false]);
});

test('double click detection',()=>{
    const first={timeUs:1_000_000,x:300,y:200};
    assert.equal(isDoubleClick(first,{timeUs:1_250_000,x:304,y:202}),true);
    assert.equal(isDoubleClick(first,{timeUs:1_500_000,x:300,y:200}),false);
    assert.equal(isDoubleClick(first,{timeUs:1_100_000,x:320,y:200}),false);
});

// --- v0.3 annotation model tests ---

test('annotation history: undo/redo and clearing redo on new edit',()=>{
    const h=new AnnotationHistory();
    assert.equal(h.canUndo,false);
    assert.equal(h.canRedo,false);
    const r1={id:1,type:'rect',x:10,y:20,width:100,height:50,color:'#ff3b30',strokeWidth:3};
    const t1={id:2,type:'text',x:30,y:40,text:'训练轮次 Epoch 20，学习率 1e-4\n第二行',color:'#ffffff',fontSize:18};
    h.commit([r1]);
    h.commit([r1,t1]);
    assert.equal(h.items.length,2);
    assert.equal(h.canUndo,true);
    h.undo();
    assert.equal(h.items.length,1);
    assert.equal(h.canRedo,true);
    h.redo();
    assert.equal(h.items.length,2);
    h.undo();
    // New edit clears redo stack.
    h.commit([recolorAnnotation(r1,'#34c759')]);
    assert.equal(h.canRedo,false);
    assert.equal(h.items[0].color,'#34c759');
});

test('annotation hit-test, move clamping, recolor, and arrow geometry',()=>{
    const r1={id:1,type:'rect',x:20,y:20,width:100,height:60,color:'#ff3b30',strokeWidth:3};
    const a1={id:2,type:'arrow',x1:10,y1:10,x2:110,y2:10,color:'#32ade6',strokeWidth:3};
    const m1={id:3,type:'mosaic',x:150,y:20,width:40,height:40,blockSize:10};
    const red={id:4,type:'redact',x:200,y:20,width:50,height:30,color:'#11161f'};
    const list=[r1,a1,m1,red];

    assert.equal(hitAnnotation(list,{x:20,y:40})?.id,1);
    assert.equal(hitAnnotation(list,{x:60,y:10})?.id,2);
    assert.equal(hitAnnotation(list,{x:170,y:40})?.id,3);
    assert.equal(hitAnnotation(list,{x:225,y:35})?.id,4);
    assert.equal(hitAnnotation(list,{x:70,y:50}),null); // inside hollow rect

    const moved=moveAnnotation(r1,500,500,{width:300,height:200});
    assert.equal(moved.x,200);
    assert.equal(moved.y,140);
    assert.equal(recolorAnnotation(m1,'#ffffff'),m1);
    assert.equal(recolorAnnotation(red,'#ffffff').color,'#ffffff');

    assert.equal(arrowHead(5,5,5,5,3),null);
    const head=arrowHead(0,0,100,0,3);
    assert.ok(head && head.tip.x===100 && head.shaftEnd.x<100 && head.left.y>0 && head.right.y<0);
});

test('toolbar placement stays inside visible monitor: below, above, and fullscreen inside',()=>{
    const monitors=[rect(0,0,1920,1080),rect(1920,0,2560,1440)];
    const bar={width:520,height:40};

    // Room below: placed below selection.
    const pBelow=placeToolbar(rect(100,100,400,200),bar,monitors);
    assert.ok(pBelow.y>=300 && pBelow.y+bar.height<=1080);
    assert.ok(pBelow.x>=0 && pBelow.x+bar.width<=1920);

    // Near bottom of left monitor: flips above selection.
    const pAbove=placeToolbar(rect(100,820,400,240),bar,monitors);
    assert.ok(pAbove.y+bar.height<=820 && pAbove.y>=0);

    // Full-screen selection: fits inside monitor bounds.
    const pFull=placeToolbar(rect(0,0,1920,1080),bar,monitors);
    assert.ok(pFull.x>=0 && pFull.x+bar.width<=1920);
    assert.ok(pFull.y>=0 && pFull.y+bar.height<=1080);
});

test('chunked mosaic tile averaging computes exact RGBA averages',()=>{
    // 4x2 RGBA buffer: left 2x2 is pure red (200,0,0,255), right 2x2 is pure blue (0,0,200,255).
    const w=4,h=2,ch=4,stride=w*ch;
    const px=new Uint8Array(h*stride);
    for(let y=0;y<h;y++){
        for(let x=0;x<w;x++){
            const i=y*stride+x*ch;
            px[i]=x<2?200:0;
            px[i+1]=0;
            px[i+2]=x<2?0:200;
            px[i+3]=255;
        }
    }
    const tiles=computeMosaicTiles(px,w,h,stride,ch,rect(0,0,4,2),4);
    assert.equal(tiles.length,1);
    assert.ok(Math.abs(tiles[0].r - 100/255) < 1e-6);
    assert.ok(Math.abs(tiles[0].b - 100/255) < 1e-6);
    assert.equal(tiles[0].a,1);
});

test('worker payload framing preserves bilingual multiline text and binary PNG bytes',()=>{
    const spec={
        inputMime:'image/jpeg',
        annotations:[{id:1,type:'text',x:12,y:24,text:'训练轮次 Epoch 20，学习率 1e-4\n第二行',color:'#ffffff',fontSize:18}],
        selectionWidth:400,
        selectionHeight:200,
        scaleX:1.5,
        scaleY:1.5,
    };
    const fakePng=new Uint8Array([137,80,78,71,13,10,26,10,1,2,3,4]);
    const framed=frameWorkerPayload(spec,fakePng);
    const parsed=parseWorkerPayload(framed);
    assert.deepEqual(parsed.spec,spec);
    assert.deepEqual(Array.from(parsed.pngBytes),Array.from(fakePng));
});

// --- v0.4 settings, tools & magnifier tests ---

test('shortcut validation, formatting, and Snapin-only reset',()=>{
    assert.equal(isValidAccelerator('F1'),true);
    for (const key of ['Print','<Shift>Print','<Alt>Sys_Req'])
        assert.equal(isValidAccelerator(key),false);
    assert.equal(isValidAccelerator('<Shift>F3'),true);
    assert.equal(isValidAccelerator('<Control><Shift>F3'),true);
    assert.equal(isValidAccelerator(''),false);
    assert.equal(isValidAccelerator('Control_L'),false);
    assert.equal(isValidAccelerator('<BadMod>F1'),false);

    assert.equal(formatAcceleratorLabel('<Control><Shift>F3'),'Ctrl+Shift+F3');
    assert.equal(DEFAULT_SHORTCUTS['shortcut-capture'],'F1');
    assert.equal(DEFAULT_SHORTCUTS['shortcut-pin'], '');
    assert.equal(DEFAULT_SHORTCUTS['shortcut-clipboard'], '');

    const resetLog=[];
    const res=resetOnlySnapinKeys([...SNAPIN_SETTING_KEYS,'unrelated-gnome-key'],k=>resetLog.push(k));
    assert.equal(res.includes('unrelated-gnome-key'),false);
    assert.equal(res.length,SNAPIN_SETTING_KEYS.length);
    assert.deepEqual(resetLog,res);
});

test('ellipse, highlighter, numbered steps, HEX formatting, and magnifier placement',()=>{
    const e1={id:1,type:'ellipse',x:20,y:20,width:100,height:60,color:'#32ade6',strokeWidth:3};
    const h1={id:2,type:'highlighter',points:[{x:10,y:90},{x:110,y:90}],color:'#ffcc00',strokeWidth:15};
    const s1={id:3,type:'step',x:150,y:50,number:1,radius:14,color:'#ff3b30'};
    const list=[e1,h1,s1];

    assert.equal(hitAnnotation(list,{x:70,y:20})?.id,1);
    assert.equal(hitAnnotation(list,{x:70,y:50}),null); // inside hollow ellipse
    assert.equal(hitAnnotation(list,{x:60,y:90})?.id,2);
    assert.equal(hitAnnotation(list,{x:150,y:50})?.id,3);
    assert.equal(nextStepNumber(list),2);
    assert.equal(formatHexColor(250,152,46),'#FA982E');

    const monitors=[rect(0,0,1920,1080),rect(1920,0,2560,1440)];
    const corner=placeMagnifier({x:1900,y:1060},{width:120,height:140},monitors);
    assert.ok(corner.x+120<=1920 && corner.y+140<=1080);
});

test('toolbar centers on the selection and uses the largest visible monitor overlap',()=>{
    const left=rect(0,0,2560,1440),right=rect(2560,0,1920,1080);
    const bar={width:570,height:48};
    const centered=placeToolbar(rect(200,150,1000,500),bar,[left,right],14);
    assert.deepEqual(centered,{x:415,y:664});
    // Center is in the shorter screen's gap, but the right screen has most visible pixels.
    const cross=placeToolbar(rect(2500,905,1200,400),bar,[left,right],14);
    assert.ok(cross.x>=right.x && cross.x+bar.width<=4480);
    assert.ok(cross.y+bar.height<905 && cross.y>0);
});

test('window preview picks the top frame with half-open edges and clips off-screen geometry', () => {
    const bounds = rect(0, 0, 4480, 1440);
    const top = rect(-30, -15, 330, 210);
    const back = rect(80, 100, 900, 650);
    assert.deepEqual(windowAt([top, back], {x: 100, y: 115}, bounds), rect(0, 0, 300, 195));
    assert.deepEqual(windowAt([top, back], {x: 300, y: 115}, bounds), back);
    assert.equal(windowAt([top, back], {x: 980, y: 750}, bounds), null);
    assert.equal(windowAt([], {x: 50, y: 20}, bounds), null);
    assert.deepEqual(hoverTarget([top, back], frame.monitors, {x: 100, y: 115}, bounds), {rect: rect(0, 0, 300, 195), kind: 'window'});
    assert.deepEqual(hoverTarget([top, back], frame.monitors, {x: 1200, y: 500}, bounds), {rect: frame.monitors[0], kind: 'screen'});
    assert.deepEqual(hoverTarget([], frame.monitors, {x: 2400, y: 500}, bounds), {rect: frame.monitors[1], kind: 'screen'});
    assert.equal(hoverTarget([], frame.monitors, {x: 200, y: 1200}, bounds), null);
    assert.equal(isClickJitter({x: 100, y: 100}, {x: 102, y: 103}), true);
    assert.equal(isClickJitter({x: 100, y: 100}, {x: 105, y: 100}), false);
});

test('window preview stays in logical coordinates across monitors and preserves gaps on export', () => {
    const bounds = rect(0, 0, 4480, 1440);
    const frame = {bounds, monitors: [rect(0,0,2560,1440), rect(2560,0,1920,1080)],
        scale: 1.5, width: 6720, height: 2160};
    const box = windowAt([rect(2400, 1000, 300, 500)], {x: 2420, y: 1030}, bounds);
    assert.deepEqual(crop(box, frame).visible, [rect(3600,1500,240,660), rect(3840,1500,210,120)]);
});

test('pin editor rect centers small images at 1:1 and scales large images inside monitor margins', () => {
    const left = rect(0, 0, 1920, 1080);
    const right = rect(1920, 0, 2560, 1440);

    const small = pinEditorRect(660, 300, left);
    assert.deepEqual(small, rect(630, 338, 660, 300));

    const large = pinEditorRect(2100, 1050, left);
    assert.equal(large.width, 1680);
    assert.equal(large.height, 840);
    assert.equal(large.x, 120);
    assert.equal(large.y, 68);
    assert.ok(large.y + large.height <= left.height - 172);

    const onRight = pinEditorRect(3840, 2160, right);
    assert.ok(onRight.x >= right.x + 32 && onRight.x + onRight.width <= right.x + right.width - 32);
    assert.ok(onRight.y >= right.y + 68 && onRight.y + onRight.height <= right.y + right.height - 172);
    assert.ok(Math.abs(onRight.width / onRight.height - 3840 / 2160) < 0.01);
});

test('repeat last selection requires matching monitor layout and visible bounds', () => {
    const saved = {
        rect: rect(120, 140, 480, 300),
        bounds,
        monitors: frame.monitors,
    };
    const restored = resolveLastSelection(saved, frame);
    assert.deepEqual(restored, saved.rect);
    assert.notEqual(restored, saved.rect);

    assert.equal(resolveLastSelection(null, frame), null);
    assert.equal(
        resolveLastSelection(saved, {bounds, monitors: [rect(0, 0, 2560, 1440), rect(2560, 0, 1920, 1080)]}),
        null,
    );
    assert.equal(resolveLastSelection(saved, {bounds: rect(0, 0, 1920, 1080), monitors: [rect(0, 0, 1920, 1080)]}), null);
    assert.equal(resolveLastSelection({...saved, rect: rect(100, 1150, 300, 100)}, frame), null);
    assert.equal(resolveLastSelection({...saved, rect: rect(4400, 100, 200, 100)}, frame), null);
});

test('screenshot clipboard enforces count and byte budgets and removes/clears cleanly', () => {
    const h = new ClipHistory({maxItems: 3, maxItemBytes: 1000, maxTotalBytes: 1500});
    assert.equal(h.add({id: 1, width: 0, height: 100, size: 100, timestampMs: 1}), false);
    assert.equal(h.add({id: 2, width: 100, height: 100, size: 1200, timestampMs: 2}), false);
    assert.equal(h.add({id: 3, width: 100, height: 100, size: 600, timestampMs: 3}), true);
    assert.equal(h.add({id: 4, width: 200, height: 100, size: 600, timestampMs: 4}), true);
    assert.equal(h.add({id: 5, width: 300, height: 100, size: 600, timestampMs: 5}), true);
    // Total bytes cap (1500) evicts oldest id=3.
    assert.deepEqual(h.items.map(i => i.id), [5, 4]);
    assert.equal(h.totalBytes, 1200);
    assert.equal(h.remove(4), true);
    assert.equal(h.count, 1);
    h.clear();
    assert.equal(h.count, 0);
    assert.equal(h.totalBytes, 0);
    assert.deepEqual(thumbSize(1920, 1080, 56, 36), {width: 56, height: 32});
    assert.equal(gridColumns(1), 1);
    assert.equal(gridColumns(3), 3);
    assert.equal(gridColumns(8), 4);
    assert.equal(moveGridSelection(0, 6, 4, 'right'), 1);
    assert.equal(moveGridSelection(0, 6, 4, 'left'), 5);
    assert.equal(moveGridSelection(1, 6, 4, 'down'), 5);
    assert.equal(moveGridSelection(5, 6, 4, 'up'), 1);
    assert.equal(formatClipSize(500), '<1 KB');
    assert.equal(formatClipSize(128 * 1024), '128 KB');
    assert.equal(formatClipSize(1.5 * 1024 * 1024), '1.5 MB');
});

test('GNOME Shell 46–50 compatibility shims dispatch cleanly across versions', () => {
    const meta = JSON.parse(readFileSync('metadata.json', 'utf8'));
    assert.deepEqual(meta['shell-version'], ['46', '47', '48', '49', '50']);

    // Cursor: GNOME 49–50 actor.set_cursor_type vs GNOME 46–48 display.set_cursor
    const actorCalls = [];
    const displayCalls = [];
    assert.equal(
        setActorCursor(
            {set_cursor_type: c => actorCalls.push(c)},
            {set_cursor: c => displayCalls.push(c)},
            'crosshair',
            {CROSSHAIR: 7},
            {CROSSHAIR: 99},
        ),
        'actor',
    );
    assert.deepEqual(actorCalls, [7]);
    assert.deepEqual(displayCalls, []);

    assert.equal(
        setActorCursor(
            {},
            {set_cursor: c => displayCalls.push(c)},
            'move',
            undefined,
            {MOVE_OR_RESIZE_WINDOW: 12, DEFAULT: 1},
        ),
        'display',
    );
    assert.deepEqual(displayCalls, [12]);

    // Event actor: GNOME 48–50 stage.get_event_actor vs GNOME 46–47 event.get_source
    const a1 = {name: 'a1'};
    const a2 = {name: 'a2'};
    assert.equal(resolveEventActor({get_event_actor: () => a1}, {get_source: () => a2}), a1);
    assert.equal(resolveEventActor({}, {get_source: () => a2}), a2);

    // ImageContent.set_bytes: GNOME 49–50 6-arg vs GNOME 46–48 5-arg
    const calls6 = [];
    const ok6 = setImageContentBytes(
        {set_bytes: (...args) => { calls6.push(args); return true; }},
        {context: {get_backend: () => ({get_cogl_context: () => 'cogl'})}},
        'px', 1, 10, 20, 40,
    );
    assert.equal(ok6, true);
    assert.deepEqual(calls6, [['cogl', 'px', 1, 10, 20, 40]]);

    const calls5 = [];
    const ok5 = setImageContentBytes(
        {set_bytes: (...args) => { calls5.push(args); return true; }},
        {},
        'px', 1, 10, 20, 40,
    );
    assert.equal(ok5, true);
    assert.deepEqual(calls5, [['px', 1, 10, 20, 40]]);

    // Fallback from 6-arg throwing TypeError to 5-arg
    const callsFallback = [];
    const okFallback = setImageContentBytes(
        {set_bytes: (...args) => { if (args.length === 6) throw new TypeError('arity'); callsFallback.push(args); return true; }},
        {context: {get_backend: () => ({get_cogl_context: () => 'cogl'})}},
        'px', 1, 10, 20, 40,
    );
    assert.equal(okFallback, true);
    assert.deepEqual(callsFallback, [['px', 1, 10, 20, 40]]);

    // Direct 5-arg dispatch when GI method reports length === 5 (GNOME 46–48, avoids GJS warning spam)
    const callsDirect5 = [];
    const okDirect5 = setImageContentBytes(
        {set_bytes: (p, f, w, h, s) => { callsDirect5.push([p, f, w, h, s]); return true; }},
        {context: {get_backend: () => ({get_cogl_context: () => 'cogl'})}},
        'px', 1, 10, 20, 40,
    );
    assert.equal(okDirect5, true);
    assert.deepEqual(callsDirect5, [['px', 1, 10, 20, 40]]);

    // IME preedit: GNOME 47–50 has_preedit() vs GNOME 46 layout text diff
    assert.equal(isTextPreediting({has_preedit: () => true}), true);
    assert.equal(isTextPreediting({has_preedit: () => false}), false);
    assert.equal(isTextPreediting({get_text: () => 'hi', get_layout: () => ({get_text: () => 'hinihao'})}), true);
    assert.equal(isTextPreediting({get_text: () => 'hi', get_layout: () => ({get_text: () => 'hi'})}), false);

    // ScrollView child & vadjustment: GNOME 48–50 set_child/vadjustment vs GNOME 46–47 add_child/vscroll_bar
    let added = null;
    assert.equal(setScrollViewChild({set_child: c => { added = ['set', c]; }}, 'box'), 'set_child');
    assert.deepEqual(added, ['set', 'box']);
    assert.equal(setScrollViewChild({add_child: c => { added = ['add', c]; }}, 'box'), 'add_child');
    assert.deepEqual(added, ['add', 'box']);
    const adj1 = {value: 1};
    const adj2 = {value: 2};
    assert.equal(getScrollVAdjustment({vadjustment: adj1}), adj1);
    assert.equal(getScrollVAdjustment({get_vscroll_bar: () => ({adjustment: adj2})}), adj2);
});

test('pin workbench: rotate geometry preserves center, magnetic snap aligns edges/centers, arrange tiles cleanly', () => {
    const rotated = rotatePinGeometry({x: 100, y: 200, baseWidth: 400, baseHeight: 200, zoom: 0.5, opacity: 1});
    // Old visual box: 200x100 at (100,200) -> center (200,250). New visual box: 100x200 -> (150,150).
    assert.equal(rotated.baseWidth, 200);
    assert.equal(rotated.baseHeight, 400);
    assert.equal(rotated.x, 150);
    assert.equal(rotated.y, 150);

    const other = {x: 300, y: 120, width: 200, height: 150};
    // Moving box left edge near other's right edge (500) and top near other's top (120).
    const snapped = snapPinPosition({x: 506, y: 114, width: 160, height: 150}, [other], 10);
    assert.equal(snapped.x, 500);
    assert.equal(snapped.y, 120);
    assert.equal(snapped.guides.length, 2);

    // Beyond threshold -> no snap.
    const free = snapPinPosition({x: 620, y: 400, width: 160, height: 150}, [other], 10);
    assert.equal(free.x, 620);
    assert.equal(free.y, 400);
    assert.equal(free.guides.length, 0);

    // Side-by-side arrangement wraps cleanly across rows inside monitor.
    const mon = {x: 0, y: 0, width: 600, height: 500};
    const arranged = arrangePinsGrid(
        [
            {x: 0, y: 0, width: 260, height: 140},
            {x: 0, y: 0, width: 260, height: 180},
            {x: 0, y: 0, width: 260, height: 120},
        ],
        mon,
        12,
    );
    assert.deepEqual(arranged[0], {x: 16, y: 44});
    assert.deepEqual(arranged[1], {x: 288, y: 44});
    assert.deepEqual(arranged[2], {x: 16, y: 236});
});

test('annotation handles resize boxes and arrow endpoints and color picker formats HEX/RGB/HSL', () => {
    const rectAnn = {id: 1, type: 'rect', x: 50, y: 40, width: 100, height: 80, color: '#ff3b30', strokeWidth: 3};
    assert.equal(annotationHandles(rectAnn).length, 4);
    assert.equal(hitAnnotationHandle(rectAnn, {x: 151, y: 118}), 'se');
    assert.equal(hitAnnotationHandle(rectAnn, {x: 100, y: 80}), null);

    const grown = resizeAnnotationHandle(rectAnn, 'se', {x: 210, y: 170}, {width: 400, height: 300});
    assert.deepEqual({x: grown.x, y: grown.y, width: grown.width, height: grown.height}, {x: 50, y: 40, width: 160, height: 130});
    // Dragging NW past SE flips cleanly with non-negative dimensions.
    const flipped = resizeAnnotationHandle(rectAnn, 'nw', {x: 200, y: 160}, {width: 400, height: 300});
    assert.deepEqual({x: flipped.x, y: flipped.y, width: flipped.width, height: flipped.height}, {x: 150, y: 120, width: 50, height: 40});

    const arrowAnn = {id: 2, type: 'arrow', x1: 20, y1: 30, x2: 140, y2: 90, color: '#34c759', strokeWidth: 3};
    assert.equal(hitAnnotationHandle(arrowAnn, {x: 22, y: 28}), 'start');
    assert.equal(hitAnnotationHandle(arrowAnn, {x: 138, y: 92}), 'end');
    const movedTip = resizeAnnotationHandle(arrowAnn, 'end', {x: 220, y: 45}, {width: 400, height: 300});
    assert.deepEqual({x1: movedTip.x1, y1: movedTip.y1, x2: movedTip.x2, y2: movedTip.y2}, {x1: 20, y1: 30, x2: 220, y2: 45});

    assert.equal(nextColorFormat('hex'), 'rgb');
    assert.equal(nextColorFormat('rgb'), 'hsl');
    assert.equal(nextColorFormat('hsl'), 'oklch');
    assert.equal(nextColorFormat('oklch'), 'hex');
    assert.equal(formatColor('#FA982E', 'hex'), '#FA982E');
    assert.equal(formatColor('#FA982E', 'rgb'), 'rgb(250, 152, 46)');
    assert.equal(formatColor('#FA982E', 'hsl'), 'hsl(31, 95%, 58%)');
    assert.equal(formatColor('#000000', 'hsl'), 'hsl(0, 0%, 0%)');
    assert.equal(formatColor('#FFFFFF', 'hsl'), 'hsl(0, 0%, 100%)');
});
