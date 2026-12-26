import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';

import Cairo from 'cairo';

// Vector strokes in a 24-unit grid. Draw in the widget's actual foreground
// colour without loading new icon textures while the selection is moving.
const strokes: Record<string, number[][]> = {
    select: [[5, 3, 20, 13, 13, 14, 9, 21, 5, 3]],
    arrow: [
        [5, 19, 19, 5],
        [7, 5, 19, 5, 19, 17],
    ],
    pen: [
        [4, 16, 16, 4, 19, 4, 21, 6, 21, 8, 8, 20, 3, 21, 4, 16],
        [14, 6, 18, 10],
    ],
    text: [
        [4, 7, 4, 4, 20, 4, 20, 7],
        [12, 4, 12, 20],
        [8, 20, 16, 20],
    ],
    ocr: [
        [3, 8, 3, 4, 8, 4],
        [16, 4, 21, 4, 21, 8],
        [21, 16, 21, 20, 16, 20],
        [8, 20, 3, 20, 3, 16],
        [8, 9, 16, 9],
        [12, 9, 12, 16],
        [10, 16, 14, 16],
    ],
    pin: [
        [14, 3, 21, 10],
        [15, 4, 9, 9, 5, 10, 14, 19, 15, 15, 20, 9],
        [9.5, 14.5, 3, 21],
    ],
    copy: [[15, 5, 15, 3, 3, 3, 3, 15, 5, 15]],
    check: [[5, 12, 10, 17, 20, 7]],
    step: [[10, 10, 12, 8, 12, 16]],
    highlighter: [
        [5, 13, 11, 19, 21, 9, 15, 3, 5, 13],
        [7, 16, 3, 21, 6, 21, 9, 18],
        [13, 21, 21, 21],
    ],
    picker: [
        [7, 11, 13, 5, 19, 11, 10, 20, 4, 21, 5, 15, 7, 13],
        [12, 4, 20, 12],
        [15, 6, 18, 3, 21, 3, 21, 6, 18, 9],
    ],
    delete: [
        [3, 6, 21, 6],
        [9, 6, 9, 3, 15, 3, 15, 6],
        [6, 6, 7, 21, 17, 21, 18, 6],
        [10, 10, 10, 17],
        [14, 10, 14, 17],
    ],
    save: [
        [12, 3, 12, 15],
        [7, 10, 12, 15, 17, 10],
        [4, 15, 4, 20, 20, 20, 20, 15],
    ],
    close: [
        [6, 6, 18, 18],
        [18, 6, 6, 18],
    ],
    minus: [[5, 12, 19, 12]],
    plus: [
        [5, 12, 19, 12],
        [12, 5, 12, 19],
    ],
    repeat: [
        [4, 9, 4, 4, 9, 4],
        [15, 4, 20, 4, 20, 9],
        [20, 15, 20, 20, 15, 20],
        [9, 20, 4, 20, 4, 15],
        [8, 12, 16, 12],
        [12, 8, 16, 12, 12, 16],
    ],
    scroll: [
        [4, 5, 20, 5],
        [4, 19, 20, 19],
        [12, 8, 12, 16],
        [8, 12, 12, 16, 16, 12],
    ],
    spotlight: [
        [3, 8, 3, 4, 8, 4],
        [16, 4, 21, 4, 21, 8],
        [21, 16, 21, 20, 16, 20],
        [8, 20, 3, 20, 3, 16],
    ],
    qr: [
        [3, 3, 9, 3, 9, 9, 3, 9, 3, 3],
        [15, 3, 21, 3, 21, 9, 15, 9, 15, 3],
        [3, 15, 9, 15, 9, 21, 3, 21, 3, 15],
        [14, 14, 18, 14],
        [14, 18, 14, 21],
        [18, 18, 21, 18, 21, 21],
    ],
    'arrow-solid': [
        [4, 12, 19, 12],
        [14, 7, 19, 12, 14, 17],
    ],
    'arrow-dashed': [
        [4, 12, 8, 12],
        [11, 12, 15, 12],
        [14, 7, 19, 12, 14, 17],
    ],
    'arrow-double': [
        [5, 12, 19, 12],
        [9, 7, 4, 12, 9, 17],
        [15, 7, 20, 12, 15, 17],
    ],
    measure: [
        [4, 12, 20, 12],
        [4, 7, 4, 17],
        [20, 7, 20, 17],
        [10, 9, 10, 12],
        [14, 9, 14, 12],
    ],
    blur: [
        [4, 8, 20, 8],
        [4, 12, 20, 12],
        [4, 16, 20, 16],
    ],
    frame: [
        [3, 4, 21, 4, 21, 20, 3, 20, 3, 4],
        [7, 8, 17, 8, 17, 16, 7, 16, 7, 8],
    ],
    pill: [
        [7, 7, 17, 7],
        [7, 17, 17, 17],
        [8, 12, 16, 12],
    ],
    passthrough: [
        [3, 4, 8, 4],
        [12, 4, 17, 4],
        [20, 4, 20, 9],
        [3, 8, 3, 14],
        [3, 18, 9, 18],
        [11, 10, 21, 16, 16, 17, 14, 22, 11, 10],
    ],
    loupe: [
        [15.5, 15.5, 21, 21],
        [8, 10, 12, 10],
        [10, 8, 10, 12],
    ],
    record: [],
    help: [
        [9.5, 9, 9.5, 7.5, 12, 6, 14.5, 7.5, 14.5, 10, 12, 11.5, 12, 14],
    ],
    dock: [
        [4, 4, 4, 20],
        [8, 12, 20, 12],
        [12, 8, 8, 12, 12, 16],
    ],
    compare: [
        [12, 3, 12, 21],
        [4, 6, 9, 6, 9, 18, 4, 18, 4, 6],
        [15, 6, 20, 6, 20, 18, 15, 18, 15, 6],
    ],
};

function paint(cr: Cairo.Context, name: string) {
    cr.setLineWidth(name === 'check' ? 3 : 1.9);
    cr.setLineJoin(Cairo.LineJoin.ROUND);
    cr.setLineCap(Cairo.LineCap.ROUND);
    for (const path of strokes[name] ?? []) {
        cr.moveTo(path[0], path[1]);
        for (let i = 2; i < path.length; i += 2) cr.lineTo(path[i], path[i + 1]);
    }
    switch (name) {
        case 'rect':
            cr.rectangle(3, 4, 18, 16);
            break;
        case 'copy':
            cr.rectangle(8, 8, 13, 13);
            break;
        case 'redact':
            cr.rectangle(3, 6, 18, 12);
            cr.fill();
            return;
        case 'mosaic':
            for (const x of [3, 14]) for (const y of [3, 14]) cr.rectangle(x, y, 7, 7);
            break;
        case 'ellipse':
            cr.translate(12, 12);
            cr.scale(1, 0.76);
            cr.arc(0, 0, 9, 0, 2 * Math.PI);
            break;
        case 'step':
            cr.moveTo(21, 12);
            cr.arc(12, 12, 9, 0, 2 * Math.PI);
            break;
        case 'more':
            for (const x of [4, 12, 20]) {
                cr.arc(x, 12, 1.95, 0, 2 * Math.PI);
                cr.fill();
            }
            return;
        case 'redo':
        case 'undo':
            if (name === 'redo') {
                cr.translate(24, 0);
                cr.scale(-1, 1);
            }
            cr.moveTo(9, 5);
            cr.lineTo(3, 11);
            cr.lineTo(9, 17);
            cr.moveTo(3, 11);
            cr.lineTo(14, 11);
            cr.curveTo(20, 11, 21, 15, 21, 19);
            break;
        case 'spotlight':
            cr.rectangle(7, 8, 10, 8);
            break;
        case 'pill':
            cr.arc(7, 12, 5, Math.PI / 2, Math.PI * 1.5);
            cr.moveTo(17, 7);
            cr.arc(17, 12, 5, -Math.PI / 2, Math.PI / 2);
            break;
        case 'rotate':
            cr.arc(12, 12, 7.5, -Math.PI * 0.65, Math.PI * 0.85);
            cr.moveTo(15.5, 4.2);
            cr.lineTo(19.5, 7.2);
            cr.lineTo(14.8, 9.5);
            break;
        case 'loupe':
            cr.arc(10, 10, 6.5, 0, 2 * Math.PI);
            break;
        case 'record':
            cr.arc(12, 12, 8.5, 0, 2 * Math.PI);
            cr.stroke();
            cr.arc(12, 12, 4.2, 0, 2 * Math.PI);
            cr.fill();
            return;
        case 'help':
            cr.arc(12, 12, 9.5, 0, 2 * Math.PI);
            cr.stroke();
            cr.arc(12, 17.2, 1.1, 0, 2 * Math.PI);
            cr.fill();
            return;
    }
    cr.stroke();
}

export function toolIcon(name: string, size = 18) {
    const icon = new St.DrawingArea({
        width: size,
        height: size,
        style_class: 'snapin-tool-icon',
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.CENTER,
    });
    icon.connect('style-changed', () => icon.queue_repaint());
    icon.connect('repaint', () => {
        const cr = icon.get_context();
        try {
            const [w, h] = icon.get_surface_size();
            const c = icon.get_theme_node().get_foreground_color();
            cr.scale(w / 24, h / 24);
            cr.setSourceRGBA(c.red / 255, c.green / 255, c.blue / 255, c.alpha / 255);
            paint(cr, name);
        } finally {
            cr.$dispose();
        }
    });
    return icon;
}

// Read once per overlay. A preference change takes effect on the next capture.
export function surfaceTheme() {
    const settings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
    const base = settings.get_string('color-scheme') === 'prefer-dark' ? 'snapin-dark' : 'snapin-light';
    try {
        const a11y = new Gio.Settings({schema_id: 'org.gnome.desktop.a11y.interface'});
        if (a11y.get_boolean('high-contrast')) return base + ' snapin-high-contrast';
    } catch {
        // Optional a11y schema may be absent in minimal test environments.
    }
    return base;
}

export function iconButton(name: string, title: string, caption = '') {
    const button = new St.Button({
        name: 'snapin-' + name,
        style_class: 'snapin-tool-btn',
        accessible_name: title,
        reactive: true,
        track_hover: true,
        can_focus: false,
    });
    const box = new St.BoxLayout({style_class: 'snapin-button-content'});
    box.add_child(toolIcon(name));
    if (caption) box.add_child(new St.Label({text: caption, y_align: Clutter.ActorAlign.CENTER}));
    button.set_child(box);
    return button;
}
