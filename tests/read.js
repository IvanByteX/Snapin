import Gtk from 'gi://Gtk?version=4.0';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
Gtk.init();
const win=new Gtk.Window({title:"Clipboard test"});win.present();
await new Promise(resolve=>GLib.timeout_add(0,1200,()=>{resolve();return false;}));
const clipboard=Gdk.Display.get_default().get_clipboard();
print('READER',win.is_active,clipboard.get_formats().to_string());
const [input]=await new Promise((resolve,reject)=>{
    clipboard.read_async(['image/png'],0,null,(_,res)=>{
        try{resolve(clipboard.read_finish(res));}catch(e){reject(e);}
    });
});
const output=Gio.MemoryOutputStream.new_resizable();
output.splice(input,Gio.OutputStreamSpliceFlags.CLOSE_TARGET,null);
GLib.file_set_contents(ARGV[0],output.steal_as_bytes().get_data().slice());
