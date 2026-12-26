import Cairo from 'cairo';
import Pango from 'gi://Pango';
import PangoCairo from 'gi://PangoCairo';
import {
    type Annotation,
    type MosaicTile,
    annotationBounds,
    annotationHandles,
    arrowHead,
    parseHexColor,
} from './model.js';

export interface RenderOptions {
    scaleX: number;
    scaleY: number;
    selectedId?: number | null;
    mosaicTilesById?: Map<number, MosaicTile[]>;
}

export function drawAnnotation(
    cr: Cairo.Context,
    ann: Annotation,
    scaleX: number,
    scaleY: number,
    mosaicTiles?: MosaicTile[],
): void {
    if (ann.type === 'mosaic' && mosaicTiles) {
        cr.save();
        for (const t of mosaicTiles) {
            cr.setSourceRGBA(t.r, t.g, t.b, t.a);
            cr.rectangle(t.x, t.y, t.width, t.height);
            cr.fill();
        }
        cr.restore();
        return;
    }

    cr.save();
    cr.scale(scaleX, scaleY);

    switch (ann.type) {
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
        case 'arrow': {
            const head = arrowHead(ann.x1, ann.y1, ann.x2, ann.y2, ann.strokeWidth);
            if (!head) break;
            const c = parseHexColor(ann.color);
            cr.setSourceRGBA(c.r, c.g, c.b, c.a);
            cr.setLineWidth(ann.strokeWidth);
            cr.setLineCap(Cairo.LineCap.ROUND);
            cr.moveTo(ann.x1, ann.y1);
            cr.lineTo(head.shaftEnd.x, head.shaftEnd.y);
            cr.stroke();
            cr.moveTo(head.tip.x, head.tip.y);
            cr.lineTo(head.left.x, head.left.y);
            cr.lineTo(head.right.x, head.right.y);
            cr.closePath();
            cr.fill();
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

            // Subtle contrast shadow so text remains legible on both light and dark backgrounds.
            cr.setSourceRGBA(0, 0, 0, 0.45);
            cr.moveTo(ann.x + 1, ann.y + 1);
            PangoCairo.show_layout(cr, layout);

            cr.setSourceRGBA(c.r, c.g, c.b, c.a);
            cr.moveTo(ann.x, ann.y);
            PangoCairo.show_layout(cr, layout);
            break;
        }
    }
    cr.restore();
}

export function renderAnnotations(cr: Cairo.Context, list: Annotation[], options: RenderOptions): void {
    const {scaleX, scaleY, selectedId, mosaicTilesById} = options;
    for (const ann of list) {
        drawAnnotation(cr, ann, scaleX, scaleY, mosaicTilesById?.get(ann.id));
        if (selectedId != null && ann.id === selectedId) {
            const b = annotationBounds(ann);
            cr.save();
            cr.scale(scaleX, scaleY);
            cr.setSourceRGBA(0.39, 0.89, 1, 0.95);
            cr.setLineWidth(1.5);
            cr.setDash([5, 4], 0);
            cr.rectangle(b.x - 4, b.y - 4, b.width + 8, b.height + 8);
            cr.stroke();
            cr.setDash([], 0);
            for (const h of annotationHandles(ann)) {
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
