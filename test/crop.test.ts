// "Crop" in the editor: the pure box math of the crop window, the picture a part of a slide shows
// (the server hands only pictures of that slide, never other files) and a cropped brand picture.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  clampRect, dragRect, fitRatio, heightFor, isWhole, outputSize, outputType, ratioValue, roundRect, wholeRect, type Rect,
} from '../src/web/client/crop.js';
import { slidePicture } from '../src/designs.js';
import { startEditor } from '../src/web/server.js';
import * as store from '../src/store.js';

process.env.PROMPTPAINT_NO_UPDATE_CHECK = '1';
beforeEach(() => { process.env.PROMPTPAINT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-home-')); });

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(40, 2)]);
const SKIN = { name: 'Valles Homes', colors: { accent: '#0ea5e9', background: '#ffffff' } };
const near = (a: Rect, b: Rect): void => {
  for (const k of ['x', 'y', 'w', 'h'] as const) assert.ok(Math.abs(a[k] - b[k]) < 0.01, `${k}: ${a[k]} vs ${b[k]}`);
};

test('crop box: shapes', () => {
  assert.equal(ratioValue('free', 800, 600), null);
  assert.equal(ratioValue('original', 800, 600), 800 / 600);
  assert.equal(ratioValue('4:5', 800, 600), 0.8);
  assert.equal(ratioValue('frame', 800, 600, 2), 2);
  assert.equal(ratioValue('frame', 800, 600, null), null, 'no frame: free');
  // The biggest square of a wide picture, where the box was (here on the right).
  near(fitRatio({ x: 500, y: 0, w: 300, h: 600 }, 1, 800, 600), { x: 200, y: 0, w: 600, h: 600 });
  near(fitRatio(wholeRect(800, 600), 16 / 9, 800, 600), { x: 0, y: 75, w: 800, h: 450 });
  near(fitRatio(wholeRect(800, 600), 9 / 16, 800, 600), { x: 231.25, y: 0, w: 337.5, h: 600 });
});

test('crop box: drags stay inside the picture and keep the shape', () => {
  const W = 1000, H = 500;
  const r: Rect = { x: 100, y: 100, w: 400, h: 200 };
  near(dragRect(r, 'move', 900, -500, W, H), { x: 600, y: 0, w: 400, h: 200 });
  near(dragRect(r, 'e', 50, 999, W, H), { x: 100, y: 100, w: 450, h: 200 }, );
  near(dragRect(r, 'nw', -500, -500, W, H), { x: 0, y: 0, w: 500, h: 300 });
  near(dragRect(r, 'w', 1000, 0, W, H), { x: 484, y: 100, w: 16, h: 200 }, );
  // A shape: a corner grows from the opposite corner, never past the picture.
  near(dragRect(r, 'se', 100, 0, W, H, 2), { x: 100, y: 100, w: 500, h: 250 });
  near(dragRect(r, 'se', 2000, 2000, W, H, 2), { x: 100, y: 100, w: 800, h: 400 });
  near(dragRect(r, 'nw', -50, 0, W, H, 2), { x: 50, y: 75, w: 450, h: 225 });
  // A side keeps the middle of the opposite side.
  near(dragRect(r, 'e', 100, 0, W, H, 2), { x: 100, y: 75, w: 500, h: 250 });
  // centre x 300: at most 600 wide (300 high), and 400 free below.
  near(dragRect(r, 's', 0, 1000, W, H, 2), { x: 0, y: 100, w: 600, h: 300 });
  for (const h of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as const) {
    for (const [dx, dy] of [[-3000, -3000], [3000, 3000], [-3000, 3000], [0, 0]] as const) {
      for (const ratio of [null, 1, 0.8, 16 / 9]) {
        const x = dragRect(r, h, dx, dy, W, H, ratio);
        assert.ok(x.x >= -0.001 && x.y >= -0.001 && x.x + x.w <= W + 0.001 && x.y + x.h <= H + 0.001, `${h} ${dx},${dy} ${ratio}: inside`);
        assert.ok(x.w >= 15.99 && x.h >= 15.99 || ratio, `${h}: not smaller than the minimum`);
        if (ratio) assert.ok(Math.abs(x.w / x.h - ratio) < 0.001, `${h} keeps ${ratio}`);
      }
    }
  }
  near(clampRect({ x: 990, y: 490, w: 0, h: 0 }, W, H), { x: 984, y: 484, w: 16, h: 16 });
});

test('crop box: the file made', () => {
  assert.deepEqual(roundRect({ x: 10.4, y: 0.6, w: 99.6, h: 50.2 }, 100, 50), { x: 10, y: 1, w: 90, h: 49 });
  assert.equal(isWhole(wholeRect(300, 200), 300, 200), true);
  assert.equal(isWhole({ x: 0, y: 0, w: 290, h: 200 }, 300, 200), false);
  assert.deepEqual(outputSize({ x: 0, y: 0, w: 800, h: 600 }, false), { w: 800, h: 600, scale: 1 }, 'a photo keeps its pixels');
  assert.deepEqual(outputSize({ x: 0, y: 0, w: 12000, h: 6000 }, false), { w: 6000, h: 3000, scale: 0.5 });
  assert.deepEqual(outputSize({ x: 0, y: 0, w: 100, h: 50 }, true), { w: 2000, h: 1000, scale: 20 }, 'a drawing is drawn big');
  assert.equal(outputType('image/jpeg'), 'image/jpeg');
  for (const t of ['image/png', 'image/webp', 'image/gif', 'image/svg+xml']) assert.equal(outputType(t), 'image/png', `${t} may be transparent`);
  assert.equal(heightFor(300, 0, 400, 200), 0, 'auto height follows the picture');
  assert.equal(heightFor(300, 300, 400, 200), 150);
});

test('slidePicture: only the pictures of that slide', () => {
  store.saveSkin('valles', SKIN, '# B');
  store.setBrandLogo('main', PNG);
  const c = store.createCampaign({ title: 'Crop' });
  const up = store.saveUpload(c.slug, JPG);
  c.designs.v1 = {
    createdAt: new Date().toISOString(),
    slides: [{
      component: 'cover-16x9', props: { title: 'Hi', image: up }, background: '#123456',
      images: [{ src: 'icon:star:accent', x: 0, y: 0, w: 100 }, { src: 'https://example.com/a.png', x: 0, y: 0, w: 100 }, { src: 'brand:logo', x: 0, y: 0, w: 100 }],
    }],
  } as never;
  store.saveCampaign(c);
  const a = slidePicture(c.slug, 'v1', 1, { field: 'image' });
  assert.equal(a.type, 'image/jpeg');
  assert.ok(a.data.equals(JPG));
  assert.ok(slidePicture(c.slug, 'v1', 1, { field: 'brandLogo' }).data.equals(PNG), 'the brand logo when the slide gives none');
  assert.ok(slidePicture(c.slug, 'v1', 1, { image: 3 }).data.equals(PNG), 'brand:logo');
  assert.throws(() => slidePicture(c.slug, 'v1', 1, { image: 1 }), /Icons/);
  assert.throws(() => slidePicture(c.slug, 'v1', 1, { image: 2 }), /internet/);
  assert.throws(() => slidePicture(c.slug, 'v1', 1, { background: true }), /no picture/, 'a color');
  assert.throws(() => slidePicture(c.slug, 'v1', 1, { field: 'title' }), /no picture/, 'a text is not a file');
  assert.throws(() => slidePicture(c.slug, 'v1', 2, { field: 'image' }), /No slide/);
});

test('editor server: picture of a part, cropped brand picture', async () => {
  store.saveSkin('valles', SKIN, '# B');
  const c = store.createCampaign({ title: 'Crop' });
  const up = store.saveUpload(c.slug, PNG);
  c.designs.v1 = { createdAt: new Date().toISOString(), slides: [{ component: 'cover-16x9', props: { title: 'Hi' }, background: up }] } as never;
  store.saveCampaign(c);
  const ed = await startEditor();
  try {
    const token = /name="pp-token" content="([^"]+)"/.exec(await (await fetch(ed.url)).text())?.[1] ?? '';
    const H = { 'X-PP-Token': token };
    const pic = await fetch(`${ed.url}api/picture/${c.slug}/v1/1?part=background`, { headers: H });
    assert.equal(pic.status, 200);
    assert.equal(pic.headers.get('content-type'), 'image/png');
    assert.match(pic.headers.get('content-security-policy') ?? '', /sandbox/);
    assert.ok(Buffer.from(await pic.arrayBuffer()).equals(PNG));
    assert.equal((await fetch(`${ed.url}api/picture/${c.slug}/v1/1?part=background`)).status, 403, 'needs the token');
    assert.equal((await fetch(`${ed.url}api/picture/${c.slug}/v1/1?part=..%2Fx`, { headers: H })).status, 400);
    assert.equal((await fetch(`${ed.url}api/picture/${c.slug}/v1/1?part=field:image`, { headers: H })).status, 400, 'empty field');

    const post = (p: string, body: Buffer) => fetch(`${ed.url}api/${p}`, { method: 'POST', headers: H, body: new Uint8Array(body) });
    assert.equal((await post('brand-asset?name=Sello', JPG)).status, 200);
    assert.equal((await post('brand-crop/sello', PNG)).status, 200);
    const file = store.brandKit().assets[0]?.file ?? '';
    assert.ok(file.endsWith('.png'), 'the cropped picture replaces it');
    assert.ok(fs.readFileSync(path.isAbsolute(file) ? file : path.join(store.activeSkin().dir, file)).equals(PNG));
    assert.equal((await post('brand-crop/nope', PNG)).status, 400, 'only an existing brand picture');
    assert.equal((await post('brand-crop/sello', Buffer.from('<svg/>'))).status, 400, 'only real images');
    store.setBrandLogo('main', JPG);
    assert.equal((await post('brand-crop/logo', PNG)).status, 200);
    assert.match(store.brandKit().logo ?? '', /\.png$/);
  } finally {
    await ed.close();
  }
});
