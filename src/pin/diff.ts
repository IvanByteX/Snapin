import {clamp} from '../capture/geometry.js';
import type {RgbaFrame} from '../scroll/model.js';

export interface PixelDiffResult {
    width: number;
    height: number;
    rgba: Uint8Array;
    changedPixels: number;
    totalPixels: number;
    changeRatio: number;
}

// Pure TypeScript per-pixel A/B diff heatmap generator for visual UI/document comparison.
export function computePixelDiffRgba(
    frameA: RgbaFrame,
    frameB: RgbaFrame,
    threshold = 12,
): PixelDiffResult {
    const width = Math.max(frameA.width, frameB.width);
    const height = Math.max(frameA.height, frameB.height);
    const totalPixels = width * height;
    const rgba = new Uint8Array(totalPixels * 4);
    const thr = Math.max(1, Math.round(threshold));
    const strideA = frameA.rowstride ?? frameA.width * 4;
    const strideB = frameB.rowstride ?? frameB.width * 4;
    let changedPixels = 0;

    for (let y = 0; y < height; y++) {
        const inA = y < frameA.height;
        const inB = y < frameB.height;
        const rowA = y * strideA;
        const rowB = y * strideB;
        for (let x = 0; x < width; x++) {
            const dst = (y * width + x) * 4;
            const hasA = inA && x < frameA.width;
            const hasB = inB && x < frameB.width;
            if (!hasA || !hasB) {
                rgba[dst] = 255;
                rgba[dst + 1] = 46;
                rgba[dst + 2] = 136;
                rgba[dst + 3] = 235;
                changedPixels++;
                continue;
            }
            const idxA = rowA + x * 4;
            const idxB = rowB + x * 4;
            const dr = Math.abs(frameA.data[idxA] - frameB.data[idxB]);
            const dg = Math.abs(frameA.data[idxA + 1] - frameB.data[idxB + 1]);
            const db = Math.abs(frameA.data[idxA + 2] - frameB.data[idxB + 2]);
            const da = Math.abs(frameA.data[idxA + 3] - frameB.data[idxB + 3]);
            if (dr > thr || dg > thr || db > thr || da > thr) {
                rgba[dst] = 255;
                rgba[dst + 1] = 46;
                rgba[dst + 2] = 136;
                rgba[dst + 3] = 255;
                changedPixels++;
            } else {
                const luma = Math.round(
                    0.299 * frameB.data[idxB] +
                        0.587 * frameB.data[idxB + 1] +
                        0.114 * frameB.data[idxB + 2],
                );
                const dimmed = Math.round(luma * 0.45);
                rgba[dst] = dimmed;
                rgba[dst + 1] = dimmed;
                rgba[dst + 2] = dimmed;
                rgba[dst + 3] = 255;
            }
        }
    }

    return {
        width,
        height,
        rgba,
        changedPixels,
        totalPixels,
        changeRatio: totalPixels > 0 ? changedPixels / totalPixels : 0,
    };
}

// Composes a side-by-side interactive A/B wipe image at splitRatio in [0, 1].
export function composeWipeRgba(
    frameA: RgbaFrame,
    frameB: RgbaFrame,
    splitRatio = 0.5,
    showDiff = false,
): RgbaFrame {
    if (showDiff) {
        const diff = computePixelDiffRgba(frameA, frameB);
        return {width: diff.width, height: diff.height, data: diff.rgba, rowstride: diff.width * 4};
    }
    const width = Math.max(frameA.width, frameB.width);
    const height = Math.max(frameA.height, frameB.height);
    const data = new Uint8Array(width * height * 4);
    const splitX = Math.round(clamp(splitRatio, 0, 1) * width);
    const strideA = frameA.rowstride ?? frameA.width * 4;
    const strideB = frameB.rowstride ?? frameB.width * 4;

    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const dst = (y * width + x) * 4;
            if (Math.abs(x - splitX) <= 1) {
                data[dst] = 56;
                data[dst + 1] = 189;
                data[dst + 2] = 248;
                data[dst + 3] = 255;
                continue;
            }
            const useA = x < splitX;
            const src = useA ? frameA : frameB;
            const srcStride = useA ? strideA : strideB;
            if (x < src.width && y < src.height) {
                const sIdx = y * srcStride + x * 4;
                data[dst] = src.data[sIdx];
                data[dst + 1] = src.data[sIdx + 1];
                data[dst + 2] = src.data[sIdx + 2];
                data[dst + 3] = src.data[sIdx + 3];
            } else {
                data[dst] = 17;
                data[dst + 1] = 22;
                data[dst + 2] = 31;
                data[dst + 3] = 255;
            }
        }
    }
    return {width, height, data, rowstride: width * 4};
}
