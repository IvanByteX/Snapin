import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';
import {clamp, selectionMonitor, type Rect} from '../capture/geometry.js';
import {
    ARROW_ROUTINGS,
    ARROW_STYLES,
    MAX_RECENT_STYLES,
    PALETTE,
    placeToolbar,
    type Annotation,
    type ArrowRouting,
    type ArrowStyle,
    type StylePreset,
    type ToolKind,
} from '../annotation/model.js';
import {ASPECT_PRESETS, type AspectPreset} from './model.js';
import type {FramePresetId} from '../export/frame.js';
import type {Translator} from '../i18n/index.js';
import {iconButton, toolIcon} from '../platform/controls.js';

interface State {
    rect: Rect;
    tool: ToolKind;
    selected?: Annotation;
    color: string;
    fontSize: number;
    strokeWidth: number;
    highlightWidth: number;
    arrowStyle: ArrowStyle;
    arrowRouting: ArrowRouting;
    textPill: boolean;
    aspectPreset: AspectPreset;
    framePreset: FramePresetId;
    recentStyles: readonly StylePreset[];
    editing: boolean;
    canUndo: boolean;
    canRedo: boolean;
}

interface Actions {
    editMode: 'capture' | 'pin' | 'image';
    invoke: (action: () => void) => void;
    tool: (kind: ToolKind) => void;
    color: (hex: string) => void;
    size: (kind: ToolKind, size: number) => void;
    arrowStyle: (style: ArrowStyle) => void;
    arrowRouting: (routing: ArrowRouting) => void;
    toggleTextPill: () => void;
    toggleHelp?: () => void;
    record?: () => void;
    setAspect: (preset: AspectPreset) => void;
    cycleFrame: () => void;
    applyPreset: (preset: StylePreset) => void;
    undo: () => void;
    redo: () => void;
    remove: () => void;
    extract: () => void;
    scanQr?: () => void;
    scroll: () => void;
    pin: () => void;
    copy: () => void;
    save: () => void;
    cancel: () => void;
}

export function framePresetLabel(preset: FramePresetId, tr: Translator): string {
    switch (preset) {
        case 'ocean': return tr('Ocean');
        case 'sunset': return tr('Sunset');
        case 'graphite': return tr('Graphite');
        case 'mint': return tr('Mint');
        case 'paper': return tr('Paper');
        default: return tr('None');
    }
}

export function createToolbar(root: St.Widget, monitors: Rect[], tr: Translator, actions: Actions) {
    function surface(name: string, vertical = false) {
        const box = new St.BoxLayout({
            name,
            vertical,
            style_class: 'snapin-toolbar',
            reactive: true,
            visible: false,
        });
        root.add_child(box);
        return box;
    }
    const bar = surface('snapin-toolbar');
    const popup = surface('snapin-tools', true);
    const styles = surface('snapin-properties');
    const primary = new St.BoxLayout({style_class: 'snapin-toolbar-row'});
    bar.add_child(primary);
    bar.connect('notify::width', () => {
        if (!bar.visible || !state || bar.width <= 0) return;
        const p = placeToolbar(state.rect, {width: bar.width, height: Math.max(1, bar.height)}, monitors, 14);
        if (Math.round(bar.x) !== p.x || Math.round(bar.y) !== p.y) bar.set_position(p.x, p.y);
    });
    const tooltip = new St.Label({style_class: 'snapin-caption', visible: false, reactive: false});
    root.add_child(tooltip);
    const tools = new Map<ToolKind, St.Button>();
    const buttons: St.Button[] = [];
    let state: State;
    let hintId = 0;
    let keyboard: St.Button | undefined;

    function hideHint() {
        if (hintId) GLib.Source.remove(hintId);
        hintId = 0;
        tooltip.hide();
    }
    root.connect('destroy', () => {
        if (hintId) GLib.Source.remove(hintId);
        hintId = 0;
    });

    function hint(button: St.Button) {
        hideHint();
        if (!button.mapped || !bar.visible) return;
        tooltip.text = button.accessible_name ?? '';
        const [x, y] = button.get_transformed_position();
        const screen = selectionMonitor(state.rect, monitors);
        const [, w] = tooltip.get_preferred_width(-1);
        const [, h] = tooltip.get_preferred_height(w);
        tooltip.set_position(
            Math.round(clamp(x + (button.width - w) / 2, screen.x + 6, screen.x + screen.width - w - 6)),
            Math.round(y - h - 10 >= screen.y ? y - h - 10 : y + button.height + 10),
        );
        tooltip.show();
    }
    function add(row: St.BoxLayout, button: St.Button, action: () => void, closePopup = true) {
        row.add_child(button);
        buttons.push(button);
        button.connect('notify::hover', () => {
            hideHint();
            if (!button.hover || !button.reactive) return;
            hintId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 400, () => {
                hintId = 0;
                if (button.hover) hint(button);
                return GLib.SOURCE_REMOVE;
            });
        });
        button.connect('clicked', () => {
            resetNavigation();
            actions.invoke(() => {
                if (closePopup && row !== primary) popup.hide();
                action();
            });
        });
        return button;
    }
    function divider(row: St.BoxLayout) {
        row.add_child(new St.Widget({style_class: 'snapin-toolbar-sep'}));
    }
    function addTool(row: St.BoxLayout, tool: ToolKind, name: string) {
        const b = iconButton(tool, name, row === primary ? '' : name);
        if (row !== primary) b.add_style_class_name('snapin-extra-tool');
        tools.set(
            tool,
            add(row, b, () => actions.tool(tool)),
        );
    }
    addTool(primary, 'select', tr('Select'));
    addTool(primary, 'rect', tr('Rectangle'));
    addTool(primary, 'arrow', tr('Arrow'));
    addTool(primary, 'pen', tr('Pen'));
    addTool(primary, 'text', tr('Text'));
    const more = add(primary, iconButton('more', tr('More tools')), () => {
        popup.visible = !popup.visible;
        refresh(state);
    });
    divider(primary);
    const undo = add(primary, iconButton('undo', tr('Undo') + '  Ctrl+Z'), actions.undo);
    divider(primary);
    if (actions.editMode === 'pin') {
        add(primary, iconButton('close', tr('Cancel') + '  Esc', tr('Cancel')), actions.cancel);
        const apply = add(primary, iconButton('check', tr('Apply') + '  Enter', tr('Apply')), actions.pin);
        apply.add_style_class_name('snapin-primary-btn');
    } else {
        add(primary, iconButton('ocr', tr('Extract Text') + '  O', tr('Extract Text')), actions.extract);
        add(primary, iconButton('pin', tr('Pin to Screen') + '  F3', tr('Pin') + '  F3'), actions.pin);
        const copy = add(primary, iconButton('copy', tr('Copy') + '  Enter', tr('Copy')), actions.copy);
        copy.add_style_class_name('snapin-primary-btn');
    }

    const row = () => {
        const box = new St.BoxLayout({style_class: 'snapin-toolbar-row'});
        popup.add_child(box);
        return box;
    };
    const first = row(),
        second = row(),
        third = row();
    addTool(first, 'ellipse', tr('Ellipse'));
    addTool(first, 'highlighter', tr('Highlighter'));
    addTool(first, 'spotlight', tr('Spotlight'));
    addTool(first, 'step', tr('Steps'));
    addTool(second, 'measure', tr('Ruler'));
    addTool(second, 'loupe', tr('Loupe'));
    addTool(second, 'blur', tr('Blur'));
    addTool(second, 'redact', tr('Redact'));
    addTool(second, 'mosaic', tr('Mosaic'));
    if (actions.editMode === 'capture') addTool(third, 'picker', tr('Color Picker'));
    if (actions.editMode !== 'pin' && actions.scanQr) {
        const qrBtn = iconButton('qr', tr('Scan QR / Barcode') + '  Q', tr('QR / Barcode'));
        qrBtn.add_style_class_name('snapin-extra-tool');
        add(third, qrBtn, actions.scanQr);
    }
    let frameBtn: St.Button | undefined;
    let frameCaption: St.Label | undefined;
    if (actions.editMode !== 'pin') {
        frameBtn = new St.Button({
            name: 'snapin-frame',
            style_class: 'snapin-tool-btn snapin-extra-tool',
            accessible_name: tr('Backdrop Frame') + '  B',
            reactive: true,
            track_hover: true,
            can_focus: false,
        });
        const fb = new St.BoxLayout({style_class: 'snapin-button-content'});
        fb.add_child(toolIcon('frame'));
        frameCaption = new St.Label({text: tr('Backdrop Frame'), y_align: Clutter.ActorAlign.CENTER});
        fb.add_child(frameCaption);
        frameBtn.set_child(fb);
        add(third, frameBtn, actions.cycleFrame, false);
    }

    const aspectButtons = new Map<AspectPreset, St.Button>();
    if (actions.editMode === 'capture') {
        const aspectRow = row();
        for (const preset of ASPECT_PRESETS) {
            const label = preset === 'free' ? tr('Free Ratio') : preset;
            const b = new St.Button({
                name: 'snapin-aspect-' + preset.replace(':', 'x'),
                label,
                style_class: 'snapin-tool-btn snapin-size',
                accessible_name: tr('Aspect Ratio') + ' ' + label,
                reactive: true,
                track_hover: true,
                can_focus: false,
            });
            aspectButtons.set(
                preset,
                add(aspectRow, b, () => actions.setAspect(preset), false),
            );
        }
    }

    const last = row();
    const redo = add(last, iconButton('redo', tr('Redo') + '  Ctrl+Y'), actions.redo);
    const remove = add(last, iconButton('delete', tr('Delete') + '  Del'), actions.remove);
    if (actions.editMode !== 'pin') {
        divider(last);
        if (actions.editMode === 'capture') {
            add(last, iconButton('scroll', tr('Scroll Capture'), tr('Scroll Capture')), actions.scroll).x_expand = true;
            if (actions.record) {
                add(last, iconButton('record', tr('Record Clip'), tr('Record')), actions.record).x_expand = true;
            }
        }
        if (actions.toggleHelp) {
            add(last, iconButton('help', tr('Keyboard Shortcuts') + '  ?'), actions.toggleHelp);
        }
        add(last, iconButton('save', tr('Save As') + '  Ctrl+S', tr('Save As')), actions.save).x_expand = true;
        add(last, iconButton('close', tr('Cancel') + '  Esc', tr('Cancel')), actions.cancel).x_expand = true;
    }

    const colors = PALETTE.map((hex) => {
        const button = new St.Button({
            style_class: 'snapin-swatch',
            accessible_name: hex,
            reactive: true,
            track_hover: true,
            can_focus: false,
        });
        const mark = toolIcon('check', 14);
        const dot = new St.Bin({
            style_class: 'snapin-color-dot',
            style: 'background-color: ' + hex + '; color: ' + (hex === '#11161f' ? 'white' : '#101725') + ';',
        });
        dot.set_child(mark);
        button.set_child(dot);
        add(styles, button, () => actions.color(hex));
        return {hex, button, mark};
    });
    const widths = new St.BoxLayout({style_class: 'snapin-toolbar-row'});
    styles.add_child(widths);
    divider(widths);
    let kind: ToolKind;
    let sizes: number[] = [];
    const sizeButtons = Array.from({length: 5}, (_, i) => {
        const b = new St.Button({
            style_class: 'snapin-tool-btn snapin-size',
            track_hover: true,
            reactive: true,
            can_focus: false,
        });
        return add(widths, b, () => actions.size(kind, sizes[i]));
    });

    const pillBox = new St.BoxLayout({style_class: 'snapin-toolbar-row', visible: false});
    styles.add_child(pillBox);
    divider(pillBox);
    const pillBtn = add(pillBox, iconButton('pill', tr('Text Background Pill')), actions.toggleTextPill);
    pillBtn.add_style_class_name('snapin-size');

    const arrowStylesBox = new St.BoxLayout({style_class: 'snapin-toolbar-row', visible: false});
    styles.add_child(arrowStylesBox);
    divider(arrowStylesBox);
    const arrowStyleLabels: Record<ArrowStyle, string> = {
        solid: tr('Solid Arrow'),
        dashed: tr('Dashed Arrow'),
        double: tr('Double Arrow'),
    };
    const arrowStyleButtons = ARROW_STYLES.map((styleName) => {
        const b = iconButton('arrow-' + styleName, arrowStyleLabels[styleName]);
        b.add_style_class_name('snapin-size');
        return {
            styleName,
            button: add(arrowStylesBox, b, () => actions.arrowStyle(styleName)),
        };
    });
    const arrowRoutingLabels: Record<ArrowRouting, string> = {
        straight: tr('Straight'),
        curved: tr('Curved'),
        elbow: tr('Elbow'),
    };
    const arrowRoutingButtons = ARROW_ROUTINGS.map((routingName) => {
        const b = new St.Button({
            name: 'snapin-arrow-routing-' + routingName,
            label: arrowRoutingLabels[routingName],
            style_class: 'snapin-tool-btn snapin-size',
            accessible_name: arrowRoutingLabels[routingName],
            reactive: true,
            track_hover: true,
            can_focus: false,
        });
        return {
            routingName,
            button: add(arrowStylesBox, b, () => actions.arrowRouting(routingName)),
        };
    });

    const recentBox = new St.BoxLayout({style_class: 'snapin-toolbar-row', visible: false});
    styles.add_child(recentBox);
    divider(recentBox);
    let currentPresets: StylePreset[] = [];
    const recentButtons = Array.from({length: MAX_RECENT_STYLES}, (_, i) => {
        const b = new St.Button({
            name: `snapin-recent-style-${i + 1}`,
            style_class: 'snapin-tool-btn snapin-recent-style',
            track_hover: true,
            reactive: true,
            can_focus: false,
            visible: false,
        });
        return add(recentBox, b, () => {
            const preset = currentPresets[i];
            if (preset) actions.applyPreset(preset);
        });
    });

    function active(b: St.Button, on: boolean) {
        if (on) b.add_style_class_name('snapin-tool-active');
        else b.remove_style_class_name('snapin-tool-active');
    }
    function enable(b: St.Button, on: boolean) {
        b.reactive = on;
        b.opacity = on ? 255 : 95;
    }
    function updateStyles() {
        const a = state.selected;
        kind = a?.type ?? state.tool;
        const hex = a && 'color' in a ? a.color : state.color;
        for (const c of colors) {
            c.mark.opacity = c.hex === hex ? 255 : 0;
            active(c.button, c.hex === hex);
        }
        const text = kind === 'text';
        const highlight = kind === 'highlighter';
        const stroked = ['arrow', 'measure', 'loupe', 'rect', 'ellipse', 'pen'].includes(kind);
        widths.visible = text || highlight || stroked;
        const value =
            a && 'fontSize' in a
                ? a.fontSize
                : a && 'strokeWidth' in a
                  ? a.strokeWidth
                  : text
                    ? state.fontSize
                    : highlight
                      ? state.highlightWidth
                      : state.strokeWidth;
        if (widths.visible) {
            sizes = text ? [14, 18, 24, 32] : highlight ? [10, 15, 25, 40] : [1, 3, 5, 8];
            if (!sizes.includes(value)) sizes.push(value);
            sizeButtons.forEach((b, i) => {
                const n = sizes[i];
                b.visible = n !== undefined;
                if (!b.visible) return;
                const id = (text ? 'font' : 'line') + '-' + n;
                if (b.name !== id) {
                    b.name = id;
                    if (text) b.set_child(new St.Label({text: String(n)}));
                    else
                        b.set_child(
                            new St.Widget({
                                style_class: 'snapin-line-sample',
                                width: 18,
                                height: Math.min(10, highlight ? Math.round(n / 4) : n),
                            }),
                        );
                    b.accessible_name = (text ? tr('Font size') : tr('Line width')) + ' ' + n;
                }
                active(b, n === value);
            });
        }

        pillBox.visible = text;
        if (pillBox.visible) {
            const pillOn = a?.type === 'text' ? Boolean(a.pill) : state.textPill;
            active(pillBtn, pillOn);
        }

        arrowStylesBox.visible = kind === 'arrow';
        if (arrowStylesBox.visible) {
            const curArrowStyle: ArrowStyle =
                a?.type === 'arrow' ? (a.style ?? 'solid') : state.arrowStyle;
            for (const item of arrowStyleButtons) {
                active(item.button, item.styleName === curArrowStyle);
            }
            const curRouting: ArrowRouting =
                a?.type === 'arrow' ? (a.routing ?? 'straight') : state.arrowRouting;
            for (const item of arrowRoutingButtons) {
                active(item.button, item.routingName === curRouting);
            }
        }

        currentPresets = state.recentStyles.slice(0, MAX_RECENT_STYLES);
        recentBox.visible = stroked && currentPresets.length > 0;
        if (recentBox.visible) {
            recentButtons.forEach((b, i) => {
                const preset = currentPresets[i];
                b.visible = Boolean(preset);
                if (!preset) return;
                const key = `${preset.color}:${preset.strokeWidth}`;
                if (b.accessible_name !== `${tr('Recent Style')} ${key}`) {
                    const rowBox = new St.BoxLayout({style_class: 'snapin-recent-chip'});
                    rowBox.add_child(
                        new St.Widget({
                            style_class: 'snapin-recent-dot',
                            style: `background-color: ${preset.color};`,
                            y_align: Clutter.ActorAlign.CENTER,
                        }),
                    );
                    rowBox.add_child(
                        new St.Label({
                            text: String(preset.strokeWidth),
                            y_align: Clutter.ActorAlign.CENTER,
                        }),
                    );
                    b.set_child(rowBox);
                    b.accessible_name = `${tr('Recent Style')} ${key}`;
                }
                active(b, preset.color.toLowerCase() === hex.toLowerCase() && preset.strokeWidth === value);
            });
        }
    }
    function ensureStyles(actor: Clutter.Actor) {
        if (actor instanceof St.Widget) actor.ensure_style();
        for (const child of actor.get_children()) ensureStyles(child);
    }
    function refresh(next: State) {
        state = next;
        if (!bar.visible) {
            popup.hide();
            styles.hide();
            resetNavigation();
            return;
        }
        for (const [k, b] of tools) active(b, state.tool === k);
        for (const [preset, b] of aspectButtons) active(b, state.aspectPreset === preset);
        if (frameBtn && frameCaption) {
            frameCaption.text =
                state.framePreset === 'none'
                    ? tr('Backdrop Frame')
                    : `${tr('Backdrop Frame')} · ${framePresetLabel(state.framePreset, tr)}`;
            active(frameBtn, state.framePreset !== 'none');
        }
        active(
            more,
            popup.visible ||
                !primary.contains(tools.get(state.tool)!) ||
                state.framePreset !== 'none' ||
                state.aspectPreset !== 'free',
        );
        more.accessible_name = popup.visible ? tr('Collapse tools') : tr('More tools');
        enable(undo, state.canUndo);
        enable(redo, state.canRedo);
        enable(remove, !!state.selected);
        const target = state.selected?.type ?? state.tool;
        styles.visible =
            !popup.visible &&
            !state.editing &&
            !['select', 'picker', 'mosaic', 'blur', 'spotlight'].includes(target);
        if (styles.visible) updateStyles();
        ensureStyles(bar);
        const [, width] = bar.get_preferred_width(-1);
        const [, height] = bar.get_preferred_height(width);
        const p = placeToolbar(state.rect, {width, height}, monitors, 14);
        bar.set_position(p.x, p.y);
        if (!styles.visible && !popup.visible) return;
        const box = popup.visible ? popup : styles;
        const screen = selectionMonitor(state.rect, monitors);
        ensureStyles(box);
        const [, w] = box.get_preferred_width(-1);
        const [, h] = box.get_preferred_height(w);
        const top = p.y - h - 8,
            bottom = p.y + height + 8;
        const fitsBelow = bottom + h <= screen.y + screen.height - 8;
        const fitsAbove = top >= screen.y + 8;
        const y = fitsBelow && (p.y >= state.rect.y + state.rect.height || !fitsAbove) ? bottom : top;
        box.set_position(
            Math.round(clamp(p.x + (width - w) / 2, screen.x + 8, screen.x + screen.width - w - 8)),
            Math.round(clamp(y, screen.y + 8, screen.y + screen.height - h - 8)),
        );
    }
    function dismiss() {
        resetNavigation();
        if (!popup.visible) return false;
        popup.hide();
        refresh(state);
        return true;
    }
    function resetNavigation() {
        keyboard?.remove_style_class_name('snapin-key-focus');
        keyboard = undefined;
        hideHint();
    }
    function navigate(key: number, shift: boolean) {
        if (!bar.visible) return false;
        if (keyboard && [Clutter.KEY_Return, Clutter.KEY_KP_Enter, Clutter.KEY_space].includes(key)) {
            if (keyboard.mapped && keyboard.reactive) keyboard.emit('clicked', 1);
            else resetNavigation();
            return true;
        }
        if (keyboard && key === Clutter.KEY_Escape) {
            dismiss();
            return true;
        }
        const tab = key === Clutter.KEY_Tab || key === Clutter.KEY_ISO_Left_Tab;
        if (
            !tab &&
            !(keyboard && [Clutter.KEY_Left, Clutter.KEY_Right, Clutter.KEY_Up, Clutter.KEY_Down].includes(key))
        ) {
            resetNavigation();
            return false;
        }
        const step = (tab ? shift : key === Clutter.KEY_Left || key === Clutter.KEY_Up) ? -1 : 1;
        const list = buttons.filter((b) => b.mapped && b.reactive);
        if (!list.length) return true;
        const index = keyboard ? list.indexOf(keyboard) : step > 0 ? -1 : 0;
        resetNavigation();
        keyboard = list[(index + step + list.length) % list.length];
        keyboard.add_style_class_name('snapin-key-focus');
        hint(keyboard);
        return true;
    }
    return {
        bar,
        refresh,
        dismiss,
        navigate,
        contains: (a: Clutter.Actor) => [bar, popup, styles].some((b) => b.visible && (a === b || b.contains(a))),
        hide: () => {
            bar.hide();
            styles.hide();
            popup.hide();
            resetNavigation();
        },
    };
}
