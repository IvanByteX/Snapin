// Offline prototype for 5d81729. The runner injects the existing row metric and its limits.
// Directions already share the logical axes here, after any horizontal transpose.
export function rankedCandidates(
    prev,
    next,
    viewTop,
    viewH,
    maxDelta,
    aStride,
    bStride,
    x0,
    x1,
    stepX,
    rowMad,
    SCROLL_LIMITS,
) {
    // Same per-tile sample positions and RGB denominator as rowMad.
    const tiles = x1 - x0 >= 80 ? 5 : 1;
    const channels = tiles * 3;
    function signatures(data, stride) {
        const out = new Float64Array(viewH * channels);
        const counts = new Int32Array(tiles);
        for (let y = 0; y < viewH; y++) {
            const pos = (viewTop + y) * stride;
            const offset = y * channels;
            for (let x = x0; x < x1; x += stepX) {
                const tile = Math.min(tiles - 1, Math.floor(((x - x0) * tiles) / (x1 - x0)));
                const dest = offset + tile * 3;
                if (y === 0) counts[tile] += 3;
                for (let c = 0; c < 3; c++) out[dest + c] += data[pos + x * 4 + c];
            }
            for (let t = 0; t < tiles; t++) for (let c = 0; c < 3; c++) out[offset + t * 3 + c] /= counts[t];
        }
        return out;
    }
    const A = signatures(prev.data, aStride),
        B = signatures(next.data, bStride);

    const refined = [];
    const candidates = [];
    // A sparse estimate determines order only. Every legal displacement is considered.
    for (let d = 1; d <= maxDelta; d++) {
        const n = viewH - d;
        let estimate = 0;
        const step = Math.ceil(n / 16);
        for (let y = 0; y < n; y += step) {
            const ia = (y + d) * channels,
                ib = y * channels;
            for (let c = 0; c < channels; c++) estimate += Math.abs(A[ia + c] - B[ib + c]);
        }
        candidates.push({ d, estimate: estimate / Math.ceil(n / step) });
    }
    candidates.sort((a, b) => a.estimate - b.estimate);
    let minMad = SCROLL_LIMITS.maxMad;
    for (const { d } of candidates) {
        const n = viewH - d;
        // Keep both a possible winner and any competing match that could cause ambiguity.
        const cutoff = Math.max(
            minMad,
            Math.min(SCROLL_LIMITS.ambiguityMaxMad, minMad + SCROLL_LIMITS.ambiguityMadDelta),
        );
        const limit = cutoff * n + 1e-6;
        // The trimmed absolute differences of means lower-bound the trimmed row MAD.
        let lower = 0,
            sum = 0;
        for (let y = 0; y < n && lower <= limit; y++) {
            const ia = (y + d) * channels,
                ib = y * channels;
            let total = 0,
                worst = 0;
            for (let t = 0; t < channels; t += 3) {
                const value =
                    Math.abs(A[ia + t] - B[ib + t]) +
                    Math.abs(A[ia + t + 1] - B[ib + t + 1]) +
                    Math.abs(A[ia + t + 2] - B[ib + t + 2]);
                total += value;
                worst = Math.max(worst, value);
            }
            lower += tiles === 5 ? (total - worst) / 4 : total;
        }
        if (lower > limit) continue;
        for (let y = 0; y < n; y++) {
            sum += rowMad(
                prev.data,
                aStride,
                viewTop + d + y,
                next.data,
                bStride,
                viewTop + y,
                x0,
                x1,
                stepX,
            );
            if (sum > limit) break;
        }
        if (sum <= limit) {
            refined.push({ delta: d, mad: sum / n });
            minMad = Math.min(minMad, sum / n);
        }
    }
    refined.sort((u, v) => u.mad - v.mad || u.delta - v.delta);
    return refined;
}
