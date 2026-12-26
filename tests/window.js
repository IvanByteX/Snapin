// Real GTK surface for the two isolated Mutter layouts, never on the host desktop.
import Gtk from 'gi://Gtk?version=4.0';
import GLib from 'gi://GLib';
Gtk.init();
const window = new Gtk.Window({
    title: 'Snapin window test',
    default_width: 620,
    default_height: 380,
});
window.set_child(new Gtk.Label({label: 'Snapin     ·     Window selection'}));
window.present();
const loop = new GLib.MainLoop(null, false);
GLib.timeout_add(0, 12000, () => { loop.quit(); return false; });
loop.run();
window.destroy();
