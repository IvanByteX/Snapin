import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import type {Translator} from '../i18n/index.js';
import {formatAcceleratorLabel, type ShortcutSettingKey} from '../settings/model.js';
import type {PinManager} from '../pin/manager.js';
import {iconButton} from './controls.js';

export interface PanelClipItem {
    id: number;
    width: number;
    height: number;
    time: string;
    thumbnail: St.ImageContent | null;
}

export interface PanelClipboard {
    readonly items: readonly PanelClipItem[];
    openPanel(): void;
    copy(id: number): void;
    pin(id: number): void;
    remove(id: number): void;
    clear(): void;
}

export function createPanel(
    dir: Gio.File,
    translate: () => Translator,
    pins: PinManager,
    clips: PanelClipboard,
    shortcut: (key: ShortcutSettingKey) => string,
    capture: () => void,
    exportBoard: () => void,
    importBoard: () => void,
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
    menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem('Snapin'));
    const shot = item(capture, 'shortcut-capture');
    const pin = item(() => void pins.pinFromClipboard(), 'shortcut-pin');
    const history = new PopupMenu.PopupSubMenuMenuItem('');
    const historyHint = new St.Label({
        style_class: 'snapin-shortcut',
        y_align: Clutter.ActorAlign.CENTER,
    });
    history.insert_child_at_index(historyHint, Math.max(0, history.get_n_children() - 1));
    menu.addMenuItem(history);
    const toggle = item(() => pins.toggleAll(), 'shortcut-toggle-pins');
    const arrange = item(() => pins.arrangeVisiblePins());
    const restore = item(() => pins.restoreAllClickThrough(), 'shortcut-restore-clickthrough');
    const expBoard = item(exportBoard);
    const impBoard = item(importBoard);
    menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    const prefs = item(preferences);

    function refreshHistory(tr: Translator) {
        const list = clips.items;
        history.label.text = list.length
            ? tr('Screenshot Clipboard (%1)').replace('%1', String(list.length))
            : tr('Screenshot Clipboard');
        historyHint.text = formatAcceleratorLabel(shortcut('shortcut-clipboard'));
        history.menu.removeAll();
        const openPanelItem = new PopupMenu.PopupMenuItem(tr('Open Panel'));
        openPanelItem.connect('activate', () => {
            menu.close(0);
            clips.openPanel();
        });
        history.menu.addMenuItem(openPanelItem);
        history.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        if (!list.length) {
            const empty = new PopupMenu.PopupMenuItem(tr('No screenshots yet'), {reactive: false});
            empty.setSensitive(false);
            history.menu.addMenuItem(empty);
            return;
        }
        for (const entry of list) {
            const row = new PopupMenu.PopupBaseMenuItem({style_class: 'snapin-clip-row', activate: false, can_focus: false});
            const mainBtn = new St.Button({
                name: 'snapin-clip-copy',
                style_class: 'snapin-clip-main',
                x_expand: true,
                reactive: true,
                track_hover: true,
                can_focus: true,
                accessible_name: `${tr('Copy')} ${entry.width} × ${entry.height}`,
            });
            const mainBox = new St.BoxLayout({style_class: 'snapin-clip-row'});
            const thumb = new St.Widget({
                style_class: 'snapin-clip-thumb',
                width: 56,
                height: 36,
                ...(entry.thumbnail ? {content: entry.thumbnail} : {}),
                content_gravity: Clutter.ContentGravity.RESIZE_ASPECT,
                y_align: Clutter.ActorAlign.CENTER,
            });
            const meta = new St.Label({
                text: `${entry.width} × ${entry.height}  ·  ${entry.time}`,
                style_class: 'snapin-clip-meta',
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            mainBox.add_child(thumb);
            mainBox.add_child(meta);
            mainBtn.set_child(mainBox);
            mainBtn.connect('clicked', () => {
                menu.close(0);
                clips.copy(entry.id);
            });
            const copyBtn = iconButton('copy', tr('Copy'));
            copyBtn.can_focus = true;
            copyBtn.add_style_class_name('snapin-clip-action');
            copyBtn.connect('clicked', () => {
                menu.close(0);
                clips.copy(entry.id);
            });
            const pinBtn = iconButton('pin', tr('Pin to Screen'));
            pinBtn.can_focus = true;
            pinBtn.add_style_class_name('snapin-clip-action');
            pinBtn.connect('clicked', () => {
                menu.close(0);
                clips.pin(entry.id);
            });
            const delBtn = iconButton('close', tr('Delete'));
            delBtn.can_focus = true;
            delBtn.add_style_class_name('snapin-clip-action');
            delBtn.connect('clicked', () => {
                clips.remove(entry.id);
                refresh();
            });
            row.add_child(mainBtn);
            row.add_child(copyBtn);
            row.add_child(pinBtn);
            row.add_child(delBtn);
            history.menu.addMenuItem(row);
        }
        history.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        const clear = new PopupMenu.PopupMenuItem(tr('Clear Screenshot Clipboard'));
        clear.connect('activate', () => {
            clips.clear();
            refresh();
        });
        history.menu.addMenuItem(clear);
    }

    function refresh(forceHistory = false) {
        const tr = translate();
        shot.update(tr('Capture'));
        pin.update(tr('Pin to Screen'));
        const list = clips.items;
        history.label.text = list.length
            ? tr('Screenshot Clipboard (%1)').replace('%1', String(list.length))
            : tr('Screenshot Clipboard');
        historyHint.text = formatAcceleratorLabel(shortcut('shortcut-clipboard'));
        // Defer submenu row & thumbnail construction until the menu is actually open.
        if (menu.isOpen || forceHistory) refreshHistory(tr);
        toggle.update(pins.anyShown ? tr('Hide All Pins') : tr('Show All Pins'));
        toggle.row.setSensitive(pins.count > 0);
        arrange.update(tr('Arrange Side-by-Side'));
        arrange.row.visible = pins.visibleCount >= 2;
        restore.update(tr('Restore Click-Through Pins'));
        restore.row.visible = pins.clickThroughCount > 0;
        expBoard.update(tr('Export Pin Board (.snapin)'));
        expBoard.row.visible = pins.count > 0;
        impBoard.update(tr('Import Pin Board'));
        prefs.update(tr('Preferences'));
        badge.visible = pins.clickThroughCount > 0;
        badge.text = String(pins.clickThroughCount);
    }
    function toggleClipboard() {
        if (menu.isOpen && history.menu.isOpen) {
            menu.close(0);
            return;
        }
        refresh(true);
        menu.open(0);
        history.menu.open(0);
    }
    menu.connect('open-state-changed', (_, open) => { if (open) refresh(true); });
    Main.panel.addToStatusArea('snapin', button, 0, 'right');
    refresh();
    return {button, menu, shot, pin, history, toggle, restore, prefs, refresh, toggleClipboard, destroy: () => button.destroy()};
}
