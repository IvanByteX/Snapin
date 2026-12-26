import type {RgbaFrame} from '../scroll/model.js';

export type StitchDirection = 'vertical' | 'horizontal';

const MAX_COMBINED_PIXELS = 24_000_000;
const MAX_COMBINED_DIM = 16_384;

export function stitchImagesRgba(
    frames: readonly RgbaFrame[],
    direction: StitchDirection,
    gap = 16,
    background: readonly [number, number, number, number] = [24, 28, 36, 255],
): RgbaFrame | null {
    if (frames.length < 2) return null;
    const g = Math.max(0, Math.round(gap));
    const width =
        direction === 'horizontal'
            ? frames.reduce((sum, f) => sum + f.width, 0) + g * (frames.length - 1)
            : Math.max(...frames.map(f => f.width));
    const height =
        direction === 'vertical'
            ? frames.reduce((sum, f) => sum + f.height, 0) + g * (frames.length - 1)
            : Math.max(...frames.map(f => f.height));

    if (width <= 0 || height <= 0 || width > MAX_COMBINED_DIM || height > MAX_COMBINED_DIM) return null;
    if (width * height > MAX_COMBINED_PIXELS) return null;

    const data = new Uint8Array(width * height * 4);
    const [br, bg, bb, ba] = background;
    for (let i = 0; i < data.length; i += 4) {
        data[i] = br;
        data[i + 1] = bg;
        data[i + 2] = bb;
        data[i + 3] = ba;
    }

    let offset = 0;
    for (const f of frames) {
        const dstX = direction === 'horizontal' ? offset : Math.floor((width - f.width) / 2);
        const dstY = direction === 'vertical' ? offset : Math.floor((height - f.height) / 2);
        const srcStride = f.rowstride ?? f.width * 4;
        const rowBytes = f.width * 4;
        for (let y = 0; y < f.height; y++) {
            const srcStart = y * srcStride;
            const dstStart = ((dstY + y) * width + dstX) * 4;
            data.set(f.data.subarray(srcStart, srcStart + rowBytes), dstStart);
        }
        offset += (direction === 'horizontal' ? f.width : f.height) + g;
    }

    return {width, height, rowstride: width * 4, data};
}
