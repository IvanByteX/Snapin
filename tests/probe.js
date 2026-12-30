// Injected only into the private headless test session.
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GdkPixbuf from 'gi://GdkPixbuf';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {freeze,geometry,encode,runRenderWorker} from './platform/gnome50.js';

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

function makeEncodedImage(width,height,rgbaHex,format){
    const pixbuf=GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB,format==='png',8,width,height);
    pixbuf.fill(rgbaHex);
    const [ok,buffer]=pixbuf.save_to_bufferv(format,[],[]);
    assert(ok && buffer.length>0,'encode '+format);
    return GLib.Bytes.new(buffer);
}

function decodePngBytes(bytes){
    const loader=GdkPixbuf.PixbufLoader.new_with_mime_type('image/png');
    loader.write(bytes.get_data());
    loader.close();
    const pb=loader.get_pixbuf();
    assert(pb,'decode png pixbuf');
    return pb;
}

function samplePixel(pb,x,y){
    const px=pb.get_pixels();
    const off=y*pb.rowstride+x*pb.n_channels;
    return [px[off],px[off+1],px[off+2],pb.n_channels>=4?px[off+3]:255];
}

export async function probe(ext){
    await delay(1800);
    Main.overview.hide();
    await delay(500);
    const seat=(global.stage.context?.get_backend?.() ?? Clutter.get_default_backend()).get_default_seat();
    const keyboard=seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    const mouse=seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    const key=k=>{
        keyboard.notify_keyval(now(),k,Clutter.KeyState.PRESSED);
        keyboard.notify_keyval(now(),k,Clutter.KeyState.RELEASED);
    };
    const keyCombo=(mod,k)=>{
        keyboard.notify_keyval(now(),mod,Clutter.KeyState.PRESSED);
        keyboard.notify_keyval(now(),k,Clutter.KeyState.PRESSED);
        keyboard.notify_keyval(now(),k,Clutter.KeyState.RELEASED);
        keyboard.notify_keyval(now(),mod,Clutter.KeyState.RELEASED);
    };
    const move=(x,y)=>mouse.notify_absolute_motion(now(),x,y);
    const click=async(x,y,button=1)=>{
        move(x,y);
        await delay(15);
        mouse.notify_button(now(),button,Clutter.ButtonState.PRESSED);
        await delay(15);
        mouse.notify_button(now(),button,Clutter.ButtonState.RELEASED);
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
        const area=name==='ocr'?{x:365,y:100,width:1150,height:870}:{x:0,y:0,width:frame.width,height:750};
        save(name,await encode(snapshot,area,[area],new Gio.Cancellable()));
    }
    async function readClipboardBytes(mime='image/png'){
        return await new Promise(resolve=>clipboard.get_content(type,mime,(_,data)=>
            resolve(data ? GLib.Bytes.new(data.get_data().slice()) : null)));
    }
    async function readPng(name){
        const bytes=await readClipboardBytes('image/png');
        assert(bytes && bytes.get_size()>0,'clipboard png '+name);
        console.log('SNAPIN_BYTES',bytes.get_size());
        const file=Gio.File.new_for_path(GLib.get_home_dir()+'/'+name+'.png');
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

    async function checkPreferences() {
        const proc=Gio.Subprocess.new(['env','GI_TYPELIB_PATH=/usr/lib/gnome-shell/girepository-1.0:/usr/lib64/gnome-shell/girepository-1.0','LD_LIBRARY_PATH=/usr/lib/gnome-shell:/usr/lib64/gnome-shell','gjs','-m',GLib.getenv('SNAPIN_PREFS_CHECK'),ext.path],0);
        await new Promise((resolve,reject)=>proc.wait_check_async(null,(_,res)=>{
            try{resolve(proc.wait_check_finish(res));}catch(e){reject(e);}
        }));
        console.log('SNAPIN_V04_PREFS_OK');
    }

    function checkUnbound() {
        for (const k of ['shortcut-pin', 'shortcut-clipboard'])
            assert(ext.settings.get_string(k) === '' && !ext.bindings.has(k), k + ' unbound');
    }
    checkUnbound();
    if (GLib.getenv('SNAPIN_EGO') === '1') {
        const settings = ext.getSettings();
        settings.set_string('language', 'ja');
        settings.set_string('language', 'zh_CN');
        await until(() => ext.indicator.pin.row.label.text === '贴图置顶', 'latest catalog wins');
        await start();
        await drag(100,100,700,460);
        await close(Clutter.KEY_F3);
        await until(() => ext.pins.count === 1, 'selection F3 without desktop shortcut');
        const value = await new Promise(resolve => clipboard.get_text(type,(_,text)=>resolve(text)));
        assert(value === 'sentinel', 'direct pin preserves clipboard');
        ext.pins.closeAllPins();
        settings.set_string('shortcut-pin', 'F1');
        await until(() => !settings.get_string('shortcut-pin'), 'conflict rolls back to unbound');
        settings.set_string('shortcut-pin', 'F3');
        settings.set_string('shortcut-clipboard', '<Alt>F3');
        await until(() => ext.bindings.size === 5, 'user opt-in');
        await start();
        const overlay = ext.overlay;
        const generation = ext.generation;
        let destroys = 0;
        overlay.connect('destroy', () => {
            destroys++;
            ext.stop(); // Simulate a synchronous close from a destroy handler.
        });
        settings.set_string('language', 'de');
        ext.disable();
        assert(destroys === 1 && ext.generation === generation + 1, 'no reentrant stop');
        assert(!ext.closingOverlay && !ext.overlayCleanup && !ext.grab, 'disable releases active selection');
        assert(!ext.settings && !ext.overlay && !ext.localeJob && !ext.localeTable, 'disable clears state');
        ext.enable();
        await until(() => ext.bindings.size === 5 && ext.localeTable, 'settings survive re-enable');
        clipboard.set_content(type, 'image/png', makeEncodedImage(100,100,0xff8800ff,'png'));
        key(Clutter.KEY_F3);
        await until(() => ext.pins.count === 1, 'opted-in desktop pin');
        keyCombo(Clutter.KEY_Alt_L,Clutter.KEY_F3);
        await until(() => ext.state === 'clipboard', 'opted-in panel');
        await close(Clutter.KEY_Escape);
        settings.reset('shortcut-pin');
        settings.reset('shortcut-clipboard');
        await until(() => ext.bindings.size === 3, 'reset releases global shortcuts');
        checkUnbound();
        await checkPreferences();
        console.log('SNAPIN_EGO_PASS');
        console.log('SNAPIN_PASS');
        return;
    }

    // Exercise the optional desktop bindings in suites that use them.
    ext.settings.set_string('shortcut-pin', 'F3');
    ext.settings.set_string('shortcut-clipboard', '<Alt>F3');
    await until(() => ext.bindings.size === 5, 'custom clipboard bindings');

    if (GLib.getenv('SNAPIN_V20') === '1') {
        const settings = ext.getSettings();
        settings.set_string('language', 'en');
        assert(ext.bindings.size === 5 && !settings.get_string('shortcut-record'), 'no default recording binding');
        function tree(actor) {
            return [actor, ...actor.get_children().flatMap(tree)];
        }
        const labels = tree(ext.indicator.menu.box).map(a => a.text).filter(Boolean);
        assert(labels.includes('Capture') && !labels.some(t => /Capture in [35] s/.test(t)), 'no countdown');
        await start();
        await drag(120,100,620,430);
        const s = ext.session;
        const sheet = () => ext.overlay.get_children().some(a => a.name === 'snapin-cheatsheet');
        keyCombo(Clutter.KEY_Shift_L,Clutter.KEY_slash);
        await until(sheet,'? opens help');
        key(Clutter.KEY_Escape);
        await until(() => !sheet(),'Esc closes help');
        key(Clutter.KEY_8);
        await delay(60);
        await drag(280,200,318,230);
        assert(s.history.items[0]?.type === 'loupe','8 draws loupe');
        keyCombo(Clutter.KEY_Control_L,Clutter.KEY_z);
        await until(() => !s.history.items.length,'undo loupe');
        s.setTool('picker');
        for (const fmt of ['rgb','hsl','oklch']) {
            key(Clutter.KEY_Tab);
            await until(() => s.colorFormat === fmt,'picker '+fmt);
        }
        key(Clutter.KEY_1);
        await delay(60);
        await drag(150,140,225,200);
        key(Clutter.KEY_3);
        await delay(60);
        for (const routing of ['elbow','curved']) {
            s.setArrowRouting(routing);
            await drag(280,160,410,220);
            assert(s.history.items.at(-1)?.routing === routing,'3 draws '+routing);
            if (routing === 'elbow') {
                keyCombo(Clutter.KEY_Control_L,Clutter.KEY_z);
                await until(() => s.history.items.length === 1,'undo elbow');
            }
        }
        s.addAnnotation({type:'redact',x:60,y:150,width:80,height:50,color:'#000000'});
        s.addAnnotation({type:'loupe',x:100,y:175,radius:22,zoom:2,color:'#ffffff',strokeWidth:2});
        await close(Clutter.KEY_F3);
        const pins = ext.pins, pin = pins.pins[0];
        const black = bytes => samplePixel(decodePngBytes(bytes),150,260).join() === '0,0,0,255';
        assert(black(pin.bytes),'redact under loupe stays black in display PNG');
        assert(black(pin.layers.baseBytes),'opaque redaction burned into base');
        board.hide();
        const focus = async p => {
            await delay(480);
            await click(p.geom.x+25,p.geom.y+25);
            await until(() => pins.focused === p,'focus pin');
        };
        await focus(pin);
        key(Clutter.KEY_p);
        await until(() => pin.clickThrough && !pin.actor.reactive && pin.geom.opacity === .35,'P dims pin');
        keyboard.notify_keyval(now(),Clutter.KEY_Control_L,Clutter.KeyState.PRESSED);
        keyCombo(Clutter.KEY_Shift_L,Clutter.KEY_F3);
        keyboard.notify_keyval(now(),Clutter.KEY_Control_L,Clutter.KeyState.RELEASED);
        await until(() => !pin.clickThrough && pin.actor.reactive && pin.geom.opacity === 1,'restore opacity');
        console.log('SNAPIN_V20_INPUT_OK');
        await focus(pin);
        key(Clutter.KEY_e);
        await until(() => ext.session?.toolbar.mapped,'E editor');
        const items = ext.session.history.items;
        assert(items.map(a=>a.type).join() === 'rect,arrow,loupe','only vectors restored');
        assert(black(pin.layers.baseBytes),'opaque redaction burned into base');
        ext.session.selectAnnotation(items[1].id);
        key(Clutter.KEY_Delete);
        await until(() => ext.session.history.items.length === 2,'remove existing arrow');
        await close(Clutter.KEY_Return);
        assert(pin.layers.annotations.length === 2 && pin.layers.annotations[0].type === 'rect' &&
            black(pin.bytes) && black(pin.layers.baseBytes),'apply keeps sanitized pixels');
        console.log('SNAPIN_V20_PRIVACY_OK');
        await focus(pin);
        keyCombo(Clutter.KEY_Alt_L,Clutter.KEY_1);
        await until(() => pin.group === 1,'assign group');
        key(Clutter.KEY_m);
        await until(() => pin.dockTab?.name === 'snapin-pin-docked' && pin.dockTab.mapped,'M dock');
        await buttonClick(pin.dockTab);
        await until(() => !pin.dockTab && pin.actor.reactive,'expand dock');
        assert(pins.pinFromBytes(makeEncodedImage(400,260,0x882233ff,'png'),'image/png'),'second image');
        await focus(pins.pins[1]);
        key(Clutter.KEY_d);
        await until(() => pins.pins[2]?.compare,'D wipe');
        const wipe = pins.pins[2], before = wipe.bytes;
        await focus(wipe);
        key(Clutter.KEY_x);
        await until(() => wipe.compare.showDiff && wipe.bytes !== before,'X diff');
        assert(samplePixel(decodePngBytes(wipe.bytes),5,5).join() === '255,46,136,255','diff heatmap');
        // P0-2: D -> E -> redact -> apply converts compare pin to normal pin, preserves clipboard, and Left/X never revert.
        clipboard.set_text(type,'compare-sentinel');
        key(Clutter.KEY_e);
        await until(() => ext.session?.toolbar.mapped,'E on compare pin');
        ext.session.addAnnotation({type:'redact',x:0,y:0,width:60,height:60,color:'#000000'});
        await close(Clutter.KEY_Return);
        assert(!wipe.compare,'compare pin converted to normal pin on edit apply');
        assert(samplePixel(decodePngBytes(wipe.bytes),5,5).join() === '0,0,0,255','compare edit redaction applied');
        await focus(wipe);
        key(Clutter.KEY_Left);
        key(Clutter.KEY_x);
        await delay(120);
        assert(samplePixel(decodePngBytes(wipe.bytes),5,5).join() === '0,0,0,255','Left/X after compare edit never revert redaction');
        const clipAfterCompareEdit = await new Promise(resolve => clipboard.get_text(type, (_, t) => resolve(t)));
        assert(clipAfterCompareEdit === 'compare-sentinel','compare edit apply did not touch clipboard');
        const json = pins.exportBoardJson();
        pins.closeAllPins();
        assert(!pins.count && pins.importBoardJson(json) === 3,'restore board');
        assert(JSON.stringify(JSON.parse(pins.exportBoardJson()).pins) === JSON.stringify(JSON.parse(json).pins),'round trip all pin records');
        pins.closeAllPins();
        console.log('SNAPIN_V20_BOARD_OK');
        board.show();
        const content = new St.Widget({x:200,y:120,width:600,height:260});
        for (let i=0;i<60;i++) content.add_child(new St.Widget({
            x:i*10,y:0,width:10,height:260,style:'background-color: #'+((i*i*1777891)%16777216).toString(16).padStart(6,'0')+';',
        }));
        board.add_child(content);
        await delay(120);
        await start();
        await drag(200,120,520,380);
        await buttonClick(tree(ext.overlay).find(a=>a.name === 'snapin-more'));
        await buttonClick(tree(ext.overlay).find(a=>a.name === 'snapin-scroll'));
        await until(() => ext.scroll?.stitcher.frameCount === 1,'scroll init');
        const scroll = ext.scroll;
        scroll.toggleAxis();
        await until(() => scroll.hStitcher.frameCount === 1,'horizontal init');
        content.set_position(120,120);
        await delay(100);
        await scroll.sampleOnce();
        await until(() => scroll.hStitcher.frameCount === 2,'horizontal stitch');
        await scroll.finish('copy');
        const result = decodePngBytes(await readClipboardBytes());
        assert(result.width === 600 && result.height === 390,'horizontal PNG dimensions');
        console.log('SNAPIN_V20_OK');
        console.log('SNAPIN_PASS');
        return;
    }

    if (GLib.getenv('SNAPIN_V14') === '1') {
        const settings = ext.getSettings();
        settings.set_string('language', 'zh_CN');
        const {renderQrRgba} = await import('./qr-fixture.mjs');
        const findNamed = (actor, targetName) => {
            if (!actor) return null;
            if (actor.name === targetName) return actor;
            for (const ch of actor.get_children?.() ?? []) {
                const hit = findNamed(ch, targetName);
                if (hit) return hit;
            }
            return null;
        };

        // 1. Aspect ratio preset (16:9), Shift+Arrow (10px nudge), Alt+Arrow (resize),
        //    Ruler (measure), Smooth Blur (separable box blur), Text Pill, Ctrl+D duplicate, [ / ] z-order,
        //    and Beautify Backdrop Frame ('B' -> ocean).
        await start();
        await drag(120, 100, 520, 420); // 400x320
        ext.session.setAspectPreset('16:9');
        assert(
            Math.abs(ext.session.rect.width / ext.session.rect.height - 16 / 9) < 0.03,
            `16:9 aspect ratio fitted: ${ext.session.rect.width}x${ext.session.rect.height}`,
        );
        const rx0 = ext.session.rect.x, rw0 = ext.session.rect.width;
        keyCombo(Clutter.KEY_Shift_L, Clutter.KEY_Right);
        await until(() => ext.session.rect.x === rx0 + 10, 'Shift+Right nudges selection by 10px');
        keyCombo(Clutter.KEY_Alt_L, Clutter.KEY_Right);
        await until(() => ext.session.rect.width === rw0 + 1, 'Alt+Right expands selection width by 1px');

        const selW = ext.session.rect.width, selH = ext.session.rect.height;
        const mId = ext.session.addAnnotation({
            type: 'measure', x1: 20, y1: 30, x2: 140, y2: 30, color: '#32ade6', strokeWidth: 3,
        });
        const bId = ext.session.addAnnotation({
            type: 'blur', x: 50, y: 50, width: 100, height: 80, radius: 10,
        });
        const tId = ext.session.addAnnotation({
            type: 'text', x: 180, y: 90, text: 'Snapin 1.4', color: '#ffffff', fontSize: 18, pill: true,
        });
        // Duplicate text annotation via Ctrl+D & reorder via '['
        ext.session.selectAnnotation(tId);
        keyCombo(Clutter.KEY_Control_L, Clutter.KEY_d);
        await until(() => ext.session.history.items.length === 4, 'Ctrl+D duplicates selected annotation');
        const dupId = ext.session.history.items[3].id;
        assert(dupId !== tId && ext.session.history.items[3].type === 'text', 'duplicated text annotation');
        key(Clutter.KEY_bracketleft);
        await until(() => ext.session.history.items[2].id === dupId, '[ sends selected annotation backward');
        assert(mId > 0 && bId > 0, 'measure and blur added');

        // Activate Ocean beautify frame via 'B' key
        assert(ext.session.framePreset === 'none', 'initial frame none');
        key(Clutter.KEY_b);
        await until(() => ext.session.framePreset === 'ocean', 'B cycles frame preset to ocean');

        await close(Clutter.KEY_Return);
        const framedBytes = await readClipboardBytes('image/png');
        const framedPb = decodePngBytes(framedBytes);
        const expectedPad = Math.round(40 * 1.5); // 60 px at 1.5x scale
        assert(
            framedPb.width === Math.round(selW * 1.5) + expectedPad * 2 &&
            framedPb.height === Math.round(selH * 1.5) + expectedPad * 2,
            `framed PNG dimensions ${framedPb.width}x${framedPb.height} vs expected ${Math.round(selW * 1.5) + expectedPad * 2}x${Math.round(selH * 1.5) + expectedPad * 2}`,
        );
        // Top-left corner pixel (4,4) should be Ocean gradient blue (b > r)
        const cornerPx = samplePixel(framedPb, 4, 4);
        assert(cornerPx[2] > cornerPx[0] + 60, `Ocean frame corner pixel=${cornerPx.join(',')}`);
        console.log('SNAPIN_V14_FRAME_TOOLS_OK');

        // 2. Capture a second clip (no frame), then test Pin workbench v1.4 (T compare 50%, L lock, G grayscale, 2/0/1 zoom)
        await start();
        await drag(120, 100, 420, 300);
        await close(Clutter.KEY_F3);
        assert(ext.pins.count === 1 && ext.clips.count === 2, 'second clip pinned');
        const pin = ext.pins.pins[0];
        board.hide();
        await delay(50);
        await click(pin.geom.x + 25, pin.geom.y + 25);

        // T: 50% compare opacity toggle & restore
        key(Clutter.KEY_t);
        await until(() => Math.abs(pin.geom.opacity - 0.5) < 0.02, 'T toggles 50% compare opacity');
        key(Clutter.KEY_t);
        await until(() => Math.abs(pin.geom.opacity - 1.0) < 0.02, 'T restores 100% opacity');

        // G: non-destructive grayscale effect toggle
        key(Clutter.KEY_g);
        await until(() => pin.grayscale && pin.image.get_effect('snapin-gray'), 'G enables grayscale effect');
        key(Clutter.KEY_g);
        await until(() => !pin.grayscale && !pin.image.get_effect('snapin-gray'), 'G disables grayscale effect');

        // 2 -> 200% zoom, 0 -> fit to screen, 1 -> 100%, L -> lock blocks zoom
        key(Clutter.KEY_2);
        await until(() => Math.abs(pin.geom.zoom - 2) < 0.02, '2 sets 200% zoom');
        key(Clutter.KEY_0);
        await until(() => pin.geom.zoom !== 2, '0 fits pin to monitor');
        key(Clutter.KEY_1);
        await until(() => Math.abs(pin.geom.zoom - 1) < 0.02, '1 resets to 100% zoom');
        key(Clutter.KEY_l);
        await until(() => pin.locked && pin.actor.has_style_class_name('snapin-pin-locked'), 'L locks pin');
        key(Clutter.KEY_2);
        await delay(50);
        assert(Math.abs(pin.geom.zoom - 1) < 0.02, 'locked pin ignores zoom shortcut');
        key(Clutter.KEY_l);
        await until(() => !pin.locked, 'L unlocks pin');
        ext.pins.closeAllPins();
        console.log('SNAPIN_V14_PIN_WORKBENCH_OK');

        // 3. Clipboard panel v1.4: horizontal Combine ↔ stitch + Q QR scan from clipboard card!
        keyCombo(Clutter.KEY_Alt_L, Clutter.KEY_F3);
        await until(() => ext.state === 'clipboard' && ext.clipboardPanel?.panel.mapped, 'clipboard panel opened');
        await delay(80);
        const combineH = findNamed(ext.clipboardPanel.panel, 'snapin-clip-combine-h');
        assert(combineH?.mapped && combineH.width > 0, 'Combine ↔ mapped with >= 2 clips');
        const [cx, cy] = combineH.get_transformed_position();
        await click(cx + combineH.width / 2, cy + combineH.height / 2);
        await until(() => ext.clips.count === 3, 'combined image appended to clipboard history');
        const combinedItem = ext.clips.items[0];
        assert(combinedItem.width > framedPb.width, `combined width ${combinedItem.width} > ${framedPb.width}`);
        key(Clutter.KEY_Escape);
        await until(() => ext.state === 'idle', 'clipboard panel closed');

        // Record a QR PNG into clips and press Q from clipboard panel
        const qrPayload = 'SNAPIN-14-CLIPBOARD-QR';
        const qrImg = renderQrRgba(qrPayload, {scale: 5, quiet: 4});
        const qrPb = GdkPixbuf.Pixbuf.new_from_bytes(
            GLib.Bytes.new(qrImg.data), GdkPixbuf.Colorspace.RGB, true, 8, qrImg.width, qrImg.height, qrImg.width * 4,
        );
        const [qrOk, qrPngBuf] = qrPb.save_to_bufferv('png', [], []);
        assert(qrOk && qrPngBuf.length > 0, 'qr png encoded');
        ext.recordClip(GLib.Bytes.new(qrPngBuf), qrImg.width, qrImg.height);
        keyCombo(Clutter.KEY_Alt_L, Clutter.KEY_F3);
        await until(() => ext.state === 'clipboard' && ext.clipboardPanel?.panel.mapped, 'reopen clipboard for QR');
        key(Clutter.KEY_q);
        await until(() => ext.overlay && findNamed(ext.overlay, 'snapin-qr-text-1')?.text === qrPayload, 'Q from clipboard panel decoded QR');
        await close(Clutter.KEY_Escape);
        console.log('SNAPIN_V14_CLIPBOARD_OK');

        board.show();
        await checkPreferences();
        console.log('SNAPIN_V14_OK');
        console.log('SNAPIN_PASS');
        return;
    }

    if (GLib.getenv('SNAPIN_V13') === '1') {
        const settings = ext.getSettings();
        settings.set_string('language', 'zh_CN');
        const {renderQrRgba} = await import('./qr-fixture.mjs');

        // 1. Spotlight outside-dimming + dashed/double arrows + step callout note + recent styles persistence.
        await start();
        await drag(120, 100, 560, 380);
        // Spotlight covers local x=60..140 (includes orange stripe at screen x=200 => local x=80..120).
        ext.session.addAnnotation({type: 'spotlight', x: 60, y: 40, width: 100, height: 120});
        ext.session.setTool('arrow');
        ext.session.setArrowStyle('dashed');
        ext.session.setColor('#34c759');
        await drag(320, 180, 440, 180);
        ext.session.setArrowStyle('double');
        ext.session.setColor('#32ade6');
        await drag(320, 230, 460, 230);
        ext.session.addAnnotation({
            type: 'step', x: 260, y: 200, number: 1, radius: 14, color: '#ff3b30', note: '步骤说明',
        });
        assert(ext.session.recentStyles.length >= 2, 'recent styles recorded on stroke commit');
        assert(settings.get_string('recent-styles').includes('#34c759'), 'recent styles persisted to GSettings');
        await close(Clutter.KEY_Return);
        const v13Bytes = await readClipboardBytes('image/png');
        const v13Pb = decodePngBytes(v13Bytes);
        // Scale 1.5x: local (95, 100) is inside spotlight on orange stripe #FA982E (250,152,46)
        // while local (95, 220) is OUTSIDE spotlight on same orange stripe -> dimmed (< 150 red)!
        const brightOrange = samplePixel(v13Pb, Math.round(95 * 1.5), Math.round(100 * 1.5));
        const dimmedOrange = samplePixel(v13Pb, Math.round(95 * 1.5), Math.round(220 * 1.5));
        assert(
            brightOrange[0] > 220 && dimmedOrange[0] < 140,
            `spotlight contrast inside=${brightOrange.join(',')} outside=${dimmedOrange.join(',')}`,
        );
        console.log('SNAPIN_V13_ANNOTATIONS_OK');

        // 2. Offline QR code scan from selection ('Q') AND from focused pin ('Q').
        const qrPayload = 'https://github.com/IvanByteX/Snapin';
        const qrImg = renderQrRgba(qrPayload, {scale: 5, quiet: 4});
        const qrPb = GdkPixbuf.Pixbuf.new_from_bytes(
            GLib.Bytes.new(qrImg.data),
            GdkPixbuf.Colorspace.RGB,
            true,
            8,
            qrImg.width,
            qrImg.height,
            qrImg.width * 4,
        );
        const [qrOk, qrPngBuf] = qrPb.save_to_bufferv('png', [], []);
        assert(qrOk && qrPngBuf.length > 0, 'encode synthetic QR png');
        const qrBytes = GLib.Bytes.new(qrPngBuf);
        const qrBox = new St.Widget({
            x: 640, y: 120, width: qrImg.width, height: qrImg.height,
            style: 'background-color: #fafafa;',
        });
        for (let r = 0; r < qrImg.dim; r++) {
            for (let c = 0; c < qrImg.dim; c++) {
                if (qrImg.modules[r * qrImg.dim + c]) {
                    qrBox.add_child(new St.Widget({
                        x: (c + 4) * 5, y: (r + 4) * 5, width: 5, height: 5,
                        style: 'background-color: #101010;',
                    }));
                }
            }
        }
        board.add_child(qrBox);
        await delay(100);

        await start();
        await drag(630, 110, 640 + qrImg.width + 10, 120 + qrImg.height + 10);
        key(Clutter.KEY_q);
        const findNamed = (actor, targetName) => {
            if (actor.name === targetName) return actor;
            for (const ch of actor.get_children?.() ?? []) {
                const hit = findNamed(ch, targetName);
                if (hit) return hit;
            }
            return null;
        };
        await until(() => findNamed(ext.overlay, 'snapin-qr-text-1')?.text === qrPayload, 'selection QR decoded exact payload');
        key(Clutter.KEY_Return);
        await until(() => ext.state === 'idle', 'QR copy closed overlay');
        const copiedQr = await new Promise(resolve => clipboard.get_text(type, (_, t) => resolve(t)));
        assert(copiedQr === qrPayload, `QR text copied to clipboard: ${copiedQr}`);
        qrBox.destroy();

        // Pin QR image and scan via focused pin 'Q'
        board.hide();
        assert(ext.pins.pinFromBytes(qrBytes, 'image/png'), 'pin synthetic QR PNG');
        const qrPin = ext.pins.pins[0];
        await click(qrPin.geom.x + 30, qrPin.geom.y + 30);
        key(Clutter.KEY_q);
        await until(() => ext.overlay && findNamed(ext.overlay, 'snapin-qr-text-1')?.text === qrPayload, 'pin QR decoded exact payload');
        await close(Clutter.KEY_Escape);
        ext.pins.closeAllPins();
        board.show();
        console.log('SNAPIN_V13_QR_OK');

        // 3. Flexible export formats (WebP + JPEG), filename template & copy-path after saving.
        const outDir = GLib.get_home_dir() + '/v13-exports';
        GLib.mkdir_with_parents(outDir, 0o700);
        settings.set_string('save-directory', outDir);
        settings.set_string('filename-template', 'Shot-{w}x{h}-{date}');
        settings.set_string('export-format', 'webp');
        settings.set_boolean('save-copy-path', true);
        settings.set_boolean('save-notify-open-folder', true);

        await start();
        await drag(120, 100, 520, 340);
        keyCombo(Clutter.KEY_Control_L, Clutter.KEY_s);
        await until(() => ext.state === 'dialog', 'webp save dialog opened');
        await delay(900);
        key(Clutter.KEY_Return);
        await until(() => ext.state === 'idle', 'webp save completed');
        const copiedWebpPath = await new Promise(resolve => clipboard.get_text(type, (_, t) => resolve(t)));
        assert(
            copiedWebpPath && copiedWebpPath.startsWith(outDir + '/Shot-600x360-') && copiedWebpPath.endsWith('.webp'),
            `webp saved & path copied: ${copiedWebpPath}`,
        );
        const [webpOk, webpRaw] = GLib.file_get_contents(copiedWebpPath);
        assert(
            webpOk && webpRaw.length > 16 &&
            new TextDecoder().decode(webpRaw.slice(0, 4)) === 'RIFF' &&
            new TextDecoder().decode(webpRaw.slice(8, 12)) === 'WEBP',
            'valid RIFF/WEBP file written',
        );

        // JPEG export
        settings.set_string('export-format', 'jpeg');
        await start();
        await drag(120, 100, 520, 340);
        keyCombo(Clutter.KEY_Control_L, Clutter.KEY_s);
        await until(() => ext.state === 'dialog', 'jpeg save dialog opened');
        await delay(900);
        key(Clutter.KEY_Return);
        await until(() => ext.state === 'idle', 'jpeg save completed');
        const copiedJpgPath = await new Promise(resolve => clipboard.get_text(type, (_, t) => resolve(t)));
        assert(copiedJpgPath && copiedJpgPath.endsWith('.jpg'), `jpeg saved & path copied: ${copiedJpgPath}`);
        const [jpgOk, jpgRaw] = GLib.file_get_contents(copiedJpgPath);
        assert(jpgOk && jpgRaw[0] === 0xff && jpgRaw[1] === 0xd8 && jpgRaw[2] === 0xff, 'valid JPEG magic header');
        console.log('SNAPIN_V13_EXPORT_OK');

        // Reset settings before prefs check
        for (const k of settings.settings_schema.list_keys()) settings.reset(k);
        await checkPreferences();
        console.log('SNAPIN_V13_OK');
        console.log('SNAPIN_PASS');
        return;
    }

    if (GLib.getenv('SNAPIN_V12') === '1') {
        ext.getSettings().set_string('language', 'zh_CN');
        // 1. Live mosaic preview + annotation handle resize + picker HEX->RGB->HSL Tab cycle.
        await start();
        await drag(120, 100, 560, 380);
        const rectId = ext.session.addAnnotation({
            type: 'rect', x: 30, y: 30, width: 100, height: 80, color: '#ff3b30', strokeWidth: 3,
        });
        ext.session.selectAnnotation(rectId);
        ext.session.setTool('select');
        // Drag SE handle of rect (120+130=250, 100+110=210) -> (310, 260)
        await drag(250, 210, 310, 260);
        const resized = ext.session.history.items.find(a => a.id === rectId);
        assert(resized.width >= 155 && resized.height >= 125, `annotation handle resize ${resized.width}x${resized.height}`);
        // Add mosaic annotation and verify async live mosaic sampling runs cleanly.
        ext.session.addAnnotation({type: 'mosaic', x: 180, y: 40, width: 80, height: 60, blockSize: 12});
        await delay(90);
        // Color picker Tab format cycling: HEX -> RGB -> HSL.
        ext.session.setTool('picker');
        assert(ext.session.colorFormat === 'hex', 'initial picker format hex');
        key(Clutter.KEY_Tab);
        await until(() => ext.session.colorFormat === 'rgb', 'Tab switches picker to rgb');
        const rgbStr = await ext.session.pickAt(200, 200);
        assert(rgbStr && rgbStr.startsWith('rgb('), `picker returned RGB: ${rgbStr}`);
        key(Clutter.KEY_Tab);
        await until(() => ext.session.colorFormat === 'hsl', 'Tab switches picker to hsl');
        const hslStr = await ext.session.pickAt(200, 200);
        assert(hslStr && hslStr.startsWith('hsl('), `picker returned HSL: ${hslStr}`);
        await close(Clutter.KEY_Return);
        assert(ext.clips.count === 1, 'v12 annotated capture recorded in clipboard');

        // 2. Floating Screenshot Clipboard Panel (Alt+F3): Edit ('E'), Pin ('F3'), Number ('1').
        keyCombo(Clutter.KEY_Alt_L, Clutter.KEY_F3);
        await until(() => ext.state === 'clipboard' && ext.clipboardPanel?.panel.mapped, 'floating clipboard panel mapped');
        key(Clutter.KEY_e);
        await until(() => ext.state === 'selecting' && ext.session?.toolbar.mapped, 'E from clipboard panel opens image editor');
        assert(ext.session.history.items.map(a => a.type).join() === 'rect', 'clipboard restores only vectors');
        await close(Clutter.KEY_F3);
        assert(ext.pins.count === 1, 'image editor pins annotated screenshot');

        // 3. Pin workbench: Rotate 90° (R) swaps dimensions, Flip (H), Arrange Side-by-Side.
        const pin1 = ext.pins.pins[0];
        const origW = pin1.imageWidth, origH = pin1.imageHeight;
        board.hide();
        await delay(50);
        await click(pin1.geom.x + 25, pin1.geom.y + 25);
        key(Clutter.KEY_r);
        await until(() => pin1.imageWidth === origH && pin1.imageHeight === origW, 'R rotates pin 90 deg');
        key(Clutter.KEY_h);
        await delay(40);
        assert(pin1.imageWidth === origH && pin1.imageHeight === origW, 'H flips pin cleanly');
        // Pin a second copy from clipboard panel and arrange side-by-side.
        keyCombo(Clutter.KEY_Alt_L, Clutter.KEY_F3);
        await until(() => ext.state === 'clipboard', 'reopen clipboard panel');
        key(Clutter.KEY_F3);
        await until(() => ext.state === 'idle' && ext.pins.count === 2, 'second pin created');
        ext.pins.arrangeVisiblePins();
        assert(ext.pins.pins[0].geom.x !== ext.pins.pins[1].geom.x || ext.pins.pins[0].geom.y !== ext.pins.pins[1].geom.y, 'arrange tiles pins');
        ext.pins.closeAllPins();

        // 4. Scroll capture 1.2: manual Add Frame + Undo Frame + finish to Annotate Image ('edit').
        board.show();
        const view = new St.Widget({x: 200, y: 120, width: 320, height: 260, clip_to_allocation: true});
        const content = new St.Widget({x: 0, y: 0, width: 320, height: 700, style: 'background-color: #102030;'});
        const colors = ['#d946ef', '#f97316', '#22c55e', '#38bdf8', '#eab308', '#ef4444', '#a855f7', '#14b8a6'];
        for (let i = 0; i < 16; i++) {
            content.add_child(new St.Widget({
                x: 20 + (i % 5) * 38, y: 44 + i * 32, width: 90 + (i % 3) * 30, height: 20,
                style: `background-color: ${colors[i % colors.length]};`,
            }));
        }
        view.add_child(content);
        board.add_child(view);
        await delay(80);
        await start();
        await drag(200, 120, 520, 380);
        ext.session.trigger('scroll');
        await until(() => ext.scroll && ext.scroll.stitcher.frameCount === 1, 'scroll init');
        content.set_position(0, -80);
        await delay(50);
        await ext.scroll.sampleOnce(true);
        await until(() => ext.scroll.stitcher.frameCount === 2, 'scroll manual frame 2');
        assert(ext.scroll.undoLast() === true && ext.scroll.stitcher.frameCount === 1, 'scroll undoLast restores frame 1');
        await ext.scroll.sampleOnce(true);
        await until(() => ext.scroll.stitcher.frameCount === 2, 'scroll re-append frame 2');
        await ext.scroll.finish('edit');
        await until(() => !ext.scroll && ext.state === 'selecting' && ext.session?.toolbar.mapped, 'scroll finish -> image editor');
        await close(Clutter.KEY_Escape);

        await checkPreferences();
        console.log('SNAPIN_V12_OK');
        console.log('SNAPIN_PASS');
        return;
    }

    if (GLib.getenv('SNAPIN_SCROLL') === '1') {
        ext.getSettings().set_string('language', 'zh_CN');
        // Render a synthetic scrollable viewport with distinct colored stripes and a sticky header.
        const view = new St.Widget({x: 200, y: 120, width: 320, height: 260, clip_to_allocation: true});
        const content = new St.Widget({x: 0, y: 0, width: 320, height: 700, style: 'background-color: #102030;'});
        const colors = ['#d946ef', '#f97316', '#22c55e', '#38bdf8', '#eab308', '#ef4444', '#a855f7', '#14b8a6', '#f43f5e', '#6366f1'];
        for (let i = 0; i < 18; i++) {
            content.add_child(new St.Widget({
                x: 20 + (i % 5) * 38,
                y: 44 + i * 32,
                width: 90 + (i % 3) * 30,
                height: 20,
                style: `background-color: ${colors[i % colors.length]};`,
            }));
        }
        const stickyHeader = new St.Widget({x: 0, y: 0, width: 320, height: 32, style: 'background-color: #1f2937;'});
        view.add_child(content);
        view.add_child(stickyHeader);
        board.add_child(view);
        await delay(100);

        await start();
        await drag(200, 120, 520, 380);
        // Launch Scroll Capture through the toolbar's More menu.
        const moreBtn = ext.session.toolbar.get_first_child().get_children().find(b => b.name === 'snapin-more');
        const [mx, my] = moreBtn.get_transformed_position();
        await click(mx + moreBtn.width / 2, my + moreBtn.height / 2);
        const toolsPopup = ext.overlay.get_children().find(a => a.name === 'snapin-tools');
        await until(() => toolsPopup?.mapped, 'more tools popup');
        const scrollBtn = toolsPopup.get_last_child().get_children().find(b => b.name === 'snapin-scroll');
        assert(scrollBtn?.mapped, 'scroll capture action');
        const [sx, sy] = scrollBtn.get_transformed_position();
        await click(sx + scrollBtn.width / 2, sy + scrollBtn.height / 2);

        await until(() => ext.scroll && ext.scroll.stitcher.frameCount === 1, 'scroll init frame');
        const hud = () => Main.uiGroup.get_children().find(a => a.name === 'snapin-scroll-hud');
        assert(hud()?.mapped && Main.actionMode === 1, 'scroll HUD mapped without modal grab');
        // Simulate user manually scrolling the content down by 80 logical px (120 physical px at 1.5x).
        content.set_position(0, -80);
        await delay(60);
        await ext.scroll.sampleOnce();
        await until(() => ext.scroll.stitcher.frameCount === 2, 'scroll stitched frame 2');
        assert(ext.scroll.stitcher.totalHeight > 390, 'stitched height grew');

        await ext.scroll.finish('copy');
        await until(() => !ext.scroll && !hud(), 'scroll finished and cleaned up');
        const stitched = decodePngBytes(await readClipboardBytes('image/png'));
        assert(stitched.width === 480 && stitched.height > 480, `stitched PNG size ${stitched.width}x${stitched.height}`);
        assert(ext.clips.count === 1, 'stitched capture saved to screenshot clipboard');

        // Verify cancel path cleans up without changing clipboard.
        clipboard.set_text(type, 'scroll sentinel');
        await start();
        await drag(200, 120, 520, 380);
        ext.session.trigger('scroll');
        await until(() => ext.scroll && ext.scroll.stitcher.frameCount === 1, 'scroll cancel session');
        ext.scroll.abort();
        await until(() => !ext.scroll && !hud(), 'scroll aborted cleanly');
        const clipAfterCancel = await new Promise(resolve => clipboard.get_text(type, (_, t) => resolve(t)));
        assert(clipAfterCancel === 'scroll sentinel', 'cancel keeps clipboard untouched');
        console.log('SNAPIN_SCROLL_OK');
        console.log('SNAPIN_PASS');
        return;
    }

    if (GLib.getenv('SNAPIN_REPEAT') === '1') {
        ext.getSettings().set_string('language', 'zh_CN');
        const repeatBar = () => ext.overlay?.get_children().find(a => a.name === 'snapin-repeat-bar');
        // No saved selection on fresh start or after cancelled capture.
        await start();
        assert(!repeatBar(), 'no repeat bar initially');
        key(Clutter.KEY_r);
        await delay(40);
        assert(ext.session.rect.width === 0, 'R does nothing without saved selection');
        // Clicking empty desktop (no window under pointer) selects that full display.
        await click(400, 400);
        await until(() => ext.session.rect.width === 1920 && ext.session.rect.height === 1080, 'click empty desktop selects screen');
        await close(Clutter.KEY_Escape);

        await start();
        assert(!repeatBar(), 'cancelled capture is not remembered');
        await drag(160, 140, 620, 420);
        await close(Clutter.KEY_F3);
        assert(ext.pins.count === 1, 'pin exported');
        ext.pins.closeAllPins();

        // Click the floating repeat pill on next capture.
        await start();
        await until(() => repeatBar()?.mapped, 'repeat bar visible');
        const btn = repeatBar().get_first_child();
        const [bx, by] = btn.get_transformed_position();
        await click(bx + btn.width / 2, by + btn.height / 2);
        await until(() => ext.session.rect.width === 460 && ext.session.rect.height === 280, 'repeat button restores rect');
        assert(!repeatBar().visible && ext.session.rect.x === 160 && ext.session.rect.y === 140, 'repeat bar hides once restored');
        await close(Clutter.KEY_Escape);

        // Press R on next capture and export via Enter (copy).
        await start();
        await until(() => repeatBar()?.mapped, 'repeat bar visible for R');
        key(Clutter.KEY_r);
        await until(() => ext.session.rect.width === 460 && ext.session.rect.height === 280, 'R restores rect');
        await close(Clutter.KEY_Return);
        const copied = decodePngBytes(await readClipboardBytes('image/png'));
        assert(copied.width === 690 && copied.height === 420, 'copied repeated rect matches expected pixels');

        // Screenshot clipboard: Alt+F3 opens the floating card panel, supports pin/edit/copy, and clears on disable.
        assert(ext.clips.count === 2 && ext.clips.items[0].thumbnail, 'exports recorded in screenshot clipboard');
        keyCombo(Clutter.KEY_Alt_L, Clutter.KEY_F3);
        await until(() => ext.state === 'clipboard' && ext.clipboardPanel?.panel.mapped, 'Alt+F3 opens floating clipboard panel');
        await delay(60);
        key(Clutter.KEY_F3);
        await until(() => ext.state === 'idle' && ext.pins.count === 1, 'F3 pins selected card from floating clipboard panel');
        ext.pins.closeAllPins();

        // Monitor layout change clears lastSelection; disable clears both lastSelection and screenshot clipboard.
        Main.layoutManager.emit('monitors-changed');
        await start();
        assert(!repeatBar(), 'monitors-changed clears saved selection');
        await drag(200, 160, 500, 360);
        await close(Clutter.KEY_Return);
        ext.disable();
        assert(ext.clips.count === 0, 'disable clears screenshot clipboard');
        ext.enable();
        await start();
        assert(!repeatBar(), 'disable clears saved selection');
        await close(Clutter.KEY_Escape);

        await checkPreferences();
        console.log('SNAPIN_CLIPBOARD_OK');
        console.log('SNAPIN_REPEAT_OK');
        console.log('SNAPIN_PASS');
        return;
    }

    if (GLib.getenv('SNAPIN_EDIT') === '1') {
        ext.getSettings().set_string('language', 'zh_CN');
        const pins = ext.pins;
        const activate = async button => {
            assert(button?.mapped, 'mapped action');
            const [x, y] = button.get_transformed_position();
            await click(x + button.width / 2, y + button.height / 2);
        };
        await start();
        await drag(100, 100, 540, 300);
        await close(Clutter.KEY_F3);
        const pin = pins.pins[0];
        board.hide();
        Object.assign(pin.geom, {x: 540, y: 310, zoom: 0.65, opacity: 0.45});
        pins.applyGeometry(pin);
        pins.syncVisibility();
        const original = pin.bytes, geometryBefore = JSON.stringify(pin.geom);
        const [px, py] = [565, 335];
        await click(px, py);
        key(Clutter.KEY_e);
        await until(() => ext.session?.toolbar.mapped, 'pin editor via E');
        const r = ext.session.rect;
        await drag(r.x - 30, r.y - 30, r.x + 40, r.y + 20);
        assert(JSON.stringify(ext.session.rect) === JSON.stringify(r), 'pin bounds locked');
        ext.session.setTool('arrow');
        await drag(r.x+40, r.y+70, r.x+180, r.y+130);
        assert(ext.session.history.items.length === 1, 'arrow drawn');
        await close(Clutter.KEY_Escape);
        assert(pin.bytes === original && pin.actor.visible, 'cancel keeps bytes');

        const strip = () => Main.uiGroup.get_children().find(a => a.name === 'snapin-pin-actions');
        await delay(60);
        move(px, py);
        await until(() => strip()?.mapped, 'pin hover after cancel');
        await delay(60);
        await activate(strip().get_children().find(b => b.name === 'snapin-pen'));
        await until(() => ext.session?.toolbar.mapped, 'pin editor via hover');
        const action = name => ext.session.toolbar.get_first_child().get_children().find(b => b.name === name);
        await delay(70);
        await activate(action('snapin-arrow'));
        await drag(r.x+370, r.y+190, r.x+220, r.y+115);
        keyCombo(Clutter.KEY_Control_L, Clutter.KEY_z);
        await until(() => ext.session.history.items.length === 0, 'undo');
        keyCombo(Clutter.KEY_Control_L, Clutter.KEY_y);
        await until(() => ext.session.history.items.length === 1, 'redo');
        ext.session.addAnnotation({type:'redact', x:30, y:30, width:70, height:50, color:'#11161f'});
        await activate(action('snapin-text'));
        await click(r.x+240, r.y+65);
        const editor = ext.overlay.get_children().find(a => a instanceof St.Entry);
        assert(editor, 'inline text');
        editor.set_text('贴图标注 2026');
        keyCombo(Clutter.KEY_Control_L, Clutter.KEY_Return);
        await until(() => ext.session.history.items.length === 3, 'text committed');
        await delay(100);
        const shot = await freeze();
        const area = {x: Math.round((r.x-65)*shot.scale), y: Math.round((r.y-75)*shot.scale),
            width: Math.round((r.width+130)*shot.scale), height: Math.round((r.height+230)*shot.scale)};
        save('pin-edit', await encode(shot, area, [area], new Gio.Cancellable()));
        await activate(action('snapin-check'));
        await until(() => ext.state === 'idle', 'apply');
        assert(pins.count === 1 && pins.pins[0] === pin && pin.bytes !== original &&
            JSON.stringify(pin.geom) === geometryBefore, 'replace in place');
        const pb = decodePngBytes(pin.bytes);
        assert(pb.width === 660 && pb.height === 300 && samplePixel(pb,55,55)[0] === 17, 'original pixels and redaction');
        await click(px, py, 3);
        await until(() => pins.contextMenu?.mapped, 'pin context');
        await delay(60);
        await activate(pins.contextMenu.get_children().find(b => b.label === '编辑贴图'));
        await until(() => ext.session?.toolbar.mapped, 'edit from menu');
        assert(!ext.session.history.canUndo && ext.session.history.items.map(a => a.type).join() === 'arrow,text', 'restored vectors without prior undo states');
        const beforeNoop = pin.bytes;
        await close(Clutter.KEY_Return);
        assert(pin.bytes === beforeNoop, 'empty apply keeps bytes');
        await delay(60);
        await click(px, py, 3);
        await until(() => pins.contextMenu?.mapped, 'pin context second');
        await delay(60);
        await activate(pins.contextMenu.get_children().find(b => b.label === '编辑贴图'));
        await until(() => ext.session?.toolbar.mapped, 'edit from menu second');
        ext.session.addAnnotation({type:'mosaic', x:120, y:30, width:60, height:40, blockSize:10});
        ext.session.addAnnotation({type:'step',x:300,y:220,number:1,radius:14,color:'#ff0000'});
        await close(Clutter.KEY_Return);
        assert(pin.bytes !== beforeNoop && samplePixel(decodePngBytes(pin.bytes),55,55)[0] === 17, 'prior redaction retained');
        pins.closeAllPins();

        const jpeg = makeEncodedImage(2100, 1050, 0xffffffFF, 'jpeg');
        assert(pins.pinFromBytes(jpeg, 'image/jpeg'), 'JPEG pin');
        const large = pins.pins[0];
        pins.editPin(large);
        await until(() => ext.session?.toolbar.mapped, 'JPEG editor');
        const box = ext.session.rect;
        assert(box.width < 2100 && box.height < 1050, 'large image scaled for editing');
        ext.session.addAnnotation({type:'redact', x:box.width/2, y:box.height/2, width:70, height:50, color:'#11161f'});
        await close(Clutter.KEY_F3);
        const result = decodePngBytes(large.bytes);
        assert(large.mime === 'image/png' && result.width === 2100 && result.height === 1050 &&
            samplePixel(result,1060,535)[0] === 17, 'JPEG retains source dimensions');
        const text = await new Promise(resolve => clipboard.get_text(type, (_, t) => resolve(t)));
        assert(text === 'sentinel', 'clipboard preserved');
        console.log('SNAPIN_PIN_EDIT_OK');
        console.log('SNAPIN_PASS');
        return;
    }

    if (GLib.getenv('SNAPIN_OCR') === '1') {
        const {testOcr} = await import('./ocr.js');
        await testOcr({ext, board, move, click, key, keyCombo, start, drag, delay, until, assert, sample});
        await checkPreferences();
        console.log('SNAPIN_PASS');
        return;
    }

    // Click the real panel button with a virtual pointer. Only the synthetic
    // test session is captured. Keep the menu images for visual inspection.
    board.hide();
    await delay(150);
    const indicator=ext.indicator;
    for (const language of ['zh_CN','en']) {
        ext.getSettings().set_string('language',language);
        const [ix,iy]=indicator.button.get_transformed_position();
        await click(ix+indicator.button.width/2,iy+indicator.button.height/2);
        await until(()=>indicator.menu.isOpen,'open panel by click');
        await delay(150);
        const snapshot=await freeze();
        const frame=geometry(snapshot);
        const area={x:frame.width-750,y:0,width:750,height:520};
        save('panel-'+language,await encode(snapshot,area,[area],new Gio.Cancellable()));
        const [x,y]=indicator.shot.row.get_transformed_position();
        await click(x+20,y+indicator.shot.row.height/2);
        await until(()=>ext.state==='selecting','capture by actual panel click');
        await close(Clutter.KEY_Escape);
    }
    // Use a real window managed by Mutter. Hover alone must never arm export.
    const app = Gio.Subprocess.new(['gjs', '-m', GLib.getenv('SNAPIN_WINDOW')], 0);
    const window = () => global.workspace_manager.get_active_workspace().list_windows()
        .find(w => w.get_title() === 'Snapin window test');
    try {
        await until(() => window()?.get_frame_rect().width > 500, 'GTK window');
        await delay(180);
        const {x, y, width, height} = window().get_frame_rect();
        const cx = Math.floor(x + width/2), cy = Math.floor(y + height/2);
        move(cx, cy);
        await start();
        await delay(100);
        assert(ext.overlay.get_children().some(a => a.has_style_class_name?.('snapin-window-preview')),
            'window hover outline');
        const shot = await freeze();
        const area = {x: Math.max(0, Math.round(x*shot.scale) - 60),
            y: Math.max(0, Math.round(y*shot.scale) - 60),
            width: Math.round(width*shot.scale) + 120, height: Math.round(height*shot.scale) + 120};
        save('window', await encode(shot, area, [area], new Gio.Cancellable()));
        key(Clutter.KEY_F3);
        await delay(80);
        assert(ext.state === 'selecting' && !ext.session.rect.width, 'hover is not a selection');
        await click(cx, cy);
        const r = ext.session.rect;
        assert(r.x === x && r.y === y && r.width === width && r.height === height &&
            ext.session.toolbar.visible, 'click selects GTK frame');
        await close(Clutter.KEY_F3);
        await until(() => ext.pins.count === 1, 'window pin');
        const pin = ext.pins.pins[0];
        const pixels = n => Math.round(n * 1.5);
        assert(pin.imageWidth === pixels(x + width) - pixels(x) &&
            pin.imageHeight === pixels(y + height) - pixels(y), 'window pin size');
        ext.pins.closeAllPins();
        await start();
        await drag(cx, cy, cx - 43, cy - 27);
        assert(ext.session.rect.width === 43 && ext.session.rect.height === 27, 'drag overrides window');
        await close(Clutter.KEY_Escape);
        console.log('SNAPIN_WINDOW_CLICK_DRAG_OK');
    } finally {
        app.force_exit();
    }
    await until(() => !window(), 'GTK window gone');
    board.show();
    await delay(120);

    // --- v0.1 regression checks ---
    for(const language of ['en','zh_CN']){
        ext.getSettings().set_string('language',language);
        move(500,400);
        await start();
        await delay(80);
        await sample(language);
        await close(Clutter.KEY_Escape);
        const text=await new Promise(resolve=>clipboard.get_text(type,(_,text)=>resolve(text)));
        assert(text==='sentinel','clipboard changed on Esc');
    }

    // The physical desktop has the high-DPI panel on the left.
    if (GLib.getenv('SNAPIN_REVERSED') === '1') {
        const frame = geometry(await freeze());
        assert(frame.monitors.some(m => m.x === 2560 && m.width === 1920), 'reversed layout');
        for (const [name, args, width, height] of [
            ['primary', [100,100,500,300], 600,300],
            ['secondary',[2800,800,2600,200],300,900],
            ['seam',[2460,100,2660,200],300,150],
            ['gap',[2700,1000,2400,1200],450,300],
        ]) {
            for (let i=0; i<(name==='gap'?1:10); i++) {
                await start();
                await drag(...args);
                if (name==='gap') ext.session.addAnnotation({type:'redact',x:0,y:0,width:300,height:200,color:'#11161f'});
                await close(Clutter.KEY_Return);
                const pb=decodePngBytes(await readClipboardBytes());
                assert(pb.width===width && pb.height===height,'reversed '+name+' size');
                if (name==='gap') {
                    assert(samplePixel(pb,239,120)[3]===255,'left edge opaque');
                    assert(samplePixel(pb,240,119)[3]===255,'top edge opaque');
                    assert(samplePixel(pb,240,120)[3]===0,'annotated gap transparent');
                }
            }
            console.log('SNAPIN_REVERSED_OK',name);
        }
        board.destroy();
        console.log('SNAPIN_PASS');
        return;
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
        if(name!=='gap')continue;
        const proc=Gio.Subprocess.new(['gjs','-m',GLib.getenv('SNAPIN_READER'),GLib.get_home_dir()+'/'+name+'-gtk.png'],0);
        await new Promise((resolve,reject)=>proc.wait_check_async(null,(_,res)=>{
            try{resolve(proc.wait_check_finish(res));}catch(e){reject(e);}
        }));
    }

    // --- v0.2 regression checks ---
    const pins=ext.pins;
    assert(pins,'PinManager missing');

    {
    // 1. Text-only & malformed clipboard do not create pins and do not alter clipboard.
    clipboard.set_text(type,'keep-my-text');
    await delay(40);
    key(Clutter.KEY_F3);
    await delay(120);
    assert(pins.count===0,'text clipboard should not pin');
    const keptText=await new Promise(resolve=>clipboard.get_text(type,(_,t)=>resolve(t)));
    assert(keptText==='keep-my-text','text clipboard altered on F3');

    clipboard.set_content(type,'image/png',GLib.Bytes.new(new TextEncoder().encode('not-a-valid-png')));
    await delay(40);
    key(Clutter.KEY_F3);
    await delay(120);
    assert(pins.count===0,'malformed png should not pin');
    const keptBad=await readClipboardBytes('image/png');
    assert(keptBad && new TextDecoder().decode(keptBad.get_data())==='not-a-valid-png','malformed clipboard altered');

    // 2. JPEG decoding test (Task 07).
    const jpegBytes=makeEncodedImage(320,180,0x22cc66ff,'jpeg');
    clipboard.set_content(type,'image/jpeg',jpegBytes);
    move(400,300);
    await delay(40);
    key(Clutter.KEY_F3);
    await until(()=>pins.count===1,'JPEG pin created');
    assert(pins.pins[0].imageWidth===320 && pins.pins[0].imageHeight===180,'JPEG decoded size');
    assert(pins.pins[0].mime==='image/jpeg','JPEG mime');
    console.log('SNAPIN_JPEG_PIN_OK');

    // Double-click closes pin (Task 09).
    {
        const p=pins.pins[0];
        const cx=p.geom.x+Math.round(p.image.width/2);
        const cy=p.geom.y+Math.round(p.image.height/2);
        move(cx,cy);
        await delay(20);
        mouse.notify_button(now(),1,Clutter.ButtonState.PRESSED);
        await delay(15);
        mouse.notify_button(now(),1,Clutter.ButtonState.RELEASED);
        await delay(40);
        mouse.notify_button(now(),1,Clutter.ButtonState.PRESSED);
        await delay(15);
        mouse.notify_button(now(),1,Clutter.ButtonState.RELEASED);
        await until(()=>pins.count===0,'double-click close');
    }
    console.log('SNAPIN_DBLCLICK_CLOSE_OK');

    // 3. Cross-monitor drag 10 times + pointer-centered zoom + opacity + focus isolation (Tasks 08, 09, 10).
    const brightPng=makeEncodedImage(300,150,0xe03322ff,'png');
    clipboard.set_content(type,'image/png',brightPng);
    move(500,350);
    await delay(40);
    const pinBegin=now();
    key(Clutter.KEY_F3);
    await until(()=>pins.count===1,'PNG pin created');
    console.log('SNAPIN_PIN_MS',(now()-pinBegin)/1000);

    // Unfocused pin ignores Esc (Task 10).
    assert(!pins.focused,'new pin should not steal focus');
    key(Clutter.KEY_Escape);
    await delay(60);
    assert(pins.count===1,'unfocused pin closed by Esc');

    // Drag across the x=1920 seam 10 times preserving grab anchor and aspect ratio.
    const pin=pins.pins[0];
    const origRatio=pin.image.width/pin.image.height;
    // GNOME stacks chrome below top_window_group. Place the opaque test chart
    // behind the pin so it cannot hide a missing pin/toolbar in visual checks.
    Main.uiGroup.set_child_below_sibling(board,pin.actor);
    const pinActions=()=>Main.uiGroup.get_children().find(a=>a.name==='snapin-pin-actions' && a.visible);
    move(pin.geom.x+90,pin.geom.y+70);
    await until(()=>pinActions()?.mapped,'pin hover controls');
    await delay(100);
    const barAction=async name=>{
        const b=pinActions().get_children().find(b=>b.name===name);
        const [x,y]=b.get_transformed_position();
        await click(x+b.width/2,y+b.height/2);
        await delay(90);
    };
    const actionShot=await freeze();
    const actionArea={x:350,y:185,width:910,height:620};
    const shotBytes=await encode(actionShot,actionArea,[actionArea],new Gio.Cancellable());
    save('pin-controls',shotBytes);
    const pinPixel=samplePixel(decodePngBytes(shotBytes),400,340);
    assert(pinPixel[0]>185 && pinPixel[2]<70,'pin visible above chart before capture');
    await barAction('snapin-plus');
    assert(pin.geom.zoom>1,'zoom in from pin controls');
    await barAction('snapin-minus');
    assert(Math.abs(pin.geom.zoom-1)<0.01,'zoom out from pin controls');
    pins.setClickThrough(pin,true);
    assert(!pinActions(),'no controls while click-through');
    pins.restoreAllClickThrough();
    console.log('SNAPIN_PIN_TOOLS_OK');
    assert(pin.geom.x>=0 && pin.geom.x+pin.image.width<=1920,'initial pin inside left monitor');
    for(let i=0;i<10;i++){
        const targetX=i%2===0 ? 2500 : 600;
        const targetY=i%2===0 ? 420 : 340;
        const gx=pin.geom.x+80;
        const gy=pin.geom.y+45;
        await drag(gx,gy,targetX,targetY);
        assert(Math.abs((targetX-pin.geom.x)-80)<=1,'drag anchor X drift on step '+i);
        assert(Math.abs((targetY-pin.geom.y)-45)<=1,'drag anchor Y drift on step '+i);
        assert(Math.abs(pin.image.width/pin.image.height-origRatio)<0.01,'aspect ratio drift on step '+i);
    }
    console.log('SNAPIN_DRAG_10X_OK');

    // Pointer-centered wheel zoom, Ctrl+wheel opacity, 1 reset zoom, Ctrl+C copy.
    {
        const zoomX=pin.geom.x+Math.round(pin.image.width*0.25);
        const zoomY=pin.geom.y+Math.round(pin.image.height*0.25);
        move(zoomX,zoomY);
        await delay(20);
        const oldZoom=pin.geom.zoom;
        mouse.notify_discrete_scroll(now(),Clutter.ScrollDirection.UP,Clutter.ScrollSource.WHEEL);
        await delay(40);
        assert(pin.geom.zoom>oldZoom,'wheel zoom in');
        const ratioX=(zoomX-pin.geom.x)/pin.image.width;
        const ratioY=(zoomY-pin.geom.y)/pin.image.height;
        assert(Math.abs(ratioX-0.25)<0.03 && Math.abs(ratioY-0.25)<0.03,'pointer-centered zoom anchor');
        assert(Math.abs(pin.image.width/pin.image.height-origRatio)<0.01,'zoom aspect ratio');

        keyboard.notify_keyval(now(),Clutter.KEY_Control_L,Clutter.KeyState.PRESSED);
        await delay(15);
        mouse.notify_discrete_scroll(now(),Clutter.ScrollDirection.DOWN,Clutter.ScrollSource.WHEEL);
        await delay(30);
        keyboard.notify_keyval(now(),Clutter.KEY_Control_L,Clutter.KeyState.RELEASED);
        await delay(20);
        assert(pin.geom.opacity<1 && pin.actor.opacity<255,'Ctrl+wheel opacity down');

        // Focus pin and test '1' reset zoom and Ctrl+C copy.
        await click(pin.geom.x+40,pin.geom.y+40);
        assert(pins.focused===pin,'pin focused on click');
        key(Clutter.KEY_1);
        await delay(40);
        assert(pin.geom.zoom===1,'1 resets zoom');

        clipboard.set_text(type,'before-pin-copy');
        await delay(30);
        keyCombo(Clutter.KEY_Control_L,Clutter.KEY_c);
        await delay(60);
        const copied=await readClipboardBytes('image/png');
        assert(copied && copied.get_size()===brightPng.get_size(),'Ctrl+C copied pin image');

        // Clicking outside unfocuses pin so Esc does not close it.
        await click(50,50);
        await delay(40);
        assert(!pins.focused,'outside click unfocuses pin');
        key(Clutter.KEY_Escape);
        await delay(50);
        assert(pins.count===1,'unfocused pin kept open after Esc');
    }
    console.log('SNAPIN_ZOOM_OPACITY_FOCUS_OK');

    // 4. Shift+F3 hide/restore, Overview hide/restore, Capture exclusion, Lock hide (Tasks 10 & 11).
    keyCombo(Clutter.KEY_Shift_L,Clutter.KEY_F3);
    await delay(50);
    assert(!pin.actor.visible,'Shift+F3 hides pin');
    keyCombo(Clutter.KEY_Shift_L,Clutter.KEY_F3);
    await delay(50);
    assert(pin.actor.visible,'Shift+F3 restores pin');

    Main.overview.show();
    await until(()=>!pin.actor.visible,'overview hides pin');
    Main.overview.hide();
    await until(()=>pin.actor.visible,'overview restores pin');

    // Place bright red pin at (400, 200) over #09243a background, press F1, capture over (450, 250).
    await drag(pin.geom.x+50,pin.geom.y+50,450,250);
    await until(()=>pinActions()?.mapped,'pin strip visible before capture');
    await start();
    assert(pin.actor.opacity===0 && !pin.actor.reactive && !pinActions(),'pin and controls hidden during capture');
    await drag(420,220,520,300);
    await close(Clutter.KEY_Return);
    assert(pin.actor.visible && pin.actor.opacity>0 && pin.actor.reactive,'pin restored after capture');
    {
        const capBytes=await readClipboardBytes('image/png');
        const loader=GdkPixbuf.PixbufLoader.new_with_mime_type('image/png');
        loader.write(capBytes.get_data());
        loader.close();
        const pb=loader.get_pixbuf();
        const px=pb.get_pixels();
        const off=Math.floor(pb.height/2)*pb.rowstride+Math.floor(pb.width/2)*pb.n_channels;
        // #09243a has R=9, G=36, B=58; bright red pin had R=224.
        assert(px[off]<40 && px[off+2]>40,'captured pixel must exclude hidden pin, got R='+px[off]+' B='+px[off+2]);
    }
    console.log('SNAPIN_CAPTURE_EXCLUDE_OK');

    // Lock hides pins and requires explicit Shift+F3 restore after unlock.
    pins.hideForLock();
    await delay(30);
    assert(!pin.actor.visible,'lock hides pin');
    keyCombo(Clutter.KEY_Shift_L,Clutter.KEY_F3);
    await delay(40);
    assert(pin.actor.visible,'explicit Shift+F3 restores after lock');

    // Close via Esc when focused.
    await click(pin.geom.x+40,pin.geom.y+40);
    key(Clutter.KEY_Escape);
    await until(()=>pins.count===0,'Esc closes focused pin');
    console.log('SNAPIN_VISIBILITY_LOCK_OK');

    // 5. 20 rounds of F1 -> Enter -> F3 -> close (v0.2 Gate).
    for(let round=0;round<20;round++){
        await start();
        await drag(120,120,260,220);
        await close(Clutter.KEY_Return);
        move(300,300);
        key(Clutter.KEY_F3);
        await until(()=>pins.count===1,'round '+round+' pin');
        const cur=pins.pins[0];
        await click(cur.geom.x+30,cur.geom.y+30);
        key(Clutter.KEY_Escape);
        await until(()=>pins.count===0,'round '+round+' close');
    }
    console.log('SNAPIN_20_ROUNDS_OK');

    // 6. Five 1920x1080 pins load test + budget limit without silent discard (Task 12).
    const fullHdPng=makeEncodedImage(1920,1080,0x336699ff,'png');
    clipboard.set_content(type,'image/png',fullHdPng);
    move(2600,400);
    await delay(40);
    for(let i=1;i<=5;i++){
        key(Clutter.KEY_F3);
        await until(()=>pins.count===i,'1080p pin #'+i);
    }
    assert(pins.totalPixels===5*1920*1080,'5x1080p pixel total');
    // Push past 16M pixel budget (6th=12.4M, 7th=14.5M, 8th=16.6M rejected).
    for(let i=6;i<=7;i++){
        key(Clutter.KEY_F3);
        await until(()=>pins.count===i,'1080p pin #'+i);
    }
    key(Clutter.KEY_F3);
    await delay(150);
    assert(pins.count===7,'budget exceeded must reject without dropping existing pins');
    console.log('SNAPIN_5X1080_BUDGET_OK');

    // Close all pins and verify zero leftover tracked chrome or uiGroup actors.
    while(pins.count>0){
        const p=pins.pins[pins.count-1];
        pins.closePin(p,false);
    }
    await delay(40);
    const leakedChrome=Main.layoutManager._trackedActors.filter(a=>a.actor?.has_style_class_name?.('snapin-pin'));
    const leakedUi=Main.uiGroup.get_children().filter(a=>a.has_style_class_name?.('snapin-pin'));
    assert(leakedChrome.length===0,'leaked chrome actors: '+leakedChrome.length);
    assert(leakedUi.length===0,'leaked uiGroup actors: '+leakedUi.length);
    console.log('SNAPIN_CLEANUP_OK');

    }
    console.log('SNAPIN_V02_REGRESSION_OK');

    // --- v0.3 annotation & export checks ---
    // 1. Toolbar visibility & positioning (below vs above near bottom edge).
    await start();
    await drag(100,100,700,460);
    assert(ext.session && ext.session.toolbar.visible,'toolbar visible after selection');
    {
        const [tx,ty]=ext.session.toolbar.get_position();
        assert(tx>=0 && ty>=460 && ty<1080,'toolbar below selection inside left monitor');
    }
    async function buttonClick(button) {
        const [x,y]=button.get_transformed_position();
        await click(x+button.width/2,y+button.height/2);
        await delay(80);
    }
    async function captureTools(name) {
        const snap=await freeze();
        const area={x:60,y:420,width:1140,height:660};
        save(name,await encode(snap,area,[area],new Gio.Cancellable()));
    }
    const bar=ext.session.toolbar;
    const first=bar.get_first_child();
    const second=ext.overlay.get_children().find(a=>a.name==='snapin-tools');
    const palette=ext.overlay.get_children().find(a=>a.name==='snapin-properties');
    const more=first.get_children()[5];
    assert(!second.visible && !palette.visible && bar.width<700,'toolbar compact by default');
    const home=bar.get_position();
    await buttonClick(more);
    assert(second.visible && !palette.visible && bar.x===home[0] && bar.y===home[1],'more tools anchored');
    await captureTools('expanded');
    key(Clutter.KEY_Escape);
    await delay(90);
    assert(!second.visible && bar.visible,'Esc collapses tools');
    await captureTools('compact');
    await buttonClick(first.get_children()[2]);
    assert(palette.mapped && !second.visible,'contextual properties');
    const sizes=palette.get_children().flatMap(c=>c.get_children?.()??[]);
    await buttonClick(sizes.find(b=>b.name==='line-5'));
    await drag(190,180,400,300);
    assert(ext.session.history.items[0]?.strokeWidth===5,'stroke chosen before drawing');
    await buttonClick(sizes.find(b=>b.name==='line-8'));
    assert(ext.session.history.items[0]?.strokeWidth===8,'stroke changed after drawing');
    await captureTools('styles');
    keyCombo(Clutter.KEY_Control_L,Clutter.KEY_z);
    await delay(80);
    assert(ext.session.history.items[0]?.strokeWidth===5,'stroke undo');
    ext.session.undo();
    await buttonClick(first.get_children()[4]);
    await buttonClick(sizes.find(b=>b.name==='font-24'));
    await click(310,300);
    const textEntry=ext.overlay.get_children().find(a=>a instanceof St.Entry);
    textEntry.set_text('字号');
    keyCombo(Clutter.KEY_Control_L,Clutter.KEY_Return);
    await delay(100);
    assert(ext.session.history.items[0]?.fontSize===24,'new text size');
    await buttonClick(sizes.find(b=>b.name==='font-32'));
    assert(ext.session.history.items[0]?.fontSize===32,'existing text size');
    ext.session.undo();
    ext.session.undo();
    key(Clutter.KEY_Tab);
    await delay(40);
    key(Clutter.KEY_Return);
    await delay(100);
    assert(!palette.visible && bar.visible,'keyboard activates select');
    console.log('SNAPIN_TOOLBAR_STYLES_OK');
    // Near bottom edge: toolbar must flip above selection.
    await drag(100,820,600,1060);
    {
        const [,ty]=ext.session.toolbar.get_position();
        assert(ty<820 && ty>=0,'toolbar flips above near bottom edge');
    }
    await close(Clutter.KEY_Escape);
    console.log('SNAPIN_V03_TOOLBAR_OK');

    // 2. Full annotation editing: rect, arrow, pen, mosaic, redact, move, recolor, undo/redo, delete,
    //    GTK4 text-dialog (cancel & confirm multiline), Save-As cancel preservation, and output parity!
    const sampleText='训练轮次 Epoch 20，学习率 1e-4\n第二行';
    await start();
    // Selection covers [100..700, 100..460] (600x360 logical -> 900x540 PNG at scale 1.5).
    // Orange vertical stripe sits at stage x=200..240 => selection-local x=100..140!
    await drag(100,100,700,460);
    const s=ext.session;
    assert(s,'selection session present');

    // Draw rectangle via pointer drag.
    s.setTool('rect');
    s.setColor('#ff3b30');
    await drag(120,120,260,220); // local (20,20,140,100)
    assert(s.history.items.length===1 && s.history.items[0].type==='rect','rect drawn');

    // Draw arrow via pointer drag.
    s.setTool('arrow');
    s.setColor('#32ade6');
    await drag(300,140,480,200);
    assert(s.history.items.length===2 && s.history.items[1].type==='arrow','arrow drawn');

    // Draw pen stroke via pointer drag.
    s.setTool('pen');
    s.setColor('#ffcc00');
    await drag(320,240,420,300);
    assert(s.history.items.length===3 && s.history.items[2].type==='pen','pen drawn');

    // Draw mosaic over orange/blue edge at stage x=180..260 (local x=80..160, y=150..230).
    s.setTool('mosaic');
    await drag(180,250,260,330);
    assert(s.history.items.length===4 && s.history.items[3].type==='mosaic','mosaic drawn');

    // Draw opaque solid redaction over orange stripe at stage x=200..240, y=350..410 (local x=100..140, y=250..310).
    s.setTool('redact');
    s.setColor('#11161f');
    await drag(200,350,240,410);
    assert(s.history.items.length===5 && s.history.items[4].type==='redact','redact drawn');

    // Test move, recolor, undo, redo, delete on rect (#1).
    s.setTool('select');
    const rectId=s.history.items[0].id;
    s.selectAnnotation(rectId);
    s.setColor('#34c759');
    assert(s.history.items[0].color==='#34c759','recolor applied');
    keyCombo(Clutter.KEY_Control_L,Clutter.KEY_z);
    await delay(30);
    assert(s.history.items[0].color==='#ff3b30','Ctrl+Z undone recolor');
    keyCombo(Clutter.KEY_Control_L,Clutter.KEY_y);
    await delay(30);
    assert(s.history.items[0].color==='#34c759','Ctrl+Y redone recolor');

    // Delete a temporary annotation and undo.
    const tmpId=s.addAnnotation({type:'rect',x:450,y:250,width:60,height:40,color:'#ffffff',strokeWidth:3});
    assert(s.history.items.length===6 && !s.history.canRedo,'new edit clears redo');
    s.selectAnnotation(tmpId);
    key(Clutter.KEY_Delete);
    await delay(30);
    assert(s.history.items.length===5,'Delete removed selected annotation');
    console.log('SNAPIN_V03_EDIT_UNDO_OK');

    const editor=()=>ext.overlay?.get_children().find(a=>a instanceof St.Entry);
    await buttonClick(s.toolbar.get_first_child().get_children()[4]);
    s.setColor('#ffffff');
    await click(400,340);
    assert(editor() && ext.state==='selecting' && ext.overlay.visible && ext.grab,'inline edit keeps overlay');
    key(Clutter.KEY_Escape);
    await until(()=>!editor(),'inline Esc');
    assert(ext.state==='selecting' && s.history.items.length===5,'cancel only inline edit');
    await click(400,340);
    await until(()=>editor(),'inline editor re-opened');
    for(const k of [Clutter.KEY_E,Clutter.KEY_p,Clutter.KEY_Return,Clutter.KEY_1]){
        key(k);
        await delay(30);
    }
    await captureTools('inline');
    keyCombo(Clutter.KEY_Control_L,Clutter.KEY_Return);
    await until(()=>s.history.items.length===6,'text annotation committed');
    assert(s.history.items[5].type==='text' && s.history.items[5].text==='Ep\n1','inline multiline='+JSON.stringify(s.history.items[5].text));
    assert(s.history.items[5].x===300 && s.history.items[5].y===240,'text origin');
    s.undo();
    await click(360,340);
    editor().set_text(sampleText);
    await delay(100);
    await captureTools('inline-zh');
    await click(630,230);
    assert(!editor() && s.history.items[5]?.text===sampleText,'click outside commits bilingual text');
    s.setTool('select');
    await click(375,350);
    await click(375,350);
    assert(editor()?.get_text()===sampleText,'double-click text reopens it in place');
    editor().set_text('replacement');
    key(Clutter.KEY_Escape);
    await until(()=>!editor(),'cancel replacement');
    assert(s.history.items[5].text===sampleText,'old text restored');
    console.log('SNAPIN_INLINE_TEXT_OK');
    // Test Save-As (Ctrl+S) cancel preserves selection & all 6 annotations!
    keyCombo(Clutter.KEY_Control_L,Clutter.KEY_s);
    await until(()=>ext.state==='dialog','save dialog opened');
    await delay(700);
    key(Clutter.KEY_Escape);
    await until(()=>ext.state==='selecting','save dialog canceled');
    assert(s.history.items.length===6,'Save-As cancel preserves all annotations');
    console.log('SNAPIN_V03_SAVE_CANCEL_OK');

    // Snapshot the exact annotation list so we can compare Clipboard (Ctrl+C), Pin (Ctrl+T), and direct PNG file!
    const exactAnnotations=JSON.parse(JSON.stringify(s.history.items));

    // Export 1: Ctrl+C -> Clipboard flattened PNG.
    keyCombo(Clutter.KEY_Control_L,Clutter.KEY_c);
    await until(()=>ext.state==='idle','Ctrl+C finished');
    const clipBytes=await readClipboardBytes('image/png');
    assert(clipBytes && clipBytes.get_size()>0,'annotated clipboard PNG');
    save('v03-clipboard',clipBytes);

    // Export 2: Ctrl+T -> Direct Pin with identical selection & annotations.
    await start();
    await drag(100,100,700,460);
    for(const ann of exactAnnotations){
        const {id,...rest}=ann;
        ext.session.addAnnotation(rest);
    }
    keyCombo(Clutter.KEY_Control_L,Clutter.KEY_t);
    await until(()=>ext.state==='idle','Ctrl+T finished');
    await until(()=>pins.count===1,'Ctrl+T pinned directly');
    const pinBytes=pins.pins[0].bytes;
    save('v03-pin',pinBytes);

    // F3 with a selected region must not read or overwrite the clipboard.
    pins.closeAllPins();
    clipboard.set_text(type,'keep-original-text');
    await start();
    key(Clutter.KEY_F3);
    await delay(60);
    assert(ext.state==='selecting' && !pins.count,'empty F3 keeps selection open');
    await drag(100,100,700,460);
    keyCombo(Clutter.KEY_Shift_L,Clutter.KEY_F3);
    await delay(60);
    assert(ext.state==='selecting' && !pins.count,'Shift+F3 is not direct pin');
    key(Clutter.KEY_F3);
    await until(()=>ext.state==='idle' && pins.count===1,'F3 direct pin');
    assert(pins.pins[0].imageWidth===900 && pins.pins[0].imageHeight===540,'F3 pin dimensions');
    pins.closeAllPins();
    await start();
    await drag(100,100,700,460);
    for (const {id,...ann} of exactAnnotations) ext.session.addAnnotation(ann);
    key(Clutter.KEY_F3);
    await until(()=>ext.state==='idle' && pins.count===1,'F3 annotated pin');
    assert(pins.pins[0].bytes.equal(pinBytes),'F3 matches Ctrl+T including annotations');
    const preserved=await new Promise(resolve=>clipboard.get_text(type,(_,text)=>resolve(text)));
    assert(preserved==='keep-original-text','F3 preserves clipboard');
    console.log('SNAPIN_DIRECT_F3_OK');

    // Confirm an actual GTK save in the isolated temporary home.
    pins.closeAllPins();
    const folder=GLib.get_home_dir()+'/exports';
    GLib.mkdir_with_parents(folder,0o700);
    ext.getSettings().set_string('save-directory',folder);
    await start();
    await drag(100,100,700,460);
    for (const {id,...ann} of exactAnnotations) ext.session.addAnnotation(ann);
    keyCombo(Clutter.KEY_Control_L,Clutter.KEY_s);
    await until(()=>ext.state==='dialog','save confirm opened');
    await delay(900);
    key(Clutter.KEY_Return);
    await until(()=>ext.state==='idle','save confirm completed');
    const files=Gio.File.new_for_path(folder).enumerate_children('standard::name',0,null);
    const name=files.next_file(null)?.get_name();
    assert(name?.endsWith('.png') && !files.next_file(null),'exactly one PNG saved');
    files.close(null);
    const [ok,raw]=GLib.file_get_contents(folder+'/'+name);
    assert(ok && GLib.Bytes.new(raw).equal(clipBytes),'saved PNG identical to clipboard');
    console.log('SNAPIN_SAVE_CONFIRMED_OK');
    // Compare Clipboard PNG vs Pin PNG: exact pixel dimensions & identical flattened output!
    const clipPb=decodePngBytes(clipBytes);
    const pinPb=decodePngBytes(pinBytes);
    assert(clipPb.width===900 && clipPb.height===540,'annotated PNG size 900x540, got '+clipPb.width+'x'+clipPb.height);
    assert(clipPb.width===pinPb.width && clipPb.height===pinPb.height,'clipboard and pin PNG dimensions match');
    const clipRaw=clipPb.get_pixels();
    const pinRaw=pinPb.get_pixels();
    let maxDiff=0;
    for(let i=0;i<clipRaw.length;i++){
        const d=Math.abs(clipRaw[i]-pinRaw[i]);
        if(d>maxDiff)maxDiff=d;
    }
    assert(maxDiff===0,'clipboard and pin flattened PNG pixels must match identically, maxDiff='+maxDiff);

    // Verify rendered annotations at exact scaled pixel positions (scale=1.5):
    // 1. Solid redaction at local (100..140, 250..310) -> pixel (150..210, 375..465): must be solid #11161f (17,22,31,255), NOT orange!
    const redPx=samplePixel(clipPb,180,420);
    assert(redPx[0]===17 && redPx[1]===22 && redPx[2]===31 && redPx[3]===255,'solid redaction pixel='+redPx.join(','));

    // 2. Mosaic over orange/blue edge at local (80..160, 150..230) -> pixel (120..240, 225..345):
    //    Check that pixels inside the mosaic region differ from raw sharp #fa982e (250,152,46) or are averaged!
    let foundAveragedMosaic=false;
    for(let x=120;x<240;x++){
        const [r,g,b]=samplePixel(clipPb,x,260);
        if(r>30 && r<220 && g>50 && g<145){
            foundAveragedMosaic=true;
            break;
        }
    }
    assert(foundAveragedMosaic,'mosaic region must contain averaged pixels');

    // 3. Recolored green rectangle border at local x=20, y=20..120 -> pixel x=30, y=30..180 (#34c759 => 52,199,89).
    const rectPx=samplePixel(clipPb,30,90);
    assert(rectPx[1]>160 && rectPx[0]<90,'green rect border at exact scaled pixel='+rectPx.join(','));

    // 4. Bilingual multiline text "训练轮次 Epoch 20，学习率 1e-4\n第二行" at local (260, 240) -> pixel (390, 360):
    //    Check bright text pixels exist on BOTH line 1 (y~360..395) and line 2 (y~398..445)!
    let line1Lit=0,line2Lit=0;
    for(let x=390;x<820;x++){
        for(let y=360;y<396;y++){
            const [r,g,b]=samplePixel(clipPb,x,y);
            if(r>180 && g>180 && b>180) line1Lit++;
        }
        for(let y=398;y<448;y++){
            const [r,g,b]=samplePixel(clipPb,x,y);
            if(r>180 && g>180 && b>180) line2Lit++;
        }
    }
    assert(line1Lit>100 && line2Lit>40,'bilingual multiline text pixels line1='+line1Lit+' line2='+line2Lit);
    console.log('SNAPIN_V03_PARITY_OK',line1Lit,line2Lit);

    // 5. Large image worker stress test (2400x1600 with mosaic + bilingual text in separate worker process).
    const bigPng=makeEncodedImage(2400,1600,0x113355ff,'png');
    const bigStart=now();
    const bigOut=await runRenderWorker(
        ext.path,
        {
            annotations:[
                {id:1,type:'mosaic',x:100,y:100,width:600,height:400,blockSize:16},
                {id:2,type:'text',x:200,y:600,text:sampleText,color:'#ffffff',fontSize:24},
            ],
            selectionWidth:1600,
            selectionHeight:1066,
            scaleX:1.5,
            scaleY:1.5,
        },
        bigPng,
        new Gio.Cancellable(),
    );
    const bigPb=decodePngBytes(bigOut);
    assert(bigPb.width===2400 && bigPb.height===1600,'large worker output 2400x1600');
    console.log('SNAPIN_V03_LARGE_WORKER_MS',(now()-bigStart)/1000);

    // Clean up pin and verify zero leaks.
    while(pins.count>0) pins.closePin(pins.pins[pins.count-1],false);
    await delay(40);
    const leakedChrome=Main.layoutManager._trackedActors.filter(a=>a.actor?.has_style_class_name?.('snapin-pin'));
    assert(leakedChrome.length===0,'zero leaked pin chrome');

    // --- v0.4 preferences, new tools, magnifier, picker, context menu, click-through & lifecycle ---
    // 1. Magnifier, color picker, ellipse, highlighter, numbered steps.
    await start();
    assert(ext.session.magnifier.visible,'magnifier visible before drag');
    const picked=await ext.session.pickAt(210,200); // orange stripe #FA982E
    assert(picked==='#FA982E','picked orange stripe color, got '+picked);
    const pickedClip=await new Promise(resolve=>clipboard.get_text(type,(_,t)=>resolve(t)));
    assert(pickedClip==='#FA982E','picked color copied to clipboard');

    await drag(100,100,600,400);
    ext.session.setTool('ellipse');
    ext.session.setColor('#32ade6');
    await drag(140,140,260,220);
    ext.session.setTool('highlighter');
    ext.session.setColor('#ffcc00');
    await drag(280,160,420,160);
    ext.session.setTool('step');
    ext.session.setColor('#ff3b30');
    await click(300,260);
    await click(360,260);
    assert(ext.session.history.items.length===4,'ellipse + highlighter + 2 steps');
    assert(ext.session.history.items[2].number===1 && ext.session.history.items[3].number===2,'auto-increment step numbers');
    keyCombo(Clutter.KEY_Control_L,Clutter.KEY_c);
    await until(()=>ext.state==='idle','v0.4 annotated copy');
    const v04Bytes=await readClipboardBytes('image/png');
    const v04Pb=decodePngBytes(v04Bytes);
    assert(v04Pb.width===750 && v04Pb.height===450,'v0.4 annotated PNG 750x450');
    save('v04-tools',v04Bytes);
    console.log('SNAPIN_V04_TOOLS_PICKER_OK');

    // 2. Pin right-click menu + click-through + keyboard & panel indicator recovery.
    key(Clutter.KEY_F3);
    await until(()=>pins.count===1,'v0.4 pin created');
    const v04Pin=pins.pins[0];
    // Right-click opens context menu.
    {
        const rx=v04Pin.geom.x+50, ry=v04Pin.geom.y+50;
        move(rx,ry);
        await delay(15);
        mouse.notify_button(now(),3,Clutter.ButtonState.PRESSED);
        await delay(15);
        mouse.notify_button(now(),3,Clutter.ButtonState.RELEASED);
        await delay(30);
        assert(Boolean(pins.contextMenu),'pin right-click menu opened');
        key(Clutter.KEY_Escape);
        await delay(30);
        assert(!pins.contextMenu,'Esc closes pin context menu');
    }
    // Enable click-through -> panel indicator visible, actor untracked & non-reactive.
    pins.setClickThrough(v04Pin,true);
    await delay(30);
    assert(v04Pin.clickThrough && !v04Pin.actor.reactive,'click-through active');
    assert(ext.indicator.button.visible,'panel recovery indicator visible');
    // Keyboard recovery (Ctrl+Shift+F3).
    keyboard.notify_keyval(now(),Clutter.KEY_Control_L,Clutter.KeyState.PRESSED);
    keyboard.notify_keyval(now(),Clutter.KEY_Shift_L,Clutter.KeyState.PRESSED);
    keyboard.notify_keyval(now(),Clutter.KEY_F3,Clutter.KeyState.PRESSED);
    keyboard.notify_keyval(now(),Clutter.KEY_F3,Clutter.KeyState.RELEASED);
    keyboard.notify_keyval(now(),Clutter.KEY_Shift_L,Clutter.KeyState.RELEASED);
    keyboard.notify_keyval(now(),Clutter.KEY_Control_L,Clutter.KeyState.RELEASED);
    await until(()=>!v04Pin.clickThrough,'Ctrl+Shift+F3 restores click-through');
    assert(ext.indicator.button.visible && !ext.indicator.restore.row.visible,'only recovery action hidden');
    // Panel button recovery.
    pins.setClickThrough(v04Pin,true);
    await delay(20);
    assert(ext.indicator.button.visible,'panel indicator visible again');
    const panel=ext.indicator;
    panel.menu.open(0);
    panel.restore.row.activate(null);
    assert(!v04Pin.clickThrough && panel.button.visible,'panel restore works');
    panel.menu.open(0);
    panel.toggle.row.activate(null);
    assert(!v04Pin.actor.visible,'panel hide');
    panel.menu.open(0);
    panel.toggle.row.activate(null);
    assert(v04Pin.actor.visible,'panel show');
    await delay(60);
    pins.closeAllPins();
    console.log('SNAPIN_V04_CLICKTHROUGH_MENU_OK');

    assert(Main.panel.statusArea.snapin===panel.button && panel.button.mapped,'persistent panel button');
    panel.menu.open(0);
    panel.shot.row.activate(null);
    await until(()=>ext.state==='selecting','panel capture');
    assert(!panel.menu.isOpen,'panel closed before capture');
    await close(Clutter.KEY_Escape);
    panel.menu.open(0);
    panel.pin.row.activate(null);
    await until(()=>pins.count===1,'panel pin');
    await delay(60);
    pins.closeAllPins();
    console.log('SNAPIN_PANEL_OK');

    // 3. Shortcut rebinding + conflict rollback preserving previous binding + reset.
    const settings=ext.getSettings();
    settings.set_string('shortcut-capture','F6');
    await delay(40);
    assert(settings.get_string('shortcut-capture')==='F6','rebind capture to F6');
    key(Clutter.KEY_F6);
    await until(()=>ext.state==='selecting','rebound F6 works');
    await close(Clutter.KEY_Escape);
    // Attempt conflicting rebind of pin ('F3') -> 'F6': must fail & roll back to 'F3'!
    settings.set_string('shortcut-pin','F6');
    await delay(60);
    assert(settings.get_string('shortcut-pin')==='F3','conflict rolled back to F3');
    // Reset Snapin settings back to defaults.
    for(const k of settings.settings_schema.list_keys()) settings.reset(k);
    await delay(40);
    assert(settings.get_string('shortcut-capture')==='F1','reset restored F1');
    console.log('SNAPIN_V04_SHORTCUTS_RESET_OK');

    // Simulate preedit at the Clutter level, without assuming a host IME.
    await start();
    await drag(100,100,700,460);
    ext.session.setTool('text');
    await click(280,190);
    const field=editor().clutter_text;
    field.set_preedit_string('pin',null,3);
    assert(field.has_preedit(),'simulated preedit active');
    for (const k of [Clutter.KEY_Return,Clutter.KEY_Escape,Clutter.KEY_F3]) {
        key(k);
        await delay(40);
        assert(editor() && ext.state==='selecting' && !pins.count && !editor().get_text(),'composition isolated');
    }
    field.set_preedit_string(null,null,0);
    editor().set_text('测试');
    key(Clutter.KEY_F3);
    await until(()=>ext.state==='idle' && pins.count===1,'direct pin from inline editor');
    pins.closeAllPins();
    console.log('SNAPIN_PREEDIT_AND_INLINE_F3_OK');

    // Cancellation during the hidden-pin frame must never block the Shell.
    pins.pinFromBytes(makeEncodedImage(128,80,0x11ff11ff,'png'));
    await delay(50);
    const pending = ext.start();
    assert(ext.state==='capturing','pending frame');
    ext.stop();
    await pending;
    assert(!ext.overlay && ext.state==='idle','cancel before freeze');
    pins.closeAllPins();
    await start();
    await drag(100,100,700,460);
    ext.session.setTool('text');
    await click(210,200);
    await until(()=>editor(),'inline before fallback');
    keyCombo(Clutter.KEY_Control_L,Clutter.KEY_e);
    await until(()=>ext.state==='dialog','pending GTK text helper');
    await delay(500);
    const windows=()=>global.get_window_actors().filter(a=>a.meta_window?.get_title()==='Add Text');
    await until(()=>windows().length>0,'GTK helper visible');
    ext.stop();
    await until(()=>windows().length===0,'GTK helper terminated on stop');
    console.log('SNAPIN_CANCEL_HELPERS_OK');

    // 4. Ten consecutive disable/enable cycles without duplicate shortcuts or leaks.
    for(let i=0;i<10;i++){
        ext.disable();
        ext.enable();
    }
    checkUnbound();
    assert(ext.bindings.size===3,'3 default shortcuts bound after 10 enable/disable cycles');
    await start();
    await close(Clutter.KEY_Escape);
    assert(!Main.uiGroup.get_children().some(a => a.name === 'snapin-pin-actions'), 'no detached pin controls after disable');
    console.log('SNAPIN_V04_10X_LIFECYCLE_OK');

    await checkPreferences();

    board.destroy();
    console.log('SNAPIN_PASS');
}
