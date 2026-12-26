// Imported by probe.js only in the private synthetic session.
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import Clutter from 'gi://Clutter';
import St from 'gi://St';
import GLib from 'gi://GLib';

export async function testOcr({ext, board, move, click, key, keyCombo, start, drag, delay, until, assert, sample}) {
    const clipboard = St.Clipboard.get_default();
    const read = () =>
        new Promise((resolve) => clipboard.get_text(St.ClipboardType.CLIPBOARD, (_, value) => resolve(value)));
    const panel = () => ext.overlay?.get_children().find((a) => a.name === 'snapin-ocr');
    const find = (a, type) =>
        a instanceof type
            ? a
            : a
                  ?.get_children()
                  .map((child) => find(child, type))
                  .find(Boolean);
    const entry = () => find(panel(), St.Entry);
    const review = async () => until(() => entry()?.mapped && entry().get_text().length, 'OCR editor', 1200);
    const status = () => panel()?.get_children().find(c => c.has_style_class_name?.('snapin-ocr-info'))?.text;
    async function footerButton(label) {
        await delay(90);
        const button = panel().get_last_child().get_children().find(b => b.label === label && b.mapped);
        assert(button, 'visible ' + label);
        const [bx, by] = button.get_transformed_position();
        await click(bx + button.width / 2, by + button.height / 2);
    }
    ext.getSettings().set_string('language', 'zh_CN');
    const sheet = new St.Widget({x: 280, y: 100, width: 700, height: 205, style: 'background-color: white;'});
    board.add_child(sheet);
    sheet.add_child(
        new St.Label({
            x: 32,
            y: 20,
            text: '截图文字提取 测试 2026\nSnapin Sample 1234',
            style: 'font-family: Noto Sans CJK SC; font-size: 30px; color: #101010;',
        }),
    );
    await delay(150);
    await start();
    await drag(285, 105, 975, 295);
    await delay(100);
    const extract = ext.session.toolbar
        .get_first_child()
        .get_children()
        .find((b) => b.name === 'snapin-ocr');
    assert(extract, 'primary OCR action');
    const [x, y] = extract.get_transformed_position();
    await click(x + extract.width / 2, y + extract.height / 2);
    await until(() => panel()?.mapped, 'OCR panel');
    if (!GLib.find_program_in_path('tesseract') && !GLib.file_test(GLib.get_user_data_dir()+'/snapin/ocr/tesseract', GLib.FileTest.IS_EXECUTABLE)) {
        await until(() => status()?.includes('tesseract-ocr'), 'missing engine hint');
        key(Clutter.KEY_Escape);
        await until(() => !panel() && ext.session?.toolbar.visible, 'missing engine back');
        assert((await read()) === 'sentinel', 'no clipboard write when unavailable');
        key(Clutter.KEY_Escape);
        await until(() => ext.state === 'idle', 'cancel');
        console.log('SNAPIN_OCR_MISSING_OK');
        return;
    }
    await review();
    await delay(150);
    await sample('ocr');
    const result = entry().get_text().replace(/\s/g, '');
    assert(result.includes('截图文字提取') && result.includes('1234'), 'Chinese and numbers');
    const langBar = panel().get_children().find(c => c.name === 'snapin-ocr-langs');
    assert(langBar?.visible, 'v1.3 installed OCR language quick-switch chips visible');
    const statsLabel = panel().get_last_child().get_children().find(c => c.name === 'snapin-ocr-stats');
    assert(statsLabel?.text?.includes('Ctrl+Enter') && /\d+/.test(statsLabel.text), 'v1.4 live OCR char/line stats visible: ' + statsLabel?.text);
    await footerButton('重试');
    await review();
    assert((await read()) === 'sentinel', 'no automatic copy');
    key(Clutter.KEY_Escape);
    await until(() => !panel() && ext.session?.toolbar.visible, 'back to selection');
    ext.session.addAnnotation({type: 'redact', x: 0, y: 0, width: 690, height: 190, color: '#ffffff'});
    key(Clutter.KEY_o);
    await until(() => status()?.includes('未识别到文字'), 'empty image');
    key(Clutter.KEY_Escape);
    await until(() => !panel() && ext.session?.toolbar.visible, 'back from empty result');
    ext.session.undo();
    ext.session.addAnnotation({type: 'redact', x: 0, y: 68, width: 685, height: 112, color: '#ffffff'});
    key(Clutter.KEY_o);
    await review();
    assert(!entry().get_text().includes('1234') && entry().get_text().includes('2026'), 'redaction respected');
    console.log('SNAPIN_OCR_REDACTION_OK');
    const smallHeight = panel().height;
    entry().set_text('多行校对文字\n'.repeat(35));
    await delay(100);
    assert(panel().height > smallHeight && panel().y + panel().height < 1080, 'scrolling panel stays on screen');
    entry().set_text('已校对\n  return 2');
    key(Clutter.KEY_Escape);
    await delay(100);
    assert(panel()?.mapped && entry().get_text().includes('已校对'), 'protect changes');
    key(Clutter.KEY_Escape);
    await delay(80);
    assert(entry()?.clutter_text.has_key_focus(), 'review focused after Esc');
    keyCombo(Clutter.KEY_Control_L, Clutter.KEY_Return);
    await until(() => ext.state === 'idle', 'copy reviewed text');
    assert((await read()) === '已校对\n  return 2', 'reviewed clipboard');
    console.log('SNAPIN_OCR_COPY_OK');
    const settings = ext.getSettings();
    settings.set_string('ocr-language', 'eng');
    await start();
    await drag(285, 105, 975, 295);
    key(Clutter.KEY_o);
    await review();
    assert(status() === '英语', 'selection respects English preference');
    settings.reset('ocr-language');
    await footerButton('复制文字');
    await until(() => ext.state === 'idle', 'copy by click');
    assert((await read()).includes('1234'), 'button copied OCR');
    clipboard.set_text(St.ClipboardType.CLIPBOARD, 'pin sentinel');
    await start();
    await drag(285, 105, 975, 295);
    key(Clutter.KEY_o);
    await until(() => panel(), 'new job');
    key(Clutter.KEY_Escape);
    await until(() => !panel() && ext.session?.toolbar.visible, 'cancel in flight');
    await delay(400);
    assert(!panel(), 'no stale result');
    key(Clutter.KEY_o);
    await review();
    key(Clutter.KEY_F3);
    await until(() => ext.state === 'idle' && ext.pins.count === 1, 'pin image from OCR panel');
    assert((await read()) === 'pin sentinel', 'pin without changing clipboard');
    console.log('SNAPIN_OCR_CANCEL_PIN_OK');

    const pin = ext.pins.pins[0];
    sheet.hide();
    Main.uiGroup.set_child_below_sibling(board, pin.actor);
    const original = pin.bytes;
    Object.assign(pin.geom, {x: 480, y: 300, zoom: 0.25, opacity: 0.25});
    ext.pins.applyGeometry(pin);
    ext.pins.syncVisibility();
    const px = 502, py = 317;
    const controls = () => Main.uiGroup.get_children().find(a => a.name === 'snapin-pin-actions' && a.visible);
    move(px, py);
    await until(() => controls()?.mapped, 'hover pin');
    async function activate(b) {
        assert(b, 'pin OCR action');
        const [x, y] = b.get_transformed_position();
        await click(x + b.width/2, y + b.height/2);
    }
    await delay(80);
    await activate(controls().get_children().find(b => b.name === 'snapin-ocr'));
    await review();
    assert(entry().get_text().replace(/\s/g, '') === result, 'pin original size OCR matches selection');
    assert(!controls() && !ext.session, 'pin review independent of capture');
    key(Clutter.KEY_F3);
    await until(() => ext.state === 'idle', 'F3 back');
    assert(ext.pins.count === 1 && pin.bytes === original && pin.geom.zoom === 0.25 &&
        pin.geom.opacity === 0.25 && await read() === 'pin sentinel', 'pin and clipboard preserved');
    await click(px, py);
    key(Clutter.KEY_o);
    await until(() => panel(), 'pin keyboard OCR');
    key(Clutter.KEY_Escape);
    await until(() => ext.state === 'idle', 'cancel pin job');
    await delay(350);
    assert(!panel() && (await read()) === 'pin sentinel', 'pin cancel ignores stale results');
    settings.set_string('ocr-language', 'chi_sim');
    await click(px, py, 3);
    await until(() => ext.pins.contextMenu?.mapped, 'pin context menu');
    await delay(80);
    await activate(ext.pins.contextMenu.get_children().find(b => b.label === '提取文字'));
    await review();
    assert(status() === '简体中文', 'pin respects Chinese preference');
    settings.reset('ocr-language');
    console.log('SNAPIN_OCR_LANGUAGE_OK');
    entry().set_text('贴图校对 987');
    keyCombo(Clutter.KEY_Control_L, Clutter.KEY_Return);
    await until(() => ext.state === 'idle', 'pin copy and return');
    assert((await read()) === '贴图校对 987' && pin.actor.visible &&
        ext.pins.count === 1 && !ext.pins.contextMenu && !ext.overlay, 'pin review cleanup');
    console.log('SNAPIN_PIN_OCR_OK');
}
