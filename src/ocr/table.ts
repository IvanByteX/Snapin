// Pure TypeScript structured table reconstruction from Tesseract TSV word boxes
// or column-aligned OCR text. Zero gi:// imports.

export interface TsvWord {
    text: string;
    left: number;
    top: number;
    width: number;
    height: number;
    conf: number;
}

export interface TableExtraction {
    isTable: boolean;
    rows: string[][];
    markdown: string;
    tsv: string;
    csv: string;
}

export function parseTesseractTsv(tsv: string): TsvWord[] {
    if (!tsv || typeof tsv !== 'string') return [];
    const lines = tsv.split(/\r?\n/);
    const words: TsvWord[] = [];
    for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split('\t');
        if (cols.length < 12) continue;
        const level = Number(cols[0]);
        if (level !== 5) continue;
        const left = Number(cols[6]);
        const top = Number(cols[7]);
        const width = Number(cols[8]);
        const height = Number(cols[9]);
        const conf = Number(cols[10]);
        const text = cols.slice(11).join('\t').trim();
        if (
            !text ||
            !Number.isFinite(left) ||
            !Number.isFinite(top) ||
            !Number.isFinite(width) ||
            !Number.isFinite(height) ||
            width <= 0 ||
            height <= 0
        ) {
            continue;
        }
        words.push({text, left, top, width, height, conf: Number.isFinite(conf) ? conf : -1});
    }
    return words;
}

function escapeCsvCell(cell: string): string {
    if (/[",\r\n]/.test(cell)) return '"' + cell.replace(/"/g, '""') + '"';
    return cell;
}

function escapeMdCell(cell: string): string {
    return cell.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

export function formatTableOutputs(rows: readonly (readonly string[])[]): TableExtraction {
    const colCount = rows.reduce((m, r) => Math.max(m, r.length), 0);
    if (rows.length < 2 || colCount < 2) {
        return {isTable: false, rows: [], markdown: '', tsv: '', csv: ''};
    }
    const norm = rows.map(r => {
        const padded = r.slice(0, colCount).map(c => c.trim());
        while (padded.length < colCount) padded.push('');
        return padded;
    });

    const header = '| ' + norm[0].map(escapeMdCell).join(' | ') + ' |';
    const sep = '| ' + Array.from({length: colCount}, () => '---').join(' | ') + ' |';
    const body = norm.slice(1).map(r => '| ' + r.map(escapeMdCell).join(' | ') + ' |');
    const markdown = [header, sep, ...body].join('\n');
    const tsv = norm.map(r => r.map(c => c.replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n');
    const csv = norm.map(r => r.map(escapeCsvCell).join(',')).join('\n');

    return {isTable: true, rows: norm, markdown, tsv, csv};
}

export function reconstructTableFromWords(words: readonly TsvWord[]): TableExtraction {
    if (words.length < 4) return {isTable: false, rows: [], markdown: '', tsv: '', csv: ''};

    // 1. Cluster words into visual rows by vertical overlap / midpoint proximity.
    const sorted = words.slice().sort((a, b) => a.top - b.top || a.left - b.left);
    const rowClusters: {midY: number; height: number; words: TsvWord[]}[] = [];
    for (const w of sorted) {
        const wMid = w.top + w.height / 2;
        let best: (typeof rowClusters)[number] | null = null;
        let bestDist = Infinity;
        for (const rc of rowClusters) {
            const tol = Math.max(rc.height, w.height) * 0.62;
            const d = Math.abs(wMid - rc.midY);
            if (d <= tol && d < bestDist) {
                bestDist = d;
                best = rc;
            }
        }
        if (best) {
            best.words.push(w);
            best.midY = best.words.reduce((s, item) => s + item.top + item.height / 2, 0) / best.words.length;
            best.height = best.words.reduce((s, item) => s + item.height, 0) / best.words.length;
        } else {
            rowClusters.push({midY: wMid, height: w.height, words: [w]});
        }
    }
    if (rowClusters.length < 2) return {isTable: false, rows: [], markdown: '', tsv: '', csv: ''};
    rowClusters.sort((a, b) => a.midY - b.midY);

    // 2. Estimate typical character width to distinguish inter-word space from column gutter.
    const avgHeight = words.reduce((s, w) => s + w.height, 0) / words.length;
    const gutterThreshold = Math.max(14, avgHeight * 1.15);

    // Group adjacent words inside each row into cell segments separated by column gutters.
    interface CellSeg {
        left: number;
        right: number;
        text: string;
    }
    const rowSegs: CellSeg[][] = rowClusters.map(rc => {
        const rw = rc.words.slice().sort((a, b) => a.left - b.left);
        const segs: CellSeg[] = [];
        for (const w of rw) {
            const last = segs[segs.length - 1];
            if (last && w.left - last.right < gutterThreshold) {
                last.right = Math.max(last.right, w.left + w.width);
                last.text += ' ' + w.text;
            } else {
                segs.push({left: w.left, right: w.left + w.width, text: w.text});
            }
        }
        return segs;
    });

    // 3. Build global column anchors from segment left edges.
    const colCenters: {x: number; count: number}[] = [];
    const anchorTol = Math.max(18, avgHeight * 1.6);
    const allSegs = rowSegs.flat().sort((a, b) => a.left - b.left);
    for (const seg of allSegs) {
        let match: (typeof colCenters)[number] | null = null;
        let bestDist = Infinity;
        for (const c of colCenters) {
            const d = Math.abs(seg.left - c.x);
            if (d <= anchorTol && d < bestDist) {
                bestDist = d;
                match = c;
            }
        }
        if (match) {
            match.x = (match.x * match.count + seg.left) / (match.count + 1);
            match.count++;
        } else {
            colCenters.push({x: seg.left, count: 1});
        }
    }
    colCenters.sort((a, b) => a.x - b.x);
    if (colCenters.length < 2) return {isTable: false, rows: [], markdown: '', tsv: '', csv: ''};

    const grid: string[][] = [];
    let multiColRows = 0;
    for (const segs of rowSegs) {
        const row = Array.from({length: colCenters.length}, () => '');
        let populated = 0;
        for (const seg of segs) {
            let bestCol = 0;
            let bestDist = Infinity;
            for (let c = 0; c < colCenters.length; c++) {
                const d = Math.abs(seg.left - colCenters[c].x);
                if (d < bestDist) {
                    bestDist = d;
                    bestCol = c;
                }
            }
            if (!row[bestCol]) populated++;
            row[bestCol] = row[bestCol] ? `${row[bestCol]} ${seg.text}` : seg.text;
        }
        if (populated >= 2) multiColRows++;
        grid.push(row);
    }

    if (multiColRows < 2 || multiColRows / grid.length < 0.5) {
        return {isTable: false, rows: [], markdown: '', tsv: '', csv: ''};
    }
    return formatTableOutputs(grid);
}

// Fallback detector for already-extracted OCR plain text containing tab/pipe/multi-space tables.
export function parseAlignedTextTable(text: string): TableExtraction {
    const lines = text
        .split(/\r?\n/)
        .map(l => l.trim())
        .filter(Boolean);
    if (lines.length < 2) return {isTable: false, rows: [], markdown: '', tsv: '', csv: ''};

    const splitLine = (line: string): string[] => {
        if (line.includes('\t')) return line.split('\t').map(s => s.trim());
        if (line.includes('|') && line.split('|').length >= 3) {
            return line
                .replace(/^\|/, '')
                .replace(/\|$/, '')
                .split('|')
                .map(s => s.trim());
        }
        return line.split(/\s{2,}/).map(s => s.trim());
    };

    const rows = lines
        .filter(l => !/^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/.test(l))
        .map(splitLine);
    const multiCol = rows.filter(r => r.length >= 2).length;
    if (multiCol < 2 || multiCol / rows.length < 0.6) {
        return {isTable: false, rows: [], markdown: '', tsv: '', csv: ''};
    }
    return formatTableOutputs(rows);
}
