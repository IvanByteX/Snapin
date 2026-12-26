import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';
import {clamp, type Rect} from '../capture/geometry.js';
import {hasPreedit} from './gnome50.js';

// Fcitx's XWayland input window lives in top_window_group, below the frozen
// overlay. Mirror only that window. Keep the original stacking and input grab.
export function showCandidates(root: St.Widget, entry: St.Entry, monitors: Rect[]) {
    const input = entry.clutter_text;
    const group = global.top_window_group;
    let source: Meta.WindowActor | undefined;
    let preview: Clutter.Clone | undefined;
    let signals: number[] = [];

    // Allocation and cursor notifications can fire during layout. Defer
    // changes to the clone to avoid invalidating the stage mid-allocation.
    let pending = 0;
    function schedule() {
        if (pending || !preview) return;
        pending = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            pending = 0;
            position();
            return GLib.SOURCE_REMOVE;
        });
    }

    function clear() {
        if (pending) GLib.Source.remove(pending);
        pending = 0;
        if (source) for (const id of signals) source.disconnect(id);
        signals = [];
        source = undefined;
        preview?.destroy();
        preview = undefined;
    }

    function position() {
        if (!source || !preview) return;
        const width = source.width, height = source.height;
        preview.visible = source.visible && width > 0 && height > 0 &&
            input.has_key_focus() && hasPreedit(input);
        if (!preview.visible) return;
        const [x, y] = input.get_transformed_position();
        const cursor = input.get_cursor_rect();
        const left = x + cursor.get_x();
        const top = y + cursor.get_y();
        const monitor = monitors.find(m => left >= m.x && left < m.x + m.width &&
            top >= m.y && top < m.y + m.height) ?? monitors[0];
        const margin = 8;
        const scale = Math.min(Math.max(1, 34 / height), (monitor.width - 2 * margin) / width,
            (monitor.height - 2 * margin) / height);
        const w = Math.round(width * scale), h = Math.round(height * scale);
        const bottom = top + cursor.get_height() + 10;
        const preferredY = bottom + h <= monitor.y + monitor.height - margin ? bottom : top - h - 10;
        preview.set_size(w, h);
        preview.set_position(
            Math.round(clamp(left, monitor.x + margin, monitor.x + monitor.width - w - margin)),
            Math.round(clamp(preferredY, monitor.y + margin, monitor.y + monitor.height - h - margin)),
        );
    }

    function watch(actor: Clutter.Actor) {
        if (!(actor instanceof Meta.WindowActor) || actor === source) return;
        const window = actor.get_meta_window();
        if (!window?.is_override_redirect() || window.get_wm_class()?.toLowerCase() !== 'fcitx' ||
            window.title !== 'Fcitx5 Input Window') return;
        clear();
        source = actor;
        preview = new Clutter.Clone({source: actor, name: 'snapin-candidates', reactive: false, visible: false});
        root.add_child(preview);
        signals = [
            actor.connect('notify::allocation', schedule),
            actor.connect('notify::visible', schedule),
            actor.connect('destroy', clear),
        ];
        schedule();
    }

    const added = group.connect('child-added', (_, child) => watch(child));
    const removed = group.connect('child-removed', (_, child) => { if (child === source) clear(); });
    for (const actor of group.get_children()) watch(actor);
    input.connect('cursor-changed', schedule);
    input.connect('key-focus-in', schedule);
    input.connect('key-focus-out', schedule);
    entry.connect('destroy', () => {
        group.disconnect(added);
        group.disconnect(removed);
        clear();
    });
    return () => Boolean(source?.visible);
}
