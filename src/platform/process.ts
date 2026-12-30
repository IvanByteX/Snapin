import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export async function runCancellableSubprocess(
    argv: string[],
    cancel?: Gio.Cancellable,
): Promise<{exitCode: number}> {
    if (cancel?.is_cancelled()) throw Error('Canceled');
    const proc = Gio.Subprocess.new(
        argv,
        Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE,
    );
    const signal = cancel?.connect(() => proc.force_exit());
    try {
        // Wait for actual process exit even when cancelled so callers can safely unlink temp files.
        await new Promise<void>((resolve, reject) => {
            proc.wait_async(null, (_, res) => {
                try {
                    proc.wait_finish(res);
                    resolve();
                } catch (e) {
                    reject(e);
                }
            });
        });
        return {exitCode: proc.get_if_exited() ? proc.get_exit_status() : -1};
    } finally {
        if (signal) cancel?.disconnect(signal);
    }
}

// Keep the GJS entry point visible at each call site. Launch only after the
// cancellation check so a cancelled request never creates a child process.
type LaunchHelper = (flags: Gio.SubprocessFlags) => Gio.Subprocess;
const HELPER_FLAGS =
    Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE;

export async function communicateSubprocess(
    launch: LaunchHelper,
    stdinBytes: GLib.Bytes,
    cancel?: Gio.Cancellable,
): Promise<{exitCode: number; stdout: GLib.Bytes | null}> {
    if (cancel?.is_cancelled()) throw Error('Canceled');
    const proc = launch(HELPER_FLAGS);
    // Cancelling pipe I/O alone leaves GTK dialogs and their screenshot data alive.
    const signal = cancel?.connect(() => proc.force_exit());
    try {
        const stdout = await new Promise<GLib.Bytes | null>((resolve, reject) => {
            proc.communicate_async(stdinBytes, cancel ?? null, (_, res) => {
                try {
                    const [, out] = proc.communicate_finish(res);
                    resolve(out);
                } catch (e) {
                    reject(e);
                }
            });
        });
        return {exitCode: proc.get_if_exited() ? proc.get_exit_status() : -1, stdout};
    } finally {
        if (signal) cancel?.disconnect(signal);
    }
}

export async function communicateSubprocessBounded(
    argv: string[],
    stdinBytes: GLib.Bytes,
    maxStdoutBytes: number,
    cancel?: Gio.Cancellable,
): Promise<{exitCode: number; stdout: GLib.Bytes | null; truncated: boolean}> {
    if (cancel?.is_cancelled()) throw Error('Canceled');
    const proc = Gio.Subprocess.new(
        argv,
        Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE,
    );
    const localCancel = new Gio.Cancellable();
    const signal = cancel?.connect(() => {
        localCancel.cancel();
        proc.force_exit();
    });
    let truncated = false;
    try {
        const stdin = proc.get_stdin_pipe();
        const stdout = proc.get_stdout_pipe();
        if (!stdin || !stdout) throw Error('Subprocess pipes unavailable');

        const writeDone = (async () => {
            try {
                const rawIn = stdinBytes.get_data();
                if (rawIn && rawIn.length > 0) {
                    let offset = 0;
                    while (offset < rawIn.length && !localCancel.is_cancelled()) {
                        const chunk = GLib.Bytes.new(rawIn.subarray(offset));
                        const written = await new Promise<number>((resolve, reject) => {
                            stdin.write_bytes_async(chunk, GLib.PRIORITY_DEFAULT, localCancel, (_, res) => {
                                try {
                                    resolve(stdin.write_bytes_finish(res));
                                } catch (e) {
                                    reject(e);
                                }
                            });
                        });
                        if (written <= 0) break;
                        offset += written;
                    }
                }
            } catch {
                // Ignore broken pipe when child exits early or output limit triggers force_exit.
            } finally {
                await new Promise<void>(resolve => {
                    stdin.close_async(GLib.PRIORITY_DEFAULT, null, (_, res) => {
                        try {
                            stdin.close_finish(res);
                        } catch {
                            // Ignore close cleanup error.
                        }
                        resolve();
                    });
                });
            }
        })();

        const chunks: Uint8Array[] = [];
        let total = 0;
        const readDone = (async () => {
            while (!localCancel.is_cancelled()) {
                const chunk = await new Promise<GLib.Bytes>((resolve, reject) => {
                    stdout.read_bytes_async(65536, GLib.PRIORITY_DEFAULT, localCancel, (_, res) => {
                        try {
                            resolve(stdout.read_bytes_finish(res));
                        } catch (e) {
                            reject(e);
                        }
                    });
                });
                const size = chunk.get_size();
                if (size === 0) break;
                total += size;
                if (total > maxStdoutBytes) {
                    truncated = true;
                    localCancel.cancel();
                    proc.force_exit();
                    break;
                }
                const data = chunk.get_data();
                if (data && data.length > 0) chunks.push(data.slice());
            }
        })();

        await Promise.allSettled([writeDone, readDone]);
        await new Promise<void>(resolve => {
            proc.wait_async(null, (_, res) => {
                try {
                    proc.wait_finish(res);
                } catch {
                    // Ignore wait errors.
                }
                resolve();
            });
        });
        if (cancel?.is_cancelled()) throw Error('Canceled');
        if (truncated) return {exitCode: 0, stdout: null, truncated: true};
        const out = new Uint8Array(total);
        let offset = 0;
        for (const c of chunks) {
            out.set(c, offset);
            offset += c.length;
        }
        return {
            exitCode: proc.get_if_exited() ? proc.get_exit_status() : -1,
            stdout: GLib.Bytes.new(out),
            truncated: false,
        };
    } finally {
        if (signal) cancel?.disconnect(signal);
    }
}

export async function streamSubprocessLines(
    launch: LaunchHelper,
    stdinBytes: GLib.Bytes,
    onLine: (line: string) => void,
    cancel?: Gio.Cancellable,
): Promise<{exitCode: number}> {
    if (cancel?.is_cancelled()) throw Error('Canceled');
    const proc = launch(HELPER_FLAGS);
    const signal = cancel?.connect(() => proc.force_exit());
    try {
        const stdin = proc.get_stdin_pipe();
        const stdout = proc.get_stdout_pipe();
        if (!stdin || !stdout) throw Error('Subprocess pipes unavailable');

        const writeDone = (async () => {
            const rawIn = stdinBytes.get_data();
            if (rawIn && rawIn.length > 0) {
                let offset = 0;
                while (offset < rawIn.length && !cancel?.is_cancelled()) {
                    const chunk = GLib.Bytes.new(rawIn.subarray(offset));
                    const written = await new Promise<number>((resolve, reject) => {
                        stdin.write_bytes_async(chunk, GLib.PRIORITY_DEFAULT, cancel ?? null, (_, res) => {
                            try {
                                resolve(stdin.write_bytes_finish(res));
                            } catch (e) {
                                reject(e);
                            }
                        });
                    });
                    if (written <= 0) break;
                    offset += written;
                }
            }
            await new Promise<void>(resolve => {
                stdin.close_async(GLib.PRIORITY_DEFAULT, cancel ?? null, (_, res) => {
                    try {
                        stdin.close_finish(res);
                    } catch {
                        // Ignore close errors if canceled.
                    }
                    resolve();
                });
            });
        })();

        const reader = Gio.DataInputStream.new(stdout);
        const decoder = new TextDecoder();
        const readDone = (async () => {
            while (!cancel?.is_cancelled()) {
                const raw = await new Promise<Uint8Array | null>((resolve, reject) => {
                    reader.read_line_async(GLib.PRIORITY_DEFAULT, cancel ?? null, (_, res) => {
                        try {
                            const [bytes] = reader.read_line_finish(res);
                            resolve(bytes ?? null);
                        } catch (e) {
                            reject(e);
                        }
                    });
                });
                if (raw === null) break;
                onLine(decoder.decode(raw));
            }
        })();

        await Promise.all([writeDone, readDone]);
        await new Promise<void>(resolve => {
            proc.wait_async(cancel ?? null, (_, res) => {
                try {
                    proc.wait_finish(res);
                } catch {
                    // Ignore wait cancellation errors.
                }
                resolve();
            });
        });
        return {exitCode: proc.get_if_exited() ? proc.get_exit_status() : -1};
    } finally {
        if (signal) cancel?.disconnect(signal);
    }
}
