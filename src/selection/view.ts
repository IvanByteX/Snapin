import Clutter from 'gi://Clutter';
import St from 'gi://St';
import {crop,clamp,type Frame,type Rect} from '../capture/geometry.js';
import {adjust,anchor,handles,hit,type Mode,type Point} from './model.js';
import type {Translator} from '../i18n/index.js';

const cursors={
    new:Clutter.CursorType.CROSSHAIR,move:Clutter.CursorType.MOVE,
    n:Clutter.CursorType.N_RESIZE,s:Clutter.CursorType.S_RESIZE,
    e:Clutter.CursorType.E_RESIZE,w:Clutter.CursorType.W_RESIZE,
    ne:Clutter.CursorType.NE_RESIZE,nw:Clutter.CursorType.NW_RESIZE,
    se:Clutter.CursorType.SE_RESIZE,sw:Clutter.CursorType.SW_RESIZE,
};
const arrows=new Map([
    [Clutter.KEY_Left,{x:-1,y:0}],[Clutter.KEY_Right,{x:1,y:0}],
    [Clutter.KEY_Up,{x:0,y:-1}],[Clutter.KEY_Down,{x:0,y:1}],
]);
function point(event:Clutter.Event){
    const [x,y]=event.get_coords();
    return {x:Math.round(x),y:Math.round(y)};
}
function place(actor:St.Widget,x:number,y:number,width:number,height:number){
    actor.set_position(x,y);
    actor.set_size(width,height);
    actor.visible=width>0&&height>0;
}

export function select(root:St.Widget,frame:Frame,tr:Translator,
    submit:(r:Rect)=>void,stop:()=>void,fail:()=>void){
    const {bounds,monitors}=frame;
    function child(style_class:string){
        const widget=new St.Widget({style_class});
        root.add_child(widget);
        return widget;
    }
    const masks=Array.from({length:4},()=>child('snapin-mask'));
    const border=child('snapin-border');
    const dots=handles.map(()=>child('snapin-handle'));
    const label=new St.Label({style_class:'snapin-caption'});
    root.add_child(label);
    let r:Rect={x:0,y:0,width:0,height:0};
    let drag:{r:Rect;mode:Mode;from:Point}|undefined;
    const [x,y]=global.get_pointer();
    let pointer={x,y};
    function draw(){
        const {x,y,width:w,height:h}=r;
        const full=w>0&&h>0;
        place(masks[0],0,0,bounds.width,y);
        place(masks[1],0,y,x,h);
        place(masks[2],x+w,y,bounds.width-x-w,h);
        place(masks[3],0,y+h,bounds.width,bounds.height-y-h);
        place(border,x,y,w,h);
        handles.forEach((handle,i)=>{
            const a=anchor(r,handle);
            place(dots[i],Math.round(a.x)-4,Math.round(a.y)-4,full?9:0,9);
        });
        const region=crop(r,frame);
        if(!full)label.text=tr('Drag to select   ·   Enter or Ctrl+C to copy   ·   Esc to cancel');
        else if(!region)label.text=tr('Select an area on a display');
        else{
            const values=[w,h,region.pixels.width,region.pixels.height];
            label.text=tr('Logical %1 × %2   ·   PNG %3 × %4 px').replace(/%(\d)/g,(_,i)=>String(values[Number(i)-1]));
        }
        const m=monitors.find(m=>pointer.x>=m.x&&pointer.x<m.x+m.width&&pointer.y>=m.y&&pointer.y<m.y+m.height)??monitors[0];
        const [,lw]=label.get_preferred_width(-1),[,lh]=label.get_preferred_height(-1);
        const left=full?x:m.x+(m.width-lw)/2;
        const top=full?(y-lh-14>=m.y?y-lh-14:y+h+14):m.y+46;
        label.set_position(Math.round(clamp(left,m.x,m.x+m.width-lw)),Math.round(clamp(top,m.y,m.y+m.height-lh)));
    }
    function listen(signal:string,fn:(e:Clutter.Event)=>void){
        root.connect(signal,(_,e)=>{
            try{fn(e);}catch{fail();}
            return Clutter.EVENT_STOP;
        });
    }
    listen('button-press-event',e=>{
        if(e.get_button()!==1)return;
        pointer=point(e);
        drag={r,from:pointer,mode:hit(r,pointer)};
        r=adjust(r,drag.mode,pointer,pointer,bounds);
        draw();
    });
    function motion(e:Clutter.Event){
        pointer=point(e);
        root.set_cursor_type(cursors[drag?.mode??hit(r,pointer)]);
        if(!drag)return;
        r=adjust(drag.r,drag.mode,drag.from,pointer,bounds);
        draw();
    }
    listen('motion-event',motion);
    listen('button-release-event',e=>{
        if(e.get_button()===1){motion(e);drag=undefined;}
    });
    listen('key-press-event',e=>{
        const k=e.get_key_symbol();
        if(k===Clutter.KEY_Escape){stop();return;}
        if(drag)return;
        const delta=arrows.get(k);
        if(delta&&r.width&&r.height){
            r=adjust(r,'move',{x:0,y:0},delta,bounds);
            draw();
        }
        if(k===Clutter.KEY_Return||k===Clutter.KEY_KP_Enter||
            ((e.get_state()&Clutter.ModifierType.CONTROL_MASK)&&(k===Clutter.KEY_c||k===Clutter.KEY_C)))
            submit(r);
    });
    root.set_cursor_type(Clutter.CursorType.CROSSHAIR);
    draw();
}
