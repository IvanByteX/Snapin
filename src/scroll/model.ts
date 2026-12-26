export const SCROLL_LIMITS = {
    maxFrames: 40,
    maxHeight: 16384,
    maxPixels: 24_000_000,
    maxMad: 8.0,
    minOverlapPx: 24,
    maxOverlapPx: 96,
    stickyRowMad: 2.5,
    unchangedFrameMad: 1.5,
    minVerticalVariance: 4.0,
    ambiguityGapPx: 8,
    ambiguityMadDelta: 2.0,
    ambiguityMaxMad: 6.0,
} as const;

export interface RgbaFrame {
    width: number;
    height: number;
    data: Uint8Array;
    rowstride?: number;
}

export type OverlapResult =
    | {status: 'unchanged'}
    | {status: 'match'; delta: number; topSticky: number; bottomSticky: number; overlap: number; mad: number}
    | {status: 'ambiguous'}
    | {status: 'no_match'};

export type StitchStepResult =
    | {status: 'init'; frameCount: number; totalHeight: number}
    | {status: 'appended'; delta: number; frameCount: number; totalHeight: number}
    | {status: 'unchanged'; frameCount: number; totalHeight: number}
    | {status: 'ambiguous'; frameCount: number; totalHeight: number}
    | {status: 'no_match'; frameCount: number; totalHeight: number}
    | {status: 'limit_reached'; frameCount: number; totalHeight: number};

function strideOf(frame: RgbaFrame): number {
    return frame.rowstride ?? frame.width * 4;
}

export function packRgba(frame: RgbaFrame): RgbaFrame {
    const tight = frame.width * 4;
    const stride = strideOf(frame);
    if (stride === tight && frame.data.length === tight * frame.height) {
        return {width: frame.width, height: frame.height, data: frame.data.slice(), rowstride: tight};
    }
    const out = new Uint8Array(tight * frame.height);
    for (let y = 0; y < frame.height; y++) {
        out.set(frame.data.subarray(y * stride, y * stride + tight), y * tight);
    }
    return {width: frame.width, height: frame.height, data: out, rowstride: tight};
}

function sampleBounds(width: number): {x0: number; x1: number; stepX: number} {
    // Ignore thin overlay scrollbars on the extreme edges during overlap matching.
    const margin = width >= 120 ? Math.min(24, Math.floor(width * 0.06)) : 0;
    const x0 = margin;
    const x1 = Math.max(x0 + 1, width - margin);
    const span = x1 - x0;
    const stepX = Math.max(1, Math.floor(span / 96));
    return {x0, x1, stepX};
}

function rowMad(
    a: Uint8Array,
    aStride: number,
    ay: number,
    b: Uint8Array,
    bStride: number,
    by: number,
    x0: number,
    x1: number,
    stepX: number,
): number {
    const ao = ay * aStride;
    const bo = by * bStride;
    const span = x1 - x0;
    // Tile-trimmed MAD (5 horizontal bands, drop worst 20% band) rejects blinking cursors
    // or small animated icons inside an otherwise matching overlap band.
    if (span >= 80 && stepX > 0) {
        const tileScores = [0, 0, 0, 0, 0];
        const tileCounts = [0, 0, 0, 0, 0];
        for (let x = x0; x < x1; x += stepX) {
            const tile = Math.min(4, Math.floor(((x - x0) * 5) / span));
            const ai = ao + x * 4;
            const bi = bo + x * 4;
            tileScores[tile] +=
                Math.abs(a[ai] - b[bi]) +
                Math.abs(a[ai + 1] - b[bi + 1]) +
                Math.abs(a[ai + 2] - b[bi + 2]);
            tileCounts[tile] += 3;
        }
        const avgs: number[] = [];
        for (let t = 0; t < 5; t++) {
            if (tileCounts[t] > 0) avgs.push(tileScores[t] / tileCounts[t]);
        }
        if (avgs.length >= 4) {
            avgs.sort((u, v) => u - v);
            let keepSum = 0;
            const keep = avgs.length - 1;
            for (let t = 0; t < keep; t++) keepSum += avgs[t];
            return keepSum / keep;
        }
    }
    let sum = 0;
    let count = 0;
    for (let x = x0; x < x1; x += stepX) {
        const ai = ao + x * 4;
        const bi = bo + x * 4;
        sum +=
            Math.abs(a[ai] - b[bi]) +
            Math.abs(a[ai + 1] - b[bi + 1]) +
            Math.abs(a[ai + 2] - b[bi + 2]);
        count += 3;
    }
    return count > 0 ? sum / count : 0;
}

export type ScrollAxis = 'vertical' | 'horizontal';

export function transposeRgba(frame: RgbaFrame): RgbaFrame {
    const src = packRgba(frame);
    const outW = src.height;
    const outH = src.width;
    const out = new Uint8Array(outW * outH * 4);
    for (let y = 0; y < src.height; y++) {
        for (let x = 0; x < src.width; x++) {
            const si = (y * src.width + x) * 4;
            const di = (x * outW + y) * 4;
            out[di] = src.data[si];
            out[di + 1] = src.data[si + 1];
            out[di + 2] = src.data[si + 2];
            out[di + 3] = src.data[si + 3];
        }
    }
    return {width: outW, height: outH, data: out, rowstride: outW * 4};
}

function regionVerticalVariance(
    buf: Uint8Array,
    stride: number,
    yStart: number,
    yEnd: number,
    x0: number,
    x1: number,
    stepX: number,
): number {
    const span = yEnd - yStart;
    if (span < 2) return 0;
    const refA = yStart;
    const refB = yStart + Math.floor(span / 2);
    let sumDiff = 0;
    let rows = 0;
    const stepY = Math.max(1, Math.floor(span / 32));
    for (let y = yStart; y < yEnd; y += stepY) {
        sumDiff += Math.max(
            rowMad(buf, stride, y, buf, stride, refA, x0, x1, stepX),
            rowMad(buf, stride, y, buf, stride, refB, x0, x1, stepX),
        );
        rows++;
    }
    return rows > 0 ? sumDiff / rows : 0;
}

export function detectStickyBands(
    prev: RgbaFrame,
    next: RgbaFrame,
): {topSticky: number; bottomSticky: number; unchanged: boolean} {
    const {width, height} = prev;
    const aStride = strideOf(prev);
    const bStride = strideOf(next);
    const {x0, x1, stepX} = sampleBounds(width);

    let totalDiff = 0;
    let sampled = 0;
    const wholeStepY = Math.max(1, Math.floor(height / 64));
    for (let y = 0; y < height; y += wholeStepY) {
        totalDiff += rowMad(prev.data, aStride, y, next.data, bStride, y, x0, x1, stepX);
        sampled++;
    }
    if (sampled > 0 && totalDiff / sampled <= SCROLL_LIMITS.unchangedFrameMad) {
        return {topSticky: 0, bottomSticky: 0, unchanged: true};
    }

    const maxTop = Math.floor(height * 0.35);
    let topSticky = 0;
    while (
        topSticky < maxTop &&
        rowMad(prev.data, aStride, topSticky, next.data, bStride, topSticky, x0, x1, stepX) <=
            SCROLL_LIMITS.stickyRowMad
    ) {
        topSticky++;
    }

    const maxBottom = Math.floor(height * 0.25);
    let bottomSticky = 0;
    while (
        bottomSticky < maxBottom &&
        height - 1 - bottomSticky > topSticky &&
        rowMad(
            prev.data,
            aStride,
            height - 1 - bottomSticky,
            next.data,
            bStride,
            height - 1 - bottomSticky,
            x0,
            x1,
            stepX,
        ) <= SCROLL_LIMITS.stickyRowMad
    ) {
        bottomSticky++;
    }

    return {topSticky, bottomSticky, unchanged: false};
}

export function findScrollOverlap(
    prev: RgbaFrame,
    next: RgbaFrame,
    fixedBands?: {topSticky?: number; bottomSticky?: number},
): OverlapResult {
    if (prev.width !== next.width || prev.height !== next.height || prev.width <= 0 || prev.height <= 0)
        return {status: 'no_match'};

    const {width, height} = prev;
    const detected = detectStickyBands(prev, next);
    if (detected.unchanged) return {status: 'unchanged'};

    const topSticky = Math.max(fixedBands?.topSticky ?? 0, detected.topSticky);
    const bottomSticky = Math.max(fixedBands?.bottomSticky ?? 0, detected.bottomSticky);
    const viewTop = topSticky;
    const viewBottom = height - bottomSticky;
    const viewH = viewBottom - viewTop;
    const minOverlap = Math.min(
        SCROLL_LIMITS.maxOverlapPx,
        Math.max(SCROLL_LIMITS.minOverlapPx, Math.floor(viewH * 0.2)),
    );
    if (viewH <= minOverlap + 2) return {status: 'no_match'};

    const maxDelta = viewH - minOverlap;
    const aStride = strideOf(prev);
    const bStride = strideOf(next);
    const {x0, x1, stepX} = sampleBounds(width);

    const overlapMad = (delta: number, stepY: number): number => {
        const overlap = viewH - delta;
        let sum = 0;
        let count = 0;
        for (let dy = 0; dy < overlap; dy += stepY) {
            sum += rowMad(
                prev.data,
                aStride,
                viewTop + delta + dy,
                next.data,
                bStride,
                viewTop + dy,
                x0,
                x1,
                stepX,
            );
            count++;
        }
        return count > 0 ? sum / count : 255;
    };

    const coarseStep = maxDelta > 240 ? 2 : 1;
    const coarseY = viewH > 300 ? 2 : 1;
    const scores: {delta: number; mad: number}[] = [];
    for (let d = 1; d <= maxDelta; d += coarseStep) {
        scores.push({delta: d, mad: overlapMad(d, coarseY)});
    }
    scores.sort((u, v) => u.mad - v.mad);
    if (!scores.length) return {status: 'no_match'};

    // Refine top distinct coarse candidates with exact row stride 1.
    const distinct: number[] = [];
    for (const s of scores) {
        if (distinct.every(d => Math.abs(d - s.delta) >= SCROLL_LIMITS.ambiguityGapPx)) {
            distinct.push(s.delta);
            if (distinct.length >= 4) break;
        }
    }

    const refined: {delta: number; mad: number}[] = [];
    for (const center of distinct) {
        let bestD = center;
        let bestM = 255;
        const lo = Math.max(1, center - coarseStep);
        const hi = Math.min(maxDelta, center + coarseStep);
        for (let d = lo; d <= hi; d++) {
            const m = overlapMad(d, 1);
            if (m < bestM) {
                bestM = m;
                bestD = d;
            }
        }
        refined.push({delta: bestD, mad: bestM});
    }
    refined.sort((u, v) => u.mad - v.mad);

    const best = refined[0];
    if (!best || best.mad > SCROLL_LIMITS.maxMad) return {status: 'no_match'};

    const overlap = viewH - best.delta;
    const variance = regionVerticalVariance(
        next.data,
        bStride,
        viewTop,
        viewTop + overlap,
        x0,
        x1,
        stepX,
    );
    if (variance < SCROLL_LIMITS.minVerticalVariance) return {status: 'ambiguous'};

    const competitor = refined.find(
        cand => Math.abs(cand.delta - best.delta) >= SCROLL_LIMITS.ambiguityGapPx,
    );
    if (
        competitor &&
        competitor.mad <= SCROLL_LIMITS.ambiguityMaxMad &&
        competitor.mad - best.mad <= SCROLL_LIMITS.ambiguityMadDelta
    ) {
        return {status: 'ambiguous'};
    }

    return {
        status: 'match',
        delta: best.delta,
        topSticky,
        bottomSticky,
        overlap,
        mad: best.mad,
    };
}

export function nextSampleIntervalMs(status: StitchStepResult['status'], unchangedStreak: number): number {
    switch (status) {
        case 'init':
        case 'appended':
            return 220;
        case 'unchanged':
            return unchangedStreak >= 3 ? 520 : 350;
        case 'no_match':
        case 'ambiguous':
            return 260;
        case 'limit_reached':
            return 0;
    }
}

interface StitchUndoEntry {
    prevLastFrame: RgbaFrame;
    prevFooter: {height: number; data: Uint8Array} | null;
    prevFirstChunk?: {height: number; data: Uint8Array};
    prevBodyHeight: number;
    prevLockedBands: boolean;
    prevTopSticky: number;
    prevBottomSticky: number;
}

const MAX_UNDO_STEPS = 8;

export class ScrollStitcher {
    private width = 0;
    private frameHeight = 0;
    private chunks: {height: number; data: Uint8Array}[] = [];
    private bodyHeight = 0;
    private footer: {height: number; data: Uint8Array} | null = null;
    private lastFrame: RgbaFrame | null = null;
    private topSticky = 0;
    private bottomSticky = 0;
    private lockedBands = false;
    private frames = 0;
    private undoStack: StitchUndoEntry[] = [];

    constructor(
        private readonly limits: {maxFrames: number; maxHeight: number; maxPixels: number} = SCROLL_LIMITS,
    ) {}

    get frameCount(): number {
        return this.frames;
    }

    get totalHeight(): number {
        return this.bodyHeight + (this.footer?.height ?? 0);
    }

    get dimensions(): {width: number; height: number} {
        return {width: this.width, height: this.totalHeight};
    }

    get canUndo(): boolean {
        return this.undoStack.length > 0 && this.frames > 1;
    }

    addFrame(raw: RgbaFrame): StitchStepResult {
        const packed = packRgba(raw);
        if (!this.lastFrame) {
            if (packed.width * packed.height > this.limits.maxPixels || packed.height > this.limits.maxHeight) {
                return {status: 'limit_reached', frameCount: 0, totalHeight: 0};
            }
            this.width = packed.width;
            this.frameHeight = packed.height;
            this.chunks = [{height: packed.height, data: packed.data}];
            this.bodyHeight = packed.height;
            this.lastFrame = packed;
            this.frames = 1;
            return {status: 'init', frameCount: 1, totalHeight: this.totalHeight};
        }

        if (packed.width !== this.width || packed.height !== this.frameHeight) {
            return {status: 'no_match', frameCount: this.frames, totalHeight: this.totalHeight};
        }

        const match = findScrollOverlap(
            this.lastFrame,
            packed,
            this.lockedBands ? {topSticky: this.topSticky, bottomSticky: this.bottomSticky} : undefined,
        );
        if (match.status !== 'match') {
            return {status: match.status, frameCount: this.frames, totalHeight: this.totalHeight};
        }

        const tight = this.width * 4;
        const effectiveBottom = this.lockedBands ? this.bottomSticky : match.bottomSticky;
        const nextTotalHeight =
            (this.lockedBands ? this.bodyHeight : this.bodyHeight - effectiveBottom) +
            match.delta +
            effectiveBottom;

        if (
            this.frames >= this.limits.maxFrames ||
            nextTotalHeight > this.limits.maxHeight ||
            this.width * nextTotalHeight > this.limits.maxPixels
        ) {
            return {status: 'limit_reached', frameCount: this.frames, totalHeight: this.totalHeight};
        }

        const undoEntry: StitchUndoEntry = {
            prevLastFrame: this.lastFrame,
            prevFooter: this.footer,
            prevFirstChunk: !this.lockedBands && effectiveBottom > 0 ? this.chunks[0] : undefined,
            prevBodyHeight: this.bodyHeight,
            prevLockedBands: this.lockedBands,
            prevTopSticky: this.topSticky,
            prevBottomSticky: this.bottomSticky,
        };
        this.undoStack.push(undoEntry);
        if (this.undoStack.length > MAX_UNDO_STEPS) this.undoStack.shift();

        if (!this.lockedBands) {
            this.topSticky = match.topSticky;
            this.bottomSticky = effectiveBottom;
            this.lockedBands = true;
            if (effectiveBottom > 0) {
                const first = this.chunks[0];
                const keepHeight = first.height - effectiveBottom;
                this.chunks[0] = {
                    height: keepHeight,
                    data: first.data.slice(0, keepHeight * tight),
                };
                this.bodyHeight = keepHeight;
            }
        }

        const stripEnd = this.frameHeight - this.bottomSticky;
        const stripStart = stripEnd - match.delta;
        const stripData = packed.data.slice(stripStart * tight, stripEnd * tight);
        this.chunks.push({height: match.delta, data: stripData});
        this.bodyHeight += match.delta;

        if (this.bottomSticky > 0) {
            this.footer = {
                height: this.bottomSticky,
                data: packed.data.slice(stripEnd * tight, this.frameHeight * tight),
            };
        }
        this.lastFrame = packed;
        this.frames++;
        return {status: 'appended', delta: match.delta, frameCount: this.frames, totalHeight: this.totalHeight};
    }

    undoLast(): {undone: boolean; frameCount: number; totalHeight: number} {
        const entry = this.undoStack.pop();
        if (!entry || this.frames <= 1 || this.chunks.length <= 1) {
            return {undone: false, frameCount: this.frames, totalHeight: this.totalHeight};
        }
        this.chunks.pop();
        if (entry.prevFirstChunk) this.chunks[0] = entry.prevFirstChunk;
        this.lastFrame = entry.prevLastFrame;
        this.footer = entry.prevFooter;
        this.bodyHeight = entry.prevBodyHeight;
        this.lockedBands = entry.prevLockedBands;
        this.topSticky = entry.prevTopSticky;
        this.bottomSticky = entry.prevBottomSticky;
        this.frames--;
        return {undone: true, frameCount: this.frames, totalHeight: this.totalHeight};
    }

    finalize(): RgbaFrame | null {
        if (!this.frames || !this.width || !this.totalHeight) return null;
        const tight = this.width * 4;
        const out = new Uint8Array(tight * this.totalHeight);
        let offset = 0;
        for (const chunk of this.chunks) {
            out.set(chunk.data, offset);
            offset += chunk.data.length;
        }
        if (this.footer) out.set(this.footer.data, offset);
        return {width: this.width, height: this.totalHeight, data: out, rowstride: tight};
    }

    reset(): void {
        this.width = 0;
        this.frameHeight = 0;
        this.chunks = [];
        this.bodyHeight = 0;
        this.footer = null;
        this.lastFrame = null;
        this.topSticky = 0;
        this.bottomSticky = 0;
        this.lockedBands = false;
        this.frames = 0;
        this.undoStack = [];
    }
}

export class HorizontalScrollStitcher {
    private readonly inner = new ScrollStitcher();

    get frameCount(): number {
        return this.inner.frameCount;
    }

    get totalWidth(): number {
        return this.inner.totalHeight;
    }

    get canUndo(): boolean {
        return this.inner.canUndo;
    }

    addFrame(frame: RgbaFrame): StitchStepResult {
        return this.inner.addFrame(transposeRgba(frame));
    }

    undoLast(): {undone: boolean; frameCount: number; totalWidth: number} {
        const res = this.inner.undoLast();
        return {undone: res.undone, frameCount: res.frameCount, totalWidth: res.totalHeight};
    }

    finalize(): RgbaFrame | null {
        const built = this.inner.finalize();
        return built ? transposeRgba(built) : null;
    }

    reset(): void {
        this.inner.reset();
    }
}
