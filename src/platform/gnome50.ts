declare const console: {warn(...args:string[]):void};
import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export function bind(start:()=>void) {
    const display=global.display;
    const action=display.grab_accelerator('F1',Meta.KeyBindingFlags.IGNORE_AUTOREPEAT);
    if(!action) return null;
    const name=Meta.external_binding_name_for_action(action);
    Main.wm.allowKeybinding(name,Shell.ActionMode.NORMAL);
    const signal=display.connect('accelerator-activated',(_,id)=>{
        if(id===action && Number(Main.actionMode)===Shell.ActionMode.NORMAL) start();
    });
    return ()=>{
        display.disconnect(signal);
        Main.wm.allowKeybinding(name,Shell.ActionMode.NONE);
        display.ungrab_accelerator(action);
    };
}
export async function freeze(){
    const shooter=new Shell.Screenshot();
    const [content,scale]=await shooter.screenshot_stage_to_content();
    const texture=(content as Clutter.TextureContent).get_texture();
    return {content,scale,texture};
}

import Gio from 'gi://Gio';
import GdkPixbuf from 'gi://GdkPixbuf';
import St from 'gi://St';
import {type Rect,type Frame,validFrame} from '../capture/geometry.js';

export function geometry({texture,scale}:Awaited<ReturnType<typeof freeze>>):Frame {
    const frame={
        bounds:{x:0,y:0,width:global.stage.width,height:global.stage.height},
        monitors:Main.layoutManager.monitors.map(({x,y,width,height})=>({x,y,width,height})),
        scale,width:texture.get_width(),height:texture.get_height(),
    };
    if(!validFrame(frame)){
        console.warn('Snapin: invalid geometry',JSON.stringify(frame));
        throw Error('Invalid capture transform');
    }
    return frame;
}
export function present(root:St.Widget){
    Main.uiGroup.add_child(root);
    return Main.pushModal(root);
}
export function release(grab:Clutter.Grab){Main.popModal(grab);}

export async function encode({texture,scale}:Awaited<ReturnType<typeof freeze>>,pixels:Rect,visible:Rect[],cancel:Gio.Cancellable){
    const {x,y,width,height}=pixels;
    const stream=Gio.MemoryOutputStream.new_resizable();
    // GNOME 50's screenshot.js promisifies this static method at Shell startup.
    const pixbuf=await (Shell.Screenshot.composite_to_stream as unknown as
        (...args:unknown[])=>Promise<GdkPixbuf.Pixbuf>)(texture,x,y,width,height,scale,null,0,0,1,stream);
    stream.close(null);
    const bytes=stream.steal_as_bytes();
    if(cancel.is_cancelled() || visible.reduce((sum,r)=>sum+r.width*r.height,0)===width*height)
        return bytes;

    // The stage may contain opaque pixels outside the monitor union.
    const masked=GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB,true,8,width,height);
    masked.fill(0);
    for(const r of visible){
        const dx=r.x-x,dy=r.y-y;
        pixbuf.copy_area(dx,dy,r.width,r.height,masked,dx,dy);
    }
    const output=Gio.MemoryOutputStream.new_resizable();
    await new Promise<void>((resolve,reject)=>{
        masked.save_to_streamv_async(output,'png',null,null,cancel,(_,result)=>{
            try{GdkPixbuf.Pixbuf.save_to_stream_finish(result);resolve();}catch(e){reject(e);}
        });
    });
    output.close(null);
    return output.steal_as_bytes();
}
export function copy(bytes:Awaited<ReturnType<typeof encode>>){
    St.Clipboard.get_default().set_content(St.ClipboardType.CLIPBOARD,'image/png',bytes);
}
