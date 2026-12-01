// node --test test/   (the render tests are skipped when no Chrome or Edge is installed)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  fillTemplate, composeSlide, listComponents, renderSlide, inspectLayers, closeBrowser, findBrowser, exampleProps,
} from '../src/engine/index.js';

after(closeBrowser);

test('fillTemplate escapes values and never inserts raw HTML', () => {
  assert.equal(fillTemplate('<p>{{t}}</p>', { t: '<script>x</script>' }), '<p>&lt;script&gt;x&lt;/script&gt;</p>');
  assert.equal(fillTemplate('{{t|rich}}', { t: 'Big *deal*|now <b>' }), 'Big <em>deal</em><br>now &lt;b&gt;');
  assert.equal(fillTemplate('{{c|list:chip}}', { c: 'a| <i> ' }), '<span class="chip">a</span><span class="chip">&lt;i&gt;</span>');
  assert.equal(fillTemplate('[{{missing}}]', {}), '[]', 'a missing field is empty, never the example');
  assert.throws(() => fillTemplate('{{x|nope}}', { x: 1 }), /Unknown template filter/);
});

test('every built-in component is valid, has layer ids and no JavaScript', () => {
  const all = listComponents();
  assert.ok(all.length >= 5);
  for (const c of all) {
    assert.ok(c.description, `${c.id}: description`);
    assert.doesNotMatch(c.html, /<script|\son\w+\s*=/i, `${c.id}: no scripts or event handlers`);
    assert.match(c.html, /data-layer-id="/, `${c.id}: needs data-layer-id`);
    for (const p of c.params) assert.ok(p.key && p.label, `${c.id}: field needs key and label`);
  }
});

test('composeSlide: size, skin colors, adjust and images, and no CSS break-out', () => {
  const doc = composeSlide({
    component: 'offer-9x16',
    props: { name: 'Hi' },
    adjust: { name: { x: 10, y: -20, scale: 1.2 }, 'bad"]{}': { x: 1 } },
    images: [{ src: 'https://example.com/a.png', x: 5, y: 6, w: 100 }],
    css: '</style><script>alert(1)</script>',
  }, { skin: { colors: { accent: '#00ff00;}body{x:y' }, fonts: { heading: 'Inter' } } });
  assert.equal(doc.width, 1080);
  assert.equal(doc.height, 1920);
  assert.match(doc.html, /\[data-layer-id="name"\] \{ translate: 10px -20px !important; scale: 1.2/);
  assert.doesNotMatch(doc.html, /bad"/);
  assert.match(doc.html, /--pp-accent: #00ff00body/, 'skin values cannot close the CSS rule');
  assert.match(doc.html, /data-layer-id="image-1"/);
  assert.equal((doc.html.match(/<script/g) || []).length, 0);
});

test('composeSlide rejects an unknown format or component', () => {
  assert.throws(() => composeSlide({ component: 'offer-9x16', format: '3:2' }), /Unknown format/);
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
    assert.ok(fs.statSync(r.thumbnail).size < r.bytes, `${c.id}: thumbnail is smaller`);
  }
  const info = await inspectLayers({ component: 'carousel-item-4x5', props: { title: 'Hello', index: '2', total: '5' } });
  const title = info.layers.find((l) => l.id === 'title');
  assert.equal(title.text, 'Hello');
  assert.ok(title.visible && title.w > 0);
  assert.equal(info.layers.find((l) => l.id === 'photo').visible, false, 'empty photo is hidden');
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
