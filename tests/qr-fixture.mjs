// Pure JS synthetic QR Code (V1–V4 Byte mode, EC Level M) and 1D Barcode (Code 128, EAN-13, Code 39)
// rasterizer for automated Node unit tests and isolated GNOME Shell sessions. Zero external deps.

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
const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]]);

function rsEncode(data, ecCount) {
    let gen = [1];
    for (let i = 0; i < ecCount; i++) {
        const next = new Array(gen.length + 1).fill(0);
        for (let j = 0; j < gen.length; j++) {
            next[j] ^= gen[j];
            next[j + 1] ^= gfMul(gen[j], GF_EXP[i]);
        }
        gen = next;
    }
    const rem = new Uint8Array(ecCount);
    for (let i = 0; i < data.length; i++) {
        const factor = data[i] ^ rem[0];
        for (let j = 0; j < ecCount - 1; j++) rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], factor);
        rem[ecCount - 1] = gfMul(gen[ecCount], factor);
    }
    return rem;
}

// EC Level M tables for V1–V4: [version, dim, dataBytes, ecPerBlock, blocks, alignCenters]
const VERSIONS_M = [
    [1, 21, 16, 10, 1, []],
    [2, 25, 28, 16, 1, [6, 18]],
    [3, 29, 44, 26, 1, [6, 22]],
    [4, 33, 64, 18, 2, [6, 26]],
];

function bchFormat(ecIndicator, mask) {
    const d = ((ecIndicator & 3) << 3) | (mask & 7);
    let rem = d << 10;
    for (let bit = 14; bit >= 10; bit--) {
        if (rem & (1 << bit)) rem ^= 0x537 << (bit - 10);
    }
    return ((d << 10) | rem) ^ 0x5412;
}

function maskBit(mask, r, c) {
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

export function encodeQrMatrix(text, mask = 2) {
    const utf8 = new TextEncoder().encode(text);
    const spec = VERSIONS_M.find(([, , cap]) => utf8.length + 2 <= cap);
    if (!spec) throw Error(`Fixture text too long (${utf8.length} bytes)`);
    const [, dim, dataCap, ecPerBlock, blocks, align] = spec;

    // Build bit stream (Byte mode 0100 + 8-bit length + bytes + terminator + pad bytes)
    const bits = [];
    const pushBits = (val, len) => {
        for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    };
    pushBits(0b0100, 4);
    pushBits(utf8.length, 8);
    for (const b of utf8) pushBits(b, 8);
    for (let i = 0; i < 4 && bits.length < dataCap * 8; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);
    const dataBytes = new Uint8Array(dataCap);
    for (let i = 0; i < bits.length / 8; i++) {
        let v = 0;
        for (let b = 0; b < 8; b++) v = (v << 1) | bits[i * 8 + b];
        dataBytes[i] = v;
    }
    const pads = [0xec, 0x11];
    for (let i = bits.length / 8, p = 0; i < dataCap; i++, p++) dataBytes[i] = pads[p & 1];

    // Split into blocks, compute RS EC, interleave
    const blockDataLen = dataCap / blocks;
    const dataBlocks = [];
    const ecBlocks = [];
    for (let b = 0; b < blocks; b++) {
        const slice = dataBytes.subarray(b * blockDataLen, (b + 1) * blockDataLen);
        dataBlocks.push(slice);
        ecBlocks.push(rsEncode(slice, ecPerBlock));
    }
    const codewords = [];
    for (let i = 0; i < blockDataLen; i++) for (let b = 0; b < blocks; b++) codewords.push(dataBlocks[b][i]);
    for (let i = 0; i < ecPerBlock; i++) for (let b = 0; b < blocks; b++) codewords.push(ecBlocks[b][i]);

    const modules = new Uint8Array(dim * dim);
    const isFn = new Uint8Array(dim * dim);
    const setFn = (r, c, dark) => {
        if (r < 0 || r >= dim || c < 0 || c >= dim) return;
        modules[r * dim + c] = dark ? 1 : 0;
        isFn[r * dim + c] = 1;
    };
    const drawFinder = (r0, c0) => {
        for (let dr = -1; dr <= 7; dr++) {
            for (let dc = -1; dc <= 7; dc++) {
                const inside = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
                const dark =
                    inside &&
                    (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
                setFn(r0 + dr, c0 + dc, dark);
            }
        }
    };
    drawFinder(0, 0);
    drawFinder(0, dim - 7);
    drawFinder(dim - 7, 0);

    for (let i = 8; i < dim - 8; i++) {
        setFn(6, i, i % 2 === 0);
        setFn(i, 6, i % 2 === 0);
    }
    for (const r of align) {
        for (const c of align) {
            if ((r <= 8 && c <= 8) || (r <= 8 && c >= dim - 8) || (r >= dim - 8 && c <= 8)) continue;
            for (let dr = -2; dr <= 2; dr++) {
                for (let dc = -2; dc <= 2; dc++) {
                    const dark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
                    setFn(r + dr, c + dc, dark);
                }
            }
        }
    }
    // Dark module & reserve format areas
    setFn(dim - 8, 8, true);
    for (let i = 0; i <= 8; i++) {
        if (!isFn[8 * dim + i]) setFn(8, i, false);
        if (!isFn[i * dim + 8]) setFn(i, 8, false);
    }
    for (let i = dim - 8; i < dim; i++) {
        if (!isFn[8 * dim + i]) setFn(8, i, false);
        if (!isFn[i * dim + 8]) setFn(i, 8, false);
    }

    // Write format info (EC Level M => indicator 0b00)
    const fmt = bchFormat(0, mask);
    const fmtBit = idx => (fmt >> idx) & 1;
    const h1 = [0, 1, 2, 3, 4, 5, 7, 8];
    const v1 = [7, 5, 4, 3, 2, 1, 0];
    for (let i = 0; i < 8; i++) setFn(8, h1[i], fmtBit(14 - i) === 1);
    for (let i = 0; i < 7; i++) setFn(v1[i], 8, fmtBit(6 - i) === 1);
    for (let i = 0; i < 7; i++) setFn(dim - 1 - i, 8, fmtBit(14 - i) === 1);
    for (let i = 0; i < 8; i++) setFn(8, dim - 8 + i, fmtBit(7 - i) === 1);

    // Place data codewords in 2-col zigzag with masking
    let bitIdx = 0;
    let upward = true;
    for (let col = dim - 1; col > 0; col -= 2) {
        if (col === 6) col--;
        for (let step = 0; step < dim; step++) {
            const row = upward ? dim - 1 - step : step;
            for (let dc = 0; dc < 2; dc++) {
                const c = col - dc;
                if (isFn[row * dim + c]) continue;
                const bytePos = bitIdx >> 3;
                const bit = bytePos < codewords.length ? (codewords[bytePos] >> (7 - (bitIdx & 7))) & 1 : 0;
                bitIdx++;
                modules[row * dim + c] = maskBit(mask, row, c) ? bit ^ 1 : bit;
            }
        }
        upward = !upward;
    }
    return {modules, dim};
}

export function renderQrRgba(
    text,
    {scale = 6, quiet = 4, invert = false, rotate90 = 0, mask = 2} = {},
) {
    const {modules, dim} = encodeQrMatrix(text, mask);
    const rotated = new Uint8Array(dim * dim);
    const rot = ((rotate90 % 4) + 4) % 4;
    for (let r = 0; r < dim; r++) {
        for (let c = 0; c < dim; c++) {
            const v = modules[r * dim + c];
            let nr = r;
            let nc = c;
            if (rot === 1) { nr = c; nc = dim - 1 - r; }
            else if (rot === 2) { nr = dim - 1 - r; nc = dim - 1 - c; }
            else if (rot === 3) { nr = dim - 1 - c; nc = r; }
            rotated[nr * dim + nc] = v;
        }
    }
    const size = (dim + quiet * 2) * scale;
    const data = new Uint8Array(size * size * 4);
    const bg = invert ? 18 : 250;
    const fg = invert ? 245 : 16;
    for (let y = 0; y < size; y++) {
        const mr = Math.floor(y / scale) - quiet;
        for (let x = 0; x < size; x++) {
            const mc = Math.floor(x / scale) - quiet;
            const dark = mr >= 0 && mr < dim && mc >= 0 && mc < dim && rotated[mr * dim + mc] === 1;
            const v = dark ? fg : bg;
            const idx = (y * size + x) * 4;
            data[idx] = v;
            data[idx + 1] = v;
            data[idx + 2] = v;
            data[idx + 3] = 255;
        }
    }
    return {data, width: size, height: size, dim, modules: rotated};
}

const CODE128_PATTERNS = [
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

function renderBarsRgba(bars, {scale = 3, height = 80, quiet = 12} = {}) {
    const width = (bars.length + quiet * 2) * scale;
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const bx = Math.floor(x / scale) - quiet;
            const dark = y >= 10 && y < height - 10 && bx >= 0 && bx < bars.length && bars[bx] === 1;
            const v = dark ? 16 : 250;
            const idx = (y * width + x) * 4;
            data[idx] = v;
            data[idx + 1] = v;
            data[idx + 2] = v;
            data[idx + 3] = 255;
        }
    }
    return {data, width, height};
}

export function renderCode128Rgba(text, opts = {}) {
    const syms = [104]; // Start B
    for (const ch of text) syms.push(ch.charCodeAt(0) - 32);
    let check = syms[0];
    for (let i = 1; i < syms.length; i++) check += syms[i] * i;
    syms.push(check % 103);
    syms.push(106); // Stop
    const bars = [];
    for (const s of syms) {
        const pat = CODE128_PATTERNS[s];
        for (let i = 0; i < pat.length; i++) {
            const w = Number(pat[i]);
            const dark = i % 2 === 0 ? 1 : 0;
            for (let k = 0; k < w; k++) bars.push(dark);
        }
    }
    return renderBarsRgba(bars, opts);
}

const EAN_L_BITS = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const EAN_G_BITS = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
const EAN_R_BITS = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
const EAN_PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

export function renderEan13Rgba(digits13, opts = {}) {
    const d = digits13.split('').map(Number);
    let bits = '101';
    const par = EAN_PARITY[d[0]];
    for (let i = 0; i < 6; i++) bits += par[i] === 'L' ? EAN_L_BITS[d[i + 1]] : EAN_G_BITS[d[i + 1]];
    bits += '01010';
    for (let i = 0; i < 6; i++) bits += EAN_R_BITS[d[i + 7]];
    bits += '101';
    return renderBarsRgba(bits.split('').map(Number), opts);
}
