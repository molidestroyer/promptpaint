// Visual editor: the pure modules of the browser code (undo, guides, text in place), the shared CSS
// builders (field styles, brand theme, field marks), the editor changes (texts, styles, colors, photos,
// undo) as the AI sees them, and the editor server endpoints. No browser needed except the MCP render.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { closeBrowser, composeSlide, findBrowser, themeFromSkin, BUILTIN_DIR } from '../src/engine/index.js';
import {
  adjustCss, annotateFields, cleanExtraText, cleanFieldStyle, cleanTheme, fieldStyleCss, fontImportCss, mergeTheme, usedFonts,
} from '../src/engine/style.js';
import { textsHtml } from '../src/engine/compose.js';
import { History } from '../src/web/client/history.js';
import { snapAngle, snapMove, snapTargets } from '../src/web/client/snap.js';
import { charsLeft, htmlToValue } from '../src/web/client/rich.js';
import { describeChanges } from '../src/web/client/diff.js';
import { addSlide, checkEditorBase, makeVariant, patchSlide, removeSlide, renderDesign, restoreDesign, setDesignTheme, takeManualEdits } from '../src/designs.js';
import { createServer } from '../src/mcp/server.js';
import { startEditor } from '../src/web/server.js';
import * as store from '../src/store.js';

let hasBrowser = true;
try { findBrowser(); } catch { hasBrowser = false; }
const needsBrowser = { skip: !hasBrowser && 'no Chrome or Edge' };

process.env.PROMPTPAINT_NO_UPDATE_CHECK = '1';
beforeEach(() => { process.env.PROMPTPAINT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-home-')); });
after(closeBrowser);

const SKIN = { name: 'Valles Homes', handle: '@valleshomes', colors: { accent: '#0ea5e9', background: '#ffffff' }, fonts: { heading: 'Outfit' } };
const OFFER = { component: 'offer-9x16', props: { name: 'Big *deal*', price: '10 €', cta: 'Buy' } };
function campaignWith(slides: unknown[]): string {
  store.saveSkin('valles', SKIN, '# B');
  const c = store.createCampaign({ title: 'Ed' });
  c.designs.v1 = { slides: slides as never, createdAt: new Date().toISOString() };
  store.saveCampaign(c);
  return c.slug;
}

test('history: undo, redo, merged steps, limit', () => {
  const h = new History<number>(3, 1000);
  h.push(0, '', 0);
  h.push(1, 'slider', 10);
  h.push(2, 'slider', 500);   // same key, close in time: one step
  assert.equal(h.undo(3), 1);
  assert.equal(h.undo(1), 0);
  assert.equal(h.undo(0), null);
  assert.equal(h.redo(0), 1);
  assert.equal(h.redo(1), 3);
  assert.equal(h.canRedo, false);
  h.push(3, 'a', 0); h.push(4, 'b', 0); h.push(5, 'c', 0); h.push(6, 'd', 0);
  assert.equal(h.undo(7), 6);
  assert.equal(h.undo(6), 5);
  assert.equal(h.undo(5), 4);
  assert.equal(h.undo(4), null, 'only the last 3 steps are kept');
  h.push(1, '', 0);
  h.undo(2);
  h.push(9, '', 0);
  assert.equal(h.canRedo, false, 'a new change drops the redo steps');
});

test('guides: snap to the canvas center, the margin and other parts; angles', () => {
  const targets = snapTargets({ w: 1080, h: 1350 }, [{ x: 100, y: 900, w: 300, h: 100 }]);
  // A box 200 px wide moved so its center is 3 px from the canvas center: it sticks.
  const r = snapMove({ x: 0, y: 0, w: 200, h: 100 }, 437, 300, targets, 6);
  assert.equal(r.dx, 440);
  assert.equal(r.guideX, 540);
  // Its top edge 4 px from the bottom of the other part.
  const r2 = snapMove({ x: 0, y: 0, w: 200, h: 100 }, 250, 996, targets, 6);
  assert.equal(r2.dy, 1000);
  assert.equal(r2.guideY, 1000);
  const free = snapMove({ x: 0, y: 0, w: 10, h: 10 }, 300, 300, targets, 6);
  assert.deepEqual([free.dx, free.dy, free.guideX, free.guideY], [300, 300, null, null]);
  assert.equal(snapAngle(43), 45);
  assert.equal(snapAngle(30), 30);
  assert.equal(snapAngle(31, 15, true), 30);
  assert.equal(snapAngle(-178), -180);
});

test('text in place: edited HTML becomes the field value', () => {
  assert.equal(htmlToValue('Big <em>deal</em><br>now', true), 'Big *deal*|now');
  assert.equal(htmlToValue('Big <i>deal</i> <b>now</b>', true), 'Big *deal* *now*');
  assert.equal(htmlToValue('<div>one</div><div>two</div>', true), 'one|two');
  assert.equal(htmlToValue('Tom &amp; Jerry&nbsp;&lt;3 <span>x</span>', false), 'Tom & Jerry <3 x');
  assert.equal(htmlToValue('a<br>b', false), 'a b', 'a plain field has no new lines');
  assert.equal(htmlToValue('  <em> </em>x  ', true), 'x');
  assert.equal(charsLeft('Big *deal*', 10), 2);
  assert.equal(charsLeft('x', undefined), null);
});

test('field marks: the element that shows a field gets data-pp-field', () => {
  const html = '<div class="a" data-layer-id="t">{{title|rich}}</div><span>{{price}}</span><p>Hi {{name}}</p><div>{{chips|list:chip}}</div><img alt="" src="{{image}}">';
  const out = annotateFields(html);
  assert.match(out, /<div class="a" data-layer-id="t" data-pp-field="title" data-pp-rich="">\{\{title\|rich\}\}<\/div>/);
  assert.match(out, /<span data-pp-field="price">\{\{price\}\}<\/span>/);
  assert.match(out, /<p>Hi \{\{name\}\}<\/p>/, 'mixed text is not one field');
  assert.doesNotMatch(out, /data-pp-field="chips"/, 'a list is edited in the panel');
  assert.match(out, /<img alt="" data-pp-field="image" data-pp-kind="image" src="\{\{image\}\}"/);
  assert.equal(annotateFields(out), out, 'marking twice changes nothing');
});

test('field styles and brand theme: checked values, CSS that cannot escape', () => {
  assert.deepEqual(cleanFieldStyle({ size: 9999, weight: 750, color: 'accent', fill: '#fff', align: 'center', zoom: 0 }),
    { size: 600, weight: 800, color: 'accent', fill: '#fff', align: 'center', zoom: 1 });
  assert.throws(() => cleanFieldStyle({ color: 'red;}</style><script>' }, 'title'), /style\.title\.color/);
  assert.throws(() => cleanFieldStyle({ font: "x'; } body {" }), /font name/);
  assert.throws(() => cleanFieldStyle({ nope: 1 }), /unknown style key/);
  const css = fieldStyleCss({ title: { font: 'Poppins', size: 80, color: 'accent', uppercase: false }, image: { zoom: 2, focusX: 20 } });
  assert.match(css, /\[data-pp-field="title"\] \{ font-family: 'Poppins'[^}]*font-size: 80px !important[^}]*text-transform: none[^}]*color: var\(--pp-accent\)/);
  assert.match(css, /\[data-pp-field="image"\] \{ object-fit: cover !important; object-position: 20% 50% !important; transform-origin: 20% 50% !important; scale: 2/);
  assert.equal(fieldStyleCss({ 'x"]{}': { size: 10 } }), '', 'bad field keys are dropped');
  assert.deepEqual(cleanTheme({ colors: { accent: '#16A34A', text: '' }, fonts: { heading: 'Poppins' } }), { colors: { accent: '#16a34a' }, fonts: { heading: 'Poppins' } });
  assert.throws(() => cleanTheme({ colors: { accent: 'green' } }), /hex color/);
  assert.throws(() => cleanTheme({ colors: { link: '#000' } }), /primary, accent/);
  const m = mergeTheme(SKIN, { colors: { accent: '#16a34a' } }, { fonts: { body: 'Inter' } });
  assert.deepEqual([m.colors?.accent, m.colors?.background, m.fonts?.heading, m.fonts?.body], ['#16a34a', '#ffffff', 'Outfit', 'Inter']);
  assert.deepEqual(usedFonts({ a: { font: 'Anton' } }, m), ['Anton', 'Outfit', 'Inter']);
  assert.match(fontImportCss(['Bebas Neue']), /family=Bebas%20Neue:ital,wght@/);
  // The theme keeps text readable even when the editor asks for a bad text color.
  assert.notEqual(themeFromSkin(mergeTheme(SKIN, { colors: { text: '#fefefe' } })).vars['--pp-text'], '#fefefe');
});

test('compose: field styles, slide and design theme; the live preview leaves them to the editor', () => {
  const slide = { ...OFFER, adjust: { name: { x: 5 } }, style: { name: { size: 90, font: 'Anton' } }, theme: { colors: { primary: '#111111' } } };
  const full = composeSlide(slide, { skin: SKIN, theme: { colors: { accent: '#16a34a' } } }).html;
  assert.match(full, /data-pp-field="name" data-pp-rich=""/);
  assert.match(full, /--pp-accent: #16a34a/);
  assert.match(full, /--pp-primary: #111111/);
  assert.match(full, /family=Anton/);
  assert.match(full, /\[data-pp-field="name"\] \{ font-family: 'Anton'/);
  assert.match(full, /\[data-layer-id="name"\] \{ translate: 5px 0px/);
  const live = composeSlide(slide, { skin: SKIN, theme: { colors: { accent: '#16a34a' } }, live: true }).html;
  assert.match(live, /--pp-accent: #0ea5e9/, 'base brand only');
  assert.doesNotMatch(live, /data-pp-field="name"\] \{/);
  assert.doesNotMatch(live, /translate: 5px/);
});

test('editor changes reach the AI in words, once; undo puts a version back', () => {
  const slug = campaignWith([OFFER, { component: 'carousel-end-4x5', props: { title: 'Bye' } }]);
  patchSlide(slug, 'v1', 1, { props: { name: 'New *title*' }, style: { name: { size: 120, color: 'accent' } } }, 'editor');
  patchSlide(slug, 'v1', 1, { style: { name: { size: null } } as never }, 'editor');
  patchSlide(slug, 'v1', 2, { theme: { colors: { accent: '#16a34a' } } }, 'editor');
  setDesignTheme(slug, 'v1', { fonts: { heading: 'Poppins' } }, 'editor');
  const d = store.getDesign(slug, 'v1').design;
  assert.deepEqual(d.slides[0]?.style, { name: { color: 'accent' } }, 'a null key removes only that key');
  assert.deepEqual(d.slides[1]?.theme, { colors: { accent: '#16a34a' } });
  assert.deepEqual(d.theme, { fonts: { heading: 'Poppins' } });
  const lines = takeManualEdits(slug).join('\n');
  assert.match(lines, /slide 1: text "name" set to "New \*title\*"/);
  assert.match(lines, /slide 1: style of "name": color accent/);
  assert.match(lines, /slide 2: brand look of this slide: accent #16a34a/);
  assert.match(lines, /whole design: brand look of the whole design: heading font Poppins/);
  assert.deepEqual(takeManualEdits(slug), [], 'told once');
  assert.throws(() => patchSlide(slug, 'v1', 1, { style: { nope: { size: 3 } } }, 'editor'), /no field "nope"/);
  assert.throws(() => patchSlide(slug, 'v1', 1, { style: { name: { color: 'url(x)' } } }, 'editor'), /hex color/);

  restoreDesign(slug, 'v1', { slides: [OFFER as never], theme: null });
  const back = store.getDesign(slug, 'v1').design;
  assert.equal(back.slides.length, 1);
  assert.equal(back.theme, undefined);
  assert.match(takeManualEdits(slug).join('\n'), /went back to an earlier version/);
  setDesignTheme(slug, 'v1', { colors: { accent: '#000000' } }, 'ai');
  assert.deepEqual(takeManualEdits(slug), [], 'an AI change is not a manual edit');
});

test('editor server: patch, design theme, brand, restore, photo upload, modules, live preview', async () => {
  const slug = campaignWith([OFFER]);
  const ed = await startEditor();
  try {
    const token = /name="pp-token" content="([^"]+)"/.exec(await (await fetch(ed.url)).text())?.[1] ?? '';
    const post = (p: string, body: unknown, raw = false) => fetch(`${ed.url}api/${p}`, {
      method: 'POST', headers: { 'X-PP-Token': token }, body: raw ? new Uint8Array(body as Buffer) : JSON.stringify(body),
    });
    const r = await post(`patch/${slug}/v1/1`, { props: { name: 'Hello' }, style: { name: { weight: 500 } }, adjust: { name: { y: 4 } } });
    assert.equal(r.status, 200);
    const c = (await r.json()) as { updatedAt: string; designs: Record<string, { slides: { style?: unknown; props: Record<string, string> }[] }> };
    assert.ok(c.updatedAt, 'the answer is the campaign (the editor keeps it)');
    assert.deepEqual(c.designs.v1?.slides[0]?.style, { name: { weight: 500 } });
    assert.equal((await post(`patch/${slug}/v1/1`, { style: { name: { color: 'javascript:1' } } })).status, 400);

    assert.equal((await post(`design-theme/${slug}/v1`, { theme: { colors: { accent: '#16a34a' } } })).status, 200);
    assert.deepEqual(store.getDesign(slug, 'v1').design.theme, { colors: { accent: '#16a34a' } });
    const brand = (await (await post('brand', { colors: { primary: '#123456' } })).json()) as { colors: Record<string, string> };
    assert.equal(brand.colors.primary, '#123456');
    assert.equal(store.activeSkin().skin.colors?.accent, '#0ea5e9', 'other brand values are kept');

    assert.equal((await post(`restore/${slug}/v1`, { slides: [OFFER], theme: null })).status, 200);
    assert.equal(store.getDesign(slug, 'v1').design.theme, undefined);

    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
    const up = (await (await post(`upload/${slug}`, png, true)).json()) as { path: string };
    assert.ok(up.path.startsWith(store.campaignDir(slug)) && up.path.endsWith('.png'));
    assert.equal((await post(`upload/${slug}`, Buffer.from('<svg onload=alert(1)>'), true)).status, 400, 'only real images');

    // Browser modules: the client and the pure CSS builders, nothing else from dist.
    assert.equal((await fetch(`${ed.url}src/web/client/editor.js`)).status, 200);
    assert.equal((await fetch(`${ed.url}src/engine/style.js`)).status, 200);
    assert.equal((await fetch(`${ed.url}src/engine/store.js`)).status, 403, 'not a client module: needs the token');
    assert.equal((await fetch(`${ed.url}src/web/client/..%2F..%2Fstore.js`)).status, 403);

    const prev = await fetch(`${ed.url}api/preview/${slug}/v1/1?t=${token}&live=1`);
    const csp = prev.headers.get('content-security-policy') ?? '';
    assert.match(csp, /^sandbox allow-same-origin;/);
    assert.doesNotMatch(csp, /allow-scripts/, 'the preview can never run code');
    assert.match(await prev.text(), /data-pp-field="name"/);
    const comps = (await (await fetch(`${ed.url}api/components`, { headers: { 'X-PP-Token': token } })).json()) as Record<string, { params: unknown[] }>;
    assert.ok(comps['offer-9x16']?.params.length);

    // A change made on a view older than the last AI change: 409, nothing saved.
    patchSlide(slug, 'v1', 1, { props: { price: '1 €' } }, 'ai');
    const stale = await fetch(`${ed.url}api/patch/${slug}/v1/1`, { method: 'POST', headers: { 'X-PP-Token': token, 'X-PP-Base': '' }, body: JSON.stringify({ props: { price: '2 €' } }) });
    assert.equal(stale.status, 409);
    assert.equal(((await stale.json()) as { conflict?: boolean }).conflict, true);
    assert.equal(store.getDesign(slug, 'v1').design.slides[0]?.props?.price, '1 €');
    const fresh = await fetch(`${ed.url}api/patch/${slug}/v1/1`, { method: 'POST', headers: { 'X-PP-Token': token, 'X-PP-Base': store.getDesign(slug, 'v1').design.aiEditAt ?? '' }, body: JSON.stringify({ props: { price: '2 €' } }) });
    assert.equal(fresh.status, 200);

    // "+ Slide" and remove slide (they render the design again: Chrome needed).
    if (hasBrowser) {
      const r2 = (await (await post(`slide-add/${slug}/v1/1`, { from: 'layout' })).json()) as { slide: number; campaign: { designs: Record<string, { slides: unknown[] }> } };
      assert.equal(r2.slide, 2);
      assert.equal(r2.campaign.designs.v1?.slides.length, 2);
      assert.equal((await post(`slide-add/${slug}/v1/1`, { from: 'html' })).status, 400);
      assert.equal((await post(`slide-remove/${slug}/v1/2`, {})).status, 200);
      assert.equal(store.getDesign(slug, 'v1').design.slides.length, 1);
      assert.equal((await post(`slide-remove/${slug}/v1/1`, {})).status, 400, 'a design keeps one slide');
    }
  } finally {
    await ed.close();
  }
});

test('+ Slide: same layout with sample texts, a copy, a template of the same format; remove keeps one', () => {
  const HOOK = { component: 'carousel-hook-4x5', props: { title: 'My *hook*', image: 'https://example.com/a.jpg', brand: 'Valles' }, background: '#112233' };
  const slug = campaignWith([HOOK]);
  takeManualEdits(slug);
  let d = addSlide(slug, 'v1', 1, { from: 'layout' });
  assert.equal(d.slides.length, 2);
  const s2 = d.slides[1];
  assert.equal(s2?.component, 'carousel-hook-4x5');
  assert.notEqual(s2?.props?.title, 'My *hook*', 'new texts to write over');
  assert.ok(s2?.props?.title, 'never an empty title: there must be something to click');
  assert.equal(s2?.props?.image, 'https://example.com/a.jpg', 'the photo stays');
  assert.equal(s2?.props?.brand, 'Valles', 'the brand stays');
  assert.equal(s2?.background, '#112233');
  assert.match(takeManualEdits(slug).join('\n'), /added slide 2 .*get_design/);

  d = addSlide(slug, 'v1', 1, { from: 'template', component: 'carousel-item-4x5' });
  assert.equal(d.slides[1]?.component, 'carousel-item-4x5');
  assert.equal(d.slides[1]?.props?.title, 'My *hook*', 'texts move by meaning');
  assert.throws(() => addSlide(slug, 'v1', 1, { from: 'template', component: 'offer-9x16' }), /9:16.*4:5/);

  d = addSlide(slug, 'v1', 3, { from: 'copy' });
  assert.deepEqual(d.slides[3], d.slides[2]);
  for (let i = d.slides.length; i < 10; i++) addSlide(slug, 'v1', 1, { from: 'copy' });
  assert.throws(() => addSlide(slug, 'v1', 1, { from: 'copy' }), /Max 10/);

  d = removeSlide(slug, 'v1', 2);
  assert.equal(d.slides.length, 9);
  assert.match(takeManualEdits(slug).join('\n'), /removed slide 2/);
  for (let i = d.slides.length; i > 1; i--) removeSlide(slug, 'v1', 1);
  assert.throws(() => removeSlide(slug, 'v1', 1), /at least one/);
});

test('AI and editor at once: what changed in words; a change made on an old view is refused', () => {
  const label = (_c: string, k: string): string => k.toUpperCase();
  const a = { slides: [OFFER as never, OFFER as never], theme: null };
  const b = { slides: [{ ...OFFER, props: { ...OFFER.props, price: '9 €' }, adjust: { name: { y: 4 } } } as never, OFFER as never, OFFER as never], theme: { colors: { accent: '#000000' } } };
  assert.deepEqual(describeChanges(a, b, 'en', label), ['Slides: 2 → 3', 'colors of the whole design', 'Slide 1: PRICE, moved parts']);
  assert.deepEqual(describeChanges(a, a, 'es', label), []);
  assert.deepEqual(describeChanges(a, { slides: [{ ...OFFER, adjust: {} } as never, OFFER as never] }, 'en', label), [], 'an empty adjust is no move');
  assert.equal(describeChanges(a, b, 'en', label, 2).at(-1), '2 more');

  const slug = campaignWith([OFFER]);
  checkEditorBase(slug, 'v1', '');   // nothing from the AI yet
  patchSlide(slug, 'v1', 1, { props: { name: 'AI' } }, 'ai');
  const ai = store.getDesign(slug, 'v1').design.aiEditAt ?? '';
  assert.ok(ai, 'an AI change is stamped');
  assert.throws(() => checkEditorBase(slug, 'v1', ''), /AI changed this design/);
  checkEditorBase(slug, 'v1', ai);
  patchSlide(slug, 'v1', 1, { props: { name: 'Me' } }, 'editor');
  checkEditorBase(slug, 'v1', ai);   // the editor's own changes never refuse the next one
});

async function connect(): Promise<Client> {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  await Promise.all([createServer().connect(a), client.connect(b)]);
  return client;
}

test('MCP: edit_slide sets field styles and the design theme, and sees manual text edits', needsBrowser, async () => {
  const slug = campaignWith([OFFER]);
  const client = await connect();
  patchSlide(slug, 'v1', 1, { props: { cta: 'Call us' } }, 'editor');
  const r = (await client.callTool({ name: 'edit_slide', arguments: {
    campaign: slug, design: 'v1', slide: 1, style: { name: { font: 'Anton', color: 'accent' } }, designTheme: { colors: { accent: '#16a34a' } },
  } })) as CallToolResult;
  const text = r.content.filter((x) => x.type === 'text').map((x) => (x as { text: string }).text).join('\n');
  assert.ok(!r.isError, text);
  assert.match(text, /MANUAL EDITS[\s\S]*text "cta" set to "Call us"/);
  const d = store.getDesign(slug, 'v1').design;
  assert.deepEqual(d.slides[0]?.style, { name: { font: 'Anton', color: 'accent' } });
  assert.deepEqual(d.theme, { colors: { accent: '#16a34a' } });
});

test('layers: extra texts are escaped and checked, z order, lock stops the AI', () => {
  assert.deepEqual(cleanExtraText({ text: 'Hi', x: '10', size: 9999, color: 'accent-text' }), { text: 'Hi', x: 10, size: 600, color: 'accent-text' });
  assert.throws(() => cleanExtraText({ text: 'x', color: 'red;}' }, 2), /texts\[2\]\.color/);
  assert.throws(() => cleanExtraText({ text: 'x', onclick: '1' }), /unknown key/);
  const html = textsHtml([{ text: '<b>Only *today*</b>|now', fill: 'accent', font: 'Anton' }]);
  assert.match(html, /data-layer-id="text-1" data-layer-name="Text 1" data-pp-extra="0"/);
  assert.match(html, /&lt;b&gt;Only <em[^>]*>today<\/em>&lt;\/b&gt;<br>now/);
  assert.match(html, /font-family:'Anton', var\(--pp-font-heading\);[^"]*background:var\(--pp-accent\)/);
  assert.match(adjustCss({ a: { z: 3 } }), /z-index: 3 !important/);

  const slug = campaignWith([OFFER]);
  patchSlide(slug, 'v1', 1, { texts: [{ text: 'Sale', x: 40, y: 50 }], adjust: { name: { locked: true } } }, 'editor');
  const told = takeManualEdits(slug).join('\n');
  assert.match(told, /extra texts on top: text-1 "Sale" at 40,50/);
  assert.match(told, /"name" LOCKED by the user/);
  assert.throws(() => patchSlide(slug, 'v1', 1, { adjust: { name: { x: 10 } } }, 'ai'), /locked by the user/);
  patchSlide(slug, 'v1', 1, { adjust: { name: { opacity: 0.5 } } }, 'ai');   // not a move: allowed
  assert.equal(composeSlide(store.getDesign(slug, 'v1').design.slides[0] as never, { skin: SKIN }).html.includes('data-layer-id="text-1"'), true);
});

test('variants: same texts, styles and colors in a template of the same category and format', () => {
  const slug = campaignWith([{ ...OFFER, style: { name: { color: 'accent' } }, texts: [{ text: 'Hi' }] }]);
  assert.throws(() => makeVariant(slug, 'v1', '1:1'), /no "offer" template in 1:1/);
  // A user component: the offer in 4:5.
  const dir = path.join(store.home(), 'components', 'offer-4x5');
  fs.mkdirSync(dir, { recursive: true });
  const src = path.join(BUILTIN_DIR, 'offer-9x16');
  fs.copyFileSync(path.join(src, 'template.html'), path.join(dir, 'template.html'));
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(src, 'manifest.json'), 'utf8')), format: '4:5' }));
  setDesignTheme(slug, 'v1', { colors: { accent: '#16a34a' } }, 'ai');
  const v = makeVariant(slug, 'v1', '4:5');
  const d = store.getDesign(slug, v.design).design;
  assert.equal(d.slides[0]?.component, 'offer-4x5');
  assert.equal(d.slides[0]?.props?.name, 'Big *deal*');
  assert.deepEqual(d.slides[0]?.style, { name: { color: 'accent' } });
  assert.deepEqual(d.theme, { colors: { accent: '#16a34a' } });
  assert.equal(d.variantOf, 'v1');
});

test('review: each render keeps its automatic review for the editor', needsBrowser, async () => {
  const slug = campaignWith([{ ...OFFER, texts: [{ text: 'Overlap!', x: 72, y: 1100, w: 900, size: 120 }] }]);
  await renderDesign(slug, 'v1', { thumbnails: false });
  const review = store.getDesign(slug, 'v1').design.review;
  assert.ok(review && Array.isArray(review['1']));
});
