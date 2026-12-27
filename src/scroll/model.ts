export const SCROLL_LIMITS = {
    maxFrames: 40,
    maxHeight: 16384,
    maxPixels: 24_000_000,
    maxUndoBytes: 64 * 1024 * 1024,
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

export type ScrollAxis = 'vertical' | 'horizontal';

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

function sliceColumns(frame: RgbaFrame, xStart: number, xEnd: number): Uint8Array {
    const colW = xEnd - xStart;
    const stride = strideOf(frame);
    const rowBytes = colW * 4;
    const out = new Uint8Array(rowBytes * frame.height);
    const xOff = xStart * 4;
    for (let y = 0; y < frame.height; y++) {
        out.set(frame.data.subarray(y * stride + xOff, y * stride + xOff + rowBytes), y * rowBytes);
    }
    return out;
}

interface AxisSamplePlan {
    scrollLen: number;
    crossLen: number;
    aLineStep: number;
    bLineStep: number;
    tiles: number;
    channels: number;
    aOffsets: Int32Array;
    bOffsets: Int32Array;
    tileOf: Uint8Array;
    tileDenoms: Float64Array;
    totalDenom: number;
    nonEmptyTiles: number;
}

function sampleBounds(crossLen: number): {c0: number; c1: number; stepC: number} {
    // Ignore thin overlay scrollbars on the extreme edges during overlap matching.
    const margin = crossLen >= 120 ? Math.min(24, Math.floor(crossLen * 0.06)) : 0;
    const c0 = margin;
    const c1 = Math.max(c0 + 1, crossLen - margin);
    const span = c1 - c0;
    const stepC = Math.max(1, Math.floor(span / 96));
    return {c0, c1, stepC};
}

function buildSamplePlan(prev: RgbaFrame, next: RgbaFrame, axis: ScrollAxis): AxisSamplePlan {
    const aStride = strideOf(prev);
    const bStride = strideOf(next);
    const scrollLen = axis === 'vertical' ? prev.height : prev.width;
    const crossLen = axis === 'vertical' ? prev.width : prev.height;
    const aLineStep = axis === 'vertical' ? aStride : 4;
    const bLineStep = axis === 'vertical' ? bStride : 4;
    const aCrossStep = axis === 'vertical' ? 4 : aStride;
    const bCrossStep = axis === 'vertical' ? 4 : bStride;

    const {c0, c1, stepC} = sampleBounds(crossLen);
    const span = c1 - c0;
    const tiles = span >= 80 && stepC > 0 ? 5 : 1;
    const channels = tiles * 3;
    const nSamples = Math.ceil((c1 - c0) / stepC);
    const aOffsets = new Int32Array(nSamples);
    const bOffsets = new Int32Array(nSamples);
    const tileOf = new Uint8Array(nSamples);
    const tileDenoms = new Float64Array(tiles);

    let idx = 0;
    for (let c = c0; c < c1; c += stepC) {
        const tile = tiles === 5 ? Math.min(4, Math.floor(((c - c0) * 5) / span)) : 0;
        aOffsets[idx] = c * aCrossStep;
        bOffsets[idx] = c * bCrossStep;
        tileOf[idx] = tile;
        tileDenoms[tile] += 3;
        idx++;
    }
    let nonEmptyTiles = 0;
    for (let t = 0; t < tiles; t++) {
        if (tileDenoms[t] > 0) nonEmptyTiles++;
    }
    return {
        scrollLen,
        crossLen,
        aLineStep,
        bLineStep,
        tiles,
        channels,
        aOffsets,
        bOffsets,
        tileOf,
        tileDenoms,
        totalDenom: nSamples * 3,
        nonEmptyTiles,
    };
}

// Reusable scratch buffers for allocation-free tile-trimmed line MAD.
const _tileScores = new Float64Array(5);

function lineMad(
    a: Uint8Array,
    aLine: number,
    b: Uint8Array,
    bLine: number,
    plan: AxisSamplePlan,
    sameBufferBAsA = false,
): number {
    const ao = aLine * (sameBufferBAsA ? plan.bLineStep : plan.aLineStep);
    const bo = bLine * plan.bLineStep;
    const aOff = sameBufferBAsA ? plan.bOffsets : plan.aOffsets;
    const bOff = plan.bOffsets;
    const n = aOff.length;

    // Tile-trimmed MAD (5 cross-axis bands, drop worst 20% band) rejects blinking cursors
    // or small animated icons inside an otherwise matching overlap band.
    if (plan.tiles === 5 && plan.nonEmptyTiles >= 4) {
        _tileScores[0] = 0;
        _tileScores[1] = 0;
        _tileScores[2] = 0;
        _tileScores[3] = 0;
        _tileScores[4] = 0;
        const tileOf = plan.tileOf;
        for (let k = 0; k < n; k++) {
            const ai = ao + aOff[k];
            const bi = bo + bOff[k];
            let d0 = a[ai] - b[bi];
            if (d0 < 0) d0 = -d0;
            let d1 = a[ai + 1] - b[bi + 1];
            if (d1 < 0) d1 = -d1;
            let d2 = a[ai + 2] - b[bi + 2];
            if (d2 < 0) d2 = -d2;
            _tileScores[tileOf[k]] += d0 + d1 + d2;
        }
        const denoms = plan.tileDenoms;
        let sumAvg = 0;
        let worstAvg = -1;
        for (let t = 0; t < 5; t++) {
            const denom = denoms[t];
            if (denom > 0) {
                const avg = _tileScores[t] / denom;
                sumAvg += avg;
                if (avg > worstAvg) worstAvg = avg;
            }
        }
        return (sumAvg - worstAvg) / (plan.nonEmptyTiles - 1);
    }

    let sum = 0;
    for (let k = 0; k < n; k++) {
        const ai = ao + aOff[k];
        const bi = bo + bOff[k];
        let d0 = a[ai] - b[bi];
        if (d0 < 0) d0 = -d0;
        let d1 = a[ai + 1] - b[bi + 1];
        if (d1 < 0) d1 = -d1;
        let d2 = a[ai + 2] - b[bi + 2];
        if (d2 < 0) d2 = -d2;
        sum += d0 + d1 + d2;
    }
    return plan.totalDenom > 0 ? sum / plan.totalDenom : 0;
}

function buildLineSignatures(
    data: Uint8Array,
    viewTop: number,
    viewH: number,
    lineStep: number,
    offsets: Int32Array,
    plan: AxisSamplePlan,
): Float64Array {
    const {tiles, channels, tileOf, tileDenoms} = plan;
    const nSamples = offsets.length;
    const out = new Float64Array(viewH * channels);
    const invDenoms = new Float64Array(tiles);
    for (let t = 0; t < tiles; t++) {
        invDenoms[t] = tileDenoms[t] > 0 ? 1 / tileDenoms[t] : 0;
    }
    for (let y = 0; y < viewH; y++) {
        const lineBase = (viewTop + y) * lineStep;
        const dstBase = y * channels;
        for (let k = 0; k < nSamples; k++) {
            const p = lineBase + offsets[k];
            const dst = dstBase + tileOf[k] * 3;
            out[dst] += data[p];
            out[dst + 1] += data[p + 1];
            out[dst + 2] += data[p + 2];
        }
        for (let t = 0; t < tiles; t++) {
            const inv = invDenoms[t];
            const dst = dstBase + t * 3;
            out[dst] *= inv;
            out[dst + 1] *= inv;
            out[dst + 2] *= inv;
        }
    }
    return out;
}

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

function regionAxisVariance(
    buf: Uint8Array,
    start: number,
    end: number,
    plan: AxisSamplePlan,
): number {
    const span = end - start;
    if (span < 2) return 0;
    const refA = start;
    const refB = start + Math.floor(span / 2);
    let sumDiff = 0;
    let lines = 0;
    const step = Math.max(1, Math.floor(span / 32));
    for (let y = start; y < end; y += step) {
        sumDiff += Math.max(
            lineMad(buf, y, buf, refA, plan, true),
            lineMad(buf, y, buf, refB, plan, true),
        );
        lines++;
    }
    return lines > 0 ? sumDiff / lines : 0;
}

function averageLineDiffAtPhase(
    a: Uint8Array,
    b: Uint8Array,
    scrollLen: number,
    phase: number,
    step: number,
    plan: AxisSamplePlan,
): number {
    let totalDiff = 0;
    let sampled = 0;
    for (let y = phase; y < scrollLen; y += step) {
        totalDiff += lineMad(a, y, b, y, plan);
        sampled++;
    }
    return sampled > 0 ? totalDiff / sampled : 0;
}

export function detectStickyBands(
    prev: RgbaFrame,
    next: RgbaFrame,
    axis: ScrollAxis = 'vertical',
): {topSticky: number; bottomSticky: number; unchanged: boolean} {
    const plan = buildSamplePlan(prev, next, axis);
    return detectStickyBandsWithPlan(prev, next, plan);
}

function detectStickyBandsWithPlan(
    prev: RgbaFrame,
    next: RgbaFrame,
    plan: AxisSamplePlan,
): {topSticky: number; bottomSticky: number; unchanged: boolean} {
    const scrollLen = plan.scrollLen;
    const wholeStep = Math.max(1, Math.floor(scrollLen / 64));
    const primaryDiff = averageLineDiffAtPhase(prev.data, next.data, scrollLen, 0, wholeStep, plan);

    if (primaryDiff <= SCROLL_LIMITS.unchangedFrameMad) {
        // Cross-phase check prevents small shifts (1..wholeStep-1 px) on aligned solid bands
        // from being falsely dismissed as unchanged.
        let moved = false;
        if (wholeStep > 1) {
            const endPhase = wholeStep - 1;
            const midPhase = wholeStep >> 1;
            if (
                averageLineDiffAtPhase(prev.data, next.data, scrollLen, endPhase, wholeStep, plan) >
                    SCROLL_LIMITS.unchangedFrameMad ||
                (midPhase > 0 &&
                    midPhase !== endPhase &&
                    averageLineDiffAtPhase(prev.data, next.data, scrollLen, midPhase, wholeStep, plan) >
                        SCROLL_LIMITS.unchangedFrameMad)
            ) {
                moved = true;
            }
        }
        if (!moved) {
            return {topSticky: 0, bottomSticky: 0, unchanged: true};
        }
    }

    const maxTop = Math.floor(scrollLen * 0.35);
    let topSticky = 0;
    while (topSticky < maxTop && lineMad(prev.data, topSticky, next.data, topSticky, plan) <= SCROLL_LIMITS.stickyRowMad) {
        topSticky++;
    }

    const maxBottom = Math.floor(scrollLen * 0.25);
    let bottomSticky = 0;
    while (
        bottomSticky < maxBottom &&
        scrollLen - 1 - bottomSticky > topSticky &&
        lineMad(prev.data, scrollLen - 1 - bottomSticky, next.data, scrollLen - 1 - bottomSticky, plan) <=
            SCROLL_LIMITS.stickyRowMad
    ) {
        bottomSticky++;
    }

    return {topSticky, bottomSticky, unchanged: false};
}

function rankExactCandidates(
    prev: RgbaFrame,
    next: RgbaFrame,
    viewTop: number,
    viewH: number,
    maxDelta: number,
    plan: AxisSamplePlan,
): {delta: number; mad: number}[] {
    const {tiles, channels, nonEmptyTiles} = plan;
    const useTrimmed = tiles === 5 && nonEmptyTiles >= 4;
    const trimDiv = nonEmptyTiles - 1;
    const sigA = buildLineSignatures(prev.data, viewTop, viewH, plan.aLineStep, plan.aOffsets, plan);
    const sigB = buildLineSignatures(next.data, viewTop, viewH, plan.bLineStep, plan.bOffsets, plan);

    // Sparse 16-line estimate determines inspection order only; every legal displacement 1..maxDelta is checked.
    const order = new Int32Array(maxDelta);
    const estimates = new Float64Array(maxDelta);
    for (let d = 1; d <= maxDelta; d++) {
        const n = viewH - d;
        const step = Math.ceil(n / 16);
        let est = 0;
        let rows = 0;
        for (let y = 0; y < n; y += step) {
            const ia = (y + d) * channels;
            const ib = y * channels;
            for (let c = 0; c < channels; c++) {
                let diff = sigA[ia + c] - sigB[ib + c];
                if (diff < 0) diff = -diff;
                est += diff;
            }
            rows++;
        }
        order[d - 1] = d;
        estimates[d - 1] = rows > 0 ? est / rows : 255;
    }

    // Sort candidate deltas by ascending sparse estimate (best candidates tighten minMad earliest).
    const sorted = Array.from(order);
    sorted.sort((u, v) => estimates[u - 1] - estimates[v - 1] || u - v);

    const refined: {delta: number; mad: number}[] = [];
    let minMad: number = SCROLL_LIMITS.maxMad;

    for (let i = 0; i < sorted.length; i++) {
        const d = sorted[i];
        const n = viewH - d;
        // Keep both any possible winner and any competing match that could trigger ambiguity.
        const cutoff = Math.max(
            minMad,
            Math.min(SCROLL_LIMITS.ambiguityMaxMad, minMad + SCROLL_LIMITS.ambiguityMadDelta),
        );
        const limit = cutoff * n + 1e-6;

        // Exact lower bound: |mean(A_t) - mean(B_t)| <= MAD(A_t, B_t), preserved by trimmed-mean monotonicity.
        let lower = 0;
        if (useTrimmed) {
            for (let y = 0; y < n && lower <= limit; y++) {
                const ia = (y + d) * channels;
                const ib = y * channels;
                let total = 0;
                let worst = 0;
                for (let t = 0; t < channels; t += 3) {
                    let v0 = sigA[ia + t] - sigB[ib + t];
                    if (v0 < 0) v0 = -v0;
                    let v1 = sigA[ia + t + 1] - sigB[ib + t + 1];
                    if (v1 < 0) v1 = -v1;
                    let v2 = sigA[ia + t + 2] - sigB[ib + t + 2];
                    if (v2 < 0) v2 = -v2;
                    const val = v0 + v1 + v2;
                    total += val;
                    if (val > worst) worst = val;
                }
                lower += (total - worst) / trimDiv;
            }
        } else {
            for (let y = 0; y < n && lower <= limit; y++) {
                const ia = (y + d) * channels;
                const ib = y * channels;
                let total = 0;
                for (let c = 0; c < channels; c++) {
                    let diff = sigA[ia + c] - sigB[ib + c];
                    if (diff < 0) diff = -diff;
                    total += diff;
                }
                lower += total;
            }
        }
        if (lower > limit) continue;

        let sum = 0;
        for (let y = 0; y < n; y++) {
            sum += lineMad(prev.data, viewTop + d + y, next.data, viewTop + y, plan);
            if (sum > limit) break;
        }
        if (sum <= limit) {
            const mad = sum / n;
            refined.push({delta: d, mad});
            if (mad < minMad) minMad = mad;
        }
    }

    refined.sort((u, v) => u.mad - v.mad || u.delta - v.delta);
    return refined;
}

export function findScrollOverlap(
    prev: RgbaFrame,
    next: RgbaFrame,
    fixedBands?: {topSticky?: number; bottomSticky?: number},
    axis: ScrollAxis = 'vertical',
): OverlapResult {
    if (prev.width !== next.width || prev.height !== next.height || prev.width <= 0 || prev.height <= 0)
        return {status: 'no_match'};

    const plan = buildSamplePlan(prev, next, axis);
    const detected = detectStickyBandsWithPlan(prev, next, plan);
    if (detected.unchanged) return {status: 'unchanged'};

    const topSticky = Math.max(fixedBands?.topSticky ?? 0, detected.topSticky);
    const bottomSticky = Math.max(fixedBands?.bottomSticky ?? 0, detected.bottomSticky);
    const viewTop = topSticky;
    const viewBottom = plan.scrollLen - bottomSticky;
    const viewH = viewBottom - viewTop;
    const minOverlap = Math.min(
        SCROLL_LIMITS.maxOverlapPx,
        Math.max(SCROLL_LIMITS.minOverlapPx, Math.floor(viewH * 0.2)),
    );
    if (viewH <= minOverlap + 2) return {status: 'no_match'};

    const maxDelta = viewH - minOverlap;
    const refined = rankExactCandidates(prev, next, viewTop, viewH, maxDelta, plan);

    const best = refined[0];
    if (!best || best.mad > SCROLL_LIMITS.maxMad) return {status: 'no_match'};

    const overlap = viewH - best.delta;
    const variance = regionAxisVariance(next.data, viewTop, viewTop + overlap, plan);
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
    prevFooter: {size: number; data: Uint8Array} | null;
    prevFirstChunk?: {size: number; data: Uint8Array};
    prevBodySize: number;
    prevLockedBands: boolean;
    prevTopSticky: number;
    prevBottomSticky: number;
}

const MAX_UNDO_STEPS = 8;

function computeUndoUniqueBytes(
    chunks: readonly {data: Uint8Array}[],
    lastFrame: RgbaFrame | null,
    footer: {data: Uint8Array} | null,
    undoStack: readonly StitchUndoEntry[],
): number {
    const live = new Set<Uint8Array>();
    for (const chunk of chunks) live.add(chunk.data);
    if (lastFrame) live.add(lastFrame.data);
    if (footer) live.add(footer.data);
    const counted = new Set<Uint8Array>();
    let bytes = 0;
    const add = (buf?: Uint8Array | null) => {
        if (!buf || live.has(buf) || counted.has(buf)) return;
        counted.add(buf);
        bytes += buf.byteLength;
    };
    for (const entry of undoStack) {
        add(entry.prevLastFrame.data);
        add(entry.prevFooter?.data);
        add(entry.prevFirstChunk?.data);
    }
    return bytes;
}

export class ScrollStitcher {
    private width = 0;
    private frameHeight = 0;
    private chunks: {size: number; data: Uint8Array}[] = [];
    private bodyHeight = 0;
    private footer: {size: number; data: Uint8Array} | null = null;
    private lastFrame: RgbaFrame | null = null;
    private topSticky = 0;
    private bottomSticky = 0;
    private lockedBands = false;
    private frames = 0;
    private undoStack: StitchUndoEntry[] = [];

    private readonly maxUndoBytes: number;

    constructor(
        private readonly limits: {
            maxFrames: number;
            maxHeight: number;
            maxPixels: number;
            maxUndoBytes?: number;
        } = SCROLL_LIMITS,
    ) {
        this.maxUndoBytes = limits.maxUndoBytes ?? SCROLL_LIMITS.maxUndoBytes;
    }

    private trimUndoStack(): void {
        while (
            this.undoStack.length > MAX_UNDO_STEPS ||
            (this.undoStack.length > 0 &&
                computeUndoUniqueBytes(this.chunks, this.lastFrame, this.footer, this.undoStack) >
                    this.maxUndoBytes)
        ) {
            this.undoStack.shift();
        }
    }

    get frameCount(): number {
        return this.frames;
    }

    get totalHeight(): number {
        return this.bodyHeight + (this.footer?.size ?? 0);
    }

    get dimensions(): {width: number; height: number} {
        return {width: this.width, height: this.totalHeight};
    }

    get canUndo(): boolean {
        return this.undoStack.length > 0 && this.frames > 1;
    }

    addFrame(raw: RgbaFrame): StitchStepResult {
        if (!Number.isInteger(raw.width) || !Number.isInteger(raw.height) || raw.width <= 0 || raw.height <= 0) {
            return {status: 'no_match', frameCount: this.frames, totalHeight: this.totalHeight};
        }
        if (!this.lastFrame) {
            if (raw.width * raw.height > this.limits.maxPixels || raw.height > this.limits.maxHeight) {
                return {status: 'limit_reached', frameCount: 0, totalHeight: 0};
            }
            const stride = strideOf(raw);
            if (stride < raw.width * 4 || raw.data.length < stride * raw.height) {
                return {status: 'no_match', frameCount: 0, totalHeight: 0};
            }
            const packed = packRgba(raw);
            this.width = packed.width;
            this.frameHeight = packed.height;
            this.chunks = [{size: packed.height, data: packed.data}];
            this.bodyHeight = packed.height;
            this.lastFrame = packed;
            this.frames = 1;
            return {status: 'init', frameCount: 1, totalHeight: this.totalHeight};
        }

        if (raw.width !== this.width || raw.height !== this.frameHeight) {
            return {status: 'no_match', frameCount: this.frames, totalHeight: this.totalHeight};
        }
        const stride = strideOf(raw);
        if (stride < raw.width * 4 || raw.data.length < stride * raw.height) {
            return {status: 'no_match', frameCount: this.frames, totalHeight: this.totalHeight};
        }

        // Match directly against raw (avoiding full-frame pack/copy on unchanged or rejected frames).
        const match = findScrollOverlap(
            this.lastFrame,
            raw,
            this.lockedBands ? {topSticky: this.topSticky, bottomSticky: this.bottomSticky} : undefined,
            'vertical',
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

        const packed = packRgba(raw);
        const undoEntry: StitchUndoEntry = {
            prevLastFrame: this.lastFrame,
            prevFooter: this.footer,
            prevFirstChunk: !this.lockedBands && effectiveBottom > 0 ? this.chunks[0] : undefined,
            prevBodySize: this.bodyHeight,
            prevLockedBands: this.lockedBands,
            prevTopSticky: this.topSticky,
            prevBottomSticky: this.bottomSticky,
        };
        this.undoStack.push(undoEntry);

        if (!this.lockedBands) {
            this.topSticky = match.topSticky;
            this.bottomSticky = effectiveBottom;
            this.lockedBands = true;
            if (effectiveBottom > 0) {
                const first = this.chunks[0];
                const keepHeight = first.size - effectiveBottom;
                this.chunks[0] = {
                    size: keepHeight,
                    data: first.data.slice(0, keepHeight * tight),
                };
                this.bodyHeight = keepHeight;
            }
        }

        const stripEnd = this.frameHeight - this.bottomSticky;
        const stripStart = stripEnd - match.delta;
        const stripData = packed.data.slice(stripStart * tight, stripEnd * tight);
        this.chunks.push({size: match.delta, data: stripData});
        this.bodyHeight += match.delta;

        if (this.bottomSticky > 0) {
            this.footer = {
                size: this.bottomSticky,
                data: packed.data.slice(stripEnd * tight, this.frameHeight * tight),
            };
        }
        this.lastFrame = packed;
        this.frames++;
        this.trimUndoStack();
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
        this.bodyHeight = entry.prevBodySize;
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
    private frameWidth = 0;
    private height = 0;
    private chunks: {size: number; data: Uint8Array}[] = [];
    private bodyWidth = 0;
    private footer: {size: number; data: Uint8Array} | null = null;
    private lastFrame: RgbaFrame | null = null;
    private leftSticky = 0;
    private rightSticky = 0;
    private lockedBands = false;
    private frames = 0;
    private undoStack: StitchUndoEntry[] = [];

    private readonly maxUndoBytes: number;

    constructor(
        private readonly limits: {
            maxFrames: number;
            maxHeight: number;
            maxPixels: number;
            maxUndoBytes?: number;
        } = SCROLL_LIMITS,
    ) {
        this.maxUndoBytes = limits.maxUndoBytes ?? SCROLL_LIMITS.maxUndoBytes;
    }

    private trimUndoStack(): void {
        while (
            this.undoStack.length > MAX_UNDO_STEPS ||
            (this.undoStack.length > 0 &&
                computeUndoUniqueBytes(this.chunks, this.lastFrame, this.footer, this.undoStack) >
                    this.maxUndoBytes)
        ) {
            this.undoStack.shift();
        }
    }

    get frameCount(): number {
        return this.frames;
    }

    get totalWidth(): number {
        return this.bodyWidth + (this.footer?.size ?? 0);
    }

    get canUndo(): boolean {
        return this.undoStack.length > 0 && this.frames > 1;
    }

    addFrame(raw: RgbaFrame): StitchStepResult {
        if (!Number.isInteger(raw.width) || !Number.isInteger(raw.height) || raw.width <= 0 || raw.height <= 0) {
            return {status: 'no_match', frameCount: this.frames, totalHeight: this.totalWidth};
        }
        if (!this.lastFrame) {
            if (raw.width * raw.height > this.limits.maxPixels || raw.width > this.limits.maxHeight) {
                return {status: 'limit_reached', frameCount: 0, totalHeight: 0};
            }
            const stride = strideOf(raw);
            if (stride < raw.width * 4 || raw.data.length < stride * raw.height) {
                return {status: 'no_match', frameCount: 0, totalHeight: 0};
            }
            const packed = packRgba(raw);
            this.frameWidth = packed.width;
            this.height = packed.height;
            this.chunks = [{size: packed.width, data: packed.data}];
            this.bodyWidth = packed.width;
            this.lastFrame = packed;
            this.frames = 1;
            return {status: 'init', frameCount: 1, totalHeight: this.totalWidth};
        }

        if (raw.width !== this.frameWidth || raw.height !== this.height) {
            return {status: 'no_match', frameCount: this.frames, totalHeight: this.totalWidth};
        }
        const stride = strideOf(raw);
        if (stride < raw.width * 4 || raw.data.length < stride * raw.height) {
            return {status: 'no_match', frameCount: this.frames, totalHeight: this.totalWidth};
        }

        // Direct horizontal-axis matching with zero full-frame transpose or copy on unchanged frames.
        const match = findScrollOverlap(
            this.lastFrame,
            raw,
            this.lockedBands ? {topSticky: this.leftSticky, bottomSticky: this.rightSticky} : undefined,
            'horizontal',
        );
        if (match.status !== 'match') {
            return {status: match.status, frameCount: this.frames, totalHeight: this.totalWidth};
        }

        const effectiveRight = this.lockedBands ? this.rightSticky : match.bottomSticky;
        const nextTotalWidth =
            (this.lockedBands ? this.bodyWidth : this.bodyWidth - effectiveRight) +
            match.delta +
            effectiveRight;

        if (
            this.frames >= this.limits.maxFrames ||
            nextTotalWidth > this.limits.maxHeight ||
            nextTotalWidth * this.height > this.limits.maxPixels
        ) {
            return {status: 'limit_reached', frameCount: this.frames, totalHeight: this.totalWidth};
        }

        const packed = packRgba(raw);
        const undoEntry: StitchUndoEntry = {
            prevLastFrame: this.lastFrame,
            prevFooter: this.footer,
            prevFirstChunk: !this.lockedBands && effectiveRight > 0 ? this.chunks[0] : undefined,
            prevBodySize: this.bodyWidth,
            prevLockedBands: this.lockedBands,
            prevTopSticky: this.leftSticky,
            prevBottomSticky: this.rightSticky,
        };
        this.undoStack.push(undoEntry);

        if (!this.lockedBands) {
            this.leftSticky = match.topSticky;
            this.rightSticky = effectiveRight;
            this.lockedBands = true;
            if (effectiveRight > 0) {
                const first = this.chunks[0];
                const keepWidth = first.size - effectiveRight;
                this.chunks[0] = {
                    size: keepWidth,
                    data: sliceColumns(
                        {width: first.size, height: this.height, data: first.data, rowstride: first.size * 4},
                        0,
                        keepWidth,
                    ),
                };
                this.bodyWidth = keepWidth;
            }
        }

        const stripEnd = this.frameWidth - this.rightSticky;
        const stripStart = stripEnd - match.delta;
        const stripData = sliceColumns(packed, stripStart, stripEnd);
        this.chunks.push({size: match.delta, data: stripData});
        this.bodyWidth += match.delta;

        if (this.rightSticky > 0) {
            this.footer = {
                size: this.rightSticky,
                data: sliceColumns(packed, stripEnd, this.frameWidth),
            };
        }
        this.lastFrame = packed;
        this.frames++;
        this.trimUndoStack();
        return {status: 'appended', delta: match.delta, frameCount: this.frames, totalHeight: this.totalWidth};
    }

    undoLast(): {undone: boolean; frameCount: number; totalWidth: number} {
        const entry = this.undoStack.pop();
        if (!entry || this.frames <= 1 || this.chunks.length <= 1) {
            return {undone: false, frameCount: this.frames, totalWidth: this.totalWidth};
        }
        this.chunks.pop();
        if (entry.prevFirstChunk) this.chunks[0] = entry.prevFirstChunk;
        this.lastFrame = entry.prevLastFrame;
        this.footer = entry.prevFooter;
        this.bodyWidth = entry.prevBodySize;
        this.lockedBands = entry.prevLockedBands;
        this.leftSticky = entry.prevTopSticky;
        this.rightSticky = entry.prevBottomSticky;
        this.frames--;
        return {undone: true, frameCount: this.frames, totalWidth: this.totalWidth};
    }

    finalize(): RgbaFrame | null {
        const totalW = this.totalWidth;
        if (!this.frames || !totalW || !this.height) return null;
        const outRowBytes = totalW * 4;
        const out = new Uint8Array(outRowBytes * this.height);
        let xCursor = 0;
        for (const chunk of this.chunks) {
            const chunkRowBytes = chunk.size * 4;
            const xOff = xCursor * 4;
            for (let y = 0; y < this.height; y++) {
                out.set(
                    chunk.data.subarray(y * chunkRowBytes, (y + 1) * chunkRowBytes),
                    y * outRowBytes + xOff,
                );
            }
            xCursor += chunk.size;
        }
        if (this.footer) {
            const footerRowBytes = this.footer.size * 4;
            const xOff = xCursor * 4;
            for (let y = 0; y < this.height; y++) {
                out.set(
                    this.footer.data.subarray(y * footerRowBytes, (y + 1) * footerRowBytes),
                    y * outRowBytes + xOff,
                );
            }
        }
        return {width: totalW, height: this.height, data: out, rowstride: outRowBytes};
    }

    reset(): void {
        this.frameWidth = 0;
        this.height = 0;
        this.chunks = [];
        this.bodyWidth = 0;
        this.footer = null;
        this.lastFrame = null;
        this.leftSticky = 0;
        this.rightSticky = 0;
        this.lockedBands = false;
        this.frames = 0;
        this.undoStack = [];
    }
}
