import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import type {Translator} from '../i18n/index.js';
import {formatAcceleratorLabel, type ShortcutSettingKey} from '../settings/model.js';
import type {PinManager} from '../pin/manager.js';

export function createPanel(
    dir: Gio.File,
    translate: () => Translator,
    pins: PinManager,
    shortcut: (key: ShortcutSettingKey) => string,
    capture: () => void,
    preferences: () => void,
) {
    const button = new PanelMenu.Button(0.5, 'Snapin');
    const menu = button.menu as PopupMenu.PopupMenu;
    const box = new St.BoxLayout();
    const icon = new St.Icon({
        gicon: new Gio.FileIcon({file: dir.resolve_relative_path('icons/snapin.svg')}),
        style_class: 'system-status-icon snapin-panel-icon',
    });
    const badge = new St.Label({style_class: 'snapin-panel-count', y_align: Clutter.ActorAlign.CENTER});
    box.add_child(icon);
    box.add_child(badge);
    button.add_child(box);

    function item(action: () => void, key?: ShortcutSettingKey) {
        const row = new PopupMenu.PopupMenuItem('');
        const hint = new St.Label({style_class: 'snapin-shortcut', x_expand: true,
            x_align: Clutter.ActorAlign.END, y_align: Clutter.ActorAlign.CENTER});
        row.add_child(hint);
        row.connect('activate', () => {
            // End the menu grab and animation before capturing the stage.
            menu.close(0);
            action();
        });
        menu.addMenuItem(row);
        return {
            row,
            update(title: string) {
                row.label.text = title;
                hint.text = key ? formatAcceleratorLabel(shortcut(key)) : '';
            },
        };
    }
    menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem("Snapin"));
    const shot = item(capture, 'shortcut-capture');
    const pin = item(() => void pins.pinFromClipboard(), 'shortcut-pin');
    const toggle = item(() => pins.toggleAll(), 'shortcut-toggle-pins');
    const restore = item(() => pins.restoreAllClickThrough(), 'shortcut-restore-clickthrough');
    menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    const prefs = item(preferences);

    function refresh() {
        const tr = translate();
        shot.update(tr('Capture'));
        pin.update(tr('Pin to Screen'));
        toggle.update(pins.anyShown ? tr('Hide All Pins') : tr('Show All Pins'));
        toggle.row.setSensitive(pins.count > 0);
        restore.update(tr('Restore Click-Through Pins'));
        restore.row.visible = pins.clickThroughCount > 0;
        prefs.update(tr('Preferences'));
        badge.visible = pins.clickThroughCount > 0;
        badge.text = String(pins.clickThroughCount);
    }
    menu.connect('open-state-changed', (_, open) => { if (open) refresh(); });
    Main.panel.addToStatusArea('snapin', button, 0, 'right');
    refresh();
    return {button, menu, shot, pin, toggle, restore, prefs, refresh, destroy: () => button.destroy()};
}
