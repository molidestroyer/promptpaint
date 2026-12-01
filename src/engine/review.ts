// Automatic design review of a rendered slide, measured in the real page (no AI).
// It finds the problems that make an image look amateur: cut text, text that leaves the
// canvas or goes under the app buttons, parts that overlap, low contrast (measured on the
// real pixels behind the text, also on photos and gradients), tiny text, and big empty areas.
// The AI gets these as concrete warnings with the layer id.
import type { Page } from 'puppeteer-core';
import { decodePng, meanColor } from './png.js';
import { contrast } from './theme.js';
import type { FormatId } from '../types.js';

export interface ReviewIssue {
  layer: string;
  kind: 'cut' | 'outside' | 'app-ui' | 'overlap' | 'contrast' | 'tiny' | 'empty-area';
  message: string;
}

interface TextProbe { id: string; x: number; y: number; w: number; h: number; color: [number, number, number]; size: number }

/** Areas that Instagram / TikTok cover with buttons and the caption (px of a 1080 x 1920 story). */
const APP_UI: Partial<Record<FormatId, { top: number; bottom: number }>> = { '9:16': { top: 180, bottom: 250 } };
const MAX_PROBES = 14;

export async function reviewPage(page: Page, format: FormatId, width: number, height: number): Promise<ReviewIssue[]> {
  const ui = APP_UI[format] ?? null;
  const { issues, probes } = await page.evaluate((W: number, H: number, uiZone: { top: number; bottom: number } | null) => {
    const issues: { layer: string; kind: string; message: string }[] = [];
    const probes: { id: string; x: number; y: number; w: number; h: number; color: [number, number, number]; size: number }[] = [];
    const rgb = (c: string): [number, number, number] => {
      const p = (c.match(/rgba?\(([^)]+)\)/)?.[1] ?? '0 0 0').split(/[ ,/]+/).filter(Boolean).map(Number);
      return [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0];
    };

    const layers = [...document.querySelectorAll<HTMLElement>('[data-layer-id]')].map((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return { el, id: el.dataset.layerId ?? '', r, hasText: (el.textContent ?? '').trim().length > 0, visible: cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0 };
    }).filter((l) => l.visible);

    for (const l of layers) {
      const { r, el, id } = l;
      // data-layer-bleed = the designer wants this part to go out of the edge (a photo that peeks in).
      if (!el.hasAttribute('data-layer-bleed') && (r.left < -4 || r.top < -4 || r.right > W + 4 || r.bottom > H + 4)) {
        issues.push({ layer: id, kind: 'outside', message: `"${id}" goes out of the image (${Math.round(r.left)},${Math.round(r.top)} → ${Math.round(r.right)},${Math.round(r.bottom)})` });
      }
      // data-layer-decor = decoration (a repeated word on a ribbon, a big quote mark): no text checks.
      if (!l.hasText || el.hasAttribute('data-layer-decor')) continue;
      // Text cut by its own box (overflow hidden). Only elements that hold text themselves:
      // a card that clips its decoration is fine.
      const holders = [el, ...el.querySelectorAll<HTMLElement>('*')].filter((t) => [...t.childNodes].some((c) => c.nodeType === 3 && (c.textContent ?? '').trim()));
      for (const t of holders) {
        const ov = getComputedStyle(t).overflow;
        if (ov !== 'visible' && (t.scrollWidth > t.clientWidth + 2 || t.scrollHeight > t.clientHeight + 2)) {
          issues.push({ layer: id, kind: 'cut', message: `text of "${id}" does not fit in its box: shorter text or smaller size` });
          break;
        }
      }
      if (uiZone && (r.top < uiZone.top || r.bottom > H - uiZone.bottom) && !/brand|logo|badge/i.test(id)) {
        issues.push({ layer: id, kind: 'app-ui', message: `"${id}" is in the zone that the app covers with buttons (top ${uiZone.top} px / bottom ${uiZone.bottom} px)` });
      }
      // The first text of the part: its size, and a probe for the contrast check.
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!n.textContent?.trim() || !n.parentElement) continue;
        const cs = getComputedStyle(n.parentElement);
        const size = parseFloat(cs.fontSize);
        if (size < 22) issues.push({ layer: id, kind: 'tiny', message: `text in "${id}" is ${Math.round(size)} px: too small on a phone (min 24 px)` });
        const range = document.createRange();
        range.selectNodeContents(n);
        const b = range.getBoundingClientRect();
        probes.push({ id, x: Math.max(0, b.left), y: Math.max(0, b.top), w: Math.min(W, b.right) - Math.max(0, b.left), h: Math.min(H, b.bottom) - Math.max(0, b.top), color: rgb(cs.color), size });
        break;
      }
    }

    // Overlaps between text parts (not parent and child).
    const texts = layers.filter((l) => l.hasText && !l.el.hasAttribute('data-layer-decor'));
    for (let i = 0; i < texts.length; i++) {
      for (let j = i + 1; j < texts.length; j++) {
        const a = texts[i], b = texts[j];
        if (!a || !b || a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        const small = Math.min(a.r.width * a.r.height, b.r.width * b.r.height);
        if (w > 0 && h > 0 && (w * h) / small > 0.12) {
          issues.push({ layer: `${a.id}+${b.id}`, kind: 'overlap', message: `"${a.id}" and "${b.id}" overlap` });
        }
      }
    }

    // A big empty band (no part at all) looks unfinished.
    const spans = layers.filter((l) => !l.el.parentElement?.closest('[data-layer-id]')).map((l) => [Math.max(0, l.r.top), Math.min(H, l.r.bottom)] as [number, number]).sort((x, y) => x[0] - y[0]);
    // Margins at the top and the bottom can be larger than gaps between parts.
    const gap = (from: number, to: number, limit: number): void => {
      if (to - from > H * limit) issues.push({ layer: '-', kind: 'empty-area', message: `empty band of ${Math.round(to - from)} px between y=${Math.round(from)} and y=${Math.round(to)}: move parts or make them bigger` });
    };
    // The zones that the app covers are not empty space: they must stay free.
    let end = uiZone ? uiZone.top : 0;
    for (const [i, [top, bottom]] of spans.entries()) {
      gap(end, top, i === 0 ? 0.3 : 0.22);
      end = Math.max(end, bottom);
    }
    if (spans.length) gap(end, H - (uiZone ? uiZone.bottom : 0), 0.3);
    return { issues, probes };
  }, width, height, ui) as { issues: ReviewIssue[]; probes: TextProbe[] };

  // Contrast on the real pixels: hide all text, take the pixels behind each text, compare.
  const big = probes.filter((p) => p.w >= 4 && p.h >= 4).slice(0, MAX_PROBES);
  if (big.length) {
    const style = await page.addStyleTag({ content: '* { color: transparent !important; text-shadow: none !important; -webkit-text-stroke: 0 !important; }' });
    try {
      for (const p of big) {
        const shot = await page.screenshot({ type: 'png', clip: { x: p.x, y: p.y, width: p.w, height: p.h } });
        const bg = meanColor(decodePng(Buffer.from(shot)));
        const c = contrast(p.color, bg), need = p.size >= 40 ? 3 : 4.5;
        if (c < need) issues.push({ layer: p.id, kind: 'contrast', message: `"${p.id}" is hard to read: contrast ${c.toFixed(1)}:1 with what is behind it (need ${need}:1). Change the text color, add a dark/light band, or move it` });
      }
    } finally {
      await style.evaluate((el) => el.remove());
    }
  }
  return issues;
}
