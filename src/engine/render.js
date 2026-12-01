// Slide → PNG with the shared browser.
// Safety: components can come from other people, so the page runs with
// JavaScript OFF, and it can load only data: and https: (fonts, web images).
// It cannot open local files or local servers such as the promptpaint editor.
import fs from 'node:fs';
import path from 'node:path';
import { withPage } from './browser.js';
import { composeSlide } from './compose.js';

const ALLOWED = /^(data:|https:)/i;

async function loadSlide(page, doc) {
  await page.setJavaScriptEnabled(false);
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const url = req.url();
    if (url === 'about:blank' || ALLOWED.test(url)) req.continue();
    else req.abort('blockedbyclient');
  });
  await page.setViewport({ width: doc.width, height: doc.height, deviceScaleFactor: 1 });
  // 'load' waits for the CSS; document.fonts.ready then waits for the web fonts.
  await page.setContent(doc.html, { waitUntil: 'load', timeout: 30000 });
  await page.evaluate(() => document.fonts.ready);
}

/**
 * @param {object} slide   see compose.js
 * @param {object} opts    { outFile (required), skin, componentDirs, thumbnail: { file, width } }
 * @returns {{ file, width, height, bytes, format, thumbnail? }}
 */
export async function renderSlide(slide, opts = {}) {
  if (!opts.outFile) throw new Error('renderSlide needs opts.outFile');
  const doc = composeSlide(slide, opts);
  fs.mkdirSync(path.dirname(opts.outFile), { recursive: true });
  return withPage(async (page) => {
    await loadSlide(page, doc);
    await page.screenshot({ path: opts.outFile, type: 'png' });
    const out = {
      file: opts.outFile, width: doc.width, height: doc.height, format: doc.format,
      bytes: fs.statSync(opts.outFile).size,
    };
    // Small JPEG so the AI can LOOK at its result for a few tokens.
    if (opts.thumbnail && opts.thumbnail.file) {
      const tw = opts.thumbnail.width || 384;
      await page.setViewport({ width: doc.width, height: doc.height, deviceScaleFactor: tw / doc.width });
      await page.screenshot({ path: opts.thumbnail.file, type: 'jpeg', quality: 70 });
      out.thumbnail = opts.thumbnail.file;
    }
    return out;
  });
}

/**
 * Boxes of every element with data-layer-id, in canvas px. The AI and the
 * editor use this to know what is where, without the HTML.
 */
export async function inspectLayers(slide, opts = {}) {
  const doc = composeSlide(slide, opts);
  return withPage(async (page) => {
    await loadSlide(page, doc);
    const layers = await page.$$eval('[data-layer-id]', (els) => els.map((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        id: el.dataset.layerId,
        name: el.dataset.layerName || el.dataset.layerId,
        type: el.tagName === 'IMG' ? 'image' : 'text',
        x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
        visible: cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0,
        text: el.tagName === 'IMG' ? undefined : el.textContent.trim().replace(/\s+/g, ' ').slice(0, 60),
      };
    }));
    return { width: doc.width, height: doc.height, format: doc.format, layers };
  });
}
