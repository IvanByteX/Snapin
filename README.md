# <img src="icons/snapin.svg" width="36" alt=""> Snapin

**English** · [简体中文](README.zh-CN.md) · [User guide](docs/guides/en.md) · [Changelog](CHANGELOG.md)

Capture, annotate and pin part of your screen on GNOME Shell 50 with Wayland.

**Press F1, drag a rectangle, then press F3.** Your selection stays on top as a floating image. The clipboard stays untouched. Press Enter to copy instead, or Ctrl+S to save a PNG.

| While capturing | On the desktop |
| --- | --- |
| Draw arrows, highlight, number steps or redact with a solid color. | Press F3 to pin a PNG or JPEG from your clipboard. |
| Click to type inline. Select **More** for additional tools. | Drag pins between displays. Scroll to zoom or Ctrl+scroll to adjust opacity. |
| Press Esc to cancel. GNOME's Print shortcut remains available. | Press Shift+F3 to hide or restore pins and Ctrl+Shift+F3 to recover click-through pins. |

Snapin runs locally. It reads clipboard images on request and writes files only when you save. Hide pins before screen sharing. Use solid redaction for sensitive text.

## Install from source

Target environment is Ubuntu 26.04 with GNOME Shell 50 on Wayland. Build with Node.js 24, pnpm 12.31.0, Git, `glib-compile-schemas` and `zip`. The last two are available in Ubuntu packages `libglib2.0-bin` and `zip`.

```bash
git clone --branch feature/ocr https://github.com/IvanByteX/Snapin.git
cd Snapin
pnpm install --frozen-lockfile
pnpm run package
gnome-extensions install --force ./dist/snapin@ivanbyte.local.shell-extension.zip
```

Save your work, sign out and sign back in to load the new version. Then run the following commands.

```bash
gnome-extensions enable snapin@ivanbyte.local
gnome-extensions info snapin@ivanbyte.local
```

The top-bar icon opens capture, pin controls and preferences. See the [user guide](docs/guides/en.md) for shortcuts, conflicts and rollback.

## Project status

- **1.0.4** supports mixed 100% and 150% displays. [Test results](docs/testing/report.md) include virtual dual-monitor and Fcitx 5 Pinyin sessions. The XWayland candidate mirror supports keyboard selection only. Physical desktop checks remain open.
- **1.1.0-rc.1** on this branch is feature-complete for 1.1 and includes a Wayland manual scrolling capture prototype (**More → Scroll Capture**), OCR paragraph cleanup & Markdown formatting with undo, an in-memory Screenshot Clipboard (`Alt+F3`), repeat last selection (`R` or button), empty-desktop click-to-select full screen with 4 px click debounce, GNOME High Contrast styling, 9 interface languages (plus Follow System), 21 offline OCR language options, [in-place pin annotation](docs/guides/en.md#annotate-an-existing-pin), single-click window selection, OCR on existing pins, [offline text extraction](docs/guides/en.md#offline-text-extraction), a light and dark toolbar, stroke and font controls, and hover actions for pins. OCR requires Tesseract and language data. The 1.0.4 main branch does not include these features.

[Light toolbar](docs/testing/v1.1.0-alpha.2/toolbar-light.png) · [Dark toolbar](docs/testing/v1.1.0-alpha.2/toolbar-dark.png) · [OCR](docs/testing/v1.1.0-alpha.2/ocr.png) · [Handoff](docs/STATUS.md) · [Roadmap](docs/PLAN.md)

[Contributing](CONTRIBUTING.md) · [Documentation](docs/README.md) · [GPL-3.0-or-later](COPYING.md) · [License text](LICENSE)
