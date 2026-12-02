// "My brand" (logos and the picture library, used as brand:<id>) and formats without a dead end
// (the same template adapted to another canvas, or a prompt for the AI).
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { adaptBox, closeBrowser, composeSlide, findBrowser } from '../src/engine/index.js';
import { darkBrand, resolveBrandRef } from '../src/engine/compose.js';
import { makeVariant } from '../src/designs.js';
import { createServer } from '../src/mcp/server.js';
import { startEditor } from '../src/web/server.js';
import * as store from '../src/store.js';

let hasBrowser = true;
try { findBrowser(); } catch { hasBrowser = false; }
const needsBrowser = { skip: !hasBrowser && 'no Chrome or Edge' };

process.env.PROMPTPAINT_NO_UPDATE_CHECK = '1';
beforeEach(() => { process.env.PROMPTPAINT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-home-')); });
after(closeBrowser);

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(40, 2)]);
const SKIN = { name: 'Valles', colors: { accent: '#0ea5e9', background: '#ffffff' } };
const OFFER = { component: 'offer-9x16', props: { name: 'Big *deal*', price: '10 €' } };

test('brand kit: two logos, a picture library by name, kept when the interview saves the brand again', () => {
  store.saveSkin('valles', SKIN, '# B');
  store.setBrandLogo('main', PNG);
  store.setBrandLogo('light', JPG);
  const a = store.addBrandAsset('Foto tienda', JPG);
  const b = store.addBrandAsset('  Foto   tienda ', PNG);
  assert.deepEqual([a.id, b.id], ['foto-tienda', 'foto-tienda-2'], 'ids stay unique');
  assert.equal(store.addBrandAsset('Logo', PNG).id, 'logo-img', 'never the name of a logo');
  assert.throws(() => store.addBrandAsset('Bad', Buffer.from('<svg onload=alert(1)>')), /PNG, JPEG/);
  assert.throws(() => store.addBrandAsset('  ', PNG), /short name/);

  let k = store.brandKit();
  assert.ok(k.logo && path.isAbsolute(k.logo) && fs.existsSync(k.logo));
  assert.ok(k.logoLight?.endsWith('.jpg'));
  assert.ok(k.assets.every((x) => x.file.startsWith(store.activeSkin().dir) && fs.existsSync(x.file)));

  store.editBrandAsset('foto-tienda', { name: 'Tienda por dentro' });
  store.editBrandAsset('logo-img', null);
  assert.throws(() => store.editBrandAsset('nope', null), /No brand picture/);
  store.saveSkin('valles', { ...SKIN, colors: { accent: '#ff0000' } }, '# B2');
  k = store.brandKit();
  assert.deepEqual(k.assets.map((x) => [x.id, x.name]), [['foto-tienda', 'Tienda por dentro'], ['foto-tienda-2', 'Foto tienda']]);
  assert.ok(k.logoLight, 'the interview does not lose the white logo');
  store.setBrandLogo('light', null);
  assert.equal(store.brandKit().logoLight, null);
});

test('brand references: brand:<id> in photos, background and extra pictures; the white logo on a dark brand', () => {
  store.saveSkin('valles', SKIN, '# B');
  store.addBrandAsset('Sello', PNG);
  store.setBrandLogo('main', PNG);
  store.setBrandLogo('light', JPG);
  const skin = store.activeSkin().skin;
  assert.equal(resolveBrandRef('brand:sello', skin), skin.assets?.[0]?.file);
  assert.equal(resolveBrandRef('brand:logo-light', skin), skin.logoLight);
  assert.equal(resolveBrandRef('brand:missing', skin), '', 'unknown name: no image');
  assert.equal(resolveBrandRef('/x/y.png', skin), '/x/y.png');

  const html = composeSlide({ ...OFFER, props: { ...OFFER.props, image: 'brand:sello' }, background: 'brand:sello', images: [{ src: 'brand:logo', x: 10 }] },
    { skin, componentDirs: store.componentDirs() }).html;
  assert.ok(!/brand:(sello|logo)/.test(html), 'every reference becomes a picture');
  assert.equal((html.match(/data:image\/png;base64/g) ?? []).length >= 3, true);

  assert.equal(darkBrand(skin), false);
  const dark = { ...skin, colors: { ...skin.colors, background: '#0b1020' } };
  assert.equal(darkBrand(dark), true);
  assert.match(composeSlide(OFFER, { skin: dark, componentDirs: store.componentDirs() }).html, /data:image\/jpeg;base64/, 'brandLogo: the white logo on a dark brand');
  assert.doesNotMatch(composeSlide(OFFER, { skin, componentDirs: store.componentDirs() }).html, /data:image\/jpeg;base64/);
});

test('formats: the same template adapted to another canvas, scaled so that nothing is cut', () => {
  assert.deepEqual(adaptBox('9:16', '1:1'), { w: 1920, h: 1920, k: 1.7778 });
  assert.deepEqual(adaptBox('9:16', '4:5'), { w: 1536, h: 1920, k: 1.4222 });
  assert.deepEqual(adaptBox('4:5', '9:16'), { w: 1080, h: 1920, k: 1 }, 'a bigger canvas: no scaling');

  store.saveSkin('valles', SKIN, '# B');
  const c = store.createCampaign({ title: 'F' });
  c.designs.v1 = { slides: [{ ...OFFER, texts: [{ text: 'Hi', x: 540, y: 1800, w: 300 }] }], createdAt: new Date().toISOString() } as never;
  store.saveCampaign(c);
  assert.throws(() => makeVariant(c.slug, 'v1', '1:1'), /no "offer" template in 1:1/, 'template mode still asks for a template');
  const v = makeVariant(c.slug, 'v1', '1:1', 'auto');
  assert.deepEqual(v.adapted, [1]);
  const s = store.getDesign(c.slug, v.design).design.slides[0];
  assert.equal(s?.component, 'offer-9x16');
  assert.equal(s?.format, '1:1');
  assert.deepEqual([s?.texts?.[0]?.x, s?.texts?.[0]?.y, s?.texts?.[0]?.w], [960, 1800, 300], 'extra texts keep their place in the bigger page');
  assert.equal(store.getDesign(c.slug, v.design).design.origin, 'variant');
  const doc = composeSlide(s as never, { componentDirs: store.componentDirs() });
  assert.equal(doc.width, 1080);
  assert.equal(doc.height, 1080);
  assert.match(doc.html, /<html[^>]*data-pp-scale="1.7778"/);
  assert.match(doc.html, /body \{ width: 1920px !important; height: 1920px !important;[^}]*transform: scale\(0\.5624/);
});

test('editor server: brand kit files and changes, formats with template or adapt', async () => {
  store.saveSkin('valles', SKIN, '# B');
  const c = store.createCampaign({ title: 'E' });
  c.designs.v1 = { slides: [OFFER], createdAt: new Date().toISOString() } as never;
  store.saveCampaign(c);
  const ed = await startEditor();
  try {
    const token = /name="pp-token" content="([^"]+)"/.exec(await (await fetch(ed.url)).text())?.[1] ?? '';
    const H = { 'X-PP-Token': token };
    const post = (p: string, body: Uint8Array | string) => fetch(`${ed.url}api/${p}`, { method: "POST", headers: H, body: body as BodyInit });
    assert.equal((await post('brand-logo/main', new Uint8Array(PNG))).status, 200);
    const kit = (await (await post(`brand-asset?name=${encodeURIComponent('Sello garantía')}`, new Uint8Array(JPG))).json()) as { logo: boolean; assets: { id: string; name: string; file?: string }[] };
    assert.equal(kit.logo, true);
    assert.deepEqual(kit.assets, [{ id: 'sello-garantia', name: 'Sello garantía' }], 'no local paths reach the page');
    const f = await fetch(`${ed.url}api/brand-file/sello-garantia?t=${token}`);
    assert.equal(f.headers.get('content-type'), 'image/jpeg');
    assert.match(f.headers.get('content-security-policy') ?? '', /sandbox/);
    assert.equal((await fetch(`${ed.url}api/brand-file/..%2Fskin.json?t=${token}`)).status, 404);
    assert.equal((await fetch(`${ed.url}api/brand-file/logo`)).status, 403, 'needs the token');
    assert.equal((await post('brand-asset/sello-garantia', JSON.stringify({ action: 'rename', name: 'Sello' }))).status, 200);
    assert.equal(store.brandKit().assets[0]?.name, 'Sello');
    assert.equal((await post('brand-asset/sello-garantia', JSON.stringify({ action: 'remove' }))).status, 200);
    assert.equal(store.brandKit().assets.length, 0);
    assert.equal((await post('brand-logo/main', '')).status, 200);
    assert.equal(store.brandKit().logo, null);

    const fm = (await (await fetch(`${ed.url}api/variants/${c.slug}/v1`, { headers: H })).json()) as { formats: Record<string, string> };
    assert.equal(fm.formats['1:1'], 'adapt');
    assert.equal(fm.formats['9:16'], 'template');
  } finally {
    await ed.close();
  }
});

test('MCP: get_state lists the brand pictures; make_variant adapts when there is no template', needsBrowser, async () => {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  await Promise.all([createServer().connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<string> => {
    const r = (await client.callTool({ name, arguments: args })) as CallToolResult;
    return r.content.map((x) => (x.type === 'text' ? x.text : '')).join('\n');
  };
  store.saveSkin('valles', SKIN, '# B');
  store.setBrandLogo('main', PNG);
  store.addBrandAsset('Foto tienda', JPG);
  const st = JSON.parse(await call('get_state')) as { brandPictures?: string[] };
  assert.deepEqual(st.brandPictures, ['brand:logo = main logo', 'brand:foto-tienda = Foto tienda']);
  const c = store.createCampaign({ title: 'M' });
  c.designs.v1 = { slides: [OFFER], createdAt: new Date().toISOString() } as never;
  store.saveCampaign(c);
  const out = await call('make_variant', { campaign: c.slug, design: 'v1', format: '16:9' });
  assert.match(out, /New design v2[\s\S]*adapted to the new canvas/);
  await client.close();
});
