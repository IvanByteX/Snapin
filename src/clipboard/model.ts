export const CLIPBOARD_LIMITS = {
    maxItems: 8,
    maxItemBytes: 8 * 1024 * 1024,
    maxTotalBytes: 24 * 1024 * 1024,
} as const;

export interface ClipMeta {
    id: number;
    width: number;
    height: number;
    size: number;
    timestampMs: number;
}

export function thumbSize(
    width: number,
    height: number,
    maxWidth = 56,
    maxHeight = 36,
): {width: number; height: number} {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)
        return {width: 1, height: 1};
    const scale = Math.min(1, maxWidth / width, maxHeight / height);
    return {
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * scale)),
    };
}

export function formatClipTime(timestampMs: number): string {
    const d = new Date(timestampMs);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatClipSize(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    if (bytes < 1024) return '<1 KB';
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function gridColumns(count: number): number {
    if (count <= 1) return 1;
    return Math.min(4, count);
}

export function moveGridSelection(
    index: number,
    count: number,
    cols: number,
    dir: 'left' | 'right' | 'up' | 'down',
): number {
    if (count <= 0) return -1;
    const cur = Math.max(0, Math.min(count - 1, index));
    const c = Math.max(1, cols);
    if (dir === 'left') return cur > 0 ? cur - 1 : count - 1;
    if (dir === 'right') return cur + 1 < count ? cur + 1 : 0;
    if (dir === 'up') return cur - c >= 0 ? cur - c : cur;
    return cur + c < count ? cur + c : Math.min(count - 1, cur);
}

export class ClipHistory<T extends ClipMeta> {
    private list: T[] = [];
    private bytes = 0;

    constructor(
        private readonly limits: {maxItems: number; maxItemBytes: number; maxTotalBytes: number} = CLIPBOARD_LIMITS,
    ) {}

    get items(): readonly T[] {
        return this.list;
    }

    get count(): number {
        return this.list.length;
    }

    get totalBytes(): number {
        return this.bytes;
    }

    add(item: T): boolean {
        if (
            !Number.isFinite(item.size) ||
            item.size <= 0 ||
            item.size > this.limits.maxItemBytes ||
            !Number.isFinite(item.width) ||
            !Number.isFinite(item.height) ||
            item.width <= 0 ||
            item.height <= 0
        )
            return false;

        this.list.unshift(item);
        this.bytes += item.size;
        while (
            this.list.length > this.limits.maxItems ||
            (this.list.length > 1 && this.bytes > this.limits.maxTotalBytes)
        ) {
            const removed = this.list.pop();
            if (removed) this.bytes -= removed.size;
        }
        return true;
    }

    get(id: number): T | undefined {
        return this.list.find(item => item.id === id);
    }

    remove(id: number): boolean {
        const idx = this.list.findIndex(item => item.id === id);
        if (idx < 0) return false;
        const [removed] = this.list.splice(idx, 1);
        this.bytes -= removed.size;
        return true;
    }

    clear(): void {
        this.list = [];
        this.bytes = 0;
    }
}
