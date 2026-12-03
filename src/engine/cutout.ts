// Transparent logos: take away a plain background (white, black or any one color) without AI models.
// Logos made with an image AI ("on a plain white background") have one flat color behind them:
// a flood fill from the edges finds it, holes inside letters (O, A, e) go too, and the edge
// pixels get a soft alpha (unmixed from the background), so the logo looks clean on any color.
// Own code (MIT, like promptpaint): nothing to download, no keys, works offline.
import { decodePng, encodePng, type Pixels } from './png.js';
import { imageToPng } from './render.js';

export interface CutoutOptions {
  /** How far (0-255, per channel) a pixel can be from the background color and still go. Default 40. */
  tolerance?: number;
  /** Also clear background-colored parts closed in by the logo (inside O, A, e). Default true. */
  holes?: boolean;
  /** Cut the empty border around the logo, keeping a small margin. Default true. */
  trim?: boolean;
}

export interface Cutout {
  pixels: Pixels;
  /** The background color that was taken away (hex), or null when the picture already had transparency. */
  background: string | null;
  /** Part of the picture that is now transparent (0-1). */
  cleared: number;
}

export class CutoutError extends Error {}

const hex = (c: readonly number[]): string => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/** Any 8-bit pixels → RGBA. */
export function toRgba(px: Pixels): Pixels {
  if (px.channels === 4) return { ...px, data: Uint8Array.from(px.data) };
  const n = px.width * px.height;
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    data[i * 4] = px.data[i * px.channels] ?? 0;
    data[i * 4 + 1] = px.data[i * px.channels + 1] ?? 0;
    data[i * 4 + 2] = px.data[i * px.channels + 2] ?? 0;
    data[i * 4 + 3] = 255;
  }
  return { width: px.width, height: px.height, channels: 4, data };
}

function borderIndexes(w: number, h: number): number[] {
  const out: number[] = [];
  for (let x = 0; x < w; x++) { out.push(x); if (h > 1) out.push((h - 1) * w + x); }
  for (let y = 1; y < h - 1; y++) { out.push(y * w); if (w > 1) out.push(y * w + w - 1); }
  return out;
}

const median = (v: number[]): number => { const s = [...v].sort((a, b) => a - b); return s[s.length >> 1] ?? 0; };

/** Crop to the visible part plus a small margin. */
export function trimTransparent(px: Pixels, marginRatio = 0.03): Pixels {
  const { width: w, height: h, data } = px;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if ((data[(y * w + x) * 4 + 3] ?? 0) > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return px;
  const m = Math.max(2, Math.round(Math.max(x1 - x0, y1 - y0) * marginRatio));
  x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(w - 1, x1 + m); y1 = Math.min(h - 1, y1 + m);
  const nw = x1 - x0 + 1, nh = y1 - y0 + 1;
  const out = new Uint8Array(nw * nh * 4);
  for (let y = 0; y < nh; y++) out.set(data.subarray(((y0 + y) * w + x0) * 4, ((y0 + y) * w + x1 + 1) * 4), y * nw * 4);
  return { width: nw, height: nh, channels: 4, data: out };
}

/** Take away the plain background of a picture (pure: pixels in, RGBA pixels out). */
export function cutoutPixels(input: Pixels, opts: CutoutOptions = {}): Cutout {
  const tol = Math.max(4, Math.min(160, opts.tolerance ?? 40));
  const px = toRgba(input);
  const { width: w, height: h, data } = px;
  const n = w * h;
  const border = borderIndexes(w, h);
  const finish = (background: string | null, cleared: number): Cutout => ({ pixels: opts.trim === false ? px : trimTransparent(px), background, cleared });

  // Already transparent around the edges: nothing to take away, only trim.
  const seeThrough = border.filter((i) => (data[i * 4 + 3] ?? 255) < 200).length;
  if (seeThrough >= border.length * 0.3) {
    let clear = 0;
    for (let i = 0; i < n; i++) if ((data[i * 4 + 3] ?? 0) < 128) clear++;
    return finish(null, clear / n);
  }

  // The background color = the median color of the edge; it must cover most of the edge.
  const solid = border.filter((i) => (data[i * 4 + 3] ?? 0) >= 200);
  const bg = [0, 1, 2].map((c) => median(solid.map((i) => data[i * 4 + c] ?? 0))) as [number, number, number];
  const dist = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    dist[i] = (data[o + 3] ?? 0) < 16 ? 0
      : Math.max(Math.abs((data[o] ?? 0) - bg[0]), Math.abs((data[o + 1] ?? 0) - bg[1]), Math.abs((data[o + 2] ?? 0) - bg[2]));
  }
  const plainEdge = border.filter((i) => (dist[i] ?? 255) <= tol).length / border.length;
  if (plainEdge < 0.6) {
    throw new CutoutError('The background is not one plain color, so it cannot be taken away cleanly. '
      + 'Make the logo again "on a plain pure white background, no shadows, no mockup", then try again.');
  }

  // 1. Flood fill from the edges through background-colored pixels.
  const CLEAR = 1, EDGE1 = 2, EDGE2 = 3;
  const mark = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  const fill = (start: number[]): void => {
    for (const i of start) if (!mark[i] && (dist[i] ?? 255) <= tol) { mark[i] = CLEAR; queue[tail++] = i; }
    while (head < tail) {
      const i = queue[head++] ?? 0;
      const x = i % w;
      const next = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < n - w ? i + w : -1];
      for (const j of next) if (j >= 0 && !mark[j] && (dist[j] ?? 255) <= tol) { mark[j] = CLEAR; queue[tail++] = j; }
    }
  };
  fill(border);
  // 2. Holes: background-colored parts closed in by the logo.
  if (opts.holes !== false) {
    const rest: number[] = [];
    for (let i = 0; i < n; i++) if (!mark[i] && (dist[i] ?? 255) <= tol) rest.push(i);
    fill(rest);
  }
  // 3. Soft edges: 2 rings of pixels next to the cleared part get an alpha unmixed from the background.
  const touches = (i: number, want: number): boolean => {
    const x = i % w;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, j = i + dy * w + dx;
      if (nx >= 0 && nx < w && j >= 0 && j < n && mark[j] === want) return true;
    }
    return false;
  };
  for (let i = 0; i < n; i++) if (!mark[i] && touches(i, CLEAR)) mark[i] = EDGE1;
  for (let i = 0; i < n; i++) if (!mark[i] && touches(i, EDGE1)) mark[i] = EDGE2;

  const edgeAlpha = (i: number): [number, number, number, number] => {
    const o = i * 4;
    const c = [data[o] ?? 0, data[o + 1] ?? 0, data[o + 2] ?? 0];
    // The logo color next to it: the solid pixel nearby that is most unlike the background.
    let best = -1, bestDist = -1;
    const x = i % w, y = Math.floor(i / w);
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (!mark[j] && (dist[j] ?? 0) > bestDist) { best = j; bestDist = dist[j] ?? 0; }
    }
    if (best >= 0 && bestDist > tol) {
      const f = [data[best * 4] ?? 0, data[best * 4 + 1] ?? 0, data[best * 4 + 2] ?? 0];
      let num = 0, den = 0;
      for (let k = 0; k < 3; k++) { const fb = (f[k] ?? 0) - bg[k]!; num += ((c[k] ?? 0) - bg[k]!) * fb; den += fb * fb; }
      const a = den ? Math.max(0, Math.min(1, num / den)) : 1;
      return [f[0] ?? 0, f[1] ?? 0, f[2] ?? 0, a];
    }
    // A thin line with no solid pixel near: plain color-to-alpha.
    let a = 0;
    for (let k = 0; k < 3; k++) {
      const v = c[k] ?? 0, b = bg[k]!;
      a = Math.max(a, v > b ? (v - b) / (255 - b || 1) : v < b ? (b - v) / (b || 1) : 0);
    }
    if (a <= 0) return [0, 0, 0, 0];
    const u = c.map((v, k) => Math.max(0, Math.min(255, (v - (1 - a) * bg[k]!) / a)));
    return [u[0] ?? 0, u[1] ?? 0, u[2] ?? 0, a];
  };

  let cleared = 0;
  for (let i = 0; i < n; i++) {
    const m = mark[i];
    if (m === CLEAR) { data[i * 4 + 3] = 0; cleared++; continue; }
    if (m !== EDGE1 && m !== EDGE2) continue;
    const [r, g, b, a] = edgeAlpha(i);
    const alpha = Math.round(a * ((data[i * 4 + 3] ?? 255) / 255) * 255);
    data[i * 4] = Math.round(r); data[i * 4 + 1] = Math.round(g); data[i * 4 + 2] = Math.round(b);
    data[i * 4 + 3] = alpha < 10 ? 0 : alpha;
  }
  for (let i = 0; i < n; i++) if (mark[i] === CLEAR) { data[i * 4] = 0; data[i * 4 + 1] = 0; data[i * 4 + 2] = 0; }
  if (cleared > n * 0.995) throw new CutoutError('Nothing would be left: the logo has the same color as its background.');
  return finish(hex(bg), cleared / n);
}

/** The same shape in one color (default white): the logo for dark backgrounds. */
export function recolorPixels(input: Pixels, color: readonly [number, number, number] = [255, 255, 255]): Pixels {
  const px = toRgba(input);
  for (let i = 0; i < px.width * px.height; i++) {
    px.data[i * 4] = color[0]; px.data[i * 4 + 1] = color[1]; px.data[i * 4 + 2] = color[2];
  }
  return px;
}

async function pixelsOf(data: Buffer): Promise<Pixels> {
  try { return decodePng(data); } catch { return decodePng(await imageToPng(data)); }
}

/** Any picture file → PNG with a transparent background. */
export async function makeTransparent(data: Buffer, opts: CutoutOptions = {}): Promise<{ png: Buffer; background: string | null; cleared: number; width: number; height: number }> {
  const big = await pixelsOf(data);
  // Big pictures are read at 2000 px at most (enough for a logo, and fast).
  const px = Math.max(big.width, big.height) > 2000 ? decodePng(await imageToPng(data)) : big;
  const r = cutoutPixels(px, opts);
  return { png: encodePng(r.pixels), background: r.background, cleared: r.cleared, width: r.pixels.width, height: r.pixels.height };
}

/** Any logo file → its white version on a transparent background (the background is taken away first). */
export async function makeWhiteVersion(data: Buffer, opts: CutoutOptions = {}): Promise<Buffer> {
  const t = await makeTransparent(data, opts);
  return encodePng(recolorPixels(decodePng(t.png)));
}
