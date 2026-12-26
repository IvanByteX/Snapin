// Injected only into the private headless test session.
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {freeze,encode} from './platform/gnome50.js';

const delay=ms=>new Promise(resolve=>GLib.timeout_add(0,ms,()=>{resolve();return false;}));
const now=()=>GLib.get_monotonic_time();

async function until(condition,message,limit=400){
    for(let i=0;i<limit;i++){
        if(condition())return;
        await delay(10);
    }
    throw Error(message);
}

function assert(condition,message){
    if(!condition)throw Error('ASSERT FAILED: '+message);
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
    const click=async(x,y)=>{
        move(x,y);
        await delay(15);
        mouse.notify_button(now(),1,Clutter.ButtonState.PRESSED);
        await delay(15);
        mouse.notify_button(now(),1,Clutter.ButtonState.RELEASED);
        await delay(15);
    };
    async function drag(x,y,u,v){
        move(x,y);
        await delay(20);
        mouse.notify_button(now(),1,Clutter.ButtonState.PRESSED);
        await delay(20);
        move(u,v);
        await delay(20);
        mouse.notify_button(now(),1,Clutter.ButtonState.RELEASED);
        await delay(20);
    }

    // Launch only on the isolated session bus with a synthetic profile.
    assert(GLib.get_home_dir()===GLib.getenv('SNAPIN_TEST_DIR'),'test home');
    const proc=Gio.Subprocess.new(['fcitx5','-D','--disable=wayland,waylandim,cloudpinyin'],0);
    const board=new St.Widget({width:4480,height:1440,style:'background-color: #09243a;'});
    Main.uiGroup.add_child(board);
    try {
        await delay(4800);
        await until(()=>Main.inputMethod._context,'IBus bridge',1200);
        ext.getSettings().set_string('language','zh_CN');
        key(Clutter.KEY_F1);
        await until(()=>ext.state==='selecting','capture');
        await drag(100,100,4400,1060);
        ext.session.setTool('text');
        const editor=()=>ext.overlay.get_children().find(a=>a instanceof St.Entry);
        const panel=()=>ext.overlay.get_children().find(a=>a.name==='snapin-candidates' && a.visible);
        async function type(text){
            for(const k of text){
                key(k.charCodeAt(0));
                await delay(85);
            }
            await until(()=>editor()?.clutter_text.has_preedit() && panel()?.mapped,'visible candidates');
            await delay(150);
        }
        await click(320,230);
        Gio.Subprocess.new(['fcitx5-remote','-s','pinyin'],0);
        await delay(300);
        await type('nihao');
        const snap=await freeze();
        const area={x:390,y:280,width:1040,height:300};
        const bytes=await encode(snap,area,[area],new Gio.Cancellable());
        GLib.file_set_contents(GLib.get_home_dir()+'/ime.png',bytes.get_data());
        key(Clutter.KEY_space);
        await until(()=>editor()?.get_text()==='你好' && !panel(),'space commits 你好');
        await type('zhongguo');
        key(Clutter.KEY_1);
        await until(()=>editor()?.get_text()==='你好中国' && !panel(),'numeric selection');
        console.log('SNAPIN_FCITX_SPACE_NUMBER_OK');
        await type('ni');
        key(Clutter.KEY_Escape);
        await until(()=>editor()?.get_text()==='你好中国' && !panel() && !editor().clutter_text.has_preedit(),'Esc clears preedit');
        await click(800,500);
        assert(ext.session.history.items[0].text==='你好中国','committed annotation');
        await click(4350,900);
        await type('ceshi');
        assert(panel().x>=2560 && panel().x+panel().width<=4480 &&
            panel().y+panel().height<=1080,'candidate clamped to secondary monitor');
        console.log('SNAPIN_FCITX_ESCAPE_EDGE_OK');
        key(Clutter.KEY_Return);
        await until(()=>editor() && !panel() && !editor().clutter_text.has_preedit(),'Enter handled by IM');
        assert(ext.state==='selecting' && !editor().get_text().includes('\n'),'no export or extra newline');
        console.log('SNAPIN_FCITX_ENTER_OK');
        await type('wo');
        ext.stop();
        await delay(200);
        assert(!ext.overlay && ext.state==='idle','cleanup while composing');
        if (GLib.getenv('SNAPIN_OCR') === '1') {
            const sample = new St.Label({x:280,y:170,width:500,height:112,
                style:'font-size: 30px; color: black; background-color: white; padding: 18px;',
                text:'Snapin 2026'});
            board.add_child(sample);
            await delay(180);
            key(Clutter.KEY_F1);
            await until(()=>ext.state==='selecting','OCR capture');
            await drag(286,176,772,276);
            key(Clutter.KEY_o);
            await until(()=>global.stage.get_key_focus() instanceof Clutter.Text &&
                global.stage.get_key_focus().get_text().includes('2026'),'OCR review',1200);
            const review=global.stage.get_key_focus();
            Gio.Subprocess.new(['fcitx5-remote','-s','pinyin'],0);
            await delay(300);
            for (const k of 'nihao') {
                key(k.charCodeAt(0));
                await delay(85);
            }
            await until(()=>review.has_preedit() && panel()?.mapped,'OCR candidates');
            key(Clutter.KEY_F3);
            await delay(120);
            assert(ext.state==='selecting' && review.has_preedit(),'OCR preedit blocks pin');
            key(Clutter.KEY_space);
            await until(()=>review.get_text().includes('你好')&&!panel(),'OCR Chinese correction');
            ext.stop();
            console.log('SNAPIN_OCR_FCITX_OK');
        }
    } finally {
        board.destroy();
        proc.force_exit();
    }
    console.log('SNAPIN_PASS');
}
