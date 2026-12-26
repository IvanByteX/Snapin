import Clutter from 'gi://Clutter';
import St from 'gi://St';
import {clamp, type Rect} from '../capture/geometry.js';
import type {Translator} from '../i18n/index.js';
import {iconButton, surfaceTheme} from '../platform/controls.js';

export type CheatSheetContext = 'selection' | 'pin';

export interface CheatSheetHandle {
    readonly actor: St.BoxLayout;
    destroy(): void;
}

export function openCheatSheet(
    parent: St.Widget,
    monitor: Rect,
    context: CheatSheetContext,
    tr: Translator,
    onClose: () => void,
): CheatSheetHandle {
    const card = new St.BoxLayout({
        name: 'snapin-cheatsheet',
        style_class: 'snapin-cheatsheet ' + surfaceTheme(),
        vertical: true,
        reactive: true,
    });

    const header = new St.BoxLayout({style_class: 'snapin-cheatsheet-header'});
    const title = new St.Label({
        text: context === 'pin' ? tr('Pin Shortcuts') : tr('Capture Shortcuts'),
        style_class: 'snapin-cheatsheet-title',
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });
    const closeBtn = iconButton('close', tr('Close') + '  Esc');
    closeBtn.connect('clicked', onClose);
    header.add_child(title);
    header.add_child(closeBtn);
    card.add_child(header);

    const rows: [string, string][] =
        context === 'pin'
            ? [
                  ['P', tr('Click Through')],
                  ['Ctrl+Shift+F3', tr('Restore Click-Through Pins')],
                  ['T', tr('Compare 50% Opacity')],
                  ['D', tr('A/B Wipe Compare')],
                  ['G / L', `${tr('Grayscale Preview')} / ${tr('Lock Pin')}`],
                  ['M', tr('Dock to Edge')],
                  ['R / H / V', `${tr('Rotate 90°')} / ${tr('Flip Horizontal')} / ${tr('Flip Vertical')}`],
                  ['E / O / Q', `${tr('Edit Pin')} / ${tr('Extract Text')} / ${tr('Scan QR / Barcode')}`],
                  ['0 / 1 / 2 / +/-', `${tr('Fit to Screen')} / 100% / 200% / ${tr('Zoom in')}`],
                  ['Ctrl+C / Ctrl+S / Esc', `${tr('Copy')} / ${tr('Save As')} / ${tr('Close')}`],
              ]
            : [
                  ['Enter / F3 / Ctrl+S', `${tr('Copy')} / ${tr('Pin')} / ${tr('Save As')}`],
                  ['V / 1–9', `${tr('Select')} / ${tr('Rectangle')}…${tr('Ruler')}`],
                  ['M / U / S', `${tr('Mosaic')} / ${tr('Redact')} / ${tr('Spotlight')}`],
                  ['O / Q / B / C', `${tr('Extract Text')} / ${tr('QR / Barcode')} / ${tr('Backdrop Frame')} / ${tr('Color Picker')}`],
                  ['Shift + Drag', tr('Lock square, circle or 15° angle')],
                  ['Arrows / Shift / Alt', tr('Nudge 1px / 10px / resize selection')],
                  ['Ctrl+D / [ ]', `${tr('Duplicate')} / ${tr('Layer order')}`],
                  ['Ctrl+Z / Ctrl+Y / Del', `${tr('Undo')} / ${tr('Redo')} / ${tr('Delete')}`],
                  ['R / ?', `${tr('Repeat Last Selection')} / ${tr('Keyboard Shortcuts')}`],
              ];

    for (const [keys, desc] of rows) {
        const row = new St.BoxLayout({style_class: 'snapin-cheatsheet-row'});
        row.add_child(new St.Label({text: keys, style_class: 'snapin-cheatsheet-key'}));
        row.add_child(new St.Label({text: desc, style_class: 'snapin-cheatsheet-desc', x_expand: true}));
        card.add_child(row);
    }

    parent.add_child(card);
    const [, pw] = card.get_preferred_width(-1);
    const [, ph] = card.get_preferred_height(pw);
    const w = Math.min(Math.ceil(pw), monitor.width - 32);
    const h = Math.min(Math.ceil(ph), monitor.height - 32);
    card.set_position(
        Math.round(clamp(monitor.x + (monitor.width - w) / 2, monitor.x + 16, monitor.x + monitor.width - w - 16)),
        Math.round(clamp(monitor.y + (monitor.height - h) / 2, monitor.y + 16, monitor.y + monitor.height - h - 16)),
    );

    return {
        actor: card,
        destroy() {
            if (card.get_parent()) card.get_parent()!.remove_child(card);
            card.destroy();
        },
    };
}
