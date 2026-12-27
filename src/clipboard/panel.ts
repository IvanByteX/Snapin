import Clutter from 'gi://Clutter';
import St from 'gi://St';
import {clamp, type Rect} from '../capture/geometry.js';
import type {Translator} from '../i18n/index.js';
import {iconButton, surfaceTheme} from '../platform/controls.js';
import {eventActor} from '../platform/gnome50.js';
import {formatClipSize, gridColumns, moveGridSelection} from './model.js';
import type {StitchDirection} from './stitch.js';

export interface ClipboardCardItem {
    id: number;
    width: number;
    height: number;
    size: number;
    time: string;
    thumbnail: St.ImageContent | null;
}

export interface ClipboardPanelActions {
    items: () => readonly ClipboardCardItem[];
    copy: (id: number) => void;
    pin: (id: number) => void;
    edit: (id: number) => void;
    ocr: (id: number) => void;
    qr?: (id: number) => void;
    combine?: (direction: StitchDirection) => Promise<void> | void;
    save: (id: number) => void;
    remove: (id: number) => void;
    clear: () => void;
    close: () => void;
}

export interface ClipboardPanelHandle {
    readonly panel: St.BoxLayout;
    readonly selectedIndex: number;
    refresh(): void;
}

const DIGIT_KEYS = new Map<number, number>([
    [Clutter.KEY_1, 0],
    [Clutter.KEY_2, 1],
    [Clutter.KEY_3, 2],
    [Clutter.KEY_4, 3],
    [Clutter.KEY_5, 4],
    [Clutter.KEY_6, 5],
    [Clutter.KEY_7, 6],
    [Clutter.KEY_8, 7],
    [Clutter.KEY_KP_1, 0],
    [Clutter.KEY_KP_2, 1],
    [Clutter.KEY_KP_3, 2],
    [Clutter.KEY_KP_4, 3],
    [Clutter.KEY_KP_5, 4],
    [Clutter.KEY_KP_6, 5],
    [Clutter.KEY_KP_7, 6],
    [Clutter.KEY_KP_8, 7],
]);

export function openClipboardPanel(
    root: St.Widget,
    monitor: Rect,
    tr: Translator,
    actions: ClipboardPanelActions,
): ClipboardPanelHandle {
    root.add_style_class_name('snapin-mask');
    for (const cls of surfaceTheme().split(' ')) root.add_style_class_name(cls);

    const panel = new St.BoxLayout({
        name: 'snapin-clip-panel',
        vertical: true,
        reactive: true,
        style_class: 'snapin-clip-panel',
    });

    const header = new St.BoxLayout({style_class: 'snapin-clip-header'});
    const title = new St.Label({
        style_class: 'snapin-ocr-title',
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });
    let destroyed = false;
    let combining = false;
    panel.connect('destroy', () => {
        destroyed = true;
    });

    const syncCombineButtons = (count: number) => {
        const show = Boolean(actions.combine && count >= 2);
        combineVBtn.visible = show;
        combineHBtn.visible = show;
        combineVBtn.reactive = show && !combining;
        combineHBtn.reactive = show && !combining;
        combineVBtn.opacity = combineVBtn.reactive ? 255 : 110;
        combineHBtn.opacity = combineHBtn.reactive ? 255 : 110;
    };

    const triggerCombine = (direction: StitchDirection) => {
        if (!actions.combine || combining || destroyed) return;
        combining = true;
        syncCombineButtons(currentItems.length);
        void Promise.resolve(actions.combine(direction))
            .catch(() => {})
            .finally(() => {
                combining = false;
                if (destroyed) return;
                refresh();
            });
    };

    const combineVBtn = new St.Button({
        name: 'snapin-clip-combine-v',
        label: tr('Combine ↕'),
        style_class: 'snapin-ocr-button snapin-ocr-tool',
        reactive: true,
        can_focus: false,
        visible: false,
    });
    combineVBtn.connect('clicked', () => triggerCombine('vertical'));
    const combineHBtn = new St.Button({
        name: 'snapin-clip-combine-h',
        label: tr('Combine ↔'),
        style_class: 'snapin-ocr-button snapin-ocr-tool',
        reactive: true,
        can_focus: false,
        visible: false,
    });
    combineHBtn.connect('clicked', () => triggerCombine('horizontal'));
    const clearBtn = new St.Button({
        name: 'snapin-clip-clear-all',
        label: tr('Clear All'),
        style_class: 'snapin-ocr-button snapin-ocr-tool',
        reactive: true,
        can_focus: false,
    });
    clearBtn.connect('clicked', () => {
        actions.clear();
        refresh();
    });
    const closeBtn = iconButton('close', tr('Cancel'));
    closeBtn.connect('clicked', () => actions.close());
    header.add_child(title);
    header.add_child(combineVBtn);
    header.add_child(combineHBtn);
    header.add_child(clearBtn);
    header.add_child(closeBtn);

    const body = new St.BoxLayout({
        name: 'snapin-clip-grid',
        vertical: true,
        style_class: 'snapin-clip-grid',
    });

    const footer = new St.Label({
        style_class: 'snapin-ocr-hint snapin-clip-footer',
        text: tr('1–8 Copy · Enter Copy · F3 Pin · E Edit · O OCR · Q QR · S Save · Del Delete · Esc Close'),
    });

    panel.add_child(header);
    panel.add_child(body);
    panel.add_child(footer);
    root.add_child(panel);

    let selectedIndex = 0;
    let cards: St.BoxLayout[] = [];
    let currentItems: readonly ClipboardCardItem[] = [];
    let cols = 1;

    function syncSelection() {
        if (!currentItems.length) {
            selectedIndex = -1;
            return;
        }
        selectedIndex = clamp(selectedIndex, 0, currentItems.length - 1);
        cards.forEach((card, i) => {
            if (i === selectedIndex) card.add_style_class_name('snapin-clip-card-selected');
            else card.remove_style_class_name('snapin-clip-card-selected');
        });
    }

    function position() {
        const [, pw] = panel.get_preferred_width(-1);
        const width = Math.min(Math.ceil(pw), monitor.width - 32);
        const [, ph] = panel.get_preferred_height(width);
        const height = Math.min(Math.ceil(ph), monitor.height - 32);
        const x = monitor.x + Math.round((monitor.width - width) / 2);
        const y = monitor.y + Math.round(clamp((monitor.height - height) * 0.32, 24, Math.max(24, monitor.height - height - 24)));
        panel.set_position(x, y);
    }

    function refresh() {
        if (destroyed) return;
        currentItems = actions.items();
        body.destroy_all_children();
        cards = [];
        const count = currentItems.length;
        title.text = count
            ? tr('Screenshot Clipboard (%1)').replace('%1', String(count))
            : tr('Screenshot Clipboard');
        syncCombineButtons(count);
        clearBtn.visible = count > 0;
        footer.visible = count > 0;

        if (!count) {
            selectedIndex = -1;
            const empty = new St.Label({
                name: 'snapin-clip-empty',
                text: tr('No screenshots yet'),
                style_class: 'snapin-clip-empty',
                x_align: Clutter.ActorAlign.CENTER,
            });
            body.add_child(empty);
            position();
            return;
        }

        cols = gridColumns(count);
        for (let rowStart = 0; rowStart < count; rowStart += cols) {
            const row = new St.BoxLayout({style_class: 'snapin-clip-grid-row'});
            for (let i = rowStart; i < Math.min(count, rowStart + cols); i++) {
                const item = currentItems[i];
                const idx = i;
                const card = new St.BoxLayout({
                    name: `snapin-clip-card-${idx + 1}`,
                    vertical: true,
                    reactive: true,
                    track_hover: true,
                    style_class: 'snapin-clip-card',
                });
                card.connect('enter-event', () => {
                    selectedIndex = idx;
                    syncSelection();
                    return Clutter.EVENT_PROPAGATE;
                });

                const previewBtn = new St.Button({
                    name: `snapin-clip-preview-${idx + 1}`,
                    style_class: 'snapin-clip-preview-btn',
                    reactive: true,
                    track_hover: true,
                    can_focus: false,
                    accessible_name: `${idx + 1} · ${tr('Copy')} ${item.width} × ${item.height}`,
                });
                const previewWrap = new St.Widget({
                    layout_manager: new Clutter.BinLayout(),
                    width: 196,
                    height: 112,
                });
                const thumb = new St.Widget({
                    style_class: 'snapin-clip-card-thumb',
                    width: 196,
                    height: 112,
                    ...(item.thumbnail ? {content: item.thumbnail} : {}),
                    content_gravity: Clutter.ContentGravity.RESIZE_ASPECT,
                });
                const num = new St.Label({
                    text: String(idx + 1),
                    style_class: 'snapin-clip-index',
                    x_align: Clutter.ActorAlign.START,
                    y_align: Clutter.ActorAlign.START,
                });
                previewWrap.add_child(thumb);
                previewWrap.add_child(num);
                previewBtn.set_child(previewWrap);
                previewBtn.connect('clicked', () => {
                    actions.close();
                    actions.copy(item.id);
                });

                const meta = new St.Label({
                    text: `${item.width} × ${item.height}  ·  ${item.time}  ·  ${formatClipSize(item.size)}`,
                    style_class: 'snapin-clip-card-meta',
                });

                const bar = new St.BoxLayout({style_class: 'snapin-clip-card-actions'});
                const mk = (icon: string, label: string, fn: () => void) => {
                    const b = iconButton(icon, label);
                    b.add_style_class_name('snapin-clip-card-btn');
                    b.connect('clicked', fn);
                    bar.add_child(b);
                    return b;
                };
                mk('copy', tr('Copy') + '  Enter', () => {
                    actions.close();
                    actions.copy(item.id);
                });
                mk('pin', tr('Pin to Screen') + '  F3', () => {
                    actions.close();
                    actions.pin(item.id);
                });
                mk('pen', tr('Annotate Image') + '  E', () => {
                    actions.close();
                    actions.edit(item.id);
                });
                mk('ocr', tr('Extract Text') + '  O', () => {
                    actions.close();
                    actions.ocr(item.id);
                });
                if (actions.qr) {
                    mk('qr', tr('Scan QR / Barcode') + '  Q', () => {
                        actions.close();
                        actions.qr!(item.id);
                    });
                }
                mk('save', tr('Save As') + '  S', () => {
                    actions.close();
                    actions.save(item.id);
                });
                mk('delete', tr('Delete') + '  Del', () => {
                    actions.remove(item.id);
                    refresh();
                });

                card.add_child(previewBtn);
                card.add_child(meta);
                card.add_child(bar);
                row.add_child(card);
                cards.push(card);
            }
            body.add_child(row);
        }
        syncSelection();
        position();
    }

    root.connect('button-press-event', (_, e: Clutter.Event) => {
        const target = eventActor(e);
        if (!target || (target !== panel && !panel.contains(target))) {
            actions.close();
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    });

    root.connect('key-press-event', (_, e: Clutter.Event) => {
        const k = e.get_key_symbol();
        const state = e.get_state();
        const alt = Boolean(state & Clutter.ModifierType.MOD1_MASK);
        const ctrl = Boolean(state & Clutter.ModifierType.CONTROL_MASK);

        if (k === Clutter.KEY_Escape || (alt && k === Clutter.KEY_F3)) {
            actions.close();
            return Clutter.EVENT_STOP;
        }
        if (!currentItems.length) return Clutter.EVENT_STOP;

        const digit = DIGIT_KEYS.get(k);
        if (!ctrl && !alt && digit !== undefined && digit < currentItems.length) {
            const target = currentItems[digit];
            actions.close();
            actions.copy(target.id);
            return Clutter.EVENT_STOP;
        }

        if (k === Clutter.KEY_Left) {
            selectedIndex = moveGridSelection(selectedIndex, currentItems.length, cols, 'left');
            syncSelection();
            return Clutter.EVENT_STOP;
        }
        if (k === Clutter.KEY_Right) {
            selectedIndex = moveGridSelection(selectedIndex, currentItems.length, cols, 'right');
            syncSelection();
            return Clutter.EVENT_STOP;
        }
        if (k === Clutter.KEY_Up) {
            selectedIndex = moveGridSelection(selectedIndex, currentItems.length, cols, 'up');
            syncSelection();
            return Clutter.EVENT_STOP;
        }
        if (k === Clutter.KEY_Down) {
            selectedIndex = moveGridSelection(selectedIndex, currentItems.length, cols, 'down');
            syncSelection();
            return Clutter.EVENT_STOP;
        }

        const item = currentItems[selectedIndex];
        if (!item) return Clutter.EVENT_STOP;

        if (k === Clutter.KEY_Return || k === Clutter.KEY_KP_Enter || (!alt && (k === Clutter.KEY_c || k === Clutter.KEY_C))) {
            actions.close();
            actions.copy(item.id);
            return Clutter.EVENT_STOP;
        }
        if (k === Clutter.KEY_F3 || (!ctrl && !alt && (k === Clutter.KEY_p || k === Clutter.KEY_P))) {
            actions.close();
            actions.pin(item.id);
            return Clutter.EVENT_STOP;
        }
        if (!ctrl && !alt && (k === Clutter.KEY_e || k === Clutter.KEY_E)) {
            actions.close();
            actions.edit(item.id);
            return Clutter.EVENT_STOP;
        }
        if (!ctrl && !alt && (k === Clutter.KEY_o || k === Clutter.KEY_O)) {
            actions.close();
            actions.ocr(item.id);
            return Clutter.EVENT_STOP;
        }
        if (!ctrl && !alt && actions.qr && (k === Clutter.KEY_q || k === Clutter.KEY_Q)) {
            actions.close();
            actions.qr(item.id);
            return Clutter.EVENT_STOP;
        }
        if (!alt && (k === Clutter.KEY_s || k === Clutter.KEY_S)) {
            actions.close();
            actions.save(item.id);
            return Clutter.EVENT_STOP;
        }
        if (k === Clutter.KEY_Delete || k === Clutter.KEY_BackSpace) {
            actions.remove(item.id);
            refresh();
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_STOP;
    });

    refresh();
    return {
        panel,
        get selectedIndex() {
            return selectedIndex;
        },
        refresh,
    };
}
