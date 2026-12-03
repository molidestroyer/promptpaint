// The crop box of the "Crop" window: pure math in the pixels of the picture, tested in Node.
// The editor draws the box and turns mouse moves into calls of dragRect.

export interface Rect { x: number; y: number; w: number; h: number }
/** What the mouse holds: a side, a corner or the middle of the box. */
export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw' | 'move';
export const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/** Shapes offered: free, the shape of the picture, the shape of the frame it fills on the slide, and the social formats. */
export type RatioId = 'free' | 'original' | 'frame' | '1:1' | '4:5' | '16:9' | '9:16';
export const RATIO_IDS: RatioId[] = ['free', 'original', 'frame', '1:1', '4:5', '16:9', '9:16'];

/** Width / height of a shape (null = free). */
export function ratioValue(id: RatioId, imgW: number, imgH: number, frame?: number | null): number | null {
  if (id === 'free') return null;
  if (id === 'original') return imgW / imgH;
  if (id === 'frame') return frame && Number.isFinite(frame) && frame > 0 ? frame : null;
  const [a, b] = id.split(':').map(Number);
  return a && b ? a / b : null;
}

/** The smallest box side, in picture pixels. */
export const minSide = (imgW: number, imgH: number): number => Math.max(1, Math.min(16, imgW, imgH));

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** The whole picture. */
export const wholeRect = (imgW: number, imgH: number): Rect => ({ x: 0, y: 0, w: imgW, h: imgH });

/**
 * The biggest box of that shape inside the picture, centred where the current box is (a new shape keeps
 * the part of the picture you were looking at). Free: the box as it is.
 */
export function fitRatio(r: Rect, ratio: number | null, imgW: number, imgH: number): Rect {
  if (!ratio) return clampRect(r, imgW, imgH);
  let w = imgW, h = w / ratio;
  if (h > imgH) { h = imgH; w = h * ratio; }
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  return { x: clamp(cx - w / 2, 0, imgW - w), y: clamp(cy - h / 2, 0, imgH - h), w, h };
}

/** A box kept inside the picture and not smaller than the minimum. */
export function clampRect(r: Rect, imgW: number, imgH: number): Rect {
  const m = minSide(imgW, imgH);
  const w = clamp(r.w, m, imgW), h = clamp(r.h, m, imgH);
  return { x: clamp(r.x, 0, imgW - w), y: clamp(r.y, 0, imgH - h), w, h };
}

/**
 * The box after a drag of (dx, dy) picture pixels from `start`, holding `handle`. With a shape the box keeps it:
 * a corner grows from the opposite corner, a side from the middle of the opposite side. Never leaves the picture.
 */
export function dragRect(start: Rect, handle: Handle, dx: number, dy: number, imgW: number, imgH: number, ratio: number | null = null): Rect {
  const m = minSide(imgW, imgH);
  if (handle === 'move') return { ...start, x: clamp(start.x + dx, 0, imgW - start.w), y: clamp(start.y + dy, 0, imgH - start.h) };
  const E = handle.includes('e'), W = handle.includes('w'), N = handle.includes('n'), S = handle.includes('s');
  const left = start.x, right = start.x + start.w, top = start.y, bottom = start.y + start.h;
  if (!ratio) {
    const l = W ? clamp(left + dx, 0, right - m) : left;
    const r = E ? clamp(right + dx, left + m, imgW) : right;
    const t = N ? clamp(top + dy, 0, bottom - m) : top;
    const b = S ? clamp(bottom + dy, top + m, imgH) : bottom;
    return { x: l, y: t, w: r - l, h: b - t };
  }
  const minW = Math.max(m, m * ratio);
  if ((E || W) && (N || S)) {
    // A corner: follow the bigger move, grow from the opposite corner.
    const wx = E ? start.w + dx : start.w - dx;
    const wy = (S ? start.h + dy : start.h - dy) * ratio;
    const maxW = Math.min(E ? imgW - left : right, (S ? imgH - top : bottom) * ratio);
    const w = clamp(Math.abs(wx - start.w) >= Math.abs(wy - start.w) ? wx : wy, Math.min(minW, maxW), maxW);
    const h = w / ratio;
    return { x: E ? left : right - w, y: S ? top : bottom - h, w, h };
  }
  if (E || W) {
    // A side: the width moves, the height follows around the middle.
    const cy = top + start.h / 2;
    const maxW = Math.min(E ? imgW - left : right, 2 * Math.min(cy, imgH - cy) * ratio);
    const w = clamp(E ? start.w + dx : start.w - dx, Math.min(minW, maxW), maxW);
    const h = w / ratio;
    return { x: E ? left : right - w, y: cy - h / 2, w, h };
  }
  const cx = left + start.w / 2;
  const maxH = Math.min(S ? imgH - top : bottom, (2 * Math.min(cx, imgW - cx)) / ratio);
  const h = clamp(S ? start.h + dy : start.h - dy, Math.min(minW / ratio, maxH), maxH);
  const w = h * ratio;
  return { x: cx - w / 2, y: S ? top : bottom - h, w, h };
}

/** The box in whole pixels, inside the picture. */
export function roundRect(r: Rect, imgW: number, imgH: number): Rect {
  const x = clamp(Math.round(r.x), 0, imgW - 1), y = clamp(Math.round(r.y), 0, imgH - 1);
  return { x, y, w: clamp(Math.round(r.w), 1, imgW - x), h: clamp(Math.round(r.h), 1, imgH - y) };
}

/** True when the box is (nearly) the whole picture: nothing to crop. */
export const isWhole = (r: Rect, imgW: number, imgH: number): boolean =>
  r.x < 1 && r.y < 1 && r.w > imgW - 1 && r.h > imgH - 1;

/**
 * Size of the cropped file. A photo keeps its own pixels (at most `max` on the long side); a drawing (SVG) has
 * no pixels of its own, so it is drawn big enough to stay sharp.
 */
export function outputSize(r: Rect, vector: boolean, max = 6000, vectorSide = 2000): { w: number; h: number; scale: number } {
  const long = Math.max(r.w, r.h);
  const scale = vector ? vectorSide / long : Math.min(1, max / long);
  return { w: Math.max(1, Math.round(r.w * scale)), h: Math.max(1, Math.round(r.h * scale)), scale };
}

/** The file type of the cropped picture: a photo stays JPEG, anything that can be transparent becomes PNG. */
export const outputType = (sourceType: string): 'image/jpeg' | 'image/png' => (/^image\/jpe?g$/i.test(sourceType) ? 'image/jpeg' : 'image/png');

/** The new height of an extra picture of a given width when its picture changes shape (0 = it follows the picture). */
export const heightFor = (w: number, h: number | undefined, cropW: number, cropH: number): number | undefined =>
  h && h > 0 ? Math.round((w * cropH) / cropW) : h;
