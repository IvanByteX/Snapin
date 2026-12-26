# <img src="icons/snapin.svg" width="36" alt=""> Snapin

**English** · [简体中文](README.zh-CN.md) · [User guide](docs/guides/en.md) · [Changelog](CHANGELOG.md)

Capture, annotate and pin part of your screen on GNOME Shell 46–50 (Ubuntu 24.04–26.04) with Wayland.

**Press F1, drag a rectangle, then press F3.** Your selection stays on top as a floating image. The clipboard stays untouched. Press Enter to copy instead, or Ctrl+S to save a PNG.

| While capturing | On the desktop |
| --- | --- |
| Draw arrows, highlight, number steps or redact with a solid color. | Press F3 to pin a PNG or JPEG from your clipboard. |
| Click to type inline. Select **More** for additional tools. | Drag pins between displays. Scroll to zoom or Ctrl+scroll to adjust opacity. |
| Press Esc to cancel. GNOME's Print shortcut remains available. | Press Shift+F3 to hide or restore pins and Ctrl+Shift+F3 to recover click-through pins. |

Snapin runs locally. It reads clipboard images on request and writes files only when you save. Hide pins before screen sharing. Use solid redaction for sensitive text.

## Install from source

Target environment is Ubuntu 24.04–26.04 with GNOME Shell 46–50 on Wayland (isolated sessions verified on GNOME Shell 50.1; GNOME 46–49 compatibility layer unit-tested). Build with Node.js 24, pnpm 12.31.0, Git, `glib-compile-schemas` and `zip`. The last two are available in Ubuntu packages `libglib2.0-bin` and `zip`.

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

- **1.2.0** expands support to **GNOME Shell 46–50** (Ubuntu 24.04–26.04), adds optional **AI Text Cleanup** (`AI Tidy` / `AI Markdown` via local Ollama or OpenAI-compatible APIs), upgrades `Alt+F3` to an independent **floating Screenshot Clipboard card panel**, formalizes **Scroll Capture** (adaptive polling, manual add/undo frame, direct annotate/save), upgrades the **Pin Workbench** (`Ctrl+S` save, `R` rotate 90°, `H`/`V` flip, magnetic snap alignment, arrange side-by-side, hide current pin), refines annotations (live pixelated mosaic preview, resize/endpoint control handles, `Tab` `HEX`/`RGB`/`HSL` picker), adds **3 s / 5 s Delayed Capture**, and includes a 60-sample OCR benchmark & fault-injection suite.
- **1.1.0** remains tagged as the prior stable milestone. Automated verification covers 46 unit/fault tests, 60-sample OCR accuracy/latency benchmarks, static privacy audits, packaging/rollback, and isolated GNOME Shell 50.1 Wayland dual-monitor sessions; real-desktop checks are tracked in [docs/STATUS.md](docs/STATUS.md).

[Light toolbar](docs/testing/v1.1.0-alpha.2/toolbar-light.png) · [Dark toolbar](docs/testing/v1.1.0-alpha.2/toolbar-dark.png) · [Pin editor](docs/testing/v1.1.0-alpha.5/pin-edit-dark.png) · [OCR](docs/testing/v1.1.0-alpha.2/ocr.png) · [Handoff](docs/STATUS.md) · [1.2 Plan](docs/roadmap/v1.2/README.md)

[Contributing](CONTRIBUTING.md) · [Documentation](docs/README.md) · [GPL-3.0-or-later](COPYING.md) · [License text](LICENSE)
