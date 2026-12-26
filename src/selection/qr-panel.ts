import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Pango from 'gi://Pango';
import St from 'gi://St';
import {clamp, type Rect} from '../capture/geometry.js';
import type {Translator} from '../i18n/index.js';
import {placeResult, resultMonitor} from '../ocr/model.js';
import type {DecodedCode, QrScanResult} from '../qr/model.js';

interface QrPanelActions {
    scan: (job: Gio.Cancellable) => Promise<QrScanResult>;
    copy: (text: string) => void;
    close: () => void;
}

// Plain-text display only: never opens URLs or executes URIs/commands.
export function openQrPanel(
    root: St.Widget,
    r: Rect,
    monitors: Rect[],
    tr: Translator,
    actions: QrPanelActions,
) {
    const monitor = resultMonitor(r, monitors);
    const width = Math.min(500, monitor.width - 20);
    const panel = new St.BoxLayout({
        name: 'snapin-qr',
        vertical: true,
        reactive: true,
        style_class: 'snapin-ocr snapin-qr',
        width,
    });
    const row = () => new St.BoxLayout({style_class: 'snapin-ocr-row'});
    const header = row();
    const title = new St.Label({
        text: tr('QR / Barcode'),
        style_class: 'snapin-ocr-title',
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });
    const info = new St.Label({style_class: 'snapin-ocr-info'});
    info.clutter_text.set_line_wrap(true);
    info.clutter_text.set_ellipsize(0);
    const listBox = new St.BoxLayout({
        name: 'snapin-qr-list',
        vertical: true,
        style_class: 'snapin-qr-list',
        visible: false,
    });
    const footer = row();
    const safetyHint = new St.Label({
        text: tr('Plain text only — links are never opened automatically.'),
        style_class: 'snapin-ocr-hint',
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });
    safetyHint.clutter_text.set_line_wrap(true);
    safetyHint.clutter_text.set_ellipsize(0);

    const makeBtn = (label: string, fn: () => void, primary = false) => {
        const b = new St.Button({
            label,
            reactive: true,
            accessible_name: label,
            style_class: primary ? 'snapin-ocr-button snapin-ocr-primary' : 'snapin-ocr-button',
        });
        b.connect('clicked', fn);
        return b;
    };

    const back = makeBtn(tr('Back'), () => actions.close());
    const copyPrimary = makeBtn(tr('Copy Text'), () => commitPrimary(), true);
    copyPrimary.hide();

    header.add_child(title);
    header.add_child(back);
    footer.add_child(safetyHint);
    footer.add_child(copyPrimary);
    panel.add_child(header);
    panel.add_child(info);
    panel.add_child(listBox);
    panel.add_child(footer);
    root.add_child(panel);

    let job: Gio.Cancellable | undefined;
    let disposed = false;
    let detected: DecodedCode[] = [];

    panel.connect('destroy', () => {
        disposed = true;
        job?.cancel();
        job = undefined;
    });

    function layout() {
        const [, height] = panel.get_preferred_height(width);
        const p = placeResult(r, monitor, width, clamp(Math.ceil(height), 80, monitor.height - 20));
        panel.set_position(p.x, p.y);
    }

    function commitPrimary() {
        if (!detected.length) return;
        const text = detected.length === 1 ? detected[0].text : detected.map(c => c.text).join('\n');
        actions.copy(text);
    }

    function renderCodes(codes: DecodedCode[]) {
        listBox.destroy_all_children();
        detected = codes;
        if (!codes.length) {
            listBox.hide();
            copyPrimary.hide();
            return;
        }
        for (let i = 0; i < codes.length; i++) {
            const item = codes[i];
            const card = new St.BoxLayout({
                name: `snapin-qr-item-${i + 1}`,
                vertical: true,
                style_class: 'snapin-qr-item',
            });
            const metaRow = row();
            const badge = new St.Label({
                text: item.format,
                style_class: 'snapin-qr-badge',
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            metaRow.add_child(badge);
            if (codes.length > 1) {
                const copyOne = makeBtn(tr('Copy'), () => actions.copy(item.text));
                copyOne.add_style_class_name('snapin-ocr-tool');
                metaRow.add_child(copyOne);
            }
            const textLabel = new St.Label({
                name: `snapin-qr-text-${i + 1}`,
                text: item.text,
                style_class: 'snapin-qr-text',
            });
            textLabel.clutter_text.set_line_wrap(true);
            textLabel.clutter_text.set_line_wrap_mode(Pango.WrapMode.WORD_CHAR);
            textLabel.clutter_text.set_ellipsize(0);
            card.add_child(metaRow);
            card.add_child(textLabel);
            listBox.add_child(card);
        }
        listBox.show();
        copyPrimary.label = codes.length > 1 ? tr('Copy All') : tr('Copy Text');
        copyPrimary.accessible_name = copyPrimary.label;
        copyPrimary.show();
    }

    const run = () => {
        const current = (job = new Gio.Cancellable());
        info.text = tr('Scanning locally…');
        listBox.hide();
        copyPrimary.hide();
        layout();
        void actions
            .scan(current)
            .catch((): QrScanResult => ({status: 'failed'}))
            .then(result => {
                if (disposed || job !== current) return;
                job = undefined;
                if (result.status === 'ok' && result.codes.length > 0) {
                    info.text = tr('Found %1 code(s)').replace('%1', String(result.codes.length));
                    renderCodes(result.codes);
                } else if (result.status === 'empty') {
                    info.text = tr('No QR code or barcode found in this area.');
                } else if (result.status === 'timeout') {
                    info.text = tr('Scan timed out. Try a smaller selection.');
                } else if (result.status === 'large') {
                    info.text = tr('Selection or result too large. Try a smaller area.');
                } else {
                    info.text = tr('Could not scan this image.');
                }
                layout();
            });
    };

    function key(e: Clutter.Event) {
        const k = e.get_key_symbol();
        if (k === Clutter.KEY_Escape) {
            actions.close();
            return Clutter.EVENT_STOP;
        }
        if (
            (k === Clutter.KEY_Return || k === Clutter.KEY_KP_Enter) &&
            detected.length > 0
        ) {
            commitPrimary();
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    run();
    return {panel, key};
}
