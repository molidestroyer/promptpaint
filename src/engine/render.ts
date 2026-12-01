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

const ALLOWED = /^(data:|https:)/i;

async function loadSlide(page: Page, doc: ComposedSlide): Promise<void> {
  await page.setJavaScriptEnabled(false);
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const url = req.url();
    if (url === 'about:blank' || ALLOWED.test(url)) void req.continue();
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
