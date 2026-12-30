# Using Snapin

[Back to overview](../../README.md)

## Select a window or an area

Press F1 and hover over a window to preview its bounds, or hover over empty desktop space to preview the full display under the pointer. Click to select that window or screen, then press F3 to pin, O to recognize text or Enter to copy. Drag to select a custom area. The crop includes any overlapping windows visible on the frozen desktop.

After a successful export in the current session, pressing F1 offers a **Repeat Last Selection** button below the caption—or press **R**—to restore the previous logical rectangle. The rectangle is kept in memory only and cleared on screen lock, extension disable or monitor layout changes.

To capture a long scrollable view, select the scrollable area and choose **… → Scroll Capture**. Snapin releases the modal grab and leaves an exterior click-through guide frame plus a floating HUD so you can scroll the underlying Wayland app naturally. Polling adapts automatically as you scroll; use **+** to capture a frame manually or **Undo** to revert the last frame, then finish directly to **Copy**, **Pin**, **Save As**, or **Annotate Image** (or **Cancel** without altering the clipboard). Sticky headers and footers are detected automatically; limits are 40 frames, 16,384 px height and 24 megapixels.

The 3 and 5 second countdowns were removed in 2.0. For horizontal capture, switch the HUD from ↕ to ↔ before the second frame, scroll right slowly and finish.

## 2.0 shortcuts and privacy

Press `?` during selection or on a focused pin for help and `Esc` to dismiss it. Disable single-key tools in Capture preferences if needed. Finish text input before using tool keys.

| Context | Keys | Action |
| --- | --- | --- |
| Selection | `V`, `1`–`9` | Select, then rectangle, ellipse, arrow, pen, highlighter, step, text, loupe and ruler respectively |
| Selection | `M`, `U`, `S` | Alternate mosaic and blur, redact, spotlight |
| Arrow | `3` | Choose straight, curved or elbow routing in the toolbar. Drag the curve control point |
| Picker | `Shift+C`, `Tab` | Set a reference color for WCAG contrast, cycle formats through OKLCH |
| Focused pin | `P` | Enable click-through, also available in the hover strip |
| Focused pin | `M`, `Alt+1/2/3`, `Alt+0` | Dock at an edge, assign a group, remove from group |
| Two pins | `D`, then `←` / `→`, `X` | Create a wipe pin, focus it to move the divider or toggle the difference heatmap |

Click-through lowers opacity to 35% by default, keeping an already dimmer pin unchanged. Set 15–75% in Pins preferences. Use `Ctrl+Shift+F3` or the top-bar restore action to recover input and the prior opacity. Hover over a dock tab to preview and click to expand.

With no backdrop frame, `E` reopens saved vector layers on a pin or screenshot card. Rendering always runs in privacy-first order (solid redaction → blur/mosaic → vectors including loupe), so a loupe samples only the redacted base and cannot reveal covered pixels. Applying redaction, mosaic or blur burns the result into the base. Use solid redaction for secrets. Earlier captures remain separate. Applying an edit (`E`) or rotating/flipping a wipe-compare pin converts it into a regular pin and releases the old A/B source frames; cancelling an edit keeps compare mode intact. **Flatten Layers** discards the pin’s editable layers. Export or import a `.snapin` board from the top bar (exported as PNG with a symmetric 32 MiB UTF-8 limit and atomic pre-mount validation that leaves existing pins untouched on failure). It can contain editable text and base images, so review it before sharing.

**Table TSV** copies aligned OCR columns. **AI LaTeX** requires both AI and vision mode to be enabled. The button updates its Local/Remote and host label when switching profiles and pins the clicked endpoint/model (aborting if settings change or permission is revoked before sending). It sends only the built-in prompt and the rendered selection PNG without extra review-box text, though any visible pixels in the crop are still sent. No automatic detection of secrets is performed.

When GNOME Screencast is available, select an area and choose **… → Record Clip**. There is no default global recording key. Choose a duration limit of 10–60 seconds and 10–30 FPS in preferences. Stop and Save opens a file chooser. Cancel discards the temporary buffer. Native recordings keep the system format (MP4 on GNOME 50, WebM on older Shell releases); transcoding to another format or GIF requires ffmpeg.

## Offline text extraction

For an existing pin, use the hover strip, choose **Extract Text** in the context menu or click the pin and press O. Recognition uses the original image regardless of zoom or opacity. Ctrl+Enter copies the reviewed text. Esc or F3 returns to the same pin.

Open **Preferences → Capture → Offline Text Recognition** to check Tesseract and refresh the list of installed languages. Recognition supports Simplified/Traditional Chinese, English, Japanese, Korean, German, French, Spanish, Russian, Italian, Portuguese and their `+ English` combinations independently of the interface language. The choice applies to the next capture or pin extraction. If the chosen pack is missing but another installed pack is available, you can use it for the current review without changing the saved preference.

Press **O** or click **Extract Text** after selecting an area. When multiple Tesseract packs are installed, clickable quick-switch language chips appear at the top of the panel to re-run recognition without leaving the overlay. Above the editable review box, use offline **Clean Paragraphs**, **Single Line**, **Markdown** and **Undo Format** (`Ctrl+Z`), or the optional **AI Tidy**, **AI Markdown**, **AI Translate**, **AI Code / Table**, and up to 4 custom prompt presets; live character/line stats appear in the footer alongside an explicit **Save TXT** button. Configure up to 3 saved model profiles (e.g. local Ollama and cloud OpenAI-compatible endpoints) in **Preferences → Capture → AI Text Cleanup** and switch profiles directly from Preferences or the OCR panel. AI runs only when clicked, streams responses live with character progress, cancels immediately on `Esc` restoring the original text, and integrates with `Undo Format` (`Ctrl+Z`). Links stay plain text with no auto-execution or opening. Click **Copy Text** or press Ctrl+Enter to copy everything. Esc returns to the image. F3 pins the image.

## Offline QR code and barcode recognition

Press **Q** on a selection or focused pin (or choose **… → QR / Barcode** / **Scan QR / Barcode** from the context menu) to scan **QR Codes** (with Reed-Solomon error correction, UTF-8, rotated, and inverted dark-mode codes) and **Code 128**, **EAN-13**, and **Code 39** barcodes locally in an isolated subprocess. Decoded results are shown strictly as plain text with explicit **Copy** buttons—links are never opened automatically and no commands are executed.

On Ubuntu, install Tesseract 5 and its language data. Ensure the desktop session can find the executable. Check that `tesseract --list-langs` includes `chi_sim` and `eng`.

```bash
sudo apt install tesseract-ocr tesseract-ocr-chi-sim tesseract-ocr-eng
```

OCR sees the flattened selection including annotations. Use solid redaction for sensitive text. Copying is explicit. Recognition assumes one block of text and may collapse whitespace or misread tables and code. Check results before use. Limits are 16 megapixels, 10 seconds and 1 MiB of returned text.

![OCR on an isolated GNOME desktop](../testing/v1.1.0-alpha.2/ocr.png)

## Toolbar and inline text

The toolbar follows the desktop color scheme. Hover for labels. Click **…** for additional tools, redo, delete, save and cancel. Press Esc or click outside to collapse the menu. Use Tab, arrow keys and Enter or Space to navigate and activate buttons.

Choose a drawing or text tool to see its color, stroke/font controls, and your **3 most recent color + stroke-width combos** (shared across capture and pin editing). The Arrow tool offers **Solid**, **Dashed**, and **Double** styles, and the Text tool adds a **Text Background Pill** toggle. Expand **…** for **Spotlight**, **Ruler** (pixel distance readout), **Blur** (smooth multi-pass box blur), selection **Aspect Ratio** presets (**Free / `16:9` / `4:3` / `1:1` / `9:16`**), and **Backdrop Frame (`B`)** (Ocean / Sunset / Graphite / Mint / Paper offline Cairo rounded shadow frames shared across Copy, Pin, and Save As). Hold **Shift** while dragging to constrain selection ratios, draw perfect squares/circles, or snap arrows/rulers to 15° angles. Double-click any numbered **Step** badge to attach or edit a callout note. In Select mode, drag corner/endpoint handles, press `Ctrl+D` to duplicate, `[` / `]` to reorder z-layers, and use arrow keys (`Shift` for 10 px, `Alt` to resize selection dimensions). In Color Picker mode, press **Tab** to cycle `HEX`, `RGB`, `HSL` and `OKLCH`. Press Ctrl+Z to undo.

## Flexible export and saving

Cancel **Save As** to return to your edits. Disabling Snapin closes the capture overlay and its open helper dialogs. Save your work before disabling the extension.

In **Preferences → Capture → Export and Saving**, choose a default export format (**PNG**, **JPEG**, or **WebP**), customize the filename template (`{YYYY}`, `{MM}`, `{DD}`, `{HH}`, `{mm}`, `{ss}`, `{date}`, `{time}`, `{w}`, `{h}` with live preview), set a default directory, and optionally enable **Copy File Path After Saving** or the **Open Folder** notification button. Files are still only written when you explicitly confirm Save As.

![Annotation toolbar](../testing/v1.1.0-alpha.2/toolbar-dark.png)

Hover over a pin to zoom, rotate 90°, edit, extract text, save as PNG, copy or close it. Click the percentage to restore 100% zoom. Dragging near other pins magnetically snaps edges and centers with guide lines (hold `Alt` to bypass); use the context or top-bar menu to **Arrange Side-by-Side** or **Hide This Pin**. Recover click-through pins with Ctrl+Shift+F3 first.

## Annotate an existing pin

For an existing pin, click the edit icon on its hover strip, choose **Edit Pin** in the context menu, or click the pin and press **E**. The editor opens the pin's original image with locked bounds without capturing the desktop, so annotations render at full source resolution even when the pin is scaled down or translucent. Draw arrows, shapes, pen, highlighter, steps, inline text, mosaic or solid redaction with undo/redo. Click **Apply** or press Enter / F3 to replace the pin in place while preserving its position, zoom, opacity and the clipboard; press Esc to cancel without modifying the pin. Confirmed redactions remain flattened in the base image and cannot be undone on a later edit.

![Pin annotation editor](../testing/v1.1.0-alpha.5/pin-edit-dark.png)

Choose **Text** and click in the selection to type or edit an existing label. In Select mode, double-click a label to edit it. Enter adds a line. Click outside the editor or press Ctrl+Enter to confirm. Esc cancels the current edit. F3 commits the text and pins the result.

Snapin displays the Fcitx 5 Classic UI XWayland candidate list beside the inline caret. Use Space or number keys to select and Esc to cancel composition. The mirrored list does not accept pointer clicks. Run `pnpm test:fcitx` with XWayland, Fcitx 5 and Pinyin installed to test in an isolated session.

If your input method cannot display candidates in GNOME Shell, press Ctrl+E while typing to use the optional GTK4 editor. This temporarily hides the capture overlay and restores the selection on return.

## Top bar and screenshot clipboard

Click the Snapin viewfinder at the top right to capture, pin from the clipboard, open the **Screenshot Clipboard**, show or hide pins, restore click-through pins or open preferences. The number counts click-through pins. If the icon is missing on first install, save your work and sign out and back in.

The **Screenshot Clipboard** keeps up to 8 recent screenshots (24 MiB max) exported by Snapin during the current session strictly in memory—no background system-clipboard monitoring and no disk storage, cleared on screen lock or disable. Choose **Screenshot Clipboard → Open Panel** from the top bar to open the centered floating card-grid panel, then use `1–8` for instant copy, arrow keys to navigate, `Enter` to copy, `F3` to pin, `E` to annotate, `O` to extract text, `Q` to scan QR/barcodes, `S` to save, `Del` to delete, **Clear All**, or **Combine ↕ / Combine ↔** to stitch the latest two screenshots into a comparison sheet.

![Snapin menu](../testing/v1.0.4/panel-en.png)

Run `pnpm desktop` to show a test chart on each screen. Press F1, select the orange rectangle, then press F3. Focus the chart and press Esc to exit. Use `pnpm desktop --check` to check window placement alone.

From 2.0.3, **Pin to Screen** and **Screenshot Clipboard** have no default desktop shortcuts in either package. Assign them in **Preferences → Shortcuts** or use **Reset** on either row to remove its binding. Upgrades keep manually saved shortcuts. During capture, **F3** still pins the selection without reading or writing the clipboard.

## Default Shortcuts

| Context | Shortcut | Action |
|---|---|---|
| Desktop | `F1` | Freeze desktop & capture (configurable) |
| Desktop | Unassigned | Pin current clipboard image (configurable) |
| Desktop | `Shift+F3` | Hide / restore all floating pins (configurable) |
| Desktop | `Ctrl+Shift+F3` | Restore all click-through pins (configurable) |
| Desktop | Unassigned | Open session screenshot clipboard (configurable) |
| Capture / Edit | `R` | Repeat last exported selection (before adding annotations) |
| Capture / Edit | `Enter` / `Ctrl+C` | Copy flattened PNG to clipboard |
| Capture / Edit | `Ctrl+S` | Save As PNG / JPEG / WebP using filename template (cancel preserves edits) |
| Capture / Edit | `Q` | Scan QR / Barcode offline (plain-text review & explicit copy) |
| Capture / Edit | `F3` / `Ctrl+T` | Pin selection directly to screen |
| Capture / Edit | `Ctrl+Z` / `Ctrl+Y` (`Ctrl+Shift+Z`) | Undo / Redo |
| Capture / Edit | `C` / `Tab` | Sample pixel color (`Tab` in picker cycles `HEX` / `RGB` / `HSL` / `OKLCH`) |
| Capture / Edit | `Delete` / `Backspace` | Delete selected annotation |
| Capture / Edit | `B` | Cycle Beautify Backdrop Frame (None / Ocean / Sunset / Graphite / Mint / Paper) |
| Capture / Edit | `Ctrl+D` / `[` `]` | Duplicate selected annotation / Send backward or bring forward |
| Capture / Edit | `Shift` drag | Constrain selection ratio, square/circle shapes, or 15° arrow/ruler angles |
| Capture / Edit | `Arrows` / `Shift+Arrows` / `Alt+Arrows` | Nudge 1 px / 10 px / Resize selection dimensions |
| Capture / Edit | `Right-click` | Open selection context menu |
| Capture / Edit | `Esc` | Cancel capture without altering clipboard |
| Focused Pin | `Drag` (`Alt+Drag`) | Move pin with magnetic snap alignment (hold `Alt` to bypass snap) |
| Focused Pin | `Wheel` | Zoom centered on pointer |
| Focused Pin | `Ctrl+Wheel` | Adjust opacity (`20%`–`100%`) |
| Focused Pin | `0` / `1` / `2` / `+` `-` | Fit to Screen / 100% / 200% / Step zoom |
| Focused Pin | `T` / `L` / `G` | Toggle 50% compare opacity / Lock or unlock pin / Grayscale preview |
| Focused Pin | `R` / `H` / `V` | Rotate 90° clockwise / Flip Horizontal / Flip Vertical |
| Focused Pin | `E` | Edit pin (annotate at original resolution in place) |
| Focused Pin | `O` / `Q` | Extract text offline / Scan QR or barcode offline |
| Focused Pin | `Ctrl+C` / `Ctrl+S` | Copy pin image to clipboard / Save As PNG, JPEG, or WebP |
| Focused Pin | `Double-click` / `Esc` | Close pin |
| Focused Pin | `Right-click` | Open pin menu (Copy, Save As, Edit Pin, Extract Text, Rotate/Flip, Arrange, Click Through, Hide, Close) |

## Preferences

Open preferences via GNOME Extensions or:

```bash
gnome-extensions prefs snapin@ivanbytex.github.io
```

Pages: **General** (Follow System, English, 简体中文, 繁體中文, 日本語, 한국어, Deutsch, Français, Español, Русский & Snapin-only reset), **Shortcuts**, **Capture**, **Pins**, **About**.

## Troubleshooting, Upgrade & Rollback

Check logs:

```bash
journalctl --user -b -g 'Snapin' --no-pager
```

- **Shortcut conflict**: Snapin notifies you and keeps both the existing system shortcut and your previous Snapin binding. Change the shortcut in Preferences.
- **Click-through pin cannot be clicked**: Press `Ctrl+Shift+F3` or choose **Restore Click-Through Pins** from the Snapin top-bar menu.
- **Remote desktop / screen sharing**: Visible floating pins are composited on screen and may be visible during screen sharing; press `Shift+F3` to hide them beforehand.
- **Rollback**. For an earlier build with the same UUID, put its verified ZIP in the current directory. Returning to 1.x requires its original UUID and archive.

```bash
gnome-extensions disable snapin@ivanbytex.github.io
gnome-extensions install --force ./snapin@ivanbytex.github.io.shell-extension.zip
# Sign out and sign back in on Wayland, then re-enable:
gnome-extensions enable snapin@ivanbytex.github.io
```
