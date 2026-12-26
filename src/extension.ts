import Shell from 'gi://Shell';
import type Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {bind,freeze,geometry,present,release,encode,copy} from './platform/gnome50.js';
import {translator} from './i18n/index.js';
import {crop,type Rect} from './capture/geometry.js';
import {select} from './selection/view.js';

export default class Snapin extends Extension {
    private generation=0;
    private state:'idle'|'capturing'|'selecting'|'exporting'='idle';
    private cleanup:(()=>void)[]=[];
    private overlay?:St.Widget;
    private grab?:Clutter.Grab;
    private cancel?:Gio.Cancellable;

    private translate(){
        return translator(this.getSettings().get_string('language'),s=>this.gettext(s));
    }
    enable(){
        const unbind=bind(()=>void this.start());
        if(!unbind){
            const tr=this.translate();
            Main.notifyError('Snapin',tr('Shortcut already in use (F1)'));
            return;
        }
        const monitors=Main.layoutManager.connect('monitors-changed',()=>this.stop());
        const mode=Main.sessionMode.connect('updated',()=>this.stop());
        this.cleanup=[unbind,()=>Main.layoutManager.disconnect(monitors),()=>Main.sessionMode.disconnect(mode)];
    }
    disable(){
        this.stop();
        for(const f of this.cleanup.splice(0)) f();
    }
    private stop(){
        this.generation++;
        this.state='idle';
        this.cancel?.cancel();
        this.cancel=undefined;
        const {grab,overlay}=this;
        this.grab=undefined;
        this.overlay=undefined;
        try{if(grab) release(grab);}finally{overlay?.destroy();}
    }
    private async start(){
        if(this.state!=='idle')return;
        const tr=this.translate();
        this.state='capturing';
        const id=++this.generation;
        const fail=()=>{
            if(id!==this.generation)return;
            this.stop();
            Main.notifyError('Snapin',tr('Capture failed. Try again or use Print.'));
        };
        try{
            const snapshot=await freeze();
            if(id!==this.generation)return;
            if(Number(Main.actionMode)!==Shell.ActionMode.NORMAL){this.stop();return;}
            const frame=geometry(snapshot);
            const root=this.overlay=new St.Widget({reactive:true,can_focus:true,content:snapshot.content,
                width:frame.bounds.width,height:frame.bounds.height,accessible_name:tr('Capture')});
            const submit=async(r:Rect)=>{
                if(this.state!=='selecting'||id!==this.generation)return;
                try{
                    const region=crop(r,frame);
                    if(!region)return;
                    this.state='exporting';
                    this.cancel=new Gio.Cancellable();
                    const bytes=await encode(snapshot,region.pixels,region.visible,this.cancel);
                    if(id!==this.generation)return;
                    copy(bytes);
                    this.stop();
                }catch{fail();}
            };
            this.grab=present(root);
            select(root,frame,tr,submit,()=>this.stop(),fail);
            this.state='selecting';
        }catch{fail();}
    }
}
