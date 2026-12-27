import {clamp} from '../capture/geometry.js';

export type ScreencastFormat = 'webm' | 'gif' | 'mp4';

export const SCREENCAST_FORMATS: readonly ScreencastFormat[] = ['webm', 'gif', 'mp4'] as const;

export const SCREENCAST_LIMITS = {
    minSeconds: 10,
    maxSeconds: 60,
    defaultSeconds: 30,
    minFps: 10,
    maxFps: 30,
    defaultFps: 15,
    maxBytes: 48 * 1024 * 1024,
} as const;

export function normalizeScreencastFormat(raw: string): ScreencastFormat {
    const clean = raw.trim().toLowerCase();
    if (clean === 'gif' || clean === 'mp4') return clean;
    return 'webm';
}

export function clampScreencastDuration(seconds: number): number {
    if (!Number.isFinite(seconds)) return SCREENCAST_LIMITS.defaultSeconds;
    return Math.round(clamp(seconds, SCREENCAST_LIMITS.minSeconds, SCREENCAST_LIMITS.maxSeconds));
}

export function clampScreencastFps(fps: number): number {
    if (!Number.isFinite(fps)) return SCREENCAST_LIMITS.defaultFps;
    return Math.round(clamp(fps, SCREENCAST_LIMITS.minFps, SCREENCAST_LIMITS.maxFps));
}

export function formatRecordingClock(elapsedSec: number, maxSec: number): string {
    const fmt = (s: number) => {
        const clamped = Math.max(0, Math.floor(s));
        const mm = String(Math.floor(clamped / 60)).padStart(2, '0');
        const ss = String(clamped % 60).padStart(2, '0');
        return `${mm}:${ss}`;
    };
    return `${fmt(elapsedSec)} / ${fmt(maxSec)}`;
}

// High-quality 2-pass palettegen/paletteuse filtergraph for sharp UI GIFs.
export function buildFfmpegGifArgs(inputPath: string, outputPath: string, fps: number): string[] {
    const safeFps = clampScreencastFps(fps);
    return [
        'ffmpeg',
        '-y',
        '-i',
        inputPath,
        '-vf',
        `fps=${safeFps},scale=iw:ih:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3`,
        '-loop',
        '0',
        outputPath,
    ];
}

export function buildFfmpegMp4Args(inputPath: string, outputPath: string, fps: number): string[] {
    const safeFps = clampScreencastFps(fps);
    return [
        'ffmpeg',
        '-y',
        '-i',
        inputPath,
        '-r',
        String(safeFps),
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        outputPath,
    ];
}

export function detectRecordedFormat(filePath: string): 'webm' | 'mp4' {
    return /\.mp4$/i.test(filePath.trim()) ? 'mp4' : 'webm';
}

export function buildTranscodeOutputPath(inputPath: string, targetFormat: ScreencastFormat): string {
    const stem = inputPath.replace(/\.[^./]+$/, '');
    return `${stem}-out.${targetFormat}`;
}

export function buildFfmpegWebmArgs(inputPath: string, outputPath: string, fps: number): string[] {
    const safeFps = clampScreencastFps(fps);
    return [
        'ffmpeg',
        '-y',
        '-i',
        inputPath,
        '-r',
        String(safeFps),
        '-c:v',
        'libvpx',
        '-b:v',
        '1M',
        '-an',
        outputPath,
    ];
}

// Strict containment guard: Snapin only writes/unlinks ephemeral recording buffers
// inside $XDG_RUNTIME_DIR/snapin-rec/ (tmpfs), never touching $HOME silently.
export function isSafeRuntimeBufferPath(filePath: string, runtimeDir: string): boolean {
    if (!filePath || !runtimeDir) return false;
    if (filePath.includes('..') || filePath.includes('\0')) return false;
    const base = runtimeDir.replace(/\/+$/, '') + '/snapin-rec/';
    return filePath.startsWith(base) && filePath.length > base.length;
}
