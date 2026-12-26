// Injected only into the private headless test session.
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {freeze,geometry,encode} from './platform/gnome50.js';
const delay=ms=>new Promise(resolve=>GLib.timeout_add(0,ms,()=>{resolve();return false;}));
const now=()=>GLib.get_monotonic_time();
async function until(condition,message){
    for(let i=0;i<300;i++){
        if(condition())return;
        await delay(10);
    }
    throw Error(message);
}
export async function probe(ext){
    await delay(1800);
    Main.overview.hide();
    await delay(500);
    const seat=global.stage.context.get_backend().get_default_seat();
    const keyboard=seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const mouse=seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    const key=k=>{
        keyboard.notify_keyval(now(),k,Clutter.KeyState.PRESSED);
        keyboard.notify_keyval(now(),k,Clutter.KeyState.RELEASED);
    };
    const move=(x,y)=>mouse.notify_absolute_motion(now(),x,y);
    async function drag(x,y,u,v){
        move(x,y);
        await delay(25);
        mouse.notify_button(now(),1,Clutter.ButtonState.PRESSED);
        await delay(25);
        move(u,v);
        await delay(25);
        mouse.notify_button(now(),1,Clutter.ButtonState.RELEASED);
        await delay(25);
    }
    const board=new St.Widget({width:4480,height:1440,style:'background-color: #09243a;'});
    Main.uiGroup.add_child(board);
    for(const x of [200,1880,1960,2200])
        board.add_child(new St.Widget({x,y:0,width:40,height:1440,style:'background-color: #fa982e;'}));
    await delay(200);
    const save=(name,bytes)=>GLib.file_set_contents(GLib.get_home_dir()+'/'+name+'.png',bytes.get_data());
    async function sample(name){
        const snapshot=await freeze();
        const frame=geometry(snapshot);
        console.log('SNAPIN_FRAME',JSON.stringify(frame));
        const area={x:0,y:0,width:frame.width,height:750};
        save(name,await encode(snapshot,area,[area],new Gio.Cancellable()));
    }
    async function readPng(name){
        const bytes=await new Promise(resolve=>clipboard.get_content(type,"image/png",(_,data)=>resolve(GLib.Bytes.new(data.get_data().slice()))));
        console.log("SNAPIN_BYTES",bytes?.get_size());
        const file=Gio.File.new_for_path(GLib.get_home_dir()+"/"+name+".png");
        await new Promise((resolve,reject)=>file.replace_contents_bytes_async(bytes,null,false,0,null,(_,res)=>{
            try{resolve(file.replace_contents_finish(res));}catch(e){reject(e);}
        }));
    }
    const clipboard=St.Clipboard.get_default();
    const type=St.ClipboardType.CLIPBOARD;
    clipboard.set_text(type,'sentinel');
    await sample('before');
    async function start(){
        const begin=now();
        key(Clutter.KEY_F1);
        await until(()=>ext.state==='selecting','F1');
        console.log('SNAPIN_SELECT_MS',(now()-begin)/1000);
    }
    async function close(k){
        key(k);
        await until(()=>ext.state==='idle','exit');
        if(ext.overlay||Main.actionMode!==1)throw Error('modal leak');
    }
    for(const language of ['en','zh_CN']){
        ext.getSettings().set_string('language',language);
        move(500,400);
        await start();
        await delay(100);
        await sample(language);
        await close(Clutter.KEY_Escape);
        const text=await new Promise(resolve=>clipboard.get_text(type,(_,text)=>resolve(text)));
        if(text!=='sentinel') throw Error('clipboard changed');
    }
    for(const [name,args] of [
        ['left',[100,100,500,300]],['right',[2800,800,2000,200]],
        ['seam',[1820,100,2020,200]],['gap',[1800,1000,2100,1200]],
    ]){
        await start();
        await drag(...args);
        console.log('SNAPIN_REGION',name,ext.overlay?.get_last_child().text);
        await close(Clutter.KEY_Return);
        await readPng(name);
        if(name!=="gap")continue;
        const proc=Gio.Subprocess.new(['gjs','-m',GLib.getenv('SNAPIN_READER'),GLib.get_home_dir()+'/'+name+'-gtk.png'],0);
        await new Promise((resolve,reject)=>proc.wait_check_async(null,(_,res)=>{
            try{resolve(proc.wait_check_finish(res));}catch(e){reject(e);}
        }));
    }
    board.destroy();
    console.log('SNAPIN_PASS');
}
