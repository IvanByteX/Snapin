import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export async function communicateSubprocess(
    argv: string[],
    stdinBytes: GLib.Bytes,
    cancel?: Gio.Cancellable,
): Promise<{exitCode: number; stdout: GLib.Bytes | null}> {
    if (cancel?.is_cancelled()) throw Error('Canceled');
    const proc = Gio.Subprocess.new(
        argv,
        Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE,
    );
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

export async function streamSubprocessLines(
    argv: string[],
    stdinBytes: GLib.Bytes,
    onLine: (line: string) => void,
    cancel?: Gio.Cancellable,
): Promise<{exitCode: number}> {
    if (cancel?.is_cancelled()) throw Error('Canceled');
    const proc = Gio.Subprocess.new(
        argv,
        Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE,
    );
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
