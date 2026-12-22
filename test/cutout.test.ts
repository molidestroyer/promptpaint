// Transparent logos: the plain background goes, the logo and its soft edges stay.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  closeBrowser, cutoutPixels, CutoutError, decodePng, encodePng, findBrowser, imageMime, makeTransparent, makeWhiteVersion, recolorPixels, transparentPreview,
} from '../src/engine/index.js';
import type { Pixels } from '../src/engine/png.js';

after(closeBrowser);

/** A white picture with a black ring (an "O", anti-aliased) and a red badge with a white square inside. */
function logo(): Pixels {
  const w = 80, h = 50, data = new Uint8Array(w * h * 3).fill(255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let cover = 0;
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
      const d = Math.hypot(x + (sx + 0.5) / 4 - 25, y + (sy + 0.5) / 4 - 25);
      if (d >= 8 && d <= 13) cover++;
    }
    const v = Math.round(255 * (1 - cover / 16));
    const o = (y * w + x) * 3;
    data[o] = v; data[o + 1] = v; data[o + 2] = v;
    if (x >= 50 && x < 70 && y >= 15 && y < 35) {
      const inner = x >= 56 && x < 64 && y >= 21 && y < 29;
      data[o] = 255; data[o + 1] = inner ? 255 : 0; data[o + 2] = inner ? 255 : 0;
    }
  }
  return { width: w, height: h, channels: 3, data };
}
const at = (px: Pixels, x: number, y: number): number[] => [...px.data.subarray((y * px.width + x) * 4, (y * px.width + x) * 4 + 4)];

test('the plain background and the holes of the letters go, the logo stays', () => {
  const r = cutoutPixels(logo(), { trim: false });
  assert.equal(r.background, '#ffffff');
  assert.equal(at(r.pixels, 2, 2)[3], 0, 'outside is transparent');
  assert.equal(at(r.pixels, 25, 25)[3], 0, 'the hole of the O is transparent');
  assert.deepEqual(at(r.pixels, 25, 15), [0, 0, 0, 255], 'the ring stays solid black');
  assert.deepEqual(at(r.pixels, 60, 17), [255, 0, 0, 255], 'the red badge stays');
  assert.equal(at(r.pixels, 60, 25)[3], 0, 'with holes on, the white inside the badge goes too');
  // A soft edge pixel: partly transparent, and black (not a gray halo).
  const edge = Array.from({ length: 50 * 50 }, (_, i) => at(r.pixels, i % 50, Math.floor(i / 50))).find((p) => (p[3] ?? 0) > 0 && (p[3] ?? 0) < 255);
  assert.ok(edge, 'the ring has soft edges');
  assert.ok((edge[0] ?? 255) < 40, `edge color stays dark: ${edge.join(',')}`);
  assert.ok(r.cleared > 0.5 && r.cleared < 0.95);
});

test('holes off keeps background-colored parts closed in by the logo', () => {
  const r = cutoutPixels(logo(), { holes: false, trim: false });
  assert.deepEqual(at(r.pixels, 60, 25), [255, 255, 255, 255]);
  assert.equal(at(r.pixels, 25, 25)[3], 255);
});

test('trim keeps only the logo and a small margin', () => {
  const r = cutoutPixels(logo());
  assert.ok(r.pixels.width < 80 && r.pixels.width >= 57, `width ${r.pixels.width}`);
  assert.ok(r.pixels.height < 50 && r.pixels.height >= 26, `height ${r.pixels.height}`);
});

test('a busy background is refused with a clear message; a transparent one is only trimmed', () => {
  const noisy = logo();
  for (let i = 0; i < noisy.data.length; i++) noisy.data[i] = (i * 7919) % 256;
  assert.throws(() => cutoutPixels(noisy), (e: unknown) => e instanceof CutoutError && /plain/.test(e.message));
  const clear = cutoutPixels(cutoutPixels(logo()).pixels);
  assert.equal(clear.background, null);
});

test('PNG round trip and the white version keep the shape', () => {
  const cut = cutoutPixels(logo()).pixels;
  const back = decodePng(encodePng(cut));
  assert.deepEqual([back.width, back.height, back.channels], [cut.width, cut.height, 4]);
  assert.deepEqual(Array.from(back.data), Array.from(cut.data));
  const white = recolorPixels(back);
  for (let i = 0; i < white.width * white.height; i++) {
    assert.equal(white.data[i * 4 + 3], cut.data[i * 4 + 3]);
    if ((white.data[i * 4 + 3] ?? 0) > 0) assert.equal(white.data[i * 4], 255);
  }
  assert.equal(imageMime(encodePng(cut)), 'image/png');
  assert.equal(imageMime(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), 'image/svg+xml');
  assert.equal(imageMime(Buffer.from('hello')), null);
});

let hasBrowser = true;
try { findBrowser(); } catch { hasBrowser = false; }

test('any picture file (here an SVG on white) becomes a transparent PNG and a white version', { skip: !hasBrowser && 'no Chrome or Edge' }, async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#fafafa"/>'
    + '<circle cx="150" cy="100" r="60" fill="none" stroke="#1a3cff" stroke-width="20"/></svg>');
  const t = await makeTransparent(svg);
  assert.equal(t.background, '#fafafa');
  const px = decodePng(t.png);
  assert.equal(px.channels, 4);
  assert.ok(px.width < 300 && px.width > 140);
  const mid = (Math.floor(px.height / 2) * px.width + Math.floor(px.width / 2)) * 4;
  assert.equal(px.data[mid + 3], 0, 'the inside of the ring is clear');
  const white = decodePng(await makeWhiteVersion(svg));
  assert.ok(Array.from({ length: white.width * white.height }).some((_, i) => white.data[i * 4 + 3] === 255 && white.data[i * 4 + 2] === 255));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-cut-'));
  const thumb = await transparentPreview(t.png, path.join(dir, 'preview.jpg'));
  assert.ok(fs.statSync(thumb).size > 500);
});

test('My brand: remove the background of the logo (preview, save), the white logo, and the MCP tool', { skip: !hasBrowser && 'no Chrome or Edge' }, async () => {
  process.env.PROMPTPAINT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-home-'));
  process.env.PROMPTPAINT_NO_UPDATE_CHECK = '1';
  const store = await import('../src/store.js');
  const { startEditor } = await import('../src/web/server.js');
  const { createServer } = await import('../src/mcp/server.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const LOGO = encodePng(logo());
  const file = path.join(store.home(), 'my logo.png');
  fs.mkdirSync(store.home(), { recursive: true });
  fs.writeFileSync(file, LOGO);

  // Before the interview: only the files, to pass as skin.logo.
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  await Promise.all([createServer().connect(a), client.connect(b)]);
  const r = await client.callTool({ name: 'transparent_logo', arguments: { file } }) as { content: { type: string; text?: string }[]; isError?: boolean };
  const text = r.content.map((x) => x.text ?? '').join('\n');
  assert.ok(!r.isError, text);
  assert.match(text, /Background #ffffff taken away[\s\S]*skin\.logo in save_skin/);
  assert.ok(r.content.some((x) => x.type === 'image'), 'a preview to look at');
  const out = /Transparent logo: (.+)/.exec(text)?.[1] ?? '';
  assert.equal(decodePng(fs.readFileSync(out)).channels, 4);

  // With a brand: saved as the main logo and the white one.
  store.saveSkin('valles', { name: 'Valles' }, '# B');
  store.setBrandLogo('main', LOGO);
  const r2 = await client.callTool({ name: 'transparent_logo', arguments: {} }) as { content: { text?: string }[] };
  assert.match(r2.content.map((x) => x.text ?? '').join('\n'), /Saved in the brand/);
  assert.ok(store.brandKit().logoLight?.endsWith('.png'));
  await client.close();

  // Editor: preview changes nothing, save replaces; a library picture too; the white logo from the main one.
  store.setBrandLogo('main', LOGO);
  store.setBrandLogo('light', null);
  store.addBrandAsset('Sello', LOGO);
  const ed = await startEditor();
  try {
    const token = /name="pp-token" content="([^"]+)"/.exec(await (await fetch(ed.url)).text())?.[1] ?? '';
    const post = (p: string, body: unknown) => fetch(`${ed.url}api/${p}`, { method: 'POST', headers: { 'X-PP-Token': token }, body: JSON.stringify(body) });
    const before = store.brandKit().logo;
    const prev = await (await post('brand-cutout/logo', { holes: true })).json() as { preview: string; background: string };
    assert.match(prev.preview, /^data:image\/png;base64,/);
    assert.equal(prev.background, '#ffffff');
    assert.equal(store.brandKit().logo, before, 'a preview saves nothing');
    assert.equal((await post('brand-cutout/logo', { save: true })).status, 200);
    assert.notEqual(store.brandKit().logo, before);
    assert.equal((await post('brand-cutout/sello', { save: true })).status, 200);
    assert.ok(store.brandKit().assets[0]?.file.endsWith('.png'));
    assert.equal((await post('brand-light-logo', {})).status, 200);
    const white = decodePng(fs.readFileSync(store.brandKit().logoLight ?? ''));
    assert.ok(white.data.some((v, i) => i % 4 === 3 && v === 255));
    const bad = await post('brand-cutout/nope', {});
    assert.equal(bad.status, 400);
    assert.match(((await bad.json()) as { error: string }).error, /No brand picture/);
  } finally {
    await ed.close();
  }
});
