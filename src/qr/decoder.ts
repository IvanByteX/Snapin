import {deduplicateCodes, type DecodedCode} from './model.js';

// Pure TypeScript offline QR Code (ISO/IEC 18004, Versions 1–14, L/M/Q/H with GF(256) RS)
// and 1D Barcode (Code 128, EAN-13, Code 39) decoder. Zero network, zero external dependencies.

// --- GF(256) arithmetic for QR Reed-Solomon (primitive poly x^8 + x^4 + x^3 + x^2 + 1 = 0x11d) ---
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
    let x = 1;
    for (let i = 0; i < 255; i++) {
        GF_EXP[i] = x;
        GF_LOG[x] = i;
        x <<= 1;
        if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
}

function gfMul(a: number, b: number): number {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function gfInv(a: number): number {
    if (a === 0) return 0;
    return GF_EXP[255 - GF_LOG[a]];
}

function gfPolyEval(poly: Uint8Array, x: number): number {
    let y = poly[0];
    for (let i = 1; i < poly.length; i++) y = gfMul(y, x) ^ poly[i];
    return y;
}

function rsDecodeBlock(received: Uint8Array, ecCount: number): boolean {
    const n = received.length;
    const syndromes = new Uint8Array(ecCount);
    let hasError = false;
    for (let i = 0; i < ecCount; i++) {
        const s = gfPolyEval(received, GF_EXP[i]);
        syndromes[i] = s;
        if (s !== 0) hasError = true;
    }
    if (!hasError) return true;

    // Berlekamp-Massey algorithm to find error locator polynomial C(x)
    let C = [1];
    let B = [1];
    let L = 0;
    let m = 1;
    let b = 1;
    for (let step = 0; step < ecCount; step++) {
        let d = syndromes[step];
        for (let i = 1; i <= L; i++) {
            d ^= gfMul(C[i], syndromes[step - i]);
        }
        if (d === 0) {
            m++;
        } else {
            const T = C.slice();
            const factor = gfMul(d, gfInv(b));
            while (C.length < B.length + m) C.push(0);
            for (let i = 0; i < B.length; i++) {
                C[i + m] ^= gfMul(factor, B[i]);
            }
            if (2 * L <= step) {
                L = step + 1 - L;
                B = T;
                b = d;
                m = 1;
            } else {
                m++;
            }
        }
    }
    if (L > Math.floor(ecCount / 2)) return false;

    // Chien search to find error positions
    const errorPositions: number[] = [];
    const errorRootsInv: number[] = [];
    for (let i = 0; i < n; i++) {
        // Test x = alpha^-(i) => root of C(x) = sum C[j] * x^j
        const xInv = GF_EXP[255 - (i % 255)];
        let sum = C[0];
        let xPow = 1;
        for (let j = 1; j < C.length; j++) {
            xPow = gfMul(xPow, xInv);
            sum ^= gfMul(C[j], xPow);
        }
        if (sum === 0) {
            errorPositions.push(n - 1 - i);
            errorRootsInv.push(GF_EXP[i % 255]);
        }
    }
    if (errorPositions.length !== L) return false;

    // Compute error evaluator polynomial Omega(x) = (S(x) * C(x)) mod x^ecCount
    const omega = new Uint8Array(ecCount);
    for (let i = 0; i < ecCount; i++) {
        let v = 0;
        for (let j = 0; j < C.length && j <= i; j++) {
            v ^= gfMul(C[j], syndromes[i - j]);
        }
        omega[i] = v;
    }

    // Forney algorithm to find error magnitudes
    for (let k = 0; k < errorPositions.length; k++) {
        const Xi = errorRootsInv[k];
        const XiInv = gfInv(Xi);
        let num = 0;
        let p = 1;
        for (let j = 0; j < ecCount; j++) {
            num ^= gfMul(omega[j], p);
            p = gfMul(p, XiInv);
        }
        let den = 0;
        for (let j = 1; j < C.length; j += 2) {
            den ^= gfMul(C[j], GF_EXP[((j - 1) * GF_LOG[XiInv]) % 255]);
        }
        if (den === 0) return false;
        const mag = gfMul(Xi, gfMul(num, gfInv(den)));
        received[errorPositions[k]] ^= mag;
    }

    // Verify all syndromes are zero after correction
    for (let i = 0; i < ecCount; i++) {
        if (gfPolyEval(received, GF_EXP[i]) !== 0) return false;
    }
    return true;
}

// --- QR Version Tables (Versions 1–14) ---
// Each entry: [totalCodewords, [ecPerBlock, g1Count, g1Data, g2Count, g2Data] for L(0), M(1), Q(2), H(3)]
type EcSpec = readonly [number, number, number, number, number];
interface VersionInfo {
    total: number;
    align: readonly number[];
    ec: readonly [EcSpec, EcSpec, EcSpec, EcSpec]; // L, M, Q, H
}

const QR_VERSIONS: readonly VersionInfo[] = [
    // Placeholder for 1-based indexing
    {total: 0, align: [], ec: [[0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]]},
    // V1 (21)
    {total: 26, align: [], ec: [[7, 1, 19, 0, 0], [10, 1, 16, 0, 0], [13, 1, 13, 0, 0], [17, 1, 9, 0, 0]]},
    // V2 (25)
    {total: 44, align: [6, 18], ec: [[10, 1, 34, 0, 0], [16, 1, 28, 0, 0], [22, 1, 22, 0, 0], [28, 1, 16, 0, 0]]},
    // V3 (29)
    {total: 70, align: [6, 22], ec: [[15, 1, 55, 0, 0], [26, 1, 44, 0, 0], [18, 2, 17, 0, 0], [22, 2, 13, 0, 0]]},
    // V4 (33)
    {total: 100, align: [6, 26], ec: [[20, 1, 80, 0, 0], [18, 2, 32, 0, 0], [26, 2, 24, 0, 0], [16, 4, 9, 0, 0]]},
    // V5 (37)
    {total: 134, align: [6, 30], ec: [[26, 1, 108, 0, 0], [24, 2, 43, 0, 0], [18, 2, 15, 2, 16], [22, 2, 11, 2, 12]]},
    // V6 (41)
    {total: 172, align: [6, 34], ec: [[18, 2, 68, 0, 0], [16, 4, 27, 0, 0], [24, 4, 19, 0, 0], [28, 4, 15, 0, 0]]},
    // V7 (45)
    {total: 196, align: [6, 22, 38], ec: [[20, 2, 78, 0, 0], [18, 4, 31, 0, 0], [18, 2, 14, 4, 15], [26, 4, 13, 1, 14]]},
    // V8 (49)
    {total: 242, align: [6, 24, 42], ec: [[24, 2, 97, 0, 0], [22, 2, 38, 2, 39], [22, 4, 18, 2, 19], [26, 4, 14, 2, 15]]},
    // V9 (53)
    {total: 292, align: [6, 26, 46], ec: [[30, 2, 116, 0, 0], [22, 3, 36, 2, 37], [20, 4, 16, 4, 17], [24, 4, 12, 4, 13]]},
    // V10 (57)
    {total: 346, align: [6, 28, 50], ec: [[18, 2, 68, 2, 69], [26, 4, 43, 1, 44], [24, 6, 19, 2, 20], [28, 6, 15, 2, 16]]},
    // V11 (61)
    {total: 404, align: [6, 30, 54], ec: [[20, 4, 81, 0, 0], [30, 1, 50, 4, 51], [28, 4, 22, 4, 23], [24, 3, 12, 8, 13]]},
    // V12 (65)
    {total: 466, align: [6, 32, 58], ec: [[24, 2, 92, 2, 93], [22, 6, 36, 2, 37], [26, 4, 20, 6, 21], [28, 7, 14, 4, 15]]},
    // V13 (69)
    {total: 532, align: [6, 34, 62], ec: [[26, 4, 107, 0, 0], [22, 8, 37, 1, 38], [24, 8, 20, 4, 21], [22, 12, 11, 4, 12]]},
    // V14 (73)
    {total: 581, align: [6, 26, 46, 66], ec: [[30, 3, 115, 1, 116], [24, 4, 40, 5, 41], [20, 11, 16, 5, 17], [24, 11, 12, 5, 13]]},
];

// Precompute all 32 valid 15-bit BCH(15, 5) format strings (XORed with 0x5412)
const FORMAT_CODES: readonly number[] = Array.from({length: 32}, (_, d) => {
    let rem = d << 10;
    for (let bit = 14; bit >= 10; bit--) {
        if (rem & (1 << bit)) rem ^= 0x537 << (bit - 10);
    }
    return ((d << 10) | rem) ^ 0x5412;
});

function popcount15(n: number): number {
    let c = 0;
    let x = n & 0x7fff;
    while (x) {
        x &= x - 1;
        c++;
    }
    return c;
}

// Map format 2-bit EC indicator (00=M, 01=L, 10=H, 11=Q) -> index in VersionInfo.ec (0=L, 1=M, 2=Q, 3=H)
const EC_INDICATOR_TO_IDX = [1, 0, 3, 2] as const;

function decodeFormatBits(raw1: number, raw2: number): {ecIdx: number; mask: number} | null {
    let bestDist = 4;
    let bestData = -1;
    for (let d = 0; d < 32; d++) {
        const code = FORMAT_CODES[d];
        const dist = Math.min(popcount15(raw1 ^ code), popcount15(raw2 ^ code));
        if (dist < bestDist) {
            bestDist = dist;
            bestData = d;
        }
    }
    if (bestData < 0) return null;
    const ecInd = (bestData >> 3) & 3;
    return {ecIdx: EC_INDICATOR_TO_IDX[ecInd], mask: bestData & 7};
}

function maskBit(mask: number, r: number, c: number): boolean {
    switch (mask) {
        case 0: return (r + c) % 2 === 0;
        case 1: return r % 2 === 0;
        case 2: return c % 3 === 0;
        case 3: return (r + c) % 3 === 0;
        case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
        case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
        case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
        case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
        default: return false;
    }
}

function buildFunctionMask(version: number): Uint8Array {
    const dim = 17 + 4 * version;
    const mask = new Uint8Array(dim * dim);
    const setRect = (r0: number, c0: number, h: number, w: number) => {
        for (let r = Math.max(0, r0); r < Math.min(dim, r0 + h); r++) {
            for (let c = Math.max(0, c0); c < Math.min(dim, c0 + w); c++) mask[r * dim + c] = 1;
        }
    };
    // 3 finder patterns + separators + format info
    setRect(0, 0, 9, 9);
    setRect(0, dim - 8, 9, 8);
    setRect(dim - 8, 0, 8, 9);
    // Timing patterns
    for (let i = 0; i < dim; i++) {
        mask[6 * dim + i] = 1;
        mask[i * dim + 6] = 1;
    }
    // Alignment patterns
    const centers = QR_VERSIONS[version].align;
    for (const r of centers) {
        for (const c of centers) {
            if ((r <= 8 && c <= 8) || (r <= 8 && c >= dim - 8) || (r >= dim - 8 && c <= 8)) continue;
            setRect(r - 2, c - 2, 5, 5);
        }
    }
    // Version information areas (V >= 7)
    if (version >= 7) {
        setRect(0, dim - 11, 6, 3);
        setRect(dim - 11, 0, 3, 6);
    }
    return mask;
}

const ALPHANUM_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

function decodeQrDataBits(data: Uint8Array, version: number): string | null {
    let bitPos = 0;
    const totalBits = data.length * 8;
    const readBits = (count: number): number => {
        if (bitPos + count > totalBits) return -1;
        let val = 0;
        for (let i = 0; i < count; i++) {
            const byteIdx = bitPos >> 3;
            const shift = 7 - (bitPos & 7);
            val = (val << 1) | ((data[byteIdx] >> shift) & 1);
            bitPos++;
        }
        return val;
    };

    const chunks: string[] = [];
    const utf8 = new TextDecoder();
    const numCountBits = version <= 9 ? 10 : 12;
    const alphaCountBits = version <= 9 ? 9 : 11;
    const byteCountBits = version <= 9 ? 8 : 16;

    while (bitPos + 4 <= totalBits) {
        const mode = readBits(4);
        if (mode <= 0) break; // Terminator (0) or EOF (-1)
        if (mode === 1) {
            // Numeric
            let count = readBits(numCountBits);
            if (count < 0) return null;
            while (count >= 3) {
                const v = readBits(10);
                if (v < 0 || v >= 1000) return null;
                chunks.push(String(v).padStart(3, '0'));
                count -= 3;
            }
            if (count === 2) {
                const v = readBits(7);
                if (v < 0 || v >= 100) return null;
                chunks.push(String(v).padStart(2, '0'));
            } else if (count === 1) {
                const v = readBits(4);
                if (v < 0 || v >= 10) return null;
                chunks.push(String(v));
            }
        } else if (mode === 2) {
            // Alphanumeric
            let count = readBits(alphaCountBits);
            if (count < 0) return null;
            while (count >= 2) {
                const v = readBits(11);
                if (v < 0 || v >= 45 * 45) return null;
                chunks.push(ALPHANUM_CHARS[Math.floor(v / 45)] + ALPHANUM_CHARS[v % 45]);
                count -= 2;
            }
            if (count === 1) {
                const v = readBits(6);
                if (v < 0 || v >= 45) return null;
                chunks.push(ALPHANUM_CHARS[v]);
            }
        } else if (mode === 4) {
            // Byte mode
            const count = readBits(byteCountBits);
            if (count < 0) return null;
            const raw = new Uint8Array(count);
            for (let i = 0; i < count; i++) {
                const b = readBits(8);
                if (b < 0) return null;
                raw[i] = b;
            }
            chunks.push(utf8.decode(raw));
        } else if (mode === 7) {
            // ECI header
            const first = readBits(8);
            if (first < 0) return null;
            if ((first & 0x80) !== 0) {
                if ((first & 0xc0) === 0x80) readBits(8);
                else if ((first & 0xe0) === 0xc0) readBits(16);
            }
        } else if (mode === 5 || mode === 9) {
            // FNC1 markers: no payload bytes
            continue;
        } else {
            return null;
        }
    }
    const result = chunks.join('');
    return result.length > 0 ? result : null;
}

export function decodeQrMatrix(modules: Uint8Array, dim: number): string | null {
    const version = Math.round((dim - 17) / 4);
    if (version < 1 || version >= QR_VERSIONS.length || 17 + 4 * version !== dim) return null;

    const bitAt = (r: number, c: number) => (modules[r * dim + c] ? 1 : 0);

    // Format copy 1
    let fmt1 = 0;
    for (const c of [0, 1, 2, 3, 4, 5, 7, 8]) fmt1 = (fmt1 << 1) | bitAt(8, c);
    for (const r of [7, 5, 4, 3, 2, 1, 0]) fmt1 = (fmt1 << 1) | bitAt(r, 8);

    // Format copy 2
    let fmt2 = 0;
    for (let r = dim - 1; r >= dim - 7; r--) fmt2 = (fmt2 << 1) | bitAt(r, 8);
    for (let c = dim - 8; c < dim; c++) fmt2 = (fmt2 << 1) | bitAt(8, c);

    const fmt = decodeFormatBits(fmt1, fmt2);
    if (!fmt) return null;

    const info = QR_VERSIONS[version];
    const fnMask = buildFunctionMask(version);
    const codewords = new Uint8Array(info.total);
    let cwIdx = 0;
    let curByte = 0;
    let curBits = 0;
    let upward = true;

    for (let col = dim - 1; col > 0; col -= 2) {
        if (col === 6) col--;
        for (let step = 0; step < dim; step++) {
            const row = upward ? dim - 1 - step : step;
            for (let dc = 0; dc < 2; dc++) {
                const c = col - dc;
                if (fnMask[row * dim + c]) continue;
                let bit = bitAt(row, c);
                if (maskBit(fmt.mask, row, c)) bit ^= 1;
                curByte = (curByte << 1) | bit;
                curBits++;
                if (curBits === 8) {
                    if (cwIdx < codewords.length) codewords[cwIdx++] = curByte;
                    curByte = 0;
                    curBits = 0;
                }
            }
        }
        upward = !upward;
    }
    if (cwIdx < info.total) return null;

    const [ecPerBlock, g1Count, g1Data, g2Count, g2Data] = info.ec[fmt.ecIdx];
    const numBlocks = g1Count + g2Count;
    const blocks: Uint8Array[] = [];
    const dataLens: number[] = [];
    for (let i = 0; i < g1Count; i++) {
        blocks.push(new Uint8Array(g1Data + ecPerBlock));
        dataLens.push(g1Data);
    }
    for (let i = 0; i < g2Count; i++) {
        blocks.push(new Uint8Array(g2Data + ecPerBlock));
        dataLens.push(g2Data);
    }

    const maxDataLen = Math.max(g1Data, g2Data);
    let pos = 0;
    for (let i = 0; i < maxDataLen; i++) {
        for (let b = 0; b < numBlocks; b++) {
            if (i < dataLens[b]) blocks[b][i] = codewords[pos++];
        }
    }
    for (let i = 0; i < ecPerBlock; i++) {
        for (let b = 0; b < numBlocks; b++) {
            blocks[b][dataLens[b] + i] = codewords[pos++];
        }
    }

    const totalDataBytes = g1Count * g1Data + g2Count * g2Data;
    const dataBytes = new Uint8Array(totalDataBytes);
    let outPos = 0;
    for (let b = 0; b < numBlocks; b++) {
        if (!rsDecodeBlock(blocks[b], ecPerBlock)) return null;
        dataBytes.set(blocks[b].subarray(0, dataLens[b]), outPos);
        outPos += dataLens[b];
    }

    return decodeQrDataBits(dataBytes, version);
}

// --- Image Binarization & Finder Pattern Detection ---
interface GrayImage {
    width: number;
    height: number;
    luma: Uint8Array;
}

function rgbaToGray(data: Uint8Array, width: number, height: number, rowstride = width * 4): GrayImage {
    const luma = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
        const row = y * rowstride;
        const dst = y * width;
        for (let x = 0; x < width; x++) {
            const idx = row + x * 4;
            const a = data[idx + 3];
            // Composite over white if transparent
            const r = a === 255 ? data[idx] : ((data[idx] * a + 255 * (255 - a)) >> 8);
            const g = a === 255 ? data[idx + 1] : ((data[idx + 1] * a + 255 * (255 - a)) >> 8);
            const b = a === 255 ? data[idx + 2] : ((data[idx + 2] * a + 255 * (255 - a)) >> 8);
            luma[dst + x] = (77 * r + 150 * g + 29 * b) >> 8;
        }
    }
    return {width, height, luma};
}

function otsuThreshold(luma: Uint8Array): number {
    const hist = new Int32Array(256);
    for (let i = 0; i < luma.length; i++) hist[luma[i]]++;
    const total = luma.length;
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sumB = 0;
    let wB = 0;
    let bestVar = -1;
    let bestT = 128;
    for (let t = 0; t < 256; t++) {
        wB += hist[t];
        if (wB === 0) continue;
        const wF = total - wB;
        if (wF === 0) break;
        sumB += t * hist[t];
        const mB = sumB / wB;
        const mF = (sum - sumB) / wF;
        const between = wB * wF * (mB - mF) * (mB - mF);
        if (between > bestVar) {
            bestVar = between;
            bestT = t;
        }
    }
    return bestT;
}

function binarizeGlobal(gray: GrayImage, invert = false): Uint8Array {
    const t = otsuThreshold(gray.luma);
    const out = new Uint8Array(gray.luma.length);
    for (let i = 0; i < gray.luma.length; i++) {
        const dark = gray.luma[i] <= t;
        out[i] = invert ? (dark ? 0 : 1) : (dark ? 1 : 0);
    }
    return out;
}

function binarizeAdaptive(gray: GrayImage, invert = false): Uint8Array {
    const {width, height, luma} = gray;
    const block = Math.max(8, Math.min(32, Math.floor(Math.min(width, height) / 8)));
    const bxCount = Math.ceil(width / block);
    const byCount = Math.ceil(height / block);
    const means = new Uint8Array(bxCount * byCount);
    for (let by = 0; by < byCount; by++) {
        const y0 = by * block;
        const y1 = Math.min(height, y0 + block);
        for (let bx = 0; bx < bxCount; bx++) {
            const x0 = bx * block;
            const x1 = Math.min(width, x0 + block);
            let min = 255;
            let max = 0;
            let sum = 0;
            let cnt = 0;
            for (let y = y0; y < y1; y++) {
                const row = y * width;
                for (let x = x0; x < x1; x++) {
                    const v = luma[row + x];
                    if (v < min) min = v;
                    if (v > max) max = v;
                    sum += v;
                    cnt++;
                }
            }
            means[by * bxCount + bx] = max - min < 20 ? Math.round(min * 0.5) : Math.round(sum / cnt);
        }
    }
    const out = new Uint8Array(width * height);
    for (let by = 0; by < byCount; by++) {
        const y0 = by * block;
        const y1 = Math.min(height, y0 + block);
        for (let bx = 0; bx < bxCount; bx++) {
            let sumT = 0;
            let cntT = 0;
            for (let dy = -1; dy <= 1; dy++) {
                const ny = by + dy;
                if (ny < 0 || ny >= byCount) continue;
                for (let dx = -1; dx <= 1; dx++) {
                    const nx = bx + dx;
                    if (nx < 0 || nx >= bxCount) continue;
                    sumT += means[ny * bxCount + nx];
                    cntT++;
                }
            }
            const t = Math.round(sumT / cntT);
            const x0 = bx * block;
            const x1 = Math.min(width, x0 + block);
            for (let y = y0; y < y1; y++) {
                const row = y * width;
                for (let x = x0; x < x1; x++) {
                    const dark = luma[row + x] <= t;
                    out[row + x] = invert ? (dark ? 0 : 1) : (dark ? 1 : 0);
                }
            }
        }
    }
    return out;
}

interface FinderCenter {
    x: number;
    y: number;
    moduleSize: number;
    count: number;
}

function isFinderRatio(counts: readonly [number, number, number, number, number]): boolean {
    const total = counts[0] + counts[1] + counts[2] + counts[3] + counts[4];
    if (total < 7) return false;
    const mod = total / 7;
    const maxVar = mod * 0.65;
    return (
        Math.abs(counts[0] - mod) < maxVar &&
        Math.abs(counts[1] - mod) < maxVar &&
        Math.abs(counts[2] - 3 * mod) < 3 * maxVar &&
        Math.abs(counts[3] - mod) < maxVar &&
        Math.abs(counts[4] - mod) < maxVar
    );
}

function crossCheckVertical(
    bits: Uint8Array,
    width: number,
    height: number,
    startY: number,
    centerX: number,
    maxCount: number,
    origTotal: number,
): {centerY: number; total: number} | null {
    const cx = Math.round(centerX);
    if (cx < 0 || cx >= width) return null;
    const c: [number, number, number, number, number] = [0, 0, 0, 0, 0];
    let y = startY;
    while (y >= 0 && bits[y * width + cx]) { c[2]++; y--; }
    if (y < 0 || c[2] > maxCount * 2) return null;
    while (y >= 0 && !bits[y * width + cx] && c[1] <= maxCount) { c[1]++; y--; }
    if (y < 0 || c[1] > maxCount) return null;
    while (y >= 0 && bits[y * width + cx] && c[0] <= maxCount) { c[0]++; y--; }
    if (c[0] === 0 || c[0] > maxCount) return null;

    y = startY + 1;
    while (y < height && bits[y * width + cx]) { c[2]++; y++; }
    if (y >= height || c[2] > maxCount * 2) return null;
    while (y < height && !bits[y * width + cx] && c[3] <= maxCount) { c[3]++; y++; }
    if (y >= height || c[3] > maxCount) return null;
    while (y < height && bits[y * width + cx] && c[4] <= maxCount) { c[4]++; y++; }
    if (c[4] === 0 || c[4] > maxCount) return null;

    const total = c[0] + c[1] + c[2] + c[3] + c[4];
    if (5 * Math.abs(total - origTotal) >= 2 * origTotal) return null;
    if (!isFinderRatio(c)) return null;
    const centerY = y - c[4] - c[3] - c[2] / 2;
    return {centerY, total};
}

function crossCheckHorizontal(
    bits: Uint8Array,
    width: number,
    height: number,
    startX: number,
    centerY: number,
    maxCount: number,
    origTotal: number,
): {centerX: number; total: number} | null {
    const cy = Math.round(centerY);
    if (cy < 0 || cy >= height) return null;
    const row = cy * width;
    const c: [number, number, number, number, number] = [0, 0, 0, 0, 0];
    let x = startX;
    while (x >= 0 && bits[row + x]) { c[2]++; x--; }
    if (x < 0 || c[2] > maxCount * 2) return null;
    while (x >= 0 && !bits[row + x] && c[1] <= maxCount) { c[1]++; x--; }
    if (x < 0 || c[1] > maxCount) return null;
    while (x >= 0 && bits[row + x] && c[0] <= maxCount) { c[0]++; x--; }
    if (c[0] === 0 || c[0] > maxCount) return null;

    x = startX + 1;
    while (x < width && bits[row + x]) { c[2]++; x++; }
    if (x >= width || c[2] > maxCount * 2) return null;
    while (x < width && !bits[row + x] && c[3] <= maxCount) { c[3]++; x++; }
    if (x >= width || c[3] > maxCount) return null;
    while (x < width && bits[row + x] && c[4] <= maxCount) { c[4]++; x++; }
    if (c[4] === 0 || c[4] > maxCount) return null;

    const total = c[0] + c[1] + c[2] + c[3] + c[4];
    if (5 * Math.abs(total - origTotal) >= 2 * origTotal) return null;
    if (!isFinderRatio(c)) return null;
    const centerX = x - c[4] - c[3] - c[2] / 2;
    return {centerX, total};
}

function findFinderPatterns(bits: Uint8Array, width: number, height: number): FinderCenter[] {
    const centers: FinderCenter[] = [];
    const step = Math.max(1, Math.min(3, Math.floor(height / 160)));

    const register = (cx: number, cy: number, mod: number) => {
        for (const existing of centers) {
            const dist = Math.hypot(existing.x - cx, existing.y - cy);
            if (dist <= Math.max(mod * 2.5, existing.moduleSize * 2.5) && Math.abs(existing.moduleSize - mod) <= Math.max(2, mod)) {
                const n = existing.count + 1;
                existing.x = (existing.x * existing.count + cx) / n;
                existing.y = (existing.y * existing.count + cy) / n;
                existing.moduleSize = (existing.moduleSize * existing.count + mod) / n;
                existing.count = n;
                return;
            }
        }
        centers.push({x: cx, y: cy, moduleSize: mod, count: 1});
    };

    for (let y = step - 1; y < height; y += step) {
        const row = y * width;
        const c: [number, number, number, number, number] = [0, 0, 0, 0, 0];
        let state = 0;

        const handleCandidate = (endX: number) => {
            if (!isFinderRatio(c)) return;
            const total = c[0] + c[1] + c[2] + c[3] + c[4];
            const estX = endX - c[4] - c[3] - c[2] / 2;
            const v = crossCheckVertical(bits, width, height, y, estX, c[2], total);
            if (!v) return;
            const h = crossCheckHorizontal(bits, width, height, Math.round(estX), v.centerY, c[2], v.total);
            if (!h) return;
            register(h.centerX, v.centerY, (h.total + v.total) / 14);
        };

        for (let x = 0; x < width; x++) {
            if (bits[row + x]) {
                if ((state & 1) === 1) state++;
                c[state]++;
            } else {
                if ((state & 1) === 0) {
                    if (state === 4) {
                        handleCandidate(x);
                        c[0] = c[2];
                        c[1] = c[3];
                        c[2] = c[4];
                        c[3] = 1;
                        c[4] = 0;
                        state = 3;
                    } else {
                        state++;
                        c[state]++;
                    }
                } else {
                    c[state]++;
                }
            }
        }
        if (state === 4) handleCandidate(width);
    }

    return centers.sort((a, b) => b.count - a.count);
}

function sampleQrFromTriplet(
    bits: Uint8Array,
    width: number,
    height: number,
    a: FinderCenter,
    b: FinderCenter,
    c: FinderCenter,
): string | null {
    const dAB = Math.hypot(a.x - b.x, a.y - b.y);
    const dBC = Math.hypot(b.x - c.x, b.y - c.y);
    const dAC = Math.hypot(a.x - c.x, a.y - c.y);
    let tl: FinderCenter, p1: FinderCenter, p2: FinderCenter;
    if (dBC >= dAB && dBC >= dAC) {
        tl = a; p1 = b; p2 = c;
    } else if (dAC >= dAB && dAC >= dBC) {
        tl = b; p1 = a; p2 = c;
    } else {
        tl = c; p1 = a; p2 = b;
    }
    // Check approximate right angle & similar leg lengths
    const leg1 = Math.hypot(p1.x - tl.x, p1.y - tl.y);
    const leg2 = Math.hypot(p2.x - tl.x, p2.y - tl.y);
    if (leg1 < 12 || leg2 < 12) return null;
    if (Math.max(leg1, leg2) / Math.min(leg1, leg2) > 1.35) return null;
    const cross = (p1.x - tl.x) * (p2.y - tl.y) - (p1.y - tl.y) * (p2.x - tl.x);
    // In screen coordinates (+x right, +y down), (TR - TL) x (BL - TL) > 0
    const tr = cross > 0 ? p1 : p2;
    const bl = cross > 0 ? p2 : p1;

    const avgMod = (tl.moduleSize + tr.moduleSize + bl.moduleSize) / 3;
    const estDim = Math.round(((leg1 + leg2) / (2 * avgMod)) + 7);
    const baseVersion = Math.max(1, Math.min(14, Math.round((estDim - 17) / 4)));

    // Try exact estimated version first, then neighbors +/-1 for scale tolerance
    const candidateVersions = [baseVersion];
    if (baseVersion > 1) candidateVersions.push(baseVersion - 1);
    if (baseVersion < 14) candidateVersions.push(baseVersion + 1);

    for (const version of candidateVersions) {
        const dim = 17 + 4 * version;
        const span = dim - 7;
        const ux = (tr.x - tl.x) / span;
        const uy = (tr.y - tl.y) / span;
        const vx = (bl.x - tl.x) / span;
        const vy = (bl.y - tl.y) / span;
        const ox = tl.x - 3.5 * ux - 3.5 * vx;
        const oy = tl.y - 3.5 * uy - 3.5 * vy;

        const modules = new Uint8Array(dim * dim);
        const modPx = Math.hypot(ux, uy);
        const useVote = modPx >= 3;
        for (let r = 0; r < dim; r++) {
            for (let col = 0; col < dim; col++) {
                const sx = ox + (col + 0.5) * ux + (r + 0.5) * vx;
                const sy = oy + (col + 0.5) * uy + (r + 0.5) * vy;
                const ix = Math.round(sx);
                const iy = Math.round(sy);
                if (ix < 0 || ix >= width || iy < 0 || iy >= height) {
                    modules[r * dim + col] = 0;
                    continue;
                }
                if (useVote && ix > 0 && ix < width - 1 && iy > 0 && iy < height - 1) {
                    const sum =
                        bits[(iy - 1) * width + ix] +
                        bits[iy * width + ix - 1] +
                        bits[iy * width + ix] * 2 +
                        bits[iy * width + ix + 1] +
                        bits[(iy + 1) * width + ix];
                    modules[r * dim + col] = sum >= 3 ? 1 : 0;
                } else {
                    modules[r * dim + col] = bits[iy * width + ix];
                }
            }
        }
        const decoded = decodeQrMatrix(modules, dim);
        if (decoded !== null) return decoded;
    }
    return null;
}

function decodeQrFromBits(bits: Uint8Array, width: number, height: number): DecodedCode[] {
    const centers = findFinderPatterns(bits, width, height);
    if (centers.length < 3) return [];
    const results: DecodedCode[] = [];
    const limit = Math.min(centers.length, 9);
    const used = new Set<number>();
    for (let i = 0; i < limit; i++) {
        if (used.has(i)) continue;
        for (let j = i + 1; j < limit; j++) {
            if (used.has(j)) continue;
            for (let k = j + 1; k < limit; k++) {
                if (used.has(k)) continue;
                const text = sampleQrFromTriplet(bits, width, height, centers[i], centers[j], centers[k]);
                if (text !== null) {
                    results.push({format: 'QR Code', text});
                    used.add(i);
                    used.add(j);
                    used.add(k);
                    break;
                }
            }
            if (used.has(i)) break;
        }
    }
    return results;
}

// --- 1D Barcode Decoders (Code 128, EAN-13, Code 39) ---
const CODE128_PATTERNS: readonly string[] = [
    '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
    '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
    '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
    '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
    '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
    '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
    '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
    '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
    '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
    '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
    '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

const CODE128_MAP = new Map<string, number>();
CODE128_PATTERNS.forEach((p, idx) => CODE128_MAP.set(p, idx));

function extractRuns(line: Uint8Array): {startsDark: boolean; runs: number[]} {
    const runs: number[] = [];
    if (line.length === 0) return {startsDark: false, runs};
    const startsDark = line[0] === 1;
    let cur = line[0];
    let len = 1;
    for (let i = 1; i < line.length; i++) {
        if (line[i] === cur) {
            len++;
        } else {
            runs.push(len);
            cur = line[i];
            len = 1;
        }
    }
    runs.push(len);
    return {startsDark, runs};
}

function matchCode128Symbol(runs: number[], offset: number, count: number, totalModules: number): number {
    if (offset + count > runs.length) return -1;
    let sum = 0;
    for (let i = 0; i < count; i++) sum += runs[offset + i];
    if (sum < totalModules) return -1;
    const mod = sum / totalModules;
    let key = '';
    let acc = 0;
    for (let i = 0; i < count; i++) {
        const w = Math.round(runs[offset + i] / mod);
        if (w < 1 || w > 4) return -1;
        key += String(w);
        acc += w;
    }
    if (acc !== totalModules) return -1;
    return CODE128_MAP.get(key) ?? -1;
}

function decodeCode128FromRuns(startsDark: boolean, runs: number[]): string | null {
    const firstBar = startsDark ? 0 : 1;
    for (let start = firstBar; start + 19 <= runs.length; start += 2) {
        const startCode = matchCode128Symbol(runs, start, 6, 11);
        if (startCode !== 103 && startCode !== 104 && startCode !== 105) continue;
        const symbols: number[] = [startCode];
        let pos = start + 6;
        let stopped = false;
        while (pos + 6 <= runs.length) {
            if (pos + 7 <= runs.length && matchCode128Symbol(runs, pos, 7, 13) === 106) {
                stopped = true;
                break;
            }
            const sym = matchCode128Symbol(runs, pos, 6, 11);
            if (sym < 0 || sym >= 106) break;
            symbols.push(sym);
            pos += 6;
        }
        if (!stopped || symbols.length < 3) continue;
        const checkSym = symbols[symbols.length - 1];
        let sum = symbols[0];
        for (let i = 1; i < symbols.length - 1; i++) sum += symbols[i] * i;
        if (sum % 103 !== checkSym) continue;

        let mode: 'A' | 'B' | 'C' = startCode === 103 ? 'A' : startCode === 104 ? 'B' : 'C';
        let out = '';
        for (let i = 1; i < symbols.length - 1; i++) {
            const s = symbols[i];
            if (mode === 'C') {
                if (s < 100) out += String(s).padStart(2, '0');
                else if (s === 100) mode = 'B';
                else if (s === 101) mode = 'A';
            } else if (mode === 'B') {
                if (s < 95) out += String.fromCharCode(s + 32);
                else if (s === 99) mode = 'C';
                else if (s === 101) mode = 'A';
            } else {
                if (s < 64) out += String.fromCharCode(s + 32);
                else if (s < 96) out += String.fromCharCode(s - 64);
                else if (s === 99) mode = 'C';
                else if (s === 100) mode = 'B';
            }
        }
        if (out.length > 0) return out;
    }
    return null;
}

const EAN_L = new Map<string, number>([
    ['3211', 0], ['2221', 1], ['2122', 2], ['1411', 3], ['1132', 4],
    ['1231', 5], ['1114', 6], ['1312', 7], ['1213', 8], ['3112', 9],
]);
const EAN_G = new Map<string, number>([
    ['1123', 0], ['1222', 1], ['2212', 2], ['1141', 3], ['2311', 4],
    ['1321', 5], ['4111', 6], ['2131', 7], ['3121', 8], ['2113', 9],
]);
const EAN_FIRST = new Map<string, number>([
    ['LLLLLL', 0], ['LLGLGG', 1], ['LLGGLG', 2], ['LLGGGL', 3], ['LGLLGG', 4],
    ['LGGLLG', 5], ['LGGGLL', 6], ['LGLGLG', 7], ['LGLGGL', 8], ['LGGLGL', 9],
]);

function normalize4(runs: number[], offset: number): string | null {
    const sum = runs[offset] + runs[offset + 1] + runs[offset + 2] + runs[offset + 3];
    if (sum < 7) return null;
    const mod = sum / 7;
    let key = '';
    let acc = 0;
    for (let i = 0; i < 4; i++) {
        const w = Math.round(runs[offset + i] / mod);
        if (w < 1 || w > 4) return null;
        key += String(w);
        acc += w;
    }
    return acc === 7 ? key : null;
}

function decodeEan13FromRuns(startsDark: boolean, runs: number[]): string | null {
    const firstBar = startsDark ? 0 : 1;
    // Left guard (3) + 6*4 + Center guard (5) + 6*4 + Right guard (3) = 59 runs
    for (let s = firstBar; s + 59 <= runs.length; s += 2) {
        const lg = (runs[s] + runs[s + 1] + runs[s + 2]) / 3;
        if (lg < 0.9) continue;
        if (
            Math.abs(runs[s] - lg) > lg * 0.6 ||
            Math.abs(runs[s + 1] - lg) > lg * 0.6 ||
            Math.abs(runs[s + 2] - lg) > lg * 0.6
        ) continue;

        let parity = '';
        const digits: number[] = [];
        let ok = true;
        for (let i = 0; i < 6; i++) {
            const k = normalize4(runs, s + 3 + i * 4);
            if (!k) { ok = false; break; }
            if (EAN_L.has(k)) {
                parity += 'L';
                digits.push(EAN_L.get(k)!);
            } else if (EAN_G.has(k)) {
                parity += 'G';
                digits.push(EAN_G.get(k)!);
            } else {
                ok = false; break;
            }
        }
        if (!ok) continue;
        const firstDigit = EAN_FIRST.get(parity);
        if (firstDigit === undefined) continue;

        // Center guard 1:1:1:1:1
        const cg = s + 27;
        const cm = (runs[cg] + runs[cg + 1] + runs[cg + 2] + runs[cg + 3] + runs[cg + 4]) / 5;
        for (let i = 0; i < 5; i++) {
            if (Math.abs(runs[cg + i] - cm) > cm * 0.65) { ok = false; break; }
        }
        if (!ok) continue;

        for (let i = 0; i < 6; i++) {
            // R-codes are exact complement of L-codes (same run pattern starting with bar)
            const k = normalize4(runs, cg + 5 + i * 4);
            if (!k || !EAN_L.has(k)) { ok = false; break; }
            digits.push(EAN_L.get(k)!);
        }
        if (!ok) continue;

        const full = [firstDigit, ...digits];
        let checkSum = 0;
        for (let i = 0; i < 12; i++) checkSum += full[i] * (i % 2 === 0 ? 1 : 3);
        if ((10 - (checkSum % 10)) % 10 !== full[12]) continue;
        return full.join('');
    }
    return null;
}

const CODE39_MAP = new Map<string, string>([
    ['nnnwWnwnn'.toLowerCase(), '0'],
]);
// Build exact Code 39 map (9 elements: bar/space alternating, 'w'=wide, 'n'=narrow)
const CODE39_TABLE: readonly [string, string][] = [
    ['0', 'nnnwwnwnn'], ['1', 'wnnwnnnnw'], ['2', 'nnwwnnnnw'], ['3', 'wnwwnnnnn'],
    ['4', 'nnnwwnnnw'], ['5', 'wnnwwnnnn'], ['6', 'nnwwwnnnn'], ['7', 'nnnwnnwnw'],
    ['8', 'wnnwnnwnn'], ['9', 'nnwwnnwnn'], ['A', 'wnnnnwnnw'], ['B', 'nnwnnwnnw'],
    ['C', 'wnwnnwnnn'], ['D', 'nnnnwwnnw'], ['E', 'wnnnwwnnn'], ['F', 'nnwnwwnnn'],
    ['G', 'nnnnnwwnw'], ['H', 'wnnnnwwnn'], ['I', 'nnwnnwwnn'], ['J', 'nnnnwwwnn'],
    ['K', 'wnnnnnnww'], ['L', 'nnwnnnnww'], ['M', 'wnwnnnnwn'], ['N', 'nnnnwnnww'],
    ['O', 'wnnnwnnwn'], ['P', 'nnwnwnnwn'], ['Q', 'nnnnnnwww'], ['R', 'wnnnnnwwn'],
    ['S', 'nnwnnnwwn'], ['T', 'nnnnwnwwn'], ['U', 'wwnnnnnnw'], ['V', 'nwwnnnnnw'],
    ['W', 'wwwnnnnnn'], ['X', 'nwnnwnnnw'], ['Y', 'wwnnwnnnn'], ['Z', 'nwwnwnnnn'],
    ['-', 'nwnnnnwnw'], ['.', 'wwnnnnwnn'], [' ', 'nwwnnnwnn'], ['$', 'nwnwnwnnn'],
    ['/', 'nwnwnnnwn'], ['+', 'nwnnnwnwn'], ['%', 'nnnwnwnwn'], ['*', 'nwnnwnwnn'],
];
CODE39_MAP.clear();
for (const [ch, pat] of CODE39_TABLE) CODE39_MAP.set(pat, ch);

function matchCode39Char(runs: number[], offset: number): string | null {
    if (offset + 9 > runs.length) return null;
    const slice = runs.slice(offset, offset + 9);
    const sorted = slice.slice().sort((a, b) => a - b);
    // Code 39 has 6 narrow and 3 wide elements
    const narrowAvg = (sorted[0] + sorted[1] + sorted[2] + sorted[3] + sorted[4] + sorted[5]) / 6;
    const wideAvg = (sorted[6] + sorted[7] + sorted[8]) / 3;
    if (wideAvg < narrowAvg * 1.6) return null;
    const mid = (narrowAvg + wideAvg) / 2;
    let pat = '';
    for (let i = 0; i < 9; i++) pat += slice[i] > mid ? 'w' : 'n';
    return CODE39_MAP.get(pat) ?? null;
}

function decodeCode39FromRuns(startsDark: boolean, runs: number[]): string | null {
    const firstBar = startsDark ? 0 : 1;
    for (let s = firstBar; s + 29 <= runs.length; s += 2) {
        if (matchCode39Char(runs, s) !== '*') continue;
        let out = '';
        let pos = s + 10;
        let stopped = false;
        while (pos + 9 <= runs.length) {
            const ch = matchCode39Char(runs, pos);
            if (!ch) break;
            if (ch === '*') {
                stopped = true;
                break;
            }
            out += ch;
            pos += 10;
        }
        if (stopped && out.length >= 2) return out;
    }
    return null;
}

function scan1DLine(line: Uint8Array): DecodedCode | null {
    for (const candidate of [line, line.slice().reverse()]) {
        const {startsDark, runs} = extractRuns(candidate);
        if (runs.length < 19) continue;
        const c128 = decodeCode128FromRuns(startsDark, runs);
        if (c128) return {format: 'Code 128', text: c128};
        const ean = decodeEan13FromRuns(startsDark, runs);
        if (ean) return {format: 'EAN-13', text: ean};
        const c39 = decodeCode39FromRuns(startsDark, runs);
        if (c39) return {format: 'Code 39', text: c39};
    }
    return null;
}

function decode1DFromBits(bits: Uint8Array, width: number, height: number): DecodedCode[] {
    const found: DecodedCode[] = [];
    // Horizontal scanlines
    const hSteps = Math.min(24, height);
    for (let i = 1; i <= hSteps; i++) {
        const y = Math.floor((i * height) / (hSteps + 1));
        const res = scan1DLine(bits.subarray(y * width, (y + 1) * width));
        if (res) found.push(res);
    }
    if (found.length > 0) return deduplicateCodes(found);

    // Vertical scanlines (90-degree rotated barcodes)
    const vSteps = Math.min(16, width);
    const col = new Uint8Array(height);
    for (let i = 1; i <= vSteps; i++) {
        const x = Math.floor((i * width) / (vSteps + 1));
        for (let y = 0; y < height; y++) col[y] = bits[y * width + x];
        const res = scan1DLine(col);
        if (res) found.push(res);
    }
    return deduplicateCodes(found);
}

export function decodeCodesFromRgba(
    data: Uint8Array,
    width: number,
    height: number,
    rowstride = width * 4,
): DecodedCode[] {
    if (width < 21 || height < 21 || data.length < height * rowstride) return [];
    const gray = rgbaToGray(data, width, height, rowstride);

    // Pass 1: Global Otsu (sharp desktop screenshots)
    const otsu = binarizeGlobal(gray, false);
    let results = decodeQrFromBits(otsu, width, height);
    if (results.length > 0) return deduplicateCodes(results);

    // Pass 2: Adaptive threshold (uneven lighting / photos / gradients)
    const adaptive = binarizeAdaptive(gray, false);
    results = decodeQrFromBits(adaptive, width, height);
    if (results.length > 0) return deduplicateCodes(results);

    // Pass 3: 1D Barcodes (Code 128, EAN-13, Code 39)
    results = decode1DFromBits(otsu, width, height);
    if (results.length > 0) return deduplicateCodes(results);
    results = decode1DFromBits(adaptive, width, height);
    if (results.length > 0) return deduplicateCodes(results);

    // Pass 4: Inverted polarity (white-on-dark terminal QR codes / inverted barcodes)
    const inverted = binarizeGlobal(gray, true);
    results = decodeQrFromBits(inverted, width, height);
    if (results.length > 0) return deduplicateCodes(results);
    return deduplicateCodes(decode1DFromBits(inverted, width, height));
}
