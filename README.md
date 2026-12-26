<div align="center">

<img src="icons/snapin.svg" width="72" alt="Snapin logo">

# Snapin

**Native Wayland screenshot, annotation, offline OCR, and floating pin extension for GNOME Shell.**

[![Latest Release](https://img.shields.io/github/v/release/IvanByteX/Snapin?display_name=tag&label=Release&color=235edb)](https://github.com/IvanByteX/Snapin/releases/latest)
[![CI](https://github.com/IvanByteX/Snapin/actions/workflows/check.yml/badge.svg)](https://github.com/IvanByteX/Snapin/actions/workflows/check.yml)
[![Release Workflow](https://github.com/IvanByteX/Snapin/actions/workflows/release.yml/badge.svg)](https://github.com/IvanByteX/Snapin/actions/workflows/release.yml)
[![GNOME Shell](https://img.shields.io/badge/GNOME%20Shell-46%E2%80%9350-4a86cf?logo=gnome&logoColor=white)](https://extensions.gnome.org/)
[![Wayland](https://img.shields.io/badge/Display-Wayland-orange)](https://wayland.freedesktop.org/)
[![License: GPL v3](https://img.shields.io/badge/License-GPL--3.0--or--later-blue.svg)](LICENSE)

**English** · [简体中文](README.zh-CN.md) · [Latest Release](https://github.com/IvanByteX/Snapin/releases/latest) · [User Guide](docs/guides/en.md) · [Changelog](CHANGELOG.md) · [2.0 Roadmap](docs/roadmap/v2.0/README.md)

</div>

---

**Press `F1`, select a window or region, then press `F3` to pin it above every window — without touching your clipboard.** Press `Enter` to copy, `Ctrl+S` to save a PNG, or `O` to extract text offline.

Snapin is built directly for GNOME Shell on Wayland with mixed-DPI multi-monitor support, fast frame freeze, in-memory session history, and strict local-first privacy.

**2.0.0 LTS** adds editable vector layers with permanently applied privacy masks, edge docking, A/B comparisons, board files and horizontal scrolling. Focus a pin and press `P` for click-through at 35% opacity or less. Restore with `Ctrl+Shift+F3`. Press `?` for shortcuts. Offline OCR uses optional `tesseract`. Short recordings use GNOME Screencast with optional `ffmpeg` for GIF and MP4. AI vision is off by default and sends the selected image to the configured model only on explicit request.

## Screenshots

| Dark Annotation Toolbar | Light Annotation Toolbar |
| :---: | :---: |
| ![Dark annotation toolbar](docs/testing/v1.1.0-alpha.2/toolbar-dark.png) | ![Light annotation toolbar](docs/testing/v1.1.0-alpha.2/toolbar-light.png) |
| **Pin Secondary Annotation (Original Resolution)** | **Offline OCR & Review Panel** |
| ![Pin editor in dark theme](docs/testing/v1.1.0-alpha.5/pin-edit-dark.png) | ![Offline OCR review panel](docs/testing/v1.1.0-alpha.2/ocr.png) |

## Key Features

- **Fast Capture & Smart Selection (`F1`)**
  - Hover to preview windows or empty displays and single-click to select (4 px jitter debounce), or drag freely across mixed-scale monitors.
  - Press `R` to restore the last selection. Version 2.0 removes the 3 and 5 second countdowns.
- **Floating Pin Workbench (`F3`)**
  - Pin selections directly (`F3` preserves the system clipboard) or pin PNG/JPEG images from the clipboard on the desktop.
  - Drag across monitors with **magnetic edge/center snap alignment** (`Alt` to bypass), zoom centered on the pointer, adjust opacity (`Ctrl+Wheel`), rotate 90° (`R`), flip (`H` / `V`), save as PNG (`Ctrl+S`), **arrange side-by-side**, toggle click-through (`Ctrl+Shift+F3` recovery), or annotate existing pins at original resolution (`E`).
- **Precision Annotations & Color Picker**
  - Arrows, rectangles, ellipses, pen, highlighter, numbered steps, inline text (with Fcitx 5 candidate support and `Ctrl+E` GTK4 fallback), solid redaction, and **live pixelated mosaic preview**.
  - Drag corner handles on shapes/mosaics/redactions and endpoint handles on arrows to resize or reshape cleanly; press `Tab` in Color Picker mode to cycle **`HEX` / `RGB` / `HSL` / `OKLCH`**.
- **Offline OCR & Optional AI Text Cleanup (`O`)**
  - Extract text from selections or existing pins locally with Tesseract 5: defaults to **Auto** (automatically combines installed packs) and shows only installed languages in Preferences, with inline review before copying (`Ctrl+Enter`).
  - Built-in offline **Clean Paragraphs**, **Markdown**, and **Undo Format** (`Ctrl+Z`), plus optional **AI Tidy** / **AI Markdown** connecting to local Ollama or any OpenAI-compatible API (off by default, isolated `Soup 3.0` worker, zero background traffic).
- **Floating Screenshot Clipboard (`Alt+F3`)**
  - Centered card-grid panel keeping up to 8 recent Snapin captures (24 MiB max) strictly in memory. Press `1–8` for instant copy, or `Enter` copy / `F3` pin / `E` annotate / `O` OCR / `S` save / `Del` delete.
- **Scrolling Long-Screenshot Capture**
  - Wayland-native manual scroll capture (**More → Scroll Capture**) with an exterior click-through guide frame, sticky header/footer detection, adaptive sampling, manual **Add Frame** (`+`) & **Undo Frame**, and direct export to Copy, Pin, Save As, or Annotate Image.
- **Accessible & Multilingual**
  - 9 interface languages (`en`, `zh_CN`, `zh_TW`, `ja`, `ko`, `de`, `fr`, `es`, `ru` + Follow System), automatic Light / Dark / GNOME High Contrast themes, and full preservation of GNOME's `Print` shortcut.

## Compatibility

| Environment | Support | Notes |
| --- | --- | --- |
| **Ubuntu 26.04 / GNOME Shell 50 (Wayland)** | Isolated tests passed | 2.0.0 on virtual displays at 150% and 100%. Physical tests pending. |
| **Ubuntu 24.04–25.10 / GNOME Shell 46–49 (Wayland)** | Supported (compat layer) | Runtime compatibility shims unit-tested; community testing welcome on real Ubuntu 24.04 desktops |
| **Fedora / Arch / Debian / openSUSE (GNOME 46–50)** | Supported | Uses standard GNOME Shell, GTK 4, Libadwaita, and GJS APIs |

> [!NOTE]
> Earlier GNOME releases (Ubuntu 18.04–22.04 / GNOME 3.28–42) predate GNOME Shell's ESM extension architecture and are outside this extension's scope; cross-platform desktop plans (`Snapin-Desktop`) are outlined in [docs/roadmap/v1.2/README.md](docs/roadmap/v1.2/README.md).

## Installation

### GNOME Extensions (EGO)

After approval, search for Snapin at [GNOME Extensions](https://extensions.gnome.org/), check the UUID `snapin@ivanbytex.github.io` and choose Install. This local build has not been submitted for review. For a 1.x upgrade, back up the old installation and disable the old extension first. The optional `bash scripts/migrate-local-uuid.sh` removes the legacy extension directory and preserves the settings schema.

### Option 1. GitHub ZIP

Use the 2.0.0 artifacts in `dist/v2.0.0/` or the matching [release](https://github.com/IvanByteX/Snapin/releases) once published.

Place `snapin@ivanbytex.github.io.shell-extension.zip` and `SHA256SUMS` in the same directory. The separate `.ego.zip` is for review.

```bash
sha256sum --ignore-missing -c SHA256SUMS
gnome-extensions install --force ./snapin@ivanbytex.github.io.shell-extension.zip
```

Save your work, **sign out and sign back in** on Wayland so GNOME Shell loads the extension, then enable it:

```bash
gnome-extensions enable snapin@ivanbytex.github.io
gnome-extensions info snapin@ivanbytex.github.io
```

### Option 2: Build from Source

Requires **Node.js 24**, **pnpm 12.31.0**, `git`, `glib-compile-schemas` (`libglib2.0-bin`), and `zip`.

```bash
git clone https://github.com/IvanByteX/Snapin.git
cd Snapin
pnpm install --frozen-lockfile
pnpm run package
gnome-extensions install --force ./dist/snapin@ivanbytex.github.io.shell-extension.zip
```

Sign out and back in, then run `gnome-extensions enable snapin@ivanbytex.github.io`.

### Optional Dependencies

- **Offline OCR (Tesseract 5)**:
  ```bash
  sudo apt install tesseract-ocr tesseract-ocr-chi-sim tesseract-ocr-eng
  ```
  Verify installed languages under **Preferences → Capture → Offline Text Recognition**.
- **Optional AI Text Cleanup**: Open **Preferences → Capture → AI Text Cleanup**, enable it, enter a local Ollama endpoint (e.g. `http://127.0.0.1:11434/v1`, API key optional) or any OpenAI-compatible API, and click **Test Connection**.

## Quick Shortcuts

| Context | Shortcut | Action |
| --- | --- | --- |
| **Desktop** | `F1` / `F3` | Capture region · Pin clipboard image |
| **Desktop** | `Alt+F3` | Open floating Screenshot Clipboard panel |
| **Desktop** | `Shift+F3` / `Ctrl+Shift+F3` | Hide/show all pins · Restore click-through pins |
| **Capture** | `Enter` / `F3` / `Ctrl+S` | Copy PNG · Direct pin (preserves clipboard) · Save As |
| **Capture** | `O` / `R` / `C` (`Tab`) | Extract text · Repeat last selection · Pick color (`HEX`/`RGB`/`HSL` / `OKLCH`) |
| **Focused Pin** | `R` / `H` / `V` / `E` / `O` / `Ctrl+S` | Rotate 90° · Flip H/V · Annotate · OCR · Save PNG |

All desktop shortcuts can be customized in `gnome-extensions prefs snapin@ivanbytex.github.io`. See the full [User Guide](docs/guides/en.md) for every shortcut, scrolling capture, and troubleshooting.

## Privacy & Security

- **Local-first by default**: zero telemetry, zero analytics, and zero background network requests.
- **No clipboard spying**: Snapin never subscribes to clipboard `owner-changed` events; clipboard images are read only when you explicitly press `F3` on the desktop.
- **Storage**. Save images and boards explicitly. Recording temporarily uses `$XDG_RUNTIME_DIR/snapin-rec/`.
- **Session-scoped memory**: floating pins, repeated selection coordinates, and Screenshot Clipboard entries stay strictly in memory and clear on screen lock or disable.
- **Isolated workers**: annotation flattening, GTK4 dialogs, OCR, and opt-in AI text cleanup execute in dedicated short-lived subprocesses outside GNOME Shell.

## Development & Verification

```bash
pnpm typecheck       # Compile translation catalogs + TypeScript check
pnpm test            # Unit, GNOME 46–50 compat, Soup 3.0 worker & OCR fault tests
pnpm run bench:ocr   # 60-sample synthetic offline OCR CER & P95 latency benchmark
pnpm run package     # Build versioned extension ZIP + SHA256SUMS
pnpm run package:ego
pnpm run audit:ego
```

Automated verification reports, isolated GNOME Shell dual-monitor benchmarks, and contribution guidelines live in:

- [Contributing Guide](CONTRIBUTING.md)
- [Verification Report](docs/testing/report.md)
- [Current Status & Real-Desktop Checklist](docs/STATUS.md)
- [2.0 Roadmap](docs/roadmap/v2.0/README.md) · [Documentation Index](docs/README.md)

## License

Snapin is free software licensed under the [GNU General Public License v3.0 or later](LICENSE) ([COPYING.md](COPYING.md)).
