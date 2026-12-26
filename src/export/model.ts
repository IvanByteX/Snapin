export const EXPORT_FORMATS = ['png', 'jpeg', 'webp'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const DEFAULT_FILENAME_TEMPLATE = 'Snapin-{YYYY}{MM}{DD}-{HH}{mm}{ss}';

export function normalizeExportFormat(value: string): ExportFormat {
    const low = value.trim().toLowerCase();
    if (low === 'jpg' || low === 'jpeg') return 'jpeg';
    if (low === 'webp') return 'webp';
    return 'png';
}

export function exportFormatExtension(format: ExportFormat): string {
    if (format === 'jpeg') return 'jpg';
    if (format === 'webp') return 'webp';
    return 'png';
}

export function exportFormatMime(format: ExportFormat): string {
    if (format === 'jpeg') return 'image/jpeg';
    if (format === 'webp') return 'image/webp';
    return 'image/png';
}

export function resolveExportFormatFromPath(filePath: string, fallback: ExportFormat): ExportFormat {
    const low = filePath.trim().toLowerCase();
    if (low.endsWith('.jpg') || low.endsWith('.jpeg')) return 'jpeg';
    if (low.endsWith('.webp')) return 'webp';
    if (low.endsWith('.png')) return 'png';
    return fallback;
}

export interface ExportFilenameMeta {
    date?: Date;
    width: number;
    height: number;
    format: ExportFormat;
}

function pad2(n: number): string {
    return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

export function formatExportFilename(template: string, meta: ExportFilenameMeta): string {
    const now = meta.date ?? new Date();
    const yyyy = String(now.getFullYear());
    const mm = pad2(now.getMonth() + 1);
    const dd = pad2(now.getDate());
    const hh = pad2(now.getHours());
    const min = pad2(now.getMinutes());
    const ss = pad2(now.getSeconds());
    const w = String(Math.max(1, Math.round(meta.width)));
    const h = String(Math.max(1, Math.round(meta.height)));

    const rawTemplate = template.trim() || DEFAULT_FILENAME_TEMPLATE;
    const expanded = rawTemplate
        .replace(/\{YYYY\}/g, yyyy)
        .replace(/\{MM\}/g, mm)
        .replace(/\{DD\}/g, dd)
        .replace(/\{HH\}/g, hh)
        .replace(/\{mm\}/g, min)
        .replace(/\{ss\}/g, ss)
        .replace(/\{date\}/gi, `${yyyy}${mm}${dd}`)
        .replace(/\{time\}/gi, `${hh}${min}${ss}`)
        .replace(/\{width\}/gi, w)
        .replace(/\{height\}/gi, h)
        .replace(/\{w\}/gi, w)
        .replace(/\{h\}/gi, h);

    // Strip path traversal, path separators, and control characters so custom templates stay inside the target folder.
    let safe = expanded
        .replace(/[/\\\0:*?"<>|]/g, '-')
        .replace(/\.{2,}/g, '')
        .replace(/^[\s.-]+|[\s.]+$/g, '')
        .replace(/-{2,}/g, '-')
        .slice(0, 120);
    if (!safe) safe = `Snapin-${yyyy}${mm}${dd}-${hh}${min}${ss}`;

    const ext = exportFormatExtension(meta.format);
    const stripped = safe.replace(/\.(?:png|jpe?g|webp)$/i, '');
    return `${stripped || 'Snapin'}.${ext}`;
}
