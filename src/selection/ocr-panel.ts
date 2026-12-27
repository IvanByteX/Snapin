import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import St from 'gi://St';
import {clamp, type Rect} from '../capture/geometry.js';
import Pango from 'gi://Pango';
import type {Translator} from '../i18n/index.js';
import {showCandidates} from '../platform/candidates.js';
import {getScrollVAdjustment, setScrollViewChild} from '../platform/compat.js';
import {hasPreedit} from '../platform/gnome50.js';
import {
    fallbackLanguage,
    languageLabel,
    ocrQuickSwitchOptions,
    placeResult,
    resultMonitor,
    type OcrLanguage,
    type OcrResult,
} from '../ocr/model.js';
import {countOcrTextStats, formatMarkdown, formatParagraphs, formatSingleLine} from '../ocr/format.js';
import {parseAlignedTextTable} from '../ocr/table.js';
import type {AiBuiltinMode, AiCustomPreset, AiMode, AiResult} from '../ocr/ai.js';

export interface OcrAiTargetSnapshot {
    profileIndex: number;
    baseUrl: string;
    model: string;
    enabled: boolean;
    visionEnabled: boolean;
    visionAuthorized: boolean;
    isLocal: boolean;
    host: string;
    badge: string;
}

export interface OcrAiContext {
    run: (
        mode: AiMode,
        text: string,
        job: Gio.Cancellable,
        options?: {
            customPrompt?: string;
            imageBase64?: string;
            profileIndex?: number;
            expectedTarget?: OcrAiTargetSnapshot;
            onProgress?: (preview: string, totalChars: number, thinking: boolean) => void;
        },
    ) => Promise<AiResult>;
    visionEnabled?: boolean;
    visionHostBadge?: string;
    describeTarget?: (profileIndex: number) => OcrAiTargetSnapshot;
    captureVisionBase64?: (job: Gio.Cancellable) => Promise<string | null>;
    profiles?: Array<{index: number; label: string}>;
    activeProfileIndex?: number;
    onSelectProfile?: (index: number) => void;
    customPresets?: readonly AiCustomPreset[];
}

interface Actions {
    language: OcrLanguage;
    read: (language: OcrLanguage, job: Gio.Cancellable) => Promise<OcrResult>;
    ai?: OcrAiContext;
    saveText?: (text: string) => Promise<boolean>;
    copy: (text: string) => void;
    close: () => void;
    pin: () => void;
}

export function openOcrPanel(root: St.Widget, r: Rect, monitors: Rect[], tr: Translator, actions: Actions) {
    const monitor = resultMonitor(r, monitors);
    const width = Math.min(540, monitor.width - 20);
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
    const langBar = new St.BoxLayout({
        name: 'snapin-ocr-langs',
        vertical: true,
        style_class: 'snapin-ocr-chips-wrap',
        visible: false,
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
    let preAiText: string | undefined;
    let language = actions.language;
    let installedPacks: OcrLanguage[] = [];
    let alternative: OcrLanguage | undefined;
    let original = '';
    let undoStack: string[] = [];
    let pending: (() => void) | undefined;
    let disposed = false;
    let activeProfileIndex = actions.ai?.activeProfileIndex ?? 0;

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

    const langButtons = new Map<OcrLanguage, St.Button>();
    function renderLangChips(packs: readonly OcrLanguage[]) {
        langBar.destroy_all_children();
        langButtons.clear();
        const options = ocrQuickSwitchOptions(packs, language, 5);
        if (options.length <= 1) {
            langBar.hide();
            return;
        }
        let currentRow = row();
        currentRow.add_style_class_name('snapin-ocr-chips');
        langBar.add_child(currentRow);
        let rowChars = 0;
        for (const opt of options) {
            const text = languageLabel(opt, tr);
            if (rowChars > 0 && rowChars + text.length > 42) {
                currentRow = row();
                currentRow.add_style_class_name('snapin-ocr-chips');
                langBar.add_child(currentRow);
                rowChars = 0;
            }
            const chip = button(text, () => {
                if (opt === language || job || aiJob) return;
                request(() => {
                    language = opt;
                    run();
                });
            });
            chip.name = 'snapin-ocr-lang-' + opt;
            chip.add_style_class_name('snapin-ocr-chip');
            if (opt === language) chip.add_style_class_name('snapin-ocr-chip-active');
            currentRow.add_child(chip);
            langButtons.set(opt, chip);
            rowChars += text.length + 3;
        }
        langBar.show();
    }

    const tools = new St.BoxLayout({
        name: 'snapin-ocr-tools',
        vertical: true,
        style_class: 'snapin-ocr-tools-wrap',
    });
    const localRow = row();
    localRow.add_style_class_name('snapin-ocr-tools');
    const aiRow = row();
    aiRow.add_style_class_name('snapin-ocr-tools');
    const customAiRow = row();
    customAiRow.add_style_class_name('snapin-ocr-tools');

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
        if (preAiText !== undefined) {
            entry.set_text(preAiText);
            preAiText = undefined;
        }
        entry.reactive = input.reactive = true;
        info.text = languageLabel(language, tr);
        updateTools();
        updateCopy();
        layout();
        input.grab_key_focus();
    };
    const runAi = (mode: AiBuiltinMode | 'custom', label: string, customPrompt?: string) => {
        if (!actions.ai || job || aiJob || pending || hasPreedit(input)) return;
        const current = entry.get_text();
        const isVision = mode === 'vision_latex' || mode === 'vision_table';
        if (!isVision && !current.trim()) return;
        const clickedProfileIndex = activeProfileIndex;
        const clickedTarget = actions.ai.describeTarget?.(clickedProfileIndex);
        const currentJob = (aiJob = new Gio.Cancellable());
        preAiText = current;
        entry.reactive = input.reactive = false;
        root.grab_key_focus();
        info.text = tr('Organizing with AI…');
        updateTools();
        updateCopy();
        layout();
        void (async () => {
            let imageBase64: string | undefined;
            if (isVision) {
                if (clickedTarget && (!clickedTarget.enabled || !clickedTarget.visionEnabled || !clickedTarget.visionAuthorized)) {
                    return {status: 'unconfigured'} satisfies AiResult;
                }
                const encoded = await actions.ai?.captureVisionBase64?.(currentJob);
                if (!encoded) return {status: 'failed'} satisfies AiResult;
                imageBase64 = encoded;
            }
            // Vision modes send only the minimal mode prompt + sanitized PNG (never silent editor text).
            return await actions.ai!.run(mode, isVision ? '' : current, currentJob, {
                customPrompt,
                imageBase64,
                profileIndex: clickedProfileIndex,
                expectedTarget: clickedTarget,
                onProgress: (preview, totalChars, thinking) => {
                    if (disposed || aiJob !== currentJob) return;
                    if (preview) {
                        entry.set_text(preview);
                        layout();
                    }
                    info.text = thinking
                        ? tr('AI thinking… (%1 chars)').replace('%1', String(totalChars))
                        : tr('Organizing with AI… (%1 chars)').replace('%1', String(totalChars));
                },
            });
        })()
            .catch((): AiResult => ({status: 'failed'}))
            .then(result => {
                if (disposed || aiJob !== currentJob) return;
                aiJob = undefined;
                const baseline = preAiText ?? current;
                preAiText = undefined;
                entry.reactive = input.reactive = true;
                if (result.status === 'ok') {
                    if (result.text !== baseline) {
                        undoStack.push(baseline);
                        entry.set_text(result.text);
                        input.set_cursor_position(0);
                        input.set_selection_bound(0);
                    } else {
                        entry.set_text(baseline);
                    }
                    info.text = label;
                } else {
                    entry.set_text(baseline);
                    info.text = aiMessages(result);
                }
                updateTools();
                updateCopy();
                layout();
                input.grab_key_focus();
            });
    };

    const cleanBtn = button(tr('Clean Paragraphs'), () => applyFormat(formatParagraphs));
    const singleLineBtn = button(tr('Single Line'), () => applyFormat(formatSingleLine));
    const mdBtn = button(tr('Markdown'), () => applyFormat(formatMarkdown));
    const tableTsvBtn = button(tr('Table TSV'), () => {
        if (job || aiJob || pending || hasPreedit(input)) return;
        const parsed = parseAlignedTextTable(entry.get_text());
        if (parsed.isTable) {
            actions.copy(parsed.tsv);
            if (disposed) return;
            info.text = tr('Copied table TSV');
            layout();
        }
    });
    const undoBtn = button(tr('Undo Format'), undoFormat);
    const aiTidyBtn = button(tr('AI Tidy'), () => runAi('tidy', tr('AI Tidy')));
    const aiMdBtn = button(tr('AI Markdown'), () => runAi('markdown', tr('AI Markdown')));
    const aiTranslateBtn = button(tr('AI Translate'), () => runAi('translate', tr('AI Translate')));
    const aiExtractBtn = button(tr('AI Code / Table'), () => runAi('extract', tr('AI Code / Table')));
    const aiButtons: St.Button[] = [aiTidyBtn, aiMdBtn, aiTranslateBtn, aiExtractBtn];

    for (const b of [cleanBtn, singleLineBtn, mdBtn, tableTsvBtn, undoBtn]) {
        b.add_style_class_name('snapin-ocr-tool');
        localRow.add_child(b);
    }
    let aiLatexBtn: St.Button | undefined;
    const visionLabelFor = (profileIdx: number): string => {
        const snap = actions.ai?.describeTarget?.(profileIdx);
        const badge = snap ? snap.badge : (actions.ai?.visionHostBadge ?? '');
        return tr('AI LaTeX') + (badge ? ` [${badge}]` : '');
    };
    if (actions.ai?.visionEnabled && actions.ai.captureVisionBase64) {
        const lbl = visionLabelFor(activeProfileIndex);
        aiLatexBtn = button(lbl, () => runAi('vision_latex', tr('AI LaTeX')));
        aiLatexBtn.name = 'snapin-ocr-ai-vision-latex';
        aiButtons.push(aiLatexBtn);
    }
    for (const b of aiButtons) {
        b.add_style_class_name('snapin-ocr-tool');
        aiRow.add_child(b);
    }

    let profileSwitchBtn: St.Button | undefined;
    const profiles = actions.ai?.profiles ?? [];
    if (actions.ai && profiles.length > 1) {
        const currentProfileLabel = () =>
            profiles.find(p => p.index === activeProfileIndex)?.label ?? profiles[0].label;
        profileSwitchBtn = button(tr('Profile · %1').replace('%1', currentProfileLabel()), () => {
            if (job || aiJob) return;
            const pos = profiles.findIndex(p => p.index === activeProfileIndex);
            const next = profiles[(pos + 1) % profiles.length];
            activeProfileIndex = next.index;
            actions.ai?.onSelectProfile?.(activeProfileIndex);
            profileSwitchBtn!.label = tr('Profile · %1').replace('%1', next.label);
            profileSwitchBtn!.accessible_name = profileSwitchBtn!.label;
            if (aiLatexBtn) {
                const nextVisionLbl = visionLabelFor(activeProfileIndex);
                aiLatexBtn.label = nextVisionLbl;
                aiLatexBtn.accessible_name = nextVisionLbl;
            }
            layout();
        });
        profileSwitchBtn.name = 'snapin-ocr-ai-profile';
        profileSwitchBtn.add_style_class_name('snapin-ocr-tool');
        profileSwitchBtn.add_style_class_name('snapin-ocr-chip');
        customAiRow.add_child(profileSwitchBtn);
    }

    for (const preset of actions.ai?.customPresets ?? []) {
        const b = button(preset.label, () => runAi('custom', preset.label, preset.prompt));
        b.name = 'snapin-ocr-ai-custom-' + preset.id;
        b.add_style_class_name('snapin-ocr-tool');
        customAiRow.add_child(b);
        aiButtons.push(b);
    }

    tools.add_child(localRow);
    if (actions.ai) {
        tools.add_child(aiRow);
        if (customAiRow.get_n_children() > 0) tools.add_child(customAiRow);
    }

    const updateTools = () => {
        const busy = Boolean(job || aiJob);
        for (const b of [cleanBtn, singleLineBtn, mdBtn, tableTsvBtn, ...aiButtons]) {
            b.reactive = !busy;
            b.opacity = b.reactive ? 255 : 110;
        }
        if (profileSwitchBtn) {
            profileSwitchBtn.reactive = !busy;
            profileSwitchBtn.opacity = profileSwitchBtn.reactive ? 255 : 110;
        }
        for (const chip of langButtons.values()) {
            chip.reactive = !busy;
            chip.opacity = chip.reactive ? 255 : 110;
        }
        undoBtn.reactive = !busy && undoStack.length > 0;
        undoBtn.opacity = undoBtn.reactive ? 255 : 110;
    };
    const back = button(tr('Back'), () => request(actions.close));
    const retry = button(tr('Retry'), () => request(run));
    const fallback = button('', () =>
        request(() => {
            if (alternative) {
                language = alternative;
                run();
            }
        }),
    );
    const saveTxt = button(tr('Save TXT'), () => {
        if (!actions.saveText || job || aiJob || pending || hasPreedit(input)) return;
        const txt = entry.get_text();
        if (!txt.trim()) return;
        void actions.saveText(txt);
    });
    saveTxt.name = 'snapin-ocr-save-txt';
    saveTxt.visible = Boolean(actions.saveText);
    const copy = button(tr('Copy Text'), commit);
    copy.add_style_class_name('snapin-ocr-primary');
    const hint = new St.Label({
        name: 'snapin-ocr-stats',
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
        saveTxt.visible = Boolean(actions.saveText && entry.get_text().trim());
        copy.show();
        hint.show();
        updateTools();
        input.grab_key_focus();
        layout();
    }
    header.add_child(title);
    header.add_child(back);
    for (const b of [hint, fallback, retry, saveTxt, copy, keep, discard]) footer.add_child(b);
    for (const child of [header, langBar, info, tools, scroll, footer]) panel.add_child(child);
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
        const raw = entry.get_text();
        copy.reactive = !job && !aiJob && !!raw.trim();
        copy.opacity = copy.reactive ? 255 : 110;
        saveTxt.reactive = copy.reactive;
        saveTxt.opacity = copy.opacity;
        saveTxt.visible = Boolean(actions.saveText && raw.trim() && !pending);
        const stats = countOcrTextStats(raw);
        hint.text =
            stats.chars > 0
                ? tr('%1 chars · %2 lines · Ctrl+Enter')
                      .replace('%1', String(stats.chars))
                      .replace('%2', String(stats.lines))
                : 'Ctrl+Enter';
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
            saveTxt.hide();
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
        if (installedPacks.length > 1) renderLangChips(installedPacks);
        updateTools();
        layout();
        void actions
            .read(language, current)
            .catch((): OcrResult => ({status: 'failed'}))
            .then((result) => {
                if (disposed || job !== current) return;
                job = undefined;
                if (result.packs && result.packs.length > 0) {
                    installedPacks = result.packs;
                    renderLangChips(installedPacks);
                }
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
