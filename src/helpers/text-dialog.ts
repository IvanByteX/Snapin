#!@GJS@ -m
import Gdk from 'gi://Gdk?version=4.0';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import System from 'system';
import {readStdinText, writeStdoutText} from './stdio.js';

interface TextDialogConfig {
    title: string;
    hint: string;
    confirmLabel: string;
    cancelLabel: string;
    initialText: string;
}

async function readConfig(): Promise<TextDialogConfig> {
    const text = (await readStdinText()) || '{}';
    const parsed = JSON.parse(text) as Partial<TextDialogConfig>;
    return {
        title: parsed.title ?? 'Add Text',
        hint: parsed.hint ?? 'Ctrl+Enter to confirm · Enter for new line',
        confirmLabel: parsed.confirmLabel ?? 'Confirm',
        cancelLabel: parsed.cancelLabel ?? 'Cancel',
        initialText: parsed.initialText ?? '',
    };
}

async function main(): Promise<void> {
    const config = await readConfig();
    Gtk.init();

    const loop = new GLib.MainLoop(null, false);
    let exitCode = 10;
    let resultText = '';
    let finished = false;

    const win = new Gtk.Window({
        title: config.title,
        default_width: 440,
        default_height: 220,
        resizable: true,
    });

    const box = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 10,
        margin_top: 12,
        margin_bottom: 12,
        margin_start: 12,
        margin_end: 12,
    });

    const scrolled = new Gtk.ScrolledWindow({
        vexpand: true,
        hexpand: true,
        has_frame: true,
    });

    const textView = new Gtk.TextView({
        wrap_mode: Gtk.WrapMode.WORD_CHAR,
        top_margin: 8,
        bottom_margin: 8,
        left_margin: 8,
        right_margin: 8,
    });
    textView.buffer.text = config.initialText;
    scrolled.set_child(textView);

    const hintLabel = new Gtk.Label({
        label: config.hint,
        halign: Gtk.Align.START,
        css_classes: ['dim-label'],
    });

    const actions = new Gtk.Box({
        orientation: Gtk.Orientation.HORIZONTAL,
        spacing: 8,
        halign: Gtk.Align.END,
    });

    const cancelBtn = new Gtk.Button({label: config.cancelLabel});
    const confirmBtn = new Gtk.Button({label: config.confirmLabel, css_classes: ['suggested-action']});

    function finish(confirmed: boolean): void {
        if (finished) return;
        finished = true;
        if (confirmed) {
            resultText = textView.buffer.text;
            exitCode = 0;
        } else {
            exitCode = 10;
        }
        win.close();
        loop.quit();
    }

    cancelBtn.connect('clicked', () => finish(false));
    confirmBtn.connect('clicked', () => finish(true));

    // Attached in bubble phase so GTK4 / Fcitx 5 IMContext handles preedit Enter & Esc first!
    const keyController = new Gtk.EventControllerKey({
        propagation_phase: Gtk.PropagationPhase.BUBBLE,
    });
    keyController.connect('key-pressed', (_, keyval: number, _keycode: number, state: Gdk.ModifierType) => {
        const ctrl = (state & Gdk.ModifierType.CONTROL_MASK) !== 0;
        if (ctrl && (keyval === Gdk.KEY_Return || keyval === Gdk.KEY_KP_Enter)) {
            finish(true);
            return true;
        }
        if (keyval === Gdk.KEY_Escape) {
            finish(false);
            return true;
        }
        return false;
    });
    textView.add_controller(keyController);

    win.connect('close-request', () => {
        if (!finished) {
            finished = true;
            exitCode = 10;
            loop.quit();
        }
        return false;
    });

    actions.append(cancelBtn);
    actions.append(confirmBtn);
    box.append(scrolled);
    box.append(hintLabel);
    box.append(actions);
    win.set_child(box);
    win.present();
    textView.grab_focus();

    loop.run();
    if (exitCode === 0) await writeStdoutText(resultText);
    System.exit(exitCode);
}

await main();
