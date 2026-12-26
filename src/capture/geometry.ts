export interface Rect { x:number; y:number; width:number; height:number }
export interface Frame {
    bounds:Rect; monitors:Rect[]; scale:number; width:number; height:number;
}
export const clamp=(n:number,min:number,max:number)=>Math.max(min,Math.min(n,max));

export function validFrame({bounds,scale,width,height,monitors}:Frame){
    return monitors.length>0 && Number.isFinite(scale) && scale>0 && width>0 && height>0 &&
        Math.abs(bounds.width*scale-width)<=1 && Math.abs(bounds.height*scale-height)<=1;
}

export function mapAxis(a:number,b:number,origin:number,scale:number,limit:number){
    const pixel=(v:number)=>clamp(Math.round((v-origin)*scale),0,limit);
    const start=pixel(Math.min(a,b));
    return {start,length:pixel(Math.max(a,b))-start};
}
export function intersect(a:Rect,b:Rect):Rect|null {
    const x=Math.max(a.x,b.x), y=Math.max(a.y,b.y);
    const width=Math.min(a.x+a.width,b.x+b.width)-x;
    const height=Math.min(a.y+a.height,b.y+b.height)-y;
    return width>0 && height>0 ? {x,y,width,height}:null;
}
export function crop(selection:Rect,frame:Frame){
    if(!validFrame(frame))throw Error('Invalid capture transform');
    const {bounds,scale,width,height}=frame;
    function map(r:Rect):Rect{
        const x=mapAxis(r.x,r.x+r.width,bounds.x,scale,width);
        const y=mapAxis(r.y,r.y+r.height,bounds.y,scale,height);
        return {x:x.start,y:y.start,width:x.length,height:y.length};
    }
    const pixels=map(selection);
    const visible=frame.monitors.map(m=>intersect(pixels,map(m))).filter(r=>r!==null);
    return visible.length?{pixels,visible}:null;
}

export function selectionMonitor(rect: Rect, monitors: Rect[]) {
    let best = monitors[0],
        area = 0;
    for (const monitor of monitors) {
        const part = intersect(rect, monitor);
        if (part && part.width * part.height > area) {
            area = part.width * part.height;
            best = monitor;
        }
    }
    return best;
}
