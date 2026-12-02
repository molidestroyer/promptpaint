// Engine: templates, composition, validation and real renders.
// The render tests are skipped when no Chrome or Edge is installed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  closeBrowser, composeSlide, exampleProps, fillTemplate, findBrowser, inspectLayers, listComponents, renderSlide, validateComponent,
} from '../src/engine/index.js';
import type { Slide } from '../src/types.js';

after(closeBrowser);

test('fillTemplate escapes values and never inserts raw HTML', () => {
  assert.equal(fillTemplate('<p>{{t}}</p>', { t: '<script>x</script>' }), '<p>&lt;script&gt;x&lt;/script&gt;</p>');
  assert.equal(fillTemplate('{{t|rich}}', { t: 'Big *deal*|now <b>' }), 'Big <em>deal</em><br>now &lt;b&gt;');
  assert.equal(fillTemplate('{{c|list:chip}}', { c: 'a| <i> ' }), '<span class="chip">a</span><span class="chip">&lt;i&gt;</span>');
  assert.equal(fillTemplate('[{{missing}}]', {}), '[]', 'a missing field is empty, never the example');
  assert.throws(() => fillTemplate('{{x|nope}}', { x: 1 }), /Unknown template filter/);
});

test('every built-in component passes the gallery checks', () => {
  const all = listComponents();
  assert.ok(all.length >= 5);
  for (const c of all) {
    const { id, html, dir: _dir, ...manifest } = c;
    assert.deepEqual(validateComponent(manifest, html, { id }), [], id);
  }
});

test('validateComponent finds scripts, local URLs, unknown fields and personal data', () => {
  const manifest = { name: 'X', description: 'A test component for the checks', format: '1:1', category: 'other', tags: ['a1'], params: [{ key: 'title', label: 'T' }] };
  // The personal data are built from parts, so that the secret scan of this repository does not flag this file.
  const leaks = ['me', '@', 'mail.com C:', '\\Users', '\\bob\\a.png'].join('');
  const bad = `<div data-layer-id="a" onclick="x()">{{title}} {{nope}}<img src="http://localhost/x.png"><script>1</script> ${leaks}</div>`;
  const errs = validateComponent(manifest, bad).join('\n');
  for (const re of [/<script>/, /event attributes/, /only https: and data:/, /\{\{nope\}\}/, /email address/, /personal folder/]) assert.match(errs, re);
  assert.match(validateComponent({ ...manifest, category: 'cats' }, '<b data-layer-id="a">{{title}}</b>').join(), /category/);
  assert.deepEqual(validateComponent(manifest, '<b data-layer-id="a">{{title}}</b>'), []);
});

test('composeSlide: size, skin colors, adjust and images, and no CSS break-out', () => {
  const doc = composeSlide({
    component: 'offer-9x16',
    props: { name: 'Hi' },
    adjust: { name: { x: 10, y: -20, scale: 1.2 }, 'bad"]{}': { x: 1 } },
    images: [{ src: 'https://example.com/a.png', x: 5, y: 6, w: 100 }],
    css: '</style><script>alert(1)</script>',
  }, { skin: { name: 'S', colors: { accent: '#00ff00;}body{x:y' }, fonts: { heading: 'Inter' } } });
  assert.equal(doc.width, 1080);
  assert.equal(doc.height, 1920);
  assert.match(doc.html, /\[data-layer-id="name"\] \{ translate: 10px -20px !important; scale: 1.2/);
  assert.doesNotMatch(doc.html, /bad"/);
  assert.doesNotMatch(doc.html, /\}body\{/, 'skin values cannot close the CSS rule');
  assert.match(doc.html, /--pp-accent: #ff5722;/, 'a bad color falls back to the default');
  assert.match(doc.html, /data-layer-id="image-1"/);
  assert.equal((doc.html.match(/<script/g) ?? []).length, 0);
});

test('composeSlide rejects an unknown format or component', () => {
  assert.throws(() => composeSlide({ component: 'offer-9x16', format: '3:2' } as unknown as Slide), /Unknown format/);
  assert.throws(() => composeSlide({ component: 'nope-nope' }), /not found/);
  assert.throws(() => composeSlide({ component: '../etc' }), /Bad component id/);
});

let hasBrowser = true;
try { findBrowser(); } catch { hasBrowser = false; }

test('render every component to PNG and read its layers', { skip: !hasBrowser && 'no Chrome or Edge' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-test-'));
  for (const c of listComponents()) {
    const out = path.join(dir, `${c.id}.png`);
    const r = await renderSlide({ component: c.id, props: exampleProps(c) }, { outFile: out, thumbnail: { file: out.replace('.png', '.jpg') } });
    const png = fs.readFileSync(out);
    assert.equal(png.readUInt32BE(16), r.width, `${c.id}: PNG width`);
    assert.equal(png.readUInt32BE(20), r.height, `${c.id}: PNG height`);
    assert.ok(r.bytes > 20000, `${c.id}: image is not empty`);
    assert.ok(r.thumbnail && fs.statSync(r.thumbnail).size < r.bytes, `${c.id}: thumbnail is smaller`);
  }
  const info = await inspectLayers({ component: 'carousel-item-4x5', props: { title: 'Hello', index: '2', total: '5' } });
  const title = info.layers.find((l) => l.id === 'title');
  assert.ok(title);
  assert.equal(title.text, 'Hello');
  assert.ok(title.visible && title.w > 0);
  assert.equal(info.layers.find((l) => l.id === 'photo')?.visible, false, 'empty photo is hidden');
});

test('adjust moves a layer in the real page', { skip: !hasBrowser && 'no Chrome or Edge' }, async () => {
  const base = { component: 'cover-16x9', props: { title: 'Move me' } };
  const a = (await inspectLayers(base)).layers.find((l) => l.id === 'title');
  const b = (await inspectLayers({ ...base, adjust: { title: { x: 100, y: 50 } } })).layers.find((l) => l.id === 'title');
  assert.ok(a && b);
  assert.equal(b.x - a.x, 100);
  assert.equal(b.y - a.y, 50);
});

test('the page cannot load local files or local servers', { skip: !hasBrowser && 'no Chrome or Edge' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-test-'));
  const r = await renderSlide({
    component: 'carousel-end-4x5', props: { title: 'x' },
    images: [{ src: 'http://127.0.0.1:9/steal.png', x: 0, y: 0, w: 10 }],
    css: 'body { background: url("file:///C:/Windows/win.ini") }',
  }, { outFile: path.join(dir, 'blocked.png') });
  assert.ok(r.bytes > 0, 'render still works, the blocked requests are only skipped');
});

test('theme: text and accent stay readable on light and dark brands', async () => {
  const { themeFromSkin, contrast, parseHex } = await import('../src/engine/index.js');
  for (const background of ['#ffffff', '#0b0d18', '#f5e6c8', '#00a3e0']) {
    const t = themeFromSkin({ name: 'x', colors: { background, accent: '#00a3e0', text: background } });
    const v = (k: string) => parseHex(t.vars[k]) ?? [0, 0, 0];
    assert.ok(contrast(v('--pp-text') as never, v('--pp-bg') as never) >= 4.5, `text on ${background}`);
    assert.ok(contrast(v('--pp-accent-text') as never, v('--pp-accent-soft') as never) >= 4.5, `accent text on soft, ${background}`);
    assert.ok(contrast(v('--pp-on-accent') as never, v('--pp-accent') as never) >= 2.5, `text on accent, ${background}`);
  }
});

test('review finds cut text, overlaps and low contrast', { skip: !hasBrowser && 'no Chrome or Edge' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-test-'));
  const css = '[data-layer-id="title"] { color: #f4f4f4 !important; } [data-layer-id="subtitle"] { translate: 0 -160px !important; }';
  const r = await renderSlide({ component: 'cover-16x9', props: { title: 'A very long title', sub: 'Overlapping line' }, css },
    { skin: { name: 's', colors: { background: '#ffffff' } }, outFile: path.join(dir, 'bad.png'), review: true });
  const kinds = new Set((r.review ?? []).map((i) => i.kind));
  assert.ok(kinds.has('contrast'), JSON.stringify(r.review));
  assert.ok(kinds.has('overlap'), JSON.stringify(r.review));
  const ok = await renderSlide({ component: 'cover-16x9', props: { kicker: 'NEW', title: 'Only *1 in 10*|gets this right', sub: '10 questions, how many can you answer?' } }, { outFile: path.join(dir, 'ok.png'), review: true });
  assert.deepEqual(ok.review, []);
});

test('built-in components are elastic: short and long titles, light and dark brand', { skip: !hasBrowser && 'no Chrome or Edge' }, async () => {
  const { checkComponentDir } = await import('../src/check.js');
  const { BUILTIN_DIR } = await import('../src/engine/index.js');
  for (const c of listComponents()) assert.deepEqual(await checkComponentDir(path.join(BUILTIN_DIR, c.id)), [], c.id);
});
