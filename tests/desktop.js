// Physical Wayland display chart. No screenshot API, clipboard subscription or file writes.
import Gtk from 'gi://Gtk?version=4.0';
import Gdk from 'gi://Gdk?version=4.0';
import GLib from 'gi://GLib';
import System from 'system';

Gtk.init();
const display = Gdk.Display.get_default();
const monitors = display.get_monitors();
const windows = [];
const loop = new GLib.MainLoop(null, false);
const chinese = GLib.get_language_names().some(s => s.startsWith('zh'));
const title = chinese ? '框选橙色区域' : 'Select the orange area';
const hint = chinese ? 'F1 框选    F3 直接贴图    Enter 复制    Esc 退出测试' :
    'F1 select    F3 pin directly    Enter copy    Esc exit chart';
for (let i = 0; i < monitors.get_n_items(); i++) {
    const monitor = monitors.get_item(i);
    const bounds = monitor.get_geometry();
    const win = new Gtk.Window({title: 'Snapin', decorated: false});
    const chart = new Gtk.DrawingArea();
    chart.set_draw_func((_, cr, width, height) => {
        cr.setSourceRGB(0.035, 0.14, 0.23);
        cr.paint();
        cr.setSourceRGB(0.09, 0.24, 0.34);
        for (let x = 0; x < width; x += 50) cr.rectangle(x, 0, 1, height);
        for (let y = 0; y < height; y += 50) cr.rectangle(0, y, width, 1);
        cr.fill();
        const left = Math.floor(width / 2) - 200;
        const top = Math.floor(height / 2) - 100;
        cr.setSourceRGB(0.98, 0.6, 0.18);
        cr.rectangle(left, top, 400, 200);
        cr.fill();
        cr.setSourceRGB(0.035, 0.14, 0.23);
        cr.setFontSize(32);
        cr.moveTo(left + 42, top + 110);
        cr.showText('Snapin     400 × 200');
        cr.setSourceRGB(1, 1, 1);
        cr.setFontSize(21);
        cr.moveTo(left, top - 34);
        cr.showText(monitor.get_connector() + '    ' + title);
        cr.moveTo(left, top + 260);
        cr.showText(hint);
    });
    win.set_child(chart);
    const keys = new Gtk.EventControllerKey();
    keys.connect('key-pressed', (_, k) => {
        if (k === Gdk.KEY_Escape) loop.quit();
        return false;
    });
    win.add_controller(keys);
    win.connect('close-request', () => { loop.quit(); return true; });
    win.fullscreen_on_monitor(monitor);
    win.present();
    windows.push({win, monitor, bounds});
}
let failed = false;
GLib.timeout_add(0, 1400, () => {
    for (const {win, monitor, bounds} of windows) {
        const actual = display.get_monitor_at_surface(win.get_surface());
        const match = win.get_mapped() && actual === monitor &&
            win.get_width() === bounds.width && win.get_height() === bounds.height;
        print('SNAPIN_CHART', monitor.get_connector(), win.get_width(), win.get_height(), match);
        if (!match) failed = true;
    }
    if (ARGV.includes('--check')) loop.quit();
    return false;
});
loop.run();
for (const {win} of windows) win.destroy();
if (failed) System.exit(1);
