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

export type AspectPreset = 'free' | '16:9' | '4:3' | '1:1' | '9:16';
export const ASPECT_PRESETS: readonly AspectPreset[] = ['free', '16:9', '4:3', '1:1', '9:16'] as const;

export function aspectRatioValue(preset: AspectPreset): number | null {
    switch (preset) {
        case '16:9': return 16 / 9;
        case '4:3': return 4 / 3;
        case '1:1': return 1;
        case '9:16': return 9 / 16;
        default: return null;
    }
}

export function adjustConstrained(
    r: Rect,
    mode: Mode,
    from: Point,
    to: Point,
    b: Rect,
    ratio: number | null,
): Rect {
    if (!ratio || ratio <= 0 || mode === 'move') return adjust(r, mode, from, to, b);
    const right = b.x + b.width;
    const bottom = b.y + b.height;

    if (mode === 'new') {
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        const sx = dx < 0 ? -1 : 1;
        const sy = dy < 0 ? -1 : 1;
        const maxW = sx > 0 ? right - from.x : from.x - b.x;
        const maxH = sy > 0 ? bottom - from.y : from.y - b.y;
        let w = Math.abs(dx);
        let h = Math.abs(dy);
        if (w / ratio >= h) h = w / ratio;
        else w = h * ratio;
        if (w > maxW) { w = maxW; h = w / ratio; }
        if (h > maxH) { h = maxH; w = h * ratio; }
        w = Math.round(w);
        h = Math.round(h);
        return {
            x: sx > 0 ? Math.round(from.x) : Math.round(from.x - w),
            y: sy > 0 ? Math.round(from.y) : Math.round(from.y - h),
            width: Math.max(0, w),
            height: Math.max(0, h),
        };
    }

    const raw = adjust(r, mode, from, to, b);
    if (!raw.width || !raw.height) return raw;
    const anchorX = mode.includes('w') ? r.x + r.width : r.x;
    const anchorY = mode.includes('n') ? r.y + r.height : r.y;
    const growLeft = mode.includes('w');
    const growUp = mode.includes('n');
    const maxW = growLeft ? anchorX - b.x : right - anchorX;
    const maxH = growUp ? anchorY - b.y : bottom - anchorY;
    let w = raw.width;
    let h = raw.height;
    if (mode === 'n' || mode === 's') w = h * ratio;
    else if (mode === 'e' || mode === 'w') h = w / ratio;
    else if (w / ratio >= h) h = w / ratio;
    else w = h * ratio;
    if (w > maxW) { w = maxW; h = w / ratio; }
    if (h > maxH) { h = maxH; w = h * ratio; }
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    const x = growLeft ? clamp(anchorX - w, b.x, right - w) : clamp(anchorX, b.x, right - w);
    const y = growUp ? clamp(anchorY - h, b.y, bottom - h) : clamp(anchorY, b.y, bottom - h);
    return {x: Math.round(x), y: Math.round(y), width: w, height: h};
}

export function fitRectToAspect(r: Rect, ratio: number, b: Rect): Rect {
    if (!r.width || !r.height || ratio <= 0) return {...r};
    const cx = r.x + r.width / 2;
    const cy = r.y + r.height / 2;
    let w = r.width;
    let h = r.height;
    if (w / h > ratio) w = h * ratio;
    else h = w / ratio;
    if (w > b.width) { w = b.width; h = w / ratio; }
    if (h > b.height) { h = b.height; w = h * ratio; }
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    const x = Math.round(clamp(cx - w / 2, b.x, b.x + b.width - w));
    const y = Math.round(clamp(cy - h / 2, b.y, b.y + b.height - h));
    return {x, y, width: w, height: h};
}

export function resizeRectByDelta(r: Rect, dw: number, dh: number, b: Rect): Rect {
    if (!r.width || !r.height) return {...r};
    const maxW = b.x + b.width - r.x;
    const maxH = b.y + b.height - r.y;
    return {
        x: r.x,
        y: r.y,
        width: Math.round(clamp(r.width + dw, 1, Math.max(1, maxW))),
        height: Math.round(clamp(r.height + dh, 1, Math.max(1, maxH))),
    };
}

// The caller supplies frozen window frames in front-to-back stacking order.
export function windowAt(windows: readonly Rect[], p: Point, bounds: Rect): Rect | null {
    const win = windows.find(w => p.x >= w.x && p.x < w.x + w.width &&
        p.y >= w.y && p.y < w.y + w.height);
    return win ? intersect(win, bounds) : null;
}

export function hoverTarget(
    windows: readonly Rect[],
    monitors: readonly Rect[],
    p: Point,
    bounds: Rect,
): {rect: Rect; kind: 'window' | 'screen'} | null {
    const win = windowAt(windows, p, bounds);
    if (win) return {rect: win, kind: 'window'};
    const mon = monitors.find(
        m => p.x >= m.x && p.x < m.x + m.width && p.y >= m.y && p.y < m.y + m.height,
    );
    const screen = mon ? intersect(mon, bounds) : null;
    return screen ? {rect: screen, kind: 'screen'} : null;
}

export const CLICK_DRAG_THRESHOLD = 4;

export function isClickJitter(from: Point, to: Point, threshold = CLICK_DRAG_THRESHOLD): boolean {
    return Math.hypot(to.x - from.x, to.y - from.y) <= threshold;
}

export interface SavedSelection {
    rect: Rect;
    bounds: Rect;
    monitors: Rect[];
}

export function sameRect(a: Rect, b: Rect): boolean {
    return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

export function sameMonitorLayout(a: readonly Rect[], b: readonly Rect[]): boolean {
    return a.length === b.length && a.every((m, i) => sameRect(m, b[i]));
}

export function resolveLastSelection(
    saved: SavedSelection | null,
    frame: {bounds: Rect; monitors: readonly Rect[]},
): Rect | null {
    if (!saved) return null;
    if (!sameRect(saved.bounds, frame.bounds) || !sameMonitorLayout(saved.monitors, frame.monitors))
        return null;
    const {rect} = saved;
    if (rect.width <= 0 || rect.height <= 0) return null;
    const clipped = intersect(rect, frame.bounds);
    if (!clipped || !sameRect(clipped, rect)) return null;
    if (!frame.monitors.some(m => intersect(rect, m) !== null)) return null;
    return {...rect};
}
