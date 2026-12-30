# Snapin 2.0.4 reviewer notes

The [TypeScript source](https://github.com/IvanByteX/Snapin) compiles to readable ES2022 modules. Use Node 24 and the pnpm version pinned in `package.json`.

```bash
pnpm install --frozen-lockfile
pnpm run package:ego
pnpm run audit:ego
```

## Clipboard and optional network access

- The description declares clipboard reads and writes. Both desktop actions, **Pin to Screen** and **Screenshot Clipboard**, ship with empty shortcuts. Users can choose them from the top bar or assign shortcuts in Preferences. Reset removes the binding.
- Pinning from the desktop reads a clipboard image on request. During selection, F3 pins the selected pixels directly without reading or writing the clipboard. Copy commands write images, text or colors. Copying a saved path requires enabling that preference. There is no clipboard monitoring. The in-memory history contains only Snapin captures and clears on lock or disable.
- AI and image submission each default to off. Only the AI helper imports Soup. The user configures an endpoint and explicitly requests an action or a connection test. Vision actions require separate opt-in and send the redacted crop.

## Independent GJS processes

The five standalone scripts start with `#!@GJS@ -m`. The extension launches them on demand via `Gio.Subprocess` and `gjs -m`. Each launcher passes a callback to the shared I/O code, which checks cancellation before starting the process. Both GTK dialogs initialize their windows inside their own main functions.

| Launcher | Scripts and purpose |
| --- | --- |
| `platform/gnome50.js` | `helpers/text-dialog.js` and `helpers/save-dialog.js` keep GTK dialogs outside Shell. `helpers/render-worker.js` composites images off the main thread. |
| `platform/qr.js` | `helpers/qr-worker.js` uses `qr/decoder.js` and `qr/model.js` for offline scanning. |
| `platform/ai.js` | `helpers/ai-worker.js` handles the requested AI operation. |

All five import `helpers/stdio.js` for process communication. The recording session manages the optional ffmpeg process directly. The previous screencast worker has been removed. Tesseract is optional for OCR.

## File reads and lifecycle

- Board imports use bounded asynchronous reads. Manual language selection loads the installed gettext catalog asynchronously. Switching languages or disabling cancels pending Shell catalog reads.
- In `extension.js`, `disable()` calls `stop()`, which runs the overlay cleanup, releases the grab, destroys the actor and clears its reference. A guard prevents a synchronous destroy signal from closing the same overlay twice. Cleanup disconnects the OCR or QR key handler or releases the selection pixel cache. The extension disconnects settings signals and clears its settings reference on disable.
- `pnpm test:ego` exercises the store archive in an isolated GNOME Shell session, including disabling during a selection, changing languages, binding and resetting shortcuts, and preserving clipboard contents.
