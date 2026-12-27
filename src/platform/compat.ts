// Pure runtime compatibility shims covering GNOME Shell 46–50 (Ubuntu 24.04–26.04).
// Keep this module free of gi:// imports so Node unit tests can exercise every branch.

export type CursorKind =
    | 'default'
    | 'crosshair'
    | 'move'
    | 'text'
    | 'n'
    | 's'
    | 'e'
    | 'w'
    | 'ne'
    | 'nw'
    | 'se'
    | 'sw';

const CLUTTER_CURSOR_KEYS: Record<CursorKind, string> = {
    default: 'DEFAULT',
    crosshair: 'CROSSHAIR',
    move: 'MOVE',
    text: 'TEXT',
    n: 'N_RESIZE',
    s: 'S_RESIZE',
    e: 'E_RESIZE',
    w: 'W_RESIZE',
    ne: 'NE_RESIZE',
    nw: 'NW_RESIZE',
    se: 'SE_RESIZE',
    sw: 'SW_RESIZE',
};

const META_CURSOR_KEYS: Record<CursorKind, readonly string[]> = {
    default: ['DEFAULT'],
    crosshair: ['CROSSHAIR', 'DEFAULT'],
    move: ['MOVE_OR_RESIZE_WINDOW', 'DND_MOVE', 'DEFAULT'],
    text: ['IBEAM', 'DEFAULT'],
    n: ['NORTH_RESIZE', 'DEFAULT'],
    s: ['SOUTH_RESIZE', 'DEFAULT'],
    e: ['EAST_RESIZE', 'DEFAULT'],
    w: ['WEST_RESIZE', 'DEFAULT'],
    ne: ['NE_RESIZE', 'DEFAULT'],
    nw: ['NW_RESIZE', 'DEFAULT'],
    se: ['SE_RESIZE', 'DEFAULT'],
    sw: ['SW_RESIZE', 'DEFAULT'],
};

export interface CursorActorLike {
    set_cursor_type?: (cursor: number) => void;
}

export interface DisplayCursorLike {
    set_cursor?: (cursor: number) => void;
}

export function setActorCursor(
    actor: CursorActorLike | null | undefined,
    display: DisplayCursorLike | null | undefined,
    kind: CursorKind,
    clutterCursorType?: Record<string, number>,
    metaCursor?: Record<string, number>,
): 'actor' | 'display' | 'noop' {
    if (actor && typeof actor.set_cursor_type === 'function' && clutterCursorType) {
        const val = clutterCursorType[CLUTTER_CURSOR_KEYS[kind]];
        if (typeof val === 'number') {
            actor.set_cursor_type(val);
            return 'actor';
        }
    }
    if (display && typeof display.set_cursor === 'function' && metaCursor) {
        for (const key of META_CURSOR_KEYS[kind]) {
            const val = metaCursor[key];
            if (typeof val === 'number') {
                display.set_cursor(val);
                return 'display';
            }
        }
    }
    return 'noop';
}

export interface EventStageLike<TActor> {
    get_event_actor?: (event: unknown) => TActor | null;
}

export interface EventSourceLike<TActor> {
    get_source?: () => TActor | null;
}

export function resolveEventActor<TActor>(
    stage: EventStageLike<TActor> | null | undefined,
    event: EventSourceLike<TActor> | null | undefined,
): TActor | null {
    if (!event) return null;
    if (stage && typeof stage.get_event_actor === 'function') {
        const actor = stage.get_event_actor(event);
        if (actor) return actor;
    }
    return typeof event.get_source === 'function' ? (event.get_source() ?? null) : null;
}

export interface ImageContentLike {
    set_bytes: (...args: unknown[]) => boolean;
}

export interface StageContextLike {
    context?: {
        get_backend?: () => {
            get_cogl_context?: () => unknown;
        } | null;
    } | null;
}

// GNOME 49–50 St.ImageContent.set_bytes takes 6 args (coglContext, pixels, format, w, h, rowstride).
// GNOME 46–48 St.ImageContent.set_bytes takes 5 args (pixels, format, w, h, rowstride).
export function setImageContentBytes(
    content: ImageContentLike,
    stage: StageContextLike | null | undefined,
    pixels: unknown,
    format: number,
    width: number,
    height: number,
    rowstride: number,
): boolean {
    const coglContext =
        content.set_bytes.length === 5
            ? null
            : stage?.context?.get_backend?.()?.get_cogl_context?.();
    if (coglContext != null) {
        try {
            return Boolean(content.set_bytes(coglContext, pixels, format, width, height, rowstride));
        } catch {
            // Fall through to the 5-argument GNOME 46–48 signature.
        }
    }
    return Boolean(content.set_bytes(pixels, format, width, height, rowstride));
}

export interface PreeditTextLike {
    has_preedit?: () => boolean;
    get_text?: () => string;
    get_layout?: () => {get_text?: () => string} | null;
}

// GNOME 47–50 expose Clutter.Text.has_preedit(). On GNOME 46, compare layout text vs buffer text.
export function isTextPreediting(text: PreeditTextLike | null | undefined): boolean {
    if (!text) return false;
    if (typeof text.has_preedit === 'function') return Boolean(text.has_preedit());
    const committed = text.get_text?.() ?? '';
    const layoutText = text.get_layout?.()?.get_text?.();
    return typeof layoutText === 'string' && layoutText !== committed;
}

export interface ScrollAdjLike<TAdj> {
    vadjustment?: TAdj | null;
    get_vscroll_bar?: () => {adjustment?: TAdj | null} | null;
}

export function setScrollViewChild<TChild>(
    scroll: {set_child?: (child: TChild) => void; add_child?: (child: TChild) => void},
    child: TChild,
): 'set_child' | 'add_child' {
    if (typeof scroll.set_child === 'function') {
        scroll.set_child(child);
        return 'set_child';
    }
    scroll.add_child?.(child);
    return 'add_child';
}

export function getScrollVAdjustment<TAdj>(scroll: ScrollAdjLike<TAdj>): TAdj | null {
    return scroll.vadjustment ?? scroll.get_vscroll_bar?.()?.adjustment ?? null;
}
