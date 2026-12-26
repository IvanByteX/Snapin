export const FRAME_PRESET_IDS = ['none', 'ocean', 'sunset', 'graphite', 'mint', 'paper'] as const;
export type FramePresetId = (typeof FRAME_PRESET_IDS)[number];

export interface FramePreset {
    id: FramePresetId;
    padding: number;
    radius: number;
    shadowOffsetY: number;
    shadowSpread: number;
    /** Start and end RGB stops in [0, 1] for a diagonal linear backdrop gradient. */
    startRgb: readonly [number, number, number];
    endRgb: readonly [number, number, number];
    borderRgba: readonly [number, number, number, number];
}

export const FRAME_PRESETS: Record<FramePresetId, FramePreset> = {
    none: {
        id: 'none',
        padding: 0,
        radius: 0,
        shadowOffsetY: 0,
        shadowSpread: 0,
        startRgb: [0, 0, 0],
        endRgb: [0, 0, 0],
        borderRgba: [0, 0, 0, 0],
    },
    ocean: {
        id: 'ocean',
        padding: 40,
        radius: 14,
        shadowOffsetY: 12,
        shadowSpread: 22,
        startRgb: [0.11, 0.31, 0.68],
        endRgb: [0.09, 0.64, 0.72],
        borderRgba: [1, 1, 1, 0.28],
    },
    sunset: {
        id: 'sunset',
        padding: 40,
        radius: 14,
        shadowOffsetY: 12,
        shadowSpread: 22,
        startRgb: [0.91, 0.31, 0.38],
        endRgb: [0.98, 0.63, 0.24],
        borderRgba: [1, 1, 1, 0.28],
    },
    graphite: {
        id: 'graphite',
        padding: 40,
        radius: 14,
        shadowOffsetY: 12,
        shadowSpread: 24,
        startRgb: [0.12, 0.15, 0.22],
        endRgb: [0.24, 0.28, 0.38],
        borderRgba: [1, 1, 1, 0.22],
    },
    mint: {
        id: 'mint',
        padding: 40,
        radius: 14,
        shadowOffsetY: 12,
        shadowSpread: 22,
        startRgb: [0.09, 0.56, 0.45],
        endRgb: [0.35, 0.81, 0.62],
        borderRgba: [1, 1, 1, 0.28],
    },
    paper: {
        id: 'paper',
        padding: 36,
        radius: 12,
        shadowOffsetY: 10,
        shadowSpread: 20,
        startRgb: [0.95, 0.96, 0.98],
        endRgb: [0.89, 0.92, 0.96],
        borderRgba: [0.12, 0.16, 0.24, 0.14],
    },
};

export function normalizeFramePreset(value: string): FramePresetId {
    return FRAME_PRESET_IDS.find(id => id === value) ?? 'none';
}

export function nextFramePreset(current: FramePresetId): FramePresetId {
    const idx = FRAME_PRESET_IDS.indexOf(current);
    return FRAME_PRESET_IDS[(idx + 1) % FRAME_PRESET_IDS.length];
}

export function framedDimensions(
    width: number,
    height: number,
    presetId: FramePresetId,
    scale = 1,
): {width: number; height: number; pad: number; radius: number} {
    const preset = FRAME_PRESETS[presetId] ?? FRAME_PRESETS.none;
    if (preset.id === 'none') return {width, height, pad: 0, radius: 0};
    const s = Math.max(0.5, Number.isFinite(scale) ? scale : 1);
    const pad = Math.round(preset.padding * s);
    const radius = Math.min(Math.round(preset.radius * s), Math.floor(Math.min(width, height) / 4));
    return {
        width: width + pad * 2,
        height: height + pad * 2,
        pad,
        radius,
    };
}
