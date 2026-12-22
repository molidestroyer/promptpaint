// Slide → PNG with the shared browser.
// Safety: components can come from other people, so the page runs with
// JavaScript OFF, and it can load only data: and https: (fonts, web images).
// It cannot open local files or local servers such as the promptpaint editor.
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'puppeteer-core';
import { withPage } from './browser.js';
import { composeSlide, type ComposeOptions, type ComposedSlide } from './compose.js';
import { reviewPage } from './review.js';
import type { FormatId, LayerInfo, RenderResult, Slide } from '../types.js';

/** May the page load this address? data: always; https: only from `hosts` when there is a list (gallery templates). */
export function allowedRequest(url: string, hosts: string[] | null = null): boolean {
  if (/^data:/i.test(url)) return true;
  if (!/^https:/i.test(url)) return false;
  try { return !hosts || hosts.includes(new URL(url).host); } catch { return false; }
}

async function loadSlide(page: Page, doc: Pick<ComposedSlide, 'html' | 'width' | 'height'> & { hosts?: string[] | null }): Promise<void> {
  await page.setJavaScriptEnabled(false);
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const url = req.url();
    if (url === 'about:blank' || allowedRequest(url, doc.hosts)) void req.continue();
    else void req.abort('blockedbyclient');
  });
  await page.setViewport({ width: doc.width, height: doc.height, deviceScaleFactor: 1 });
  // 'load' waits for the CSS; document.fonts.ready then waits for the web fonts.
  // (networkidle0 waited 2.4 s per image instead of 0.6 s.)
  await page.setContent(doc.html, { waitUntil: 'load', timeout: 30000 });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

export interface RenderOptions extends ComposeOptions {
  outFile: string;
  /** Small JPEG so that the AI can LOOK at its result for a few tokens. */
  thumbnail?: { file: string; width?: number } | undefined;
  /** Run the automatic design review (review.ts) on the page. */
  review?: boolean | undefined;
}

export async function renderSlide(slide: Slide, opts: RenderOptions): Promise<RenderResult> {
  if (!opts?.outFile) throw new Error('renderSlide needs opts.outFile');
  const doc = composeSlide(slide, opts);
  fs.mkdirSync(path.dirname(opts.outFile), { recursive: true });
  return withPage(async (page) => {
    await loadSlide(page, doc);
    await page.screenshot({ path: opts.outFile as `${string}.png`, type: 'png' });
    const out: RenderResult = {
      file: opts.outFile, width: doc.width, height: doc.height, format: doc.format,
      bytes: fs.statSync(opts.outFile).size,
    };
    if (opts.review) out.review = await reviewPage(page, doc.format, doc.width, doc.height);
    if (opts.thumbnail?.file) {
      const tw = opts.thumbnail.width ?? 384;
      await page.setViewport({ width: doc.width, height: doc.height, deviceScaleFactor: tw / doc.width });
      await page.screenshot({ path: opts.thumbnail.file as `${string}.jpeg`, type: 'jpeg', quality: 70 });
      out.thumbnail = opts.thumbnail.file;
    }
    return out;
  });
}

export interface LayerReport {
  width: number;
  height: number;
  format: FormatId;
  layers: LayerInfo[];
}

/**
 * Boxes of every element with data-layer-id, in canvas px. The AI and the
 * editor use this to know what is where, without the HTML.
 */
export async function inspectLayers(slide: Slide, opts: ComposeOptions = {}): Promise<LayerReport> {
  const doc = composeSlide(slide, opts);
  return withPage(async (page) => {
    await loadSlide(page, doc);
    const layers = await page.$$eval('[data-layer-id]', (els) => els.map((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      const he = el as HTMLElement;
      const isImg = el.tagName === 'IMG';
      const info: LayerInfo = {
        id: he.dataset.layerId ?? '',
        name: he.dataset.layerName || he.dataset.layerId || '',
        type: isImg ? 'image' : 'text',
        x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
        visible: cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0,
      };
      if (!isImg) info.text = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
      return info;
    }));
    return { width: doc.width, height: doc.height, format: doc.format, layers };
  });
}

/** The MIME type of an image file by its first bytes (SVG by its text). */
export function imageMime(data: Buffer): string | null {
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
  if (data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (/^GIF8[79]a/.test(data.subarray(0, 6).toString('latin1'))) return 'image/gif';
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(data.subarray(0, 4096).toString('utf8'))) return 'image/svg+xml';
  return null;
}

/**
 * Any picture (PNG of any kind, JPEG, WebP, GIF, SVG) → PNG with transparency, decoded by Chromium:
 * the image on a transparent page, at its own size (the longest side at most maxSide px).
 */
export async function imageToPng(data: Buffer, maxSide = 2000): Promise<Buffer> {
  const mime = imageMime(data);
  if (!mime) throw new Error('Use a PNG, JPEG, WebP, GIF or SVG image');
  const src = `data:${mime};base64,${data.toString('base64')}`;
  return withPage(async (page) => {
    const base = '<!doctype html><html><head><style>html,body{margin:0;background:transparent}img{display:block}</style></head><body>';
    await loadSlide(page, { html: `${base}<img src="${src}"></body></html>`, width: 800, height: 600 });
    const size = await page.$eval('img', (el) => ({ w: (el as HTMLImageElement).naturalWidth, h: (el as HTMLImageElement).naturalHeight }));
    if (!size.w || !size.h) throw new Error('This image cannot be read');
    const k = Math.min(1, maxSide / Math.max(size.w, size.h));
    const w = Math.max(1, Math.round(size.w * k)), h = Math.max(1, Math.round(size.h * k));
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
    await page.setContent(`${base}<img src="${src}" width="${w}" height="${h}"></body></html>`, { waitUntil: 'load', timeout: 30000 });
    const shot = await page.screenshot({ type: 'png', omitBackground: true, clip: { x: 0, y: 0, width: w, height: h } });
    return Buffer.from(shot);
  });
}

/** A small JPEG of a transparent logo on a light half and a dark half, so the AI can look at the result. */
export async function transparentPreview(png: Buffer, outFile: string, dark = '#16181d'): Promise<string> {
  const src = `data:image/png;base64,${png.toString('base64')}`;
  const cell = (bg: string): string => `<div style="flex:1;display:flex;align-items:center;justify-content:center;background:${bg}"><img src="${src}" style="max-width:80%;max-height:80%"></div>`;
  const html = `<!doctype html><html><head><style>html,body{margin:0}</style></head><body><div style="display:flex;width:384px;height:192px">${cell('#ffffff')}${cell(dark)}</div></body></html>`;
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  return withPage(async (page) => {
    await loadSlide(page, { html, width: 384, height: 192 });
    await page.screenshot({ path: outFile as `${string}.jpeg`, type: 'jpeg', quality: 75 });
    return outFile;
  });
}
