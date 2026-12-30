# Changelog

All notable changes to Snapin are documented in this file.

## [2.0.4] - 2026-12-31

- Make all five GJS subprocess entry points visible to Shexli. Keep GTK setup inside each dialog's main function and check cancellation before starting a helper.
- Release overlay input, destroy the actor once and clear references on shutdown, including when a destroy handler requests another close.
- Check the store ZIP with Shexli in CI and report the clipboard review separately.

## [2.0.3] - 2026-12-30

- Leave both desktop clipboard shortcuts unassigned by default in all packages. Existing custom bindings remain available. Reset either shortcut individually in Preferences. F3 still pins a selection directly.
- Declare clipboard access and optional AI data transfers in the extension description.
- Load manual language overrides asynchronously, release overlay handlers on close, and fix the English AI Vision title in Preferences.
- Mark standalone GJS entry points and remove the obsolete screencast worker.

## [2.0.2] - 2026-12-27

### Fixed
- **GNOME Shell 46 X11 Clipboard Read (`SIGBUS` Crash Fix)**: Switch `readClipboardImage()` to stream `SELECTION_CLIPBOARD` image bytes via `Meta.Selection.transfer_async` into `Gio.MemoryOutputStream` (keeping `St.Clipboard.get_content` as a fallback), avoiding a GNOME Shell 46 X11 use-after-free where `St.Clipboard.get_content` hands freed `GBytes*` to GJS callbacks and crashes GNOME Shell on desktop `F3` pin. Verified on both Ubuntu 24.04 GNOME Shell 46.0 X11 (`Xvfb` + `xdotool`, 12/12 checks) and GNOME Shell 50.1 Wayland.
- **Scroll Capture Abort Lifecycle**: Defer HUD widget destruction (`this.dispose(false)`) in `ScrollSession.abort()`, preventing `St-CRITICAL: st_widget_get_theme_node called on snapin-scroll-hud which is not in the stage` on immediate abort.

## [2.0.1] - 2026-12-27

### Fixed
- **Privacy Redaction Pipeline**: Enforce a 3-stage privacy-first rendering order (outward-rounded solid redactions preserving cross-monitor gap transparency → blur/mosaic → vectors and loupe) so magnifier loupes only sample from the already-sanitized surface and never re-expose redacted pixels.
- **Compare-Pin State & Race Safety**: Atomically convert A/B compare pins into normal pins and release source frames on edit apply or transform; serialize rapid wipe/diff updates with latest-wins revision checks and direct RGBA preview upload.
- **AI Vision Authorization & Target Binding**: Enforce dual-toggle opt-in (`ai-enabled && ai-vision-enabled`), update the local/remote host badge dynamically on profile switch, snapshot and re-verify target settings across async capture, exclude review-box text from vision payloads, and enforce the raw 4 MiB limit before Base64 encoding.
- **Async Lifecycle & Screencast State Machine**: Track async tasks per enable epoch so late clipboard stitches, board I/O, and saves cannot write after disable/lock; upgrade `ScreencastSession` to an explicit state machine with paired `StopScreencast` on early abort, monotonic clock timing, GNOME 50 native `.mp4` detection with non-colliding transcode paths, cancellable direct `ffmpeg` teardown, and deferred HUD detach.
- **Memory Budgets & Board Import Integrity**: Pre-check compare-pin output/buffer budgets before RGBA decode; validate board JSON atomically via bounded async reads (32 MiB UTF-8 cap, strict per-type annotation validation rejecting privacy tools in vector layers, base dimension checks, JPEG compatibility normalized to PNG on export); fix padded `rowstride` handling in `pin/diff.ts` and cap scroll undo buffers by unique byte budget.
- **GNOME Shell 46–49 Compatibility**: Re-center the floating toolbar on `notify::width` (eliminates first-click jump on GNOME 46) and dispatch 5-argument `St.ImageContent.set_bytes` directly on GNOME 46–48 (eliminates per-frame GJS arity warnings); verified across containerized GNOME Shell 46.0, 47.10, 48.8, 49.10 and host GNOME Shell 50.1.

### Improved
- **Long-Screenshot Matching & Horizontal Zero-Transpose**: Replace coarse subsampling with exact lower-bound branch-and-bound matching, cross-phase small-shift checks (192/192 known shifts exact, fixing even-offset 100 px false matches), zero-copy unchanged frames, and direct column-axis horizontal stitching (up to 26.5× faster on 1080p/4K vertical, 63.3× faster on 4K horizontal, and >100× faster on unchanged frames).
- **Main-Thread Latency & Streaming Bounds**: Use `GLib.base64_encode` in GJS host paths and `TextDecoder` in portable core, Copy-on-Write `AnnotationHistory` with explicit `isModified`, lazy clipboard thumbnail decoding and deferred closed-menu rebuilds, bounded OCR/QR/AI stream readers, mosaic cache key/concurrency guards, and modular splits for `extension.ts`, `prefs.ts`, and `selection/view.ts`.

## [2.0.0] - 2026-12-27

- Adopted `snapin@ivanbytex.github.io` with the existing settings schema, migration helper, eight compiled translations and separate GitHub and EGO builds.
- Added editable vector layers with baked privacy masks, a loupe, curved and elbow arrows, OKLCH, WCAG contrast, single-key tools and shortcut help.
- Added adjustable click-through dimming, docking, groups, wipe and pixel comparisons, and explicit board import/export. Removed both countdown capture options.
- Added horizontal scrolling, table TSV, opt-in AI LaTeX and optional GNOME region recording with GIF/MP4 conversion.
- Added deterministic fuzzing, isolated Shell 50.1 coverage and the [maintenance guide](docs/MAINTENANCE.md). See [local verification and limits](docs/testing/report.md).

## [1.4.0] - 2026-12-27

### Added
- **Precision Selection & Geometric Constraints**: Lock selection aspect ratios from the toolbar (**Free / `16:9` / `4:3` / `1:1` / `9:16`**), hold `Shift` while dragging/resizing to constrain proportions (square/circle for rectangles/ellipses/spotlights, `15°` angle snapping for arrows and rulers), nudge by `10 px` with `Shift+Arrow`, and adjust selection width/height with `Alt+Arrow` (`1 px`) or `Alt+Shift+Arrow` (`10 px`).
- **Advanced Annotation Toolbox**: Add **Ruler** (`measure`, pixel distance line with end ticks and scaled `L px` / `W×H` readout), **Blur** (`blur`, pure TypeScript separable multi-pass O(N) box blur in `render-worker` with live preview), **Text Background Pill** toggle for high-contrast captions, **`Ctrl+D`** duplicate selected annotation, and **`[` / `]`** z-order reordering.
- **Pin Comparison & Workbench Upgrades**: Press **`T`** on a focused pin to instantaneously toggle `50%` compare opacity and restore, **`L`** to lock/unlock pin position and zoom, **`G`** for non-destructive GPU grayscale preview (`Clutter.DesaturateEffect`), and **`0`** (Fit to Screen), **`1`** (`100%`), **`2`** (`200%`), **`+`/`-`** quick zoom presets.
- **Beautify Backdrop Frame Export (`B`)**: Cycle offline Cairo gradient/card frames (**None / Ocean / Sunset / Graphite / Mint / Paper**) with scaled padding, rounded corners, and multi-pass drop shadow rendered in `render-worker` identically across Copy, Pin, and Save As (PNG/JPEG/WebP).
- **Clipboard Multi-Image Stitching & OCR Enhancements**: Floating Screenshot Clipboard (`Alt+F3`) adds **`Q`** QR/barcode scanning on any card and one-click **Combine ↕** / **Combine ↔** RGBA stitching of the latest two screenshots (`src/clipboard/stitch.ts`); OCR review panel adds live character/line stats, **Single Line** cleanup, and explicit **Save TXT** export via GTK4 Save As dialog.
- **Unified Portable Core (`src/core/index.ts`)**: Consolidate all 17 zero-`gi://` pure algorithm modules behind one barrel entry enforced by `scripts/ego-audit.mjs` for `Snapin-Desktop` reuse.

### Fixed
- **Scroll Capture HUD Teardown Race on GNOME Shell 50**: Hide the scroll HUD and defer stage detachment until idle when immediately transitioning into the follow-up Annotate Image overlay, preventing Mutter 50 `st_widget_get_theme_node` / detached-allocation criticals.
- **Integration Test Robustness**: Update core shortcut lifecycle count check to 5 bindings (reflecting `shortcut-clipboard`), toolbar properties lookup, and OCR info label lookup by CSS class.

## [1.3.0] - 2026-12-27

### Added
- **OCR Panel Language Quick-Switch Chips**: Display clickable installed-language chips at the top of the OCR review panel when multiple packs are available, enabling instant language switching and re-recognition without opening Preferences (with edit-discard protection).
- **AI Multi-Profile Switching, Prompt Presets & Live Streaming**: Support saving up to 3 named AI provider profiles (e.g. local Ollama + cloud DeepSeek/OpenAI) with one-click switching in both Preferences and the OCR review panel; add built-in **AI Translate** (`EN ↔ ZH`) and **AI Code / Table** presets plus up to 4 user-defined custom prompt presets; stream SSE responses live with progress character counters, `<think>` suppression, instant `Esc` cancellation restoring original text, and `Ctrl+Z` undo.
- **Annotation Toolbox Enhancements**: Add **Spotlight** (outside dimming with multi-region `EVEN_ODD` cutouts and 4-corner resize handles), **Arrow Styles** (**Solid**, **Dashed**, **Double-headed**), **Numbered Step Callout Notes** (double-click any step badge to attach or edit a callout note), and **Recent 3 Color + Stroke-Width Presets** persisted across capture and pin-editing sessions.
- **Offline QR Code & Barcode Recognition (`Q`)**: Pure TypeScript, zero-network, zero-external-dependency offline decoder (`src/qr/decoder.ts` + isolated `qr-worker` subprocess) supporting QR Codes (Versions 1–14 with GF(256) Reed-Solomon error correction, UTF-8, rotated, and inverted dark-mode codes) plus Code 128, EAN-13, and Code 39 barcodes from selections and focused pins. Results are strictly displayed as plain text with an explicit **Copy** action—links are never opened automatically.
- **Flexible Export Formats, Filename Templates & Post-Save Actions**: Add selectable **PNG / JPEG / WebP** default export formats, customizable filename templates (`{YYYY}`, `{MM}`, `{DD}`, `{HH}`, `{mm}`, `{ss}`, `{date}`, `{time}`, `{w}`, `{h}`) with path-traversal sanitization and live preview in Preferences, plus opt-in **Copy File Path After Saving** and an explicit **Open Folder** save notification action. Files are still only written after explicit Save As confirmation.
- **EGO Compliance Audit, Portable Core Guard & Multi-Distro CI**: Add `scripts/ego-audit.mjs` (`pnpm run audit:ego`) verifying extensions.gnome.org review rules and zero-GJS isolation of 14 portable core modules for `Snapin-Desktop`; add a Fedora 42 container CI check job alongside Ubuntu 24.04 in `.github/workflows/check.yml`.

### Fixed
- **GTK4 Preferences Lifecycle Hygiene**: Disconnect all `Gio.Settings` signals on Preferences window destroy and avoid re-entrant `Adw.ComboRow` model replacement inside `notify::selected`, eliminating GObject critical warnings when switching profiles or reopening Preferences across locales and 125%–150% text scaling.

## [1.2.1] - 2026-12-27

### Fixed
- **Reasoning/thinking AI models in Test Connection** (e.g. `deepseek-flash`, `deepseek-reasoner`, `qwen3`): Increase test-connection `max_tokens` from 16 to 128, treat valid `reasoning_content` responses during connection tests as connected without leaking reasoning text into OCR output, raise AI cleanup timeout to 45 s, and display the explicit empty-output message in Preferences when applicable.

### Improved
- **Automatic OCR language mode (`Auto`) & concise dropdown**: Default `ocr-language` to `auto`, automatically combining installed Tesseract packs (up to 3 languages, prioritizing system locale + installed languages + English) so bilingual desktops work without manual switching. Filter the **Recognition Language** dropdown in Preferences to show only **Auto** and actually installed language packs.
- **About page author & GitHub links**: Add clickable **Author (`IvanByteX`)** and **GitHub (`github.com/IvanByteX/Snapin`)** rows in **Preferences → About** opening the profile and repository via GTK's `UriLauncher`.
- **Documentation & Roadmap**: Refresh README release badges and direct download links, and publish the [1.3 Roadmap](docs/roadmap/v1.3/README.md).

## [1.2.0] - 2026-12-27

### Added
- **GNOME Shell 46–50 (Ubuntu 24.04–26.04) compatibility**: Expand `shell-version` to `["46", "47", "48", "49", "50"]` with a tested runtime compatibility layer (`src/platform/compat.ts` and `src/helpers/stdio.ts`) covering actor/display cursors, event actors, 5-arg/6-arg `St.ImageContent.set_bytes`, `Clutter.Text` IME preedit detection, `St.ScrollView` child/adjustment APIs and `GioUnix` stdio fallback.
- **Optional AI Text Cleanup** (`AI Tidy` and `AI Markdown`) inside the OCR review panel, powered by an isolated `ai-worker` (`Soup 3.0`) subprocess supporting local Ollama and any OpenAI-compatible `/v1/chat/completions` endpoint; off by default with zero background traffic, `Esc` cancellation, `<think>` stripping, and `Undo Format` (`Ctrl+Z`).
- **Independent Floating Screenshot Clipboard Panel (`Alt+F3`)**: Centered card-grid overlay with large previews, `1–8` instant copy, arrow navigation, `Enter` copy, `F3` pin, `E` annotate image, `O` OCR, `S` save as PNG, `Del` delete and `Clear All`, still strictly in-memory and cleared on lock or disable.
- **Scrolling Long-Screenshot Formalization**: Adaptive sampling cadence (faster while scrolling, slower when idle), manual **Add Frame** (`+`) and **Undo Frame** (`Undo`, up to 8 steps restoring sticky bands), visual warning feedback, and direct **Annotate Image** / **Save As** / **Pin** / **Copy** actions on finish.
- **Pin Workbench Enhancements**: Direct **Save As PNG (`Ctrl+S`)**, **Rotate 90° (`R`)**, **Flip Horizontal (`H`)**, **Flip Vertical (`V`)**, magnetic edge/center snap alignment with live snap guides while dragging multiple pins (hold `Alt` to bypass), **Arrange Side-by-Side**, and **Hide This Pin**.
- **Annotation & Color Picker Refinements**: Live pixelated mosaic preview inside the capture and pin editors, corner/endpoint control handles on selected rectangles/ellipses/mosaics/redactions/arrows for live resizing and reshaping, and `Tab` cycling between **`HEX`**, **`RGB`**, and **`HSL`** in Color Picker mode.
- **Delayed Capture (3 s / 5 s)**: Top-bar menu actions with a non-blocking floating countdown pill so right-click menus and hover tooltips can be opened and captured cleanly, with one-click cancel.
- **OCR Benchmark & Fault-Injection Suite**: Added `scripts/ocr-benchmark.mjs` (60 deterministic synthetic samples across 6 categories + 30-run P95 timing) and `tests/ocr-faults.test.mjs` (missing binary, single pack, crash, empty, oversized, and 20 rapid cancellations with zero leaked processes).

## [1.2.0-alpha.1] - Development branch

- Add optional **AI Text Cleanup** (`AI Tidy` and `AI Markdown`) inside the OCR review panel for both selections and pins, powered by an isolated `ai-worker` (`Soup 3.0`) subprocess outside GNOME Shell.
- Support local Ollama and any OpenAI-compatible `/v1/chat/completions` endpoint with configurable Base URL, model, masked optional API Key and **Test Connection** in **Preferences → Capture**.
- Keep AI disabled by default with zero background network traffic; send only the reviewed text when clicked, allow `Esc` cancellation without closing the review panel, strip `<think>` blocks, and support `Undo Format` (`Ctrl+Z`).

## [1.1.0] - 2026-12-27

### Added
- Offline OCR for selections and existing pins (`O` key, hover button, or context menu) with inline review, Fcitx 5 candidate support, explicit copy (`Ctrl+Enter`), and Preferences pack detection / refresh.
- Expanded language support: 9 interface locales (`en`, `zh_CN`, `zh_TW`, `ja`, `ko`, `de`, `fr`, `es`, `ru` plus Follow System) and 21 offline Tesseract OCR language options with automatic installed-pack fallback.
- Explicit OCR **Clean Paragraphs**, **Markdown** (code fences + GFM tables) and **Undo Format** (`Ctrl+Z`) actions preserving code indentation, numbers and plain-text URLs.
- Original-resolution in-place pin annotation (`E` key, hover button, or context menu) preserving pin position, zoom, opacity, prior redactions and clipboard state.
- Repeat last exported selection (`R` key or top floating button after `F1`), kept in memory only and cleared on lock, disable or monitor layout changes.
- Hover preview and single-click selection for windows or empty full screens after `F1` with a 4 px click-jitter debounce (dragging still selects a custom area).
- In-memory **Screenshot Clipboard** (up to 8 items / 24 MiB) opened via configurable **`Alt+F3`** shortcut or top-bar menu, supporting thumbnails, one-click copy, direct pin, delete and clear without background clipboard monitoring.
- Wayland manual scrolling long-screenshot prototype (**More → Scroll Capture**) with exterior click-through frame, sticky header/footer detection, scrollbar edge exclusion, ambiguity/limit guards and evaluation notes.
- Compact light/dark/high-contrast toolbar with inline stroke/font/color editing, undoable style changes and pin hover controls.

### Fixed
- Refresh restored pin layout (`queue_relayout()`) after capture or edit modals close so pointer hover and right-click immediately target pins again on GNOME Shell 50.
- Keep capture captions clear of tiny corner selections and flipped toolbars, and preserve OCR formatting undo history if a retry fails.

## [1.1.0-rc.1] - Release candidate (feature-complete)

- Add a 4 px click-jitter debounce when single-clicking a window or empty screen after F1 so micro hand movement no longer aborts the click selection.
- Support GNOME High Contrast accessibility mode (`org.gnome.desktop.a11y.interface` `high-contrast`) with solid high-contrast surfaces, borders and focus outlines.
- Avoid overlapping tiny corner selections with the capture caption when the toolbar flips above or sits below.
- Preserve OCR formatting undo history if a retry fails before new text arrives.

## [1.1.0-alpha.8] - Development branch

- Add manual scrolling long-screenshot prototype (**More → Scroll Capture**) using an exterior click-through frame and floating HUD on Wayland so real applications scroll natively underneath.
- Detect sticky headers/footers, ignore moving edge scrollbars during overlap matching, flag repeated-row ambiguity or skipped frames without losing prior frames, enforce 40-frame / 16,384 px / 24 MP limits, and clean up immediately on cancel, overview, lock or monitor changes.
- Document Wayland interaction trade-offs in `docs/roadmap/v1.1/scrolling-prototype.md`.

## [1.1.0-alpha.7] - Development branch

- Add explicit **Clean Paragraphs**, **Markdown** and **Undo Format** (`Ctrl+Z`) actions to the offline OCR review panel, fixing Chinese/English line wraps while preserving code indentation, Markdown tables, numbers and plain-text URLs without auto-execution or link opening.
- Add an in-memory **Screenshot Clipboard** (capped at 8 items / 24 MiB) recording Snapin's own exports with thumbnails, one-click copy, direct pin, single-item delete and clear, cleared automatically on lock screen or extension disable without background clipboard monitoring.
- Add configurable `Alt+F3` shortcut (`shortcut-clipboard`) to open the top-bar Screenshot Clipboard directly.

## [1.1.0-alpha.6] - Development branch

- Preview and single-click the full hovered display when the pointer is over empty desktop after F1 (dragging still selects a custom area).
- Repeat the last successfully exported logical selection explicitly after starting a new capture (`R` key or floating button), kept in memory only and cleared on lock, disable or monitor layout changes.
- Add 7 interface locales (`zh_TW`, `ja`, `ko`, `de`, `fr`, `es`, `ru`) alongside English, Simplified Chinese and Follow System, compiled into `.mo` catalogs with automated placeholder checks.
- Expand offline Tesseract OCR language options to 21 common languages and `+eng` combinations (Traditional Chinese, Japanese, Korean, German, French, Spanish, Russian, Italian, Portuguese) with automatic installed-pack fallback in the review panel.

## [1.1.0-alpha.5] - Development branch

- Annotate existing floating pins at original resolution via the hover strip, context menu or E key.
- Lock image bounds during pin editing, skip desktop capture, apply flattened PNG in place preserving position, zoom and opacity, and keep cancel/no-op edits lossless.
- Support JPEG pins in the render worker with EXIF orientation and retain prior redactions on subsequent edits.
- Refresh restored pin layout after capture or edit modals close so pointer hover and right-click immediately target the pin again.

## [1.1.0-alpha.4] - Development branch

- Check local Tesseract language packs and refresh their status in Capture preferences.
- Choose a recognition language for selections and pins separately from the interface language.
- Keep the saved preference when using a single available pack for one review.

## [1.1.0-alpha.3] - Development branch

- Preview window bounds on hover after F1, click to select or drag for a custom area.
- Extract text from an existing pin at original resolution via its hover strip, context menu or O key.
- Keep the hidden pin toolbar container on stage to avoid a layout race during rapid capture.
- Add isolated GTK window and pin OCR tests, plus shared handoff notes and a development plan.

## [1.1.0-alpha.2] - Development branch

- Use compact vector buttons, keyboard hints and a separate menu for less common tools.
- Adjust stroke width, font size and color inside a selection. Undo changes to an existing annotation.
- Match GNOME's light or dark preference and show zoom, copy and close controls when hovering over a pin.
- If Tesseract is absent from PATH, look for an executable in the user data directory at `snapin/ocr/tesseract`.

## [1.1.0-alpha.1] - Development branch

- Extract text from the flattened selection with local Tesseract 5 and review it on the frozen screen.
- Press O to recognize, Ctrl+Enter to copy reviewed text or F3 to pin the selection.
- Add isolated GNOME tests for OCR, Fcitx preedit, cancellation, no-engine fallback and opaque redaction.

## [1.0.4] - 2026-12-26

- Show Fcitx 5 Classic UI XWayland candidates beside the inline caret. Preserve keyboard selection and cancellation while composing.
- Use a new blue and violet folded-paper icon in the top bar and About page.
- Added a real Fcitx Pinyin integration test in a private Wayland session.

## [1.0.3] - 2026-12-26

- Collapse secondary annotation tools and colors behind More.
- Edit multiline text directly on the frozen selection and pin with F3. Keep the external GTK4 editor available through Ctrl+E.

## [1.0.2] - 2026-12-26

- Press F3 after selecting a region to pin it with its annotations and keep the clipboard unchanged. Ctrl+T still works. Outside capture, F3 continues to pin the clipboard image.

## [1.0.1] - 2026-12-26

- Added a persistent Snapin top-bar menu with live shortcut labels, capture, clipboard pinning, show/hide, click-through recovery and preferences.
- Terminate helper processes on cancellation, ignore stale results and preserve edits after save failures. Keep monitor gaps transparent under annotations and reserve Print.
- Restored pin regression coverage. Added reversed monitor geometry, actual save parity, panel clicks, GTK preferences and a physical desktop chart. Virtual frame measurements use after-paint.

## [1.0.0] - 2026-12-26

### Added
- Automated release verification pipeline (`pnpm run verify:release` / `tests/release-verify.sh` / `tests/bench.js`) covering privacy static audits, SHA-256 verification across all release packages, clean install/upgrade/disable/rollback/live uninstall lifecycle checks, and 30-sample monotonic-clock performance and memory benchmarks.
- Debounced low-priority idle garbage collection hint in `PinManager` after closing large pins so native `GdkPixbuf` / `St.ImageContent` buffers are reclaimed promptly without frame stutters.
- Bilingual user guides (`README.md`, `README.zh-CN.md`), changelog (`CHANGELOG.md`), and verification report (`TEST-REPORT.md`).

### Verified
- F1 capture readiness median `16.93 ms` / P95 `17.52 ms` (target ≤ 100 / 180 ms).
- 1200×900 PNG copy median `17.42 ms` / P95 `23.04 ms` (target ≤ 300 ms).
- F3 1080p pin readiness median `16.49 ms` / P95 `17.88 ms` (target ≤ 200 ms).
- Zero sustained RSS growth across 100 capture-cancel cycles and 50 1080p pin-close cycles (`delta -15.3 MiB`).

## [0.4.0] - 2026-12-26

### Added
- 5-page GTK4/Libadwaita Preferences UI (`src/prefs.ts`): General, Shortcuts, Capture, Pins, and About with bilingual support (`system` / `zh_CN` / `en`) and Snapin-only settings reset.
- Reactive shortcut rebinding (`F1`, `F3`, `Shift+F3`, `Ctrl+Shift+F3`) with automatic rollback preserving the previous binding on conflict.
- Zero-copy GPU magnifier loupe and frozen-snapshot HEX color picker (`C` or Color Picker tool, avoiding dim-mask tinting).
- New annotation tools: Ellipse, translucent Highlighter, and auto-numbered Steps (`1, 2, 3...`).
- Right-click context menus for both selection editing and floating pins.
- Pin Click-Through mode with dual recovery paths: keyboard shortcut (`Ctrl+Shift+F3`) and GNOME top-panel indicator pill.
- High-contrast adaptive styling and accessible names on interactive controls.

## [0.3.0] - 2026-12-26

### Added
- Adaptive selection toolbar (placed below, above, or inside the visible monitor) and selection-local annotation canvas (`St.DrawingArea`).
- Annotation tools: Rectangle, Arrow, Pen, multi-line Text, chunked pixelation Mosaic, and opaque solid Redaction.
- Full undo/redo history (`Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z`), object selection, drag move, recolor, and deletion.
- Dedicated GTK4 multi-line text editor (`helpers/text-dialog.js`) for native Fcitx 5 / IBus preedit and candidate support while preserving selection state.
- Independent Cairo/PangoCairo/GdkPixbuf render worker (`helpers/render-worker.js`) communicating over zero-disk memory pipes so `Ctrl+C`, `Ctrl+T` (direct pin), and `Ctrl+S` (GTK4 Save As) produce byte-for-byte identical flattened PNGs.

## [0.2.0] - 2026-12-26

### Added
- Floating clipboard pins (`F3`) with on-demand PNG and JPEG decoding and bounded input/pixel budgets (`5 × 1920×1080` baseline, prompting instead of silently discarding old pins).
- Independent pin chrome layers with DPI-aware initial placement, cascading, cross-monitor dragging preserving grab anchor and aspect ratio, pointer-centered wheel zoom, `Ctrl+Wheel` opacity, double-click close, and focused-only `Esc` / `1` / `Ctrl+C`.
- `Shift+F3` visibility toggle, automatic hiding during overview, capture (with next-frame synchronization before freezing), lock screen, and user switch (requiring explicit `Shift+F3` restore after unlock).

## [0.1.0] - 2026-12-26

### Added
- Native GNOME Shell 50 Wayland capture (`F1` freeze, `Esc` cancel preserving clipboard, `Enter`/`Ctrl+C` copy cropped PNG).
- Accurate logical-to-texture coordinate transform across mixed-DPI dual displays (`1920×1080@100%` + `3840×2160@150%`) with transparent gap masking.
- Bilingual i18n pipeline (`po/snapin.pot`, `po/zh_CN.po`, compiled `.mo` and extension-local translation table).
