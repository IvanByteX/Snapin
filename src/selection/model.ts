import {clamp, intersect, type Rect} from '../capture/geometry.js';

export type Point={x:number;y:number};
export const handles=['nw','n','ne','e','se','s','sw','w'] as const;
export type Handle=typeof handles[number];
export type Mode=Handle|'new'|'move';

export function anchor(r:Rect,h:Handle):Point{
    return {
        x:r.x+(h.includes('w')?0:h.includes('e')?r.width:r.width/2),
        y:r.y+(h.includes('n')?0:h.includes('s')?r.height:r.height/2),
    };
}
export function hit(r:Rect,p:Point):Mode{
    if(!r.width||!r.height)return 'new';
    let best:Mode='new', distance=8;
    for(const h of handles){
        const a=anchor(r,h);
        const d=Math.hypot(a.x-p.x,a.y-p.y);
        if(d<distance){distance=d;best=h;}
    }
    if(best!=='new')return best;
    return p.x>=r.x&&p.x<r.x+r.width&&p.y>=r.y&&p.y<r.y+r.height?'move':'new';
}
export function adjust(r:Rect,mode:Mode,from:Point,to:Point,b:Rect):Rect{
    const dx=to.x-from.x,dy=to.y-from.y;
    const right=b.x+b.width,bottom=b.y+b.height;
    if(mode==='move')return {...r,x:clamp(r.x+dx,b.x,right-r.width),y:clamp(r.y+dy,b.y,bottom-r.height)};
    let x=r.x,y=r.y,u=x+r.width,v=y+r.height;
    if(mode==='new'){
        x=from.x;y=from.y;u=to.x;v=to.y;
    }else{
        if(mode.includes('w'))x+=dx;
        if(mode.includes('e'))u+=dx;
        if(mode.includes('n'))y+=dy;
        if(mode.includes('s'))v+=dy;
    }
    x=clamp(x,b.x,right);u=clamp(u,b.x,right);
    y=clamp(y,b.y,bottom);v=clamp(v,b.y,bottom);
    return {x:Math.min(x,u),y:Math.min(y,v),width:Math.abs(u-x),height:Math.abs(v-y)};
}

// The caller supplies frozen window frames in front-to-back stacking order.
export function windowAt(windows: readonly Rect[], p: Point, bounds: Rect): Rect | null {
    const win = windows.find(w => p.x >= w.x && p.x < w.x + w.width &&
        p.y >= w.y && p.y < w.y + w.height);
    return win ? intersect(win, bounds) : null;
}
