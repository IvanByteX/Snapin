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
