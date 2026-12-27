import Cairo from 'cairo';
import Pango from 'gi://Pango';
import PangoCairo from 'gi://PangoCairo';
import {
    type Annotation,
    type MosaicTile,
    type SpotlightAnnotation,
    annotationBounds,
    annotationHandles,
    arrowControlPoint,
    arrowHead,
    elbowArrowPoints,
    measureDistanceLabel,
    parseHexColor,
    partitionPrivacyStages,
    stepCalloutRect,
} from './model.js';

export interface RenderOptions {
    scaleX: number;
    scaleY: number;
    selectedId?: number | null;
    mosaicTilesById?: Map<number, MosaicTile[]>;
    canvasSize?: {width: number; height: number};
    pixelScaleX?: number;
    pixelScaleY?: number;
}

function roundedRectPath(cr: Cairo.Context, x: number, y: number, w: number, h: number, radius: number) {
    const r = Math.min(radius, w / 2, h / 2);
    cr.newSubPath();
    cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    cr.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
    cr.closePath();
}

export function drawSpotlightLayer(
    cr: Cairo.Context,
    spotlights: readonly SpotlightAnnotation[],
    canvasSize: {width: number; height: number},
    scaleX: number,
    scaleY: number,
): void {
    const valid = spotlights.filter(s => s.width >= 2 && s.height >= 2);
    if (valid.length === 0 || canvasSize.width <= 0 || canvasSize.height <= 0) return;
    const opacity = valid[0].dimOpacity ?? 0.56;

    cr.save();
    cr.scale(scaleX, scaleY);
    cr.setFillRule(Cairo.FillRule.EVEN_ODD);
    cr.rectangle(0, 0, canvasSize.width, canvasSize.height);
    for (const s of valid) {
        cr.rectangle(s.x, s.y, s.width, s.height);
    }
    cr.setSourceRGBA(0.03, 0.05, 0.09, opacity);
    cr.fill();
    cr.setFillRule(Cairo.FillRule.WINDING);

    // Crisp rim around each spotlight cutout so the focal area stands out cleanly.
    cr.setSourceRGBA(1, 1, 1, 0.82);
    cr.setLineWidth(1.5);
    for (const s of valid) {
        cr.rectangle(s.x, s.y, s.width, s.height);
        cr.stroke();
    }
    cr.restore();
}

export function drawAnnotation(
    cr: Cairo.Context,
    ann: Annotation,
    scaleX: number,
    scaleY: number,
    mosaicTiles?: MosaicTile[],
    canvasSize?: {width: number; height: number},
    pixelScale?: {x: number; y: number},
): void {
    if (ann.type === 'spotlight') {
        if (canvasSize) drawSpotlightLayer(cr, [ann], canvasSize, scaleX, scaleY);
        return;
    }
    if ((ann.type === 'mosaic' || ann.type === 'blur') && mosaicTiles) {
        cr.save();
        for (const t of mosaicTiles) {
            cr.setSourceRGBA(t.r, t.g, t.b, t.a);
            cr.rectangle(t.x, t.y, t.width, t.height);
            cr.fill();
        }
        if (ann.type === 'blur') {
            cr.scale(scaleX, scaleY);
            cr.setSourceRGBA(1, 1, 1, 0.12);
            cr.rectangle(ann.x, ann.y, ann.width, ann.height);
            cr.fill();
        }
        cr.restore();
        return;
    }

    cr.save();
    cr.scale(scaleX, scaleY);

    switch (ann.type) {
        case 'blur': {
            cr.setSourceRGBA(0.75, 0.82, 0.9, 0.42);
            cr.rectangle(ann.x, ann.y, ann.width, ann.height);
            cr.fill();
            cr.setSourceRGBA(1, 1, 1, 0.6);
            cr.setLineWidth(1.2);
            cr.setDash([4, 3], 0);
            cr.rectangle(ann.x, ann.y, ann.width, ann.height);
            cr.stroke();
            cr.setDash([], 0);
            break;
        }
        case 'mosaic': {
            const block = Math.max(2, ann.blockSize);
            const x0 = ann.x;
            const y0 = ann.y;
            const x1 = ann.x + ann.width;
            const y1 = ann.y + ann.height;
            let row = 0;
            for (let by = y0; by < y1; by += block, row++) {
                const bh = Math.min(block, y1 - by);
                let col = 0;
                for (let bx = x0; bx < x1; bx += block, col++) {
                    const bw = Math.min(block, x1 - bx);
                    const dark = (row + col) % 2 === 0;
                    cr.setSourceRGBA(dark ? 0.16 : 0.78, dark ? 0.2 : 0.82, dark ? 0.26 : 0.86, 0.78);
                    cr.rectangle(bx, by, bw, bh);
                    cr.fill();
                }
            }
            break;
        }
        case 'redact': {
            const c = parseHexColor(ann.color);
            cr.setSourceRGBA(c.r, c.g, c.b, 1);
            cr.rectangle(ann.x, ann.y, ann.width, ann.height);
            cr.fill();
            break;
        }
        case 'rect': {
            const c = parseHexColor(ann.color);
            cr.setSourceRGBA(c.r, c.g, c.b, c.a);
            cr.setLineWidth(ann.strokeWidth);
            cr.setLineJoin(Cairo.LineJoin.MITER);
            cr.rectangle(ann.x, ann.y, ann.width, ann.height);
            cr.stroke();
            break;
        }
        case 'ellipse': {
            if (ann.width < 1 || ann.height < 1) break;
            const c = parseHexColor(ann.color);
            cr.save();
            cr.translate(ann.x + ann.width / 2, ann.y + ann.height / 2);
            cr.scale(ann.width / 2, ann.height / 2);
            cr.arc(0, 0, 1, 0, Math.PI * 2);
            cr.restore();
            cr.setSourceRGBA(c.r, c.g, c.b, c.a);
            cr.setLineWidth(ann.strokeWidth);
            cr.stroke();
            break;
        }
        case 'step': {
            const c = parseHexColor(ann.color);
            cr.setSourceRGBA(c.r, c.g, c.b, 1);
            cr.arc(ann.x, ann.y, ann.radius, 0, Math.PI * 2);
            cr.fill();
            cr.setSourceRGBA(1, 1, 1, 0.9);
            cr.setLineWidth(2);
            cr.arc(ann.x, ann.y, ann.radius, 0, Math.PI * 2);
            cr.stroke();

            const layout = PangoCairo.create_layout(cr);
            const desc = Pango.FontDescription.from_string('Sans Bold');
            desc.set_absolute_size(Math.round(ann.radius * 1.15) * Pango.SCALE);
            layout.set_font_description(desc);
            layout.set_text(String(ann.number), -1);
            const [tw, th] = layout.get_pixel_size();
            const luminance = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
            cr.setSourceRGBA(luminance > 0.65 ? 0.08 : 1, luminance > 0.65 ? 0.1 : 1, luminance > 0.65 ? 0.14 : 1, 1);
            cr.moveTo(ann.x - tw / 2, ann.y - th / 2);
            PangoCairo.show_layout(cr, layout);

            const pill = stepCalloutRect(ann);
            const noteText = ann.note?.trim();
            if (pill && noteText) {
                const noteLayout = PangoCairo.create_layout(cr);
                const noteDesc = Pango.FontDescription.from_string('Sans Bold');
                const noteSize = Math.max(12, Math.round(ann.radius * 0.92));
                noteDesc.set_absolute_size(noteSize * Pango.SCALE);
                noteLayout.set_font_description(noteDesc);
                noteLayout.set_text(noteText, -1);
                const [nw, nh] = noteLayout.get_pixel_size();
                const pw = Math.max(pill.width, nw + 18);
                const ph = Math.max(pill.height, nh + 10);
                const py = Math.round(ann.y - ph / 2);

                roundedRectPath(cr, pill.x, py, pw, ph, Math.min(8, ph / 2));
                cr.setSourceRGBA(0.08, 0.11, 0.17, 0.88);
                cr.fillPreserve();
                cr.setSourceRGBA(c.r, c.g, c.b, 0.95);
                cr.setLineWidth(1.6);
                cr.stroke();

                cr.setSourceRGBA(0.98, 0.99, 1, 1);
                cr.moveTo(pill.x + (pw - nw) / 2, py + (ph - nh) / 2);
                PangoCairo.show_layout(cr, noteLayout);
            }
            break;
        }
        case 'highlighter': {
            if (ann.points.length === 0) break;
            const c = parseHexColor(ann.color);
            cr.setSourceRGBA(c.r, c.g, c.b, 0.36);
            cr.setLineWidth(ann.strokeWidth);
            cr.setLineCap(Cairo.LineCap.ROUND);
            cr.setLineJoin(Cairo.LineJoin.ROUND);
            if (ann.points.length === 1) {
                cr.arc(ann.points[0].x, ann.points[0].y, ann.strokeWidth / 2, 0, Math.PI * 2);
                cr.fill();
            } else {
                cr.moveTo(ann.points[0].x, ann.points[0].y);
                for (let i = 1; i < ann.points.length; i++)
                    cr.lineTo(ann.points[i].x, ann.points[i].y);
                cr.stroke();
            }
            break;
        }
        case 'loupe': {
            const c = parseHexColor(ann.color);
            cr.setSourceRGBA(0.08, 0.14, 0.24, 0.18);
            cr.arc(ann.x, ann.y, ann.radius, 0, Math.PI * 2);
            cr.fill();
            cr.setSourceRGBA(1, 1, 1, 0.92);
            cr.setLineWidth(Math.max(2, ann.strokeWidth + 2));
            cr.arc(ann.x, ann.y, ann.radius, 0, Math.PI * 2);
            cr.stroke();
            cr.setSourceRGBA(c.r, c.g, c.b, 0.96);
            cr.setLineWidth(Math.max(1.5, ann.strokeWidth));
            cr.arc(ann.x, ann.y, ann.radius, 0, Math.PI * 2);
            cr.stroke();
            const layout = PangoCairo.create_layout(cr);
            const desc = Pango.FontDescription.from_string('Sans Bold');
            desc.set_absolute_size(12 * Pango.SCALE);
            layout.set_font_description(desc);
            layout.set_text(`${ann.zoom}×`, -1);
            const [tw, th] = layout.get_pixel_size();
            const bx = ann.x - tw / 2 - 5;
            const by = ann.y + ann.radius - th - 6;
            roundedRectPath(cr, bx, by, tw + 10, th + 4, 5);
            cr.setSourceRGBA(0.06, 0.09, 0.14, 0.86);
            cr.fill();
            cr.setSourceRGBA(1, 1, 1, 1);
            cr.moveTo(bx + 5, by + 2);
            PangoCairo.show_layout(cr, layout);
            break;
        }
        case 'arrow': {
            const routing = ann.routing ?? 'straight';
            const style = ann.style ?? 'solid';
            const c = parseHexColor(ann.color);
            cr.setSourceRGBA(c.r, c.g, c.b, c.a);
            cr.setLineWidth(ann.strokeWidth);
            cr.setLineCap(Cairo.LineCap.ROUND);
            cr.setLineJoin(Cairo.LineJoin.ROUND);

            if (routing === 'curved') {
                const cp = arrowControlPoint(ann);
                const headEnd = arrowHead(cp.x, cp.y, ann.x2, ann.y2, ann.strokeWidth);
                if (!headEnd) break;
                const headStart =
                    style === 'double' ? arrowHead(cp.x, cp.y, ann.x1, ann.y1, ann.strokeWidth) : null;
                const sx = headStart ? headStart.shaftEnd.x : ann.x1;
                const sy = headStart ? headStart.shaftEnd.y : ann.y1;
                const ex = headEnd.shaftEnd.x;
                const ey = headEnd.shaftEnd.y;
                // Convert quadratic Bezier (S, CP, E) to cubic Bezier
                const c1x = sx + (2 / 3) * (cp.x - sx);
                const c1y = sy + (2 / 3) * (cp.y - sy);
                const c2x = ex + (2 / 3) * (cp.x - ex);
                const c2y = ey + (2 / 3) * (cp.y - ey);
                if (style === 'dashed') {
                    cr.setDash([Math.max(4, ann.strokeWidth * 2.8), Math.max(3, ann.strokeWidth * 1.8)], 0);
                }
                cr.moveTo(sx, sy);
                cr.curveTo(c1x, c1y, c2x, c2y, ex, ey);
                cr.stroke();
                if (style === 'dashed') cr.setDash([], 0);
                cr.moveTo(headEnd.tip.x, headEnd.tip.y);
                cr.lineTo(headEnd.left.x, headEnd.left.y);
                cr.lineTo(headEnd.right.x, headEnd.right.y);
                cr.closePath();
                cr.fill();
                if (headStart) {
                    cr.moveTo(headStart.tip.x, headStart.tip.y);
                    cr.lineTo(headStart.left.x, headStart.left.y);
                    cr.lineTo(headStart.right.x, headStart.right.y);
                    cr.closePath();
                    cr.fill();
                }
                break;
            }

            if (routing === 'elbow') {
                const [p0, corner, p2] = elbowArrowPoints(ann);
                const headEnd = arrowHead(corner.x, corner.y, p2.x, p2.y, ann.strokeWidth);
                if (!headEnd) break;
                const headStart =
                    style === 'double' ? arrowHead(corner.x, corner.y, p0.x, p0.y, ann.strokeWidth) : null;
                if (style === 'dashed') {
                    cr.setDash([Math.max(4, ann.strokeWidth * 2.8), Math.max(3, ann.strokeWidth * 1.8)], 0);
                }
                cr.moveTo(headStart ? headStart.shaftEnd.x : p0.x, headStart ? headStart.shaftEnd.y : p0.y);
                cr.lineTo(corner.x, corner.y);
                cr.lineTo(headEnd.shaftEnd.x, headEnd.shaftEnd.y);
                cr.stroke();
                if (style === 'dashed') cr.setDash([], 0);
                cr.moveTo(headEnd.tip.x, headEnd.tip.y);
                cr.lineTo(headEnd.left.x, headEnd.left.y);
                cr.lineTo(headEnd.right.x, headEnd.right.y);
                cr.closePath();
                cr.fill();
                if (headStart) {
                    cr.moveTo(headStart.tip.x, headStart.tip.y);
                    cr.lineTo(headStart.left.x, headStart.left.y);
                    cr.lineTo(headStart.right.x, headStart.right.y);
                    cr.closePath();
                    cr.fill();
                }
                break;
            }

            const headEnd = arrowHead(ann.x1, ann.y1, ann.x2, ann.y2, ann.strokeWidth);
            if (!headEnd) break;
            const headStart =
                style === 'double' ? arrowHead(ann.x2, ann.y2, ann.x1, ann.y1, ann.strokeWidth) : null;
            if (style === 'dashed') {
                cr.setDash([Math.max(4, ann.strokeWidth * 2.8), Math.max(3, ann.strokeWidth * 1.8)], 0);
            }
            const sx = headStart ? headStart.shaftEnd.x : ann.x1;
            const sy = headStart ? headStart.shaftEnd.y : ann.y1;
            cr.moveTo(sx, sy);
            cr.lineTo(headEnd.shaftEnd.x, headEnd.shaftEnd.y);
            cr.stroke();
            if (style === 'dashed') cr.setDash([], 0);

            cr.moveTo(headEnd.tip.x, headEnd.tip.y);
            cr.lineTo(headEnd.left.x, headEnd.left.y);
            cr.lineTo(headEnd.right.x, headEnd.right.y);
            cr.closePath();
            cr.fill();

            if (headStart) {
                cr.moveTo(headStart.tip.x, headStart.tip.y);
                cr.lineTo(headStart.left.x, headStart.left.y);
                cr.lineTo(headStart.right.x, headStart.right.y);
                cr.closePath();
                cr.fill();
            }
            break;
        }
        case 'measure': {
            const dx = ann.x2 - ann.x1;
            const dy = ann.y2 - ann.y1;
            const len = Math.hypot(dx, dy);
            if (len < 1) break;
            const nx = -dy / len;
            const ny = dx / len;
            const tick = Math.max(7, ann.strokeWidth * 2.5);
            const c = parseHexColor(ann.color);
            cr.setSourceRGBA(c.r, c.g, c.b, c.a);
            cr.setLineWidth(Math.max(1.8, ann.strokeWidth * 0.85));
            cr.setLineCap(Cairo.LineCap.ROUND);
            cr.moveTo(ann.x1, ann.y1);
            cr.lineTo(ann.x2, ann.y2);
            cr.moveTo(ann.x1 - nx * tick, ann.y1 - ny * tick);
            cr.lineTo(ann.x1 + nx * tick, ann.y1 + ny * tick);
            cr.moveTo(ann.x2 - nx * tick, ann.y2 - ny * tick);
            cr.lineTo(ann.x2 + nx * tick, ann.y2 + ny * tick);
            cr.stroke();

            const text = measureDistanceLabel(ann, pixelScale?.x ?? scaleX, pixelScale?.y ?? scaleY);
            const layout = PangoCairo.create_layout(cr);
            const desc = Pango.FontDescription.from_string('Sans Bold');
            desc.set_absolute_size(12 * Pango.SCALE);
            layout.set_font_description(desc);
            layout.set_text(text, -1);
            const [tw, th] = layout.get_pixel_size();
            const pw = tw + 14;
            const ph = th + 8;
            const mx = (ann.x1 + ann.x2) / 2 - pw / 2;
            const my = (ann.y1 + ann.y2) / 2 - ph / 2;
            roundedRectPath(cr, mx, my, pw, ph, Math.min(7, ph / 2));
            cr.setSourceRGBA(0.08, 0.11, 0.17, 0.9);
            cr.fillPreserve();
            cr.setSourceRGBA(c.r, c.g, c.b, 0.95);
            cr.setLineWidth(1.4);
            cr.stroke();
            cr.setSourceRGBA(0.98, 0.99, 1, 1);
            cr.moveTo(mx + (pw - tw) / 2, my + (ph - th) / 2);
            PangoCairo.show_layout(cr, layout);
            break;
        }
        case 'pen': {
            if (ann.points.length === 0) break;
            const c = parseHexColor(ann.color);
            cr.setSourceRGBA(c.r, c.g, c.b, c.a);
            cr.setLineWidth(ann.strokeWidth);
            cr.setLineCap(Cairo.LineCap.ROUND);
            cr.setLineJoin(Cairo.LineJoin.ROUND);
            if (ann.points.length === 1) {
                cr.arc(ann.points[0].x, ann.points[0].y, ann.strokeWidth / 2, 0, Math.PI * 2);
                cr.fill();
            } else {
                cr.moveTo(ann.points[0].x, ann.points[0].y);
                for (let i = 1; i < ann.points.length; i++)
                    cr.lineTo(ann.points[i].x, ann.points[i].y);
                cr.stroke();
            }
            break;
        }
        case 'text': {
            if (!ann.text) break;
            const c = parseHexColor(ann.color);
            const layout = PangoCairo.create_layout(cr);
            const desc = Pango.FontDescription.from_string('Sans Bold');
            desc.set_absolute_size(ann.fontSize * Pango.SCALE);
            layout.set_font_description(desc);
            layout.set_text(ann.text, -1);

            if (ann.pill) {
                const [tw, th] = layout.get_pixel_size();
                const padX = Math.max(8, Math.round(ann.fontSize * 0.45));
                const padY = Math.max(5, Math.round(ann.fontSize * 0.25));
                const lum = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
                roundedRectPath(cr, ann.x - padX, ann.y - padY, tw + padX * 2, th + padY * 2, Math.min(10, (th + padY * 2) / 2));
                if (lum < 0.35) cr.setSourceRGBA(0.96, 0.97, 0.99, 0.92);
                else cr.setSourceRGBA(0.08, 0.11, 0.17, 0.88);
                cr.fillPreserve();
                cr.setSourceRGBA(c.r, c.g, c.b, 0.85);
                cr.setLineWidth(1.5);
                cr.stroke();
            } else {
                // Subtle contrast shadow so text remains legible on both light and dark backgrounds.
                cr.setSourceRGBA(0, 0, 0, 0.45);
                cr.moveTo(ann.x + 1, ann.y + 1);
                PangoCairo.show_layout(cr, layout);
            }

            cr.setSourceRGBA(c.r, c.g, c.b, c.a);
            cr.moveTo(ann.x, ann.y);
            PangoCairo.show_layout(cr, layout);
            break;
        }
    }
    cr.restore();
}

export function renderAnnotations(cr: Cairo.Context, list: Annotation[], options: RenderOptions): void {
    const {scaleX, scaleY, selectedId, mosaicTilesById, canvasSize, pixelScaleX, pixelScaleY} = options;
    const {redacts, filters, vectors} = partitionPrivacyStages(list);
    const spotlights = vectors.filter((a): a is SpotlightAnnotation => a.type === 'spotlight');
    const pixelScale = pixelScaleX && pixelScaleY ? {x: pixelScaleX, y: pixelScaleY} : undefined;
    let spotlightRendered = false;

    // Match render-worker privacy-first order: solid redactions -> blur/mosaic -> vectors.
    for (const ann of redacts) {
        drawAnnotation(cr, ann, scaleX, scaleY, undefined, canvasSize, pixelScale);
    }
    for (const ann of filters) {
        drawAnnotation(cr, ann, scaleX, scaleY, mosaicTilesById?.get(ann.id), canvasSize, pixelScale);
    }
    for (const ann of vectors) {
        if (ann.type === 'spotlight') {
            if (!spotlightRendered && canvasSize) {
                drawSpotlightLayer(cr, spotlights, canvasSize, scaleX, scaleY);
                spotlightRendered = true;
            }
        } else {
            drawAnnotation(cr, ann, scaleX, scaleY, undefined, canvasSize, pixelScale);
        }
    }

    if (selectedId != null) {
        const selected = list.find(a => a.id === selectedId);
        if (selected) {
            const b = annotationBounds(selected);
            cr.save();
            cr.scale(scaleX, scaleY);
            cr.setSourceRGBA(0.39, 0.89, 1, 0.95);
            cr.setLineWidth(1.5);
            cr.setDash([5, 4], 0);
            cr.rectangle(b.x - 4, b.y - 4, b.width + 8, b.height + 8);
            cr.stroke();
            cr.setDash([], 0);
            for (const h of annotationHandles(selected)) {
                cr.setSourceRGBA(1, 1, 1, 1);
                cr.arc(h.x, h.y, 4.5, 0, Math.PI * 2);
                cr.fill();
                cr.setSourceRGBA(0.14, 0.44, 0.88, 1);
                cr.setLineWidth(1.6);
                cr.arc(h.x, h.y, 4.5, 0, Math.PI * 2);
                cr.stroke();
            }
            cr.restore();
        }
    }
}
