# Contributing to Snapin

Issues and pull requests are welcome in English or 简体中文. Include the Snapin and GNOME versions, session type, display scale, steps and expected behavior. Use a test chart when sharing screenshots. Remove personal data, clipboard contents and secrets from logs.

See the [current handoff](docs/STATUS.md) and [development plan](docs/PLAN.md) for implementation boundaries and remaining checks.

## Repository map

| Directory | Responsibility |
| --- | --- |
| `src/extension.ts`, `src/platform/` | GNOME Shell lifecycle, capture, panel, input methods and subprocesses |
| `src/capture/`, `src/selection/` | Mixed-scale geometry, overlay and interaction |
| `src/annotation/`, `src/pin/` | Annotation objects, rendering and floating images |
| `src/helpers/`, `src/prefs.ts`, `src/settings/` | Worker processes, GTK settings and preferences |
| `schemas/`, `po/`, `icons/`, `stylesheet.css` | GSettings, translations, icons and visual styles |
| `scripts/`, `tests/` | Build, packaging, unit tests and isolated GNOME sessions |
| [docs/](docs/README.md) | Guides, verification records, plans and prototypes |

## Local checks

Use Node.js 24 and the pnpm version pinned in `package.json`. Install the build tools listed in the [README](README.md).

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm run package
```

To reproduce the store check, install Shexli 0.2.1 in a Python 3.12+ virtual environment and run the following from the repository root.

```bash
python3 -m venv .work/shexli
source .work/shexli/bin/activate
python -m pip install shexli==0.2.1
pnpm run package:ego
pnpm run audit:shexli
```

The check fails on warnings, errors or unexpected review items. It prints the expected `EGO-A-005` manual review for clipboard access.

Edit `po/zh_CN.po` when adding user-facing strings. Check in regenerated `po/POTFILES.in` and `po/snapin.pot`. Leave generated TypeScript, local sessions and build output out of commits. Packaging writes the current version to `dist/v<version>/` with a SHA-256 manifest. Keep a separate copy of any package you need to preserve before rebuilding the same version.

## GNOME tests

Use a GNOME Shell 50 system with a session bus, GJS and GTK 4. Run these suites separately.

| Command | Coverage |
| --- | --- |
| `pnpm test:ego` | Unpack the store ZIP, compile schemas and check clipboard opt-in, reset, language switching and disable in isolated GNOME Shell |
| `pnpm integration` | Two isolated Wayland dual-monitor layouts |
| `pnpm test:edit` | Secondary annotation on existing pins (cancel, in-place replace, redaction retention, JPEG scaling, clipboard preservation) |
| `pnpm test:repeat` | Repeat last selection (`R` key, button, layout/disable clearing) and multi-language GTK preferences |
| `pnpm test:ocr` | Real OCR with Tesseract 5, Chinese and English packs and Noto Sans CJK SC. Without an engine, checks the missing dependency path only |
| `SNAPIN_OCR=1 pnpm test:fcitx` | Chinese preedit in OCR results. Requires both OCR and Fcitx dependencies |
| `pnpm test:fcitx` | Fcitx 5, XWayland and Pinyin in an isolated desktop |
| `pnpm verify:release` | Static checks, checksums, installation, benchmark and removal. Upgrade and rollback require an earlier versioned ZIP in `dist/` |
| `pnpm desktop --check` | Test-chart placement on the current physical screens |

Describe which environments you tested. A virtual session cannot confirm the physical display's first presented frame. For UI changes, include English and Chinese examples. Keep Print available, avoid background clipboard reads and keep image data out of logs.

Contributions are distributed under [GPL-3.0-or-later](COPYING.md).
