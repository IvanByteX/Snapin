import test from 'node:test';
import assert from 'node:assert/strict';
import {crop,mapAxis,validFrame} from '../build/capture/geometry.js';
import {adjust,anchor,handles,hit} from '../build/selection/model.js';
import {translator} from '../build/i18n/index.js';
const rect=(x,y,width,height)=>({x,y,width,height});
const bounds=rect(0,0,4480,1440);
const frame={bounds,monitors:[rect(0,0,1920,1080),rect(1920,0,2560,1440)],width:6720,height:2160,scale:1.5};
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
    assert.equal(translator('zh_CN',system)('Capture'),'截图');
    assert.equal(translator('zh_CN',system)('Missing'),'Missing');
    assert.equal(translator('en',system)('Capture'),'Capture');
    assert.equal(translator('system',system)('Capture'),'automatic');
});
