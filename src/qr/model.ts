export type CodeFormat = 'QR Code' | 'Code 128' | 'EAN-13' | 'Code 39';

export interface DecodedCode {
    format: CodeFormat;
    text: string;
}

export type QrScanResult =
    | {status: 'ok'; codes: DecodedCode[]}
    | {status: 'empty' | 'timeout' | 'large' | 'failed'};

export function deduplicateCodes(codes: readonly DecodedCode[]): DecodedCode[] {
    const seen = new Set<string>();
    const out: DecodedCode[] = [];
    for (const c of codes) {
        const text = c.text.trim();
        if (!text) continue;
        const key = `${c.format}\0${text}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({format: c.format, text});
    }
    return out;
}
