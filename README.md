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
git clone https://github.com/IvanByteX/Snapin.git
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

- **1.1.0** adds [offline text extraction](docs/guides/en.md#offline-text-extraction) with paragraph cleanup and Markdown output, 9 interface languages and 21 OCR language options, single-click window and empty-desktop full-screen selection (with 4 px debounce), repeat last selection (`R`), [in-place pin annotation](docs/guides/en.md#annotate-an-existing-pin), an in-memory Screenshot Clipboard (`Alt+F3`), a Wayland manual scrolling capture prototype (**More → Scroll Capture**), light/dark/high-contrast toolbars, and pin hover controls. OCR requires local Tesseract 5 and language data.
- **1.0.4** remains available as the prior baseline. Automated verification covers unit tests, static privacy audits, packaging/rollback, and isolated GNOME Shell 50.1 Wayland dual-monitor sessions; real-desktop checks are tracked in [docs/STATUS.md](docs/STATUS.md).

[Light toolbar](docs/testing/v1.1.0-alpha.2/toolbar-light.png) · [Dark toolbar](docs/testing/v1.1.0-alpha.2/toolbar-dark.png) · [Pin editor](docs/testing/v1.1.0-alpha.5/pin-edit-dark.png) · [OCR](docs/testing/v1.1.0-alpha.2/ocr.png) · [Handoff](docs/STATUS.md) · [1.2 Plan](docs/roadmap/v1.2/README.md)

[Contributing](CONTRIBUTING.md) · [Documentation](docs/README.md) · [GPL-3.0-or-later](COPYING.md) · [License text](LICENSE)
