const CJK_CLASS =
    '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}，。！？；：、（）【】《》“”‘’「」『』—…';
const CJK_GAP = new RegExp(`(?<=[${CJK_CLASS}]) +(?=[${CJK_CLASS}])`, 'gu');
const ENDS_CJK = new RegExp(`[${CJK_CLASS}]$`, 'u');
const STARTS_CJK = new RegExp(`^[${CJK_CLASS}]`, 'u');

const CODE_START =
    /^(?:\$\s+|>>>\s+|#\s*include\b|import\s+|from\s+\S+\s+import\b|export\s+(?:default\s+|const\s+|let\s+|function\s+|class\s+|interface\s+|type\s+)|const\s+|let\s+|var\s+|function\s+|def\s+|class\s+|fn\s+|pub\s+|return\b|if\s*\(|else\b|for\s*\(|while\s*\(|switch\s*\(|try\s*\{|catch\s*\(|\/\/|\/\*|\*\/)/;
const CODE_SYNTAX = /(?:=>|::|===|!==|==|!=|<=|>=|&&|\|\||:=|->|\{\s*$|\}\s*;?\s*$|;\s*$)/;
const BULLET_LINE = /^(\s*)[•·▪▫◦●○■□\-*+]\s+(.+)$/;
const ORDERED_LINE = /^(\s*)(\d+[.)]|[（(]\d+[)）])\s+(.+)$/;
const HEADING_LINE = /^#{1,6}\s+\S/;

type Block =
    | {kind: 'code'; lines: string[]}
    | {kind: 'table'; rows: string[][]; rawLines: string[]}
    | {kind: 'list'; items: {indent: string; marker: string; ordered: boolean; lines: string[]}[]}
    | {kind: 'heading'; line: string}
    | {kind: 'paragraph'; lines: string[]};

function cleanProseLine(line: string): string {
    return line.trim().replace(CJK_GAP, '').replace(/ {2,}/g, ' ');
}

function joinProseLines(lines: string[]): string {
    let out = '';
    for (const raw of lines) {
        const next = cleanProseLine(raw);
        if (!next) continue;
        if (!out) {
            out = next;
            continue;
        }
        if (/[A-Za-z]-$/.test(out) && /^[a-z]/.test(next)) {
            out = out.slice(0, -1) + next;
        } else if (ENDS_CJK.test(out) || STARTS_CJK.test(next)) {
            out += next;
        } else {
            out += ' ' + next;
        }
    }
    return out;
}

function isIndentedCode(line: string): boolean {
    return /^(?:\t| {2,})\S/.test(line);
}

function isCodeLine(line: string): boolean {
    const trimmed = line.trim();
    if (!trimmed) return false;
    if (isIndentedCode(line)) return true;
    if (/^[{}()[\];]+$/.test(trimmed)) return true;
    if (CODE_START.test(trimmed)) return true;
    if (CODE_SYNTAX.test(trimmed) && !/[，。！？；：]/.test(trimmed)) return true;
    return false;
}

function parseTableRow(line: string): string[] | null {
    const trimmed = line.trim();
    if (!trimmed || BULLET_LINE.test(line) || ORDERED_LINE.test(line)) return null;
    if (trimmed.includes('|') && !trimmed.includes('||')) {
        const inner = trimmed.replace(/^\|/, '').replace(/\|$/, '');
        const cells = inner.split('|').map(c => c.trim());
        if (cells.length >= 2 && cells.every(c => c.length > 0)) return cells;
    }
    if (isIndentedCode(line) || CODE_START.test(trimmed)) return null;
    const cols = trimmed.split(/\t+| {2,}/).map(c => c.trim()).filter(Boolean);
    if (cols.length >= 2) return cols;
    return null;
}

function isSeparatorRow(cells: string[]): boolean {
    return cells.every(c => /^:?-{2,}:?$/.test(c));
}

function parseListLine(line: string): {indent: string; marker: string; ordered: boolean; text: string} | null {
    const bullet = line.match(BULLET_LINE);
    if (bullet) return {indent: bullet[1], marker: '-', ordered: false, text: bullet[2]};
    const ordered = line.match(ORDERED_LINE);
    if (ordered) {
        const num = ordered[2].replace(/[^\d]/g, '');
        return {indent: ordered[1], marker: `${num}.`, ordered: true, text: ordered[3]};
    }
    return null;
}

function parseBlocks(text: string): Block[] {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    const blocks: Block[] = [];
    let i = 0;

    while (i < lines.length) {
        if (!lines[i].trim()) {
            i++;
            continue;
        }

        // 0. Existing fenced code block (keeps repeated Markdown formatting idempotent).
        const fenceMatch = lines[i].trim().match(/^(`{3,}|~{3,})/);
        if (fenceMatch) {
            const fence = fenceMatch[1];
            const codeLines: string[] = [];
            i++;
            while (i < lines.length && !lines[i].trim().startsWith(fence)) {
                codeLines.push(lines[i].replace(/\s+$/, ''));
                i++;
            }
            if (i < lines.length) i++;
            blocks.push({kind: 'code', lines: codeLines});
            continue;
        }

        // 1. Contiguous table block (>= 2 matching multi-column rows).
        const firstRow = parseTableRow(lines[i]);
        if (firstRow) {
            const rows: string[][] = [firstRow];
            const rawLines: string[] = [lines[i]];
            let j = i + 1;
            while (j < lines.length && lines[j].trim()) {
                const row = parseTableRow(lines[j]);
                if (!row) break;
                rows.push(row);
                rawLines.push(lines[j]);
                j++;
            }
            const dataRows = rows.filter(r => !isSeparatorRow(r));
            const counts = dataRows.map(r => r.length);
            const minCols = Math.min(...counts);
            const maxCols = Math.max(...counts);
            if (dataRows.length >= 2 && minCols >= 2 && maxCols - minCols <= 1) {
                blocks.push({kind: 'table', rows: dataRows, rawLines});
                i = j;
                continue;
            }
        }

        // 2. Code block (preserves exact leading indentation and spaces).
        if (isCodeLine(lines[i])) {
            const codeLines: string[] = [];
            while (i < lines.length) {
                if (!lines[i].trim()) {
                    // Keep single blank lines inside a code block if followed by more code.
                    if (i + 1 < lines.length && isCodeLine(lines[i + 1])) {
                        codeLines.push('');
                        i++;
                        continue;
                    }
                    break;
                }
                if (!isCodeLine(lines[i])) break;
                codeLines.push(lines[i].replace(/\s+$/, ''));
                i++;
            }
            blocks.push({kind: 'code', lines: codeLines});
            continue;
        }

        // 3. Explicit Markdown heading line.
        if (HEADING_LINE.test(lines[i].trim())) {
            blocks.push({kind: 'heading', line: cleanProseLine(lines[i])});
            i++;
            continue;
        }

        // 4. Bullet or numbered list block.
        const firstList = parseListLine(lines[i]);
        if (firstList) {
            const items: {indent: string; marker: string; ordered: boolean; lines: string[]}[] = [
                {indent: firstList.indent, marker: firstList.marker, ordered: firstList.ordered, lines: [firstList.text]},
            ];
            i++;
            while (i < lines.length && lines[i].trim()) {
                const nextList = parseListLine(lines[i]);
                if (nextList) {
                    items.push({
                        indent: nextList.indent,
                        marker: nextList.marker,
                        ordered: nextList.ordered,
                        lines: [nextList.text],
                    });
                    i++;
                } else if (!isCodeLine(lines[i]) && !parseTableRow(lines[i])) {
                    items[items.length - 1].lines.push(lines[i]);
                    i++;
                } else {
                    break;
                }
            }
            blocks.push({kind: 'list', items});
            continue;
        }

        // 5. Regular prose paragraph (joins wrapped CJK/Latin lines).
        const paraLines: string[] = [lines[i]];
        i++;
        while (i < lines.length && lines[i].trim()) {
            if (isCodeLine(lines[i]) || parseListLine(lines[i]) || HEADING_LINE.test(lines[i].trim())) break;
            const maybeRow = parseTableRow(lines[i]);
            if (maybeRow && i + 1 < lines.length && parseTableRow(lines[i + 1])) break;
            paraLines.push(lines[i]);
            i++;
        }
        blocks.push({kind: 'paragraph', lines: paraLines});
    }

    return blocks;
}

function escapeCell(cell: string): string {
    return cleanProseLine(cell).replace(/\|/g, '\\|');
}

/**
 * Reflows OCR prose paragraphs (Chinese and English) while preserving code indentation,
 * table column alignment, lists, numbers and plain-text URLs.
 */
export function formatParagraphs(text: string): string {
    const blocks = parseBlocks(text);
    return blocks
        .map(block => {
            switch (block.kind) {
                case 'code':
                    return block.lines.join('\n');
                case 'table':
                    return block.rows.map(r => r.map(cleanProseLine).join('  ')).join('\n');
                case 'heading':
                    return block.line;
                case 'list':
                    return block.items
                        .map(item => `${item.indent}${item.marker} ${joinProseLines(item.lines)}`)
                        .join('\n');
                case 'paragraph':
                    return joinProseLines(block.lines);
            }
        })
        .join('\n\n');
}

/**
 * Formats OCR text into clean Markdown: reflowed paragraphs, normalized lists,
 * GFM tables for aligned columns, and fenced code blocks preserving indentation.
 * Keeps URLs as plain text without auto-linking or execution.
 */
export function formatMarkdown(text: string): string {
    const blocks = parseBlocks(text);
    return blocks
        .map(block => {
            switch (block.kind) {
                case 'code': {
                    const fence = block.lines.some(l => l.includes('```')) ? '~~~~' : '```';
                    return `${fence}\n${block.lines.join('\n')}\n${fence}`;
                }
                case 'table': {
                    const colCount = Math.max(...block.rows.map(r => r.length));
                    const pad = (row: string[]) => {
                        const out = row.map(escapeCell);
                        while (out.length < colCount) out.push('');
                        return `| ${out.join(' | ')} |`;
                    };
                    const [header, ...body] = block.rows;
                    const sep = `| ${Array.from({length: colCount}, () => '---').join(' | ')} |`;
                    return [pad(header), sep, ...body.map(pad)].join('\n');
                }
                case 'heading':
                    return block.line;
                case 'list':
                    return block.items
                        .map(item => `${item.indent}${item.marker} ${joinProseLines(item.lines)}`)
                        .join('\n');
                case 'paragraph':
                    return joinProseLines(block.lines);
            }
        })
        .join('\n\n');
}

export function formatSingleLine(text: string): string {
    const lines = text
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map(l => l.trim())
        .filter(Boolean);
    if (lines.length === 0) return '';
    return joinProseLines(lines).replace(/\s{2,}/g, ' ').trim();
}

export function countOcrTextStats(text: string): {chars: number; lines: number} {
    const normalized = text.replace(/\r\n?/g, '\n');
    const trimmed = normalized.trim();
    if (!trimmed) return {chars: 0, lines: 0};
    return {
        chars: Array.from(normalized).length,
        lines: normalized.split('\n').length,
    };
}
