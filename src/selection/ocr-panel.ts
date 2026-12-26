import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import {clamp, type Rect} from '../capture/geometry.js';
import Pango from 'gi://Pango';
import type {Translator} from '../i18n/index.js';
import {showCandidates} from '../platform/candidates.js';
import {getScrollVAdjustment, setScrollViewChild} from '../platform/compat.js';
import {hasPreedit} from '../platform/gnome50.js';
import {fallbackLanguage, languageLabel, placeResult, resultMonitor, type OcrLanguage, type OcrResult} from '../ocr/model.js';
import {formatMarkdown, formatParagraphs} from '../ocr/format.js';
import type {AiResult} from '../ocr/ai.js';

interface Actions {
    language: OcrLanguage;
    read: (language: OcrLanguage, job: Gio.Cancellable) => Promise<OcrResult>;
    ai?: (mode: 'tidy' | 'markdown', text: string, job: Gio.Cancellable) => Promise<AiResult>;
    copy: (text: string) => void;
    close: () => void;
    pin: () => void;
}

export function openOcrPanel(root: St.Widget, r: Rect, monitors: Rect[], tr: Translator, actions: Actions) {
    const monitor = resultMonitor(r, monitors);
    const width = Math.min(510, monitor.width - 20);
    const panel = new St.BoxLayout({
        name: 'snapin-ocr',
        vertical: true,
        reactive: true,
        style_class: 'snapin-ocr',
        width,
    });
    const row = () => new St.BoxLayout({style_class: 'snapin-ocr-row'});
    const header = row(),
        footer = row();
    const title = new St.Label({
        text: tr('Extract Text'),
        style_class: 'snapin-ocr-title',
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });
    const info = new St.Label({style_class: 'snapin-ocr-info'});
    info.clutter_text.set_line_wrap(true);
    info.clutter_text.set_ellipsize(0);
    const entry = new St.Entry({
        style_class: 'snapin-ocr-text',
        accessible_name: tr('Review text'),
        reactive: true,
        can_focus: true,
    });
    const input = entry.clutter_text;
    input.set_single_line_mode(false);
    input.set_activatable(false);
    input.set_line_wrap(true);
    input.set_line_wrap_mode(Pango.WrapMode.WORD_CHAR);
    input.set_ellipsize(0);
    const scroll = new St.ScrollView({
        style_class: 'snapin-ocr-scroll',
        height: Math.min(158, monitor.height / 3),
        hscrollbar_policy: St.PolicyType.NEVER,
        vscrollbar_policy: St.PolicyType.AUTOMATIC,
    });
    const box = new St.BoxLayout({vertical: true});
    box.add_child(entry);
    setScrollViewChild(scroll, box);

    let job: Gio.Cancellable | undefined;
    let aiJob: Gio.Cancellable | undefined;
    let language = actions.language;
    let alternative: OcrLanguage | undefined;
    let original = '';
    let undoStack: string[] = [];
    let pending: (() => void) | undefined;
    let disposed = false;
    const button = (label: string, action: () => void) => {
        const b = new St.Button({
            label,
            reactive: true,
            accessible_name: label,
            style_class: 'snapin-ocr-button',
        });
        b.connect('clicked', () => {
            if (!hasPreedit(input)) action();
        });
        return b;
    };
    const tools = new St.BoxLayout({
        name: 'snapin-ocr-tools',
        vertical: true,
        style_class: 'snapin-ocr-tools-wrap',
    });
    const localRow = row();
    localRow.add_style_class_name('snapin-ocr-tools');
    const aiRow = row();
    aiRow.add_style_class_name('snapin-ocr-tools');
    const applyFormat = (transform: (text: string) => string) => {
        if (job || aiJob || pending || hasPreedit(input)) return;
        const current = entry.get_text();
        if (!current.trim()) return;
        const next = transform(current);
        if (next === current) return;
        undoStack.push(current);
        entry.set_text(next);
        input.set_cursor_position(0);
        input.set_selection_bound(0);
        updateTools();
        updateCopy();
        layout();
        input.grab_key_focus();
    };
    const undoFormat = () => {
        if (job || aiJob || pending || hasPreedit(input) || !undoStack.length) return;
        const prev = undoStack.pop()!;
        entry.set_text(prev);
        input.set_cursor_position(0);
        input.set_selection_bound(0);
        updateTools();
        updateCopy();
        layout();
        input.grab_key_focus();
    };
    const aiMessages = (result: Exclude<AiResult, {status: 'ok'}>): string => {
        switch (result.status) {
            case 'unconfigured':
                return tr('Enable and configure AI in Preferences → Capture → AI Text Cleanup.');
            case 'invalid_url':
                return tr('Invalid AI API URL. Check Preferences → Capture.');
            case 'too_large':
                return tr('Text is too long for AI cleanup.');
            case 'auth':
                return tr('AI authentication failed. Check your API key.');
            case 'timeout':
                return tr('AI request timed out. Try again.');
            case 'http_error':
                return tr('AI request failed (HTTP %1).').replace('%1', String(result.code ?? ''));
            case 'empty':
                return tr('AI returned empty output.');
            default:
                return tr('AI request failed. Check the endpoint and model.');
        }
    };
    const cancelAi = () => {
        if (!aiJob) return;
        aiJob.cancel();
        aiJob = undefined;
        entry.reactive = input.reactive = true;
        info.text = languageLabel(language, tr);
        updateTools();
        updateCopy();
        layout();
        input.grab_key_focus();
    };
    const runAi = (mode: 'tidy' | 'markdown') => {
        if (!actions.ai || job || aiJob || pending || hasPreedit(input)) return;
        const current = entry.get_text();
        if (!current.trim()) return;
        const currentJob = (aiJob = new Gio.Cancellable());
        entry.reactive = input.reactive = false;
        root.grab_key_focus();
        info.text = tr('Organizing with AI…');
        updateTools();
        updateCopy();
        layout();
        void actions
            .ai(mode, current, currentJob)
            .catch((): AiResult => ({status: 'failed'}))
            .then(result => {
                if (disposed || aiJob !== currentJob) return;
                aiJob = undefined;
                entry.reactive = input.reactive = true;
                if (result.status === 'ok') {
                    if (result.text !== current) {
                        undoStack.push(current);
                        entry.set_text(result.text);
                        input.set_cursor_position(0);
                        input.set_selection_bound(0);
                    }
                    info.text = mode === 'markdown' ? tr('AI Markdown') : tr('AI Tidy');
                } else {
                    info.text = aiMessages(result);
                }
                updateTools();
                updateCopy();
                layout();
                input.grab_key_focus();
            });
    };
    const cleanBtn = button(tr('Clean Paragraphs'), () => applyFormat(formatParagraphs));
    const mdBtn = button(tr('Markdown'), () => applyFormat(formatMarkdown));
    const undoBtn = button(tr('Undo Format'), undoFormat);
    const aiTidyBtn = button(tr('AI Tidy'), () => runAi('tidy'));
    const aiMdBtn = button(tr('AI Markdown'), () => runAi('markdown'));
    for (const b of [cleanBtn, mdBtn, undoBtn]) {
        b.add_style_class_name('snapin-ocr-tool');
        localRow.add_child(b);
    }
    for (const b of [aiTidyBtn, aiMdBtn]) {
        b.add_style_class_name('snapin-ocr-tool');
        aiRow.add_child(b);
    }
    tools.add_child(localRow);
    if (actions.ai) tools.add_child(aiRow);
    const updateTools = () => {
        const busy = Boolean(job || aiJob);
        for (const b of [cleanBtn, mdBtn, aiTidyBtn, aiMdBtn]) {
            b.reactive = !busy;
            b.opacity = b.reactive ? 255 : 110;
        }
        undoBtn.reactive = !busy && undoStack.length > 0;
        undoBtn.opacity = undoBtn.reactive ? 255 : 110;
    };
    const back = button(tr('Back'), () => request(actions.close));
    const retry = button(tr('Retry'), () => request(run));
    const fallback = button('', () => request(() => {
        if (alternative) {
            language = alternative;
            run();
        }
    }));
    const copy = button(tr('Copy Text'), commit);
    copy.add_style_class_name('snapin-ocr-primary');
    const hint = new St.Label({
        text: 'Ctrl+Enter',
        style_class: 'snapin-ocr-hint',
        x_expand: true,
        y_align: Clutter.ActorAlign.CENTER,
    });
    const discard = button(tr('Discard changes'), () => pending?.());
    const keep = button(tr('Keep editing'), keepEditing);
    function keepEditing() {
        entry.reactive = input.reactive = true;
        pending = undefined;
        discard.hide();
        keep.hide();
        tools.visible = !!entry.get_text();
        retry.visible = !alternative;
        fallback.visible = !!alternative;
        copy.show();
        hint.show();
        updateTools();
        input.grab_key_focus();
        layout();
    }
    header.add_child(title);
    header.add_child(back);
    for (const b of [hint, fallback, retry, copy, keep, discard]) footer.add_child(b);
    for (const child of [header, info, tools, scroll, footer]) panel.add_child(child);
    root.add_child(panel);
    const hasCandidates = showCandidates(root, entry, monitors);
    panel.connect('destroy', () => {
        disposed = true;
        job?.cancel();
        job = undefined;
        aiJob?.cancel();
        aiJob = undefined;
    });

    function layout() {
        if (scroll.visible) {
            const [, natural] = entry.get_preferred_height(width - 50);
            scroll.height = clamp(Math.ceil(natural), 60, Math.min(224, Math.floor(monitor.height / 3)));
        }
        const [, height] = panel.get_preferred_height(width);
        const p = placeResult(r, monitor, width, Math.ceil(height));
        panel.set_position(p.x, p.y);
    }
    function updateCopy() {
        copy.reactive = !job && !aiJob && !!entry.get_text().trim();
        copy.opacity = copy.reactive ? 255 : 110;
    }
    function commit() {
        if (!job && !aiJob && !pending && !hasPreedit(input) && entry.get_text().trim()) actions.copy(entry.get_text());
    }
    function request(action: () => void) {
        if (hasPreedit(input)) return;
        if (aiJob) {
            cancelAi();
            return;
        }
        if (entry.get_text() !== original) {
            pending = action;
            tools.hide();
            fallback.hide();
            retry.hide();
            copy.hide();
            hint.hide();
            keep.show();
            discard.show();
            entry.reactive = input.reactive = false;
            root.grab_key_focus();
            layout();
        } else action();
    }
    const messages = {
        missing: tr('Install Tesseract OCR and the Chinese and English language packs to extract text.'),
        languages: tr('Missing language data. Install tesseract-ocr-chi-sim and tesseract-ocr-eng.'),
        empty: tr('No text found. Try selecting a smaller area around the text.'),
        timeout: tr('Recognition timed out. Try a smaller selection.'),
        large: tr('Selection or result too large. Try a smaller area.'),
        failed: tr('Could not read this image. Retry or change the selection.'),
    };
    function run() {
        if (job || disposed) return;
        pending = undefined;
        entry.reactive = input.reactive = true;
        alternative = undefined;
        const current = (job = new Gio.Cancellable());
        root.grab_key_focus();
        info.text = tr('Recognizing locally…');
        tools.hide();
        scroll.hide();
        footer.hide();
        fallback.hide();
        discard.hide();
        keep.hide();
        layout();
        void actions
            .read(language, current)
            .catch((): OcrResult => ({status: 'failed'}))
            .then((result) => {
                if (disposed || job !== current) return;
                job = undefined;
                if (result.status === 'ok') {
                    undoStack = [];
                    original = result.text;
                    entry.set_text(original);
                    input.set_cursor_position(0);
                    input.set_selection_bound(0);
                    info.text = languageLabel(language, tr);
                } else {
                    info.text = messages[result.status];
                    if (result.status === 'languages') {
                        alternative = fallbackLanguage(language, result.packs);
                        if (alternative) {
                            fallback.label = tr('Use %1').replace('%1', languageLabel(alternative, tr));
                            fallback.accessible_name = fallback.label;
                            fallback.show();
                        }
                    }
                }
                const hasText = !!entry.get_text();
                tools.visible = scroll.visible = copy.visible = hint.visible = hasText;
                retry.visible = !fallback.visible;
                footer.show();
                updateTools();
                updateCopy();
                layout();
                if (hasText) input.grab_key_focus();
            });
    }
    input.connect('text-changed', () => {
        updateCopy();
        if (scroll.visible) layout();
    });
    input.connect('cursor-changed', () => {
        if (!scroll.visible) return;
        const cursor = input.get_cursor_rect();
        const adj = getScrollVAdjustment(scroll);
        if (!adj) return;
        const top = cursor.get_y(),
            end = top + cursor.get_height() + 22;
        if (top < adj.value) adj.value = top;
        else if (end > adj.value + adj.page_size) adj.value = end - adj.page_size;
    });

    function key(e: Clutter.Event) {
        const k = e.get_key_symbol();
        const enter = k === Clutter.KEY_Return || k === Clutter.KEY_KP_Enter;
        if (hasPreedit(input)) {
            if (k === Clutter.KEY_F3 || (enter && !hasCandidates())) return Clutter.EVENT_STOP;
            return Clutter.EVENT_PROPAGATE;
        }
        if (k === Clutter.KEY_Escape) {
            if (aiJob) cancelAi();
            else if (pending) keepEditing();
            else request(actions.close);
        } else if (
            k === Clutter.KEY_F3 &&
            !(
                e.get_state() &
                (Clutter.ModifierType.CONTROL_MASK |
                    Clutter.ModifierType.SHIFT_MASK |
                    Clutter.ModifierType.MOD1_MASK |
                    Clutter.ModifierType.SUPER_MASK)
            )
        ) {
            request(actions.pin);
        } else if (enter && e.get_state() & Clutter.ModifierType.CONTROL_MASK) commit();
        else if (
            (k === Clutter.KEY_z || k === Clutter.KEY_Z) &&
            (e.get_state() & Clutter.ModifierType.CONTROL_MASK) &&
            !(e.get_state() & Clutter.ModifierType.SHIFT_MASK) &&
            undoStack.length > 0
        ) {
            undoFormat();
        } else return Clutter.EVENT_PROPAGATE;
        return Clutter.EVENT_STOP;
    }
    input.connect('key-press-event', (_, e) => key(e));
    run();
    return {panel, key};
}
