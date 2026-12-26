import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {
    buildFfmpegGifArgs,
    buildFfmpegMp4Args,
    isSafeRuntimeBufferPath,
    type ScreencastFormat,
} from '../screencast/model.js';
import {readStdinText, writeStdoutText} from './stdio.js';

interface WorkerSpec {
    action: 'probe' | 'transcode';
    format?: ScreencastFormat;
    inputPath?: string;
    outputPath?: string;
    fps?: number;
}

interface WorkerResult {
    status: 'ok' | 'missing_ffmpeg' | 'invalid_path' | 'failed';
    hasFfmpeg?: boolean;
    outputPath?: string;
}

async function runFfmpeg(argv: string[]): Promise<number> {
    const proc = Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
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
    return proc.get_if_exited() ? proc.get_exit_status() : -1;
}

try {
    const spec = JSON.parse(await readStdinText()) as WorkerSpec;
    const ffmpegPath = GLib.find_program_in_path('ffmpeg');
    if (spec.action === 'probe') {
        await writeStdoutText(JSON.stringify({status: 'ok', hasFfmpeg: Boolean(ffmpegPath)} satisfies WorkerResult));
    } else if (!ffmpegPath) {
        await writeStdoutText(JSON.stringify({status: 'missing_ffmpeg', hasFfmpeg: false} satisfies WorkerResult));
    } else {
        const runtimeDir = GLib.get_user_runtime_dir();
        if (
            !spec.inputPath ||
            !spec.outputPath ||
            !isSafeRuntimeBufferPath(spec.inputPath, runtimeDir) ||
            !isSafeRuntimeBufferPath(spec.outputPath, runtimeDir)
        ) {
            await writeStdoutText(JSON.stringify({status: 'invalid_path'} satisfies WorkerResult));
        } else {
            const fps = spec.fps ?? 15;
            const argv =
                spec.format === 'mp4'
                    ? buildFfmpegMp4Args(spec.inputPath, spec.outputPath, fps)
                    : buildFfmpegGifArgs(spec.inputPath, spec.outputPath, fps);
            const code = await runFfmpeg(argv);
            await writeStdoutText(
                JSON.stringify(
                    code === 0
                        ? ({status: 'ok', outputPath: spec.outputPath} satisfies WorkerResult)
                        : ({status: 'failed'} satisfies WorkerResult),
                ),
            );
        }
    }
} catch {
    try {
        await writeStdoutText(JSON.stringify({status: 'failed'} satisfies WorkerResult));
    } catch {
        // Ignore broken stdout on abrupt cancellation.
    }
}
