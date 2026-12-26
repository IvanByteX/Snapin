# Reviewer Notes for extensions.gnome.org (Snapin 2.0)

Thank you for reviewing **Snapin** (`snapin@ivanbytex.github.io`).

## 1. Reproducible Build from TypeScript Source
- Source repository: `https://github.com/IvanByteX/Snapin`
- Runtime JS is compiled 1-to-1 from TypeScript (`target: ES2022`, `module: NodeNext`) with **zero bundlers, zero minification, and zero TypeScript runtime helper polyfills**.
- To reproduce the uploaded archive from source:
  ```bash
  pnpm install --frozen-lockfile
  pnpm run package:ego
  ```
- Automated compliance audit: `pnpm run audit:ego` verifies lifecycle rules, CSS `.snapin-*` scoping, zero `Gio._promisify`, zero `eval`, zero `console.log`, and zero background clipboard listeners.

## 2. Why `helpers/*.js` Subprocesses Exist
All child processes are spawned on-demand via `Gio.Subprocess` without `pkexec`/`sudo`, tied to an extension-owned `Gio.Cancellable` that calls `proc.force_exit()` synchronously in `disable()`:
- `helpers/text-dialog.js` & `helpers/save-dialog.js`: Out-of-process GTK4 dialogs (`Gtk.TextView` for native Wayland Fcitx 5/IBus IME preedit and `Gtk.FileDialog` for explicit user-confirmed Save As / Import). GTK4 is never imported inside the GNOME Shell process.
- `helpers/render-worker.js` & `helpers/qr-worker.js`: Offload Cairo image compositing and pure-JS offline QR/barcode decoding off the compositor main thread.
- `helpers/screencast-worker.js`: Optional `ffmpeg` transcoding of short user-initiated recordings from `$XDG_RUNTIME_DIR` tmpfs to GIF/MP4 (gracefully falls back to native WebM if `ffmpeg` is absent; temp buffers are unlinked on cancel, lock, or `disable()`).
- `helpers/ai-worker.js`: **Only file importing `gi://Soup`.** Completely disabled by default (`ai-enabled = false`, `ai-vision-enabled = false`). Zero hardcoded URLs or telemetry. Runs only when the user manually configures an endpoint (e.g. local Ollama `127.0.0.1`) and explicitly clicks an AI action in the OCR review panel.

## 3. Clipboard, Screenshot & Lifecycle Safety
- Zero `owner-changed` clipboard monitoring: clipboard access follows explicit user actions such as pinning the clipboard image or copying a selection, text or color. F3 inside a selection pins without writing the clipboard.
- `disable()` unconditionally destroys all actors, signals, timers, child processes, and image buffers with zero module-scope state retention.
- Optional external commands: `tesseract` (offline OCR), `ffmpeg` (optional GIF/MP4 conversion). Core capture, annotation, pinning, scrolling capture, and QR scanning work with zero external dependencies.
