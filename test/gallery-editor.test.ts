// The gallery inside the editor: search, apply a template as a new version (texts and photos follow by
// meaning), and publish a slide as a template without the texts, photos or colors of the user.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CATEGORIES, closeBrowser } from '../src/engine/index.js';
import { applyTemplate, mapFields } from '../src/designs.js';
import { sanitizedSlide, shareableStyle, templateFromSlide, uploadSteps } from '../src/gallery.js';
import { CATEGORY_CODES } from '../src/engine/validate.js';
import { TEXT } from '../src/web/client/i18n.js';
import { startEditor } from '../src/web/server.js';
import * as store from '../src/store.js';

process.env.PROMPTPAINT_NO_UPDATE_CHECK = '1';
after(closeBrowser);
beforeEach(() => { process.env.PROMPTPAINT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-home-')); });

const SECRET = ['Reforma', 'secreta', 'Valles'].join(' ');
const OFFER = { component: 'offer-9x16', props: { name: SECRET, image: '', badge: 'NEW', price: '10 €', footnote: 'tiny' } };
function campaignWith(slides: unknown[]): string {
  store.saveSkin('valles', { name: 'Valles', colors: { accent: '#0ea5e9' } }, '# B');
  const c = store.createCampaign({ title: 'G' });
  c.designs.v1 = { slides: slides as never, createdAt: new Date().toISOString(), origin: 'ai', caption: 'Post text' };
  store.saveCampaign(c);
  return c.slug;
}

test('apply a template: fields move by meaning, never a photo into a text; a new version', () => {
  const from = [{ key: 'name' }, { key: 'image', type: 'image' as const }, { key: 'badge' }, { key: 'price' }, { key: 'oldPrice' }];
  const to = [{ key: 'title' }, { key: 'image', type: 'image' as const }, { key: 'stamp' }, { key: 'sub' }, { key: 'kicker' }];
  assert.deepEqual(mapFields(from, { name: 'Hi', image: '/a.jpg', badge: 'NEW', price: '9 €' }, to), { image: '/a.jpg', title: 'Hi', stamp: 'NEW' });
  assert.deepEqual(mapFields([{ key: 'photo', type: 'image' }], { photo: '/a.jpg' }, [{ key: 'text' }]), {}, 'a photo never goes into a text field');

  const slug = campaignWith([OFFER]);
  const v = applyTemplate(slug, 'v1', 'cover-16x9');
  const d = store.getDesign(slug, v.design).design;
  assert.equal(v.design, 'v2');
  assert.equal(d.origin, 'gallery');
  assert.equal(d.copyOf, 'v1');
  assert.equal(d.caption, 'Post text');
  assert.deepEqual(d.slides[0]?.props, { title: SECRET, stamp: 'NEW' });
  assert.equal(store.getDesign(slug, 'v1').design.slides[0]?.component, 'offer-9x16', 'the design stays as it is');
});

test('publish: the template keeps the layout and token colors, never the texts, photos or hex colors of the user', () => {
  const slide = { ...OFFER, adjust: { name: { y: 20 } }, style: { name: { size: 90, color: '#ff0000' }, price: { color: 'accent-text', fill: '#00ff00' } } };
  assert.deepEqual(shareableStyle(slide.style), { name: { size: 90 }, price: { color: 'accent-text' } });
  const s = sanitizedSlide(slide);
  assert.equal(s.props?.image, '');
  assert.notEqual(s.props?.name, SECRET);
  const html = templateFromSlide(slide);
  assert.match(html, /translate: 0px 20px/);
  assert.match(html, /90px/);
  assert.doesNotMatch(html, /#ff0000|#00ff00/i);
  assert.ok(!html.includes(SECRET));
});

test('i18n: every gallery category has a name in every language', () => {
  for (const lang of Object.values(TEXT)) for (const c of CATEGORIES) assert.ok((lang as Record<string, string>)[`category_${c.replace(/-/g, '_')}`], c);
});

test('editor server: gallery search from the cached index, apply, sanitized preview, save as a template', async () => {
  const slug = campaignWith([OFFER]);
  fs.mkdirSync(path.join(store.home(), 'cache'), { recursive: true });
  const entry = {
    id: 'cover-16x9', code: 'COV-001', path: 'components/cover/cover-16x9', name: 'Wide cover', description: 'A cover', format: '16:9', category: 'cover',
    tags: ['cover'], sectors: ['general'], version: '1.0.0', author: 'x', thumbnail: 'https://raw.githubusercontent.com/x/y/z/thumb.jpg', manifestUrl: '', templateUrl: '',
  };
  fs.writeFileSync(path.join(store.home(), 'cache', 'gallery-index.json'), JSON.stringify({ components: [entry], collections: [], sectors: ['general', 'food'] }));
  const ed = await startEditor();
  try {
    const page = await fetch(ed.url);
    assert.match(page.headers.get('content-security-policy') ?? '', /img-src 'self' data: blob: https:\/\/raw\.githubusercontent\.com;/);
    const token = /name="pp-token" content="([^"]+)"/.exec(await page.text())?.[1] ?? '';
    const H = { 'X-PP-Token': token };
    const post = (p: string, body: unknown) => fetch(`${ed.url}api/${p}`, { method: 'POST', headers: H, body: JSON.stringify(body) });
    const g = (await (await fetch(`${ed.url}api/gallery?q=cover`, { headers: H })).json()) as { entries: { code: string; installed: boolean }[]; sectors: string[] };
    assert.deepEqual(g.entries.map((e) => [e.code, e.installed]), [['COV-001', true]]);
    assert.deepEqual(g.sectors, ['general', 'food']);

    const applied = (await (await post(`gallery-apply/${slug}/v1`, { ref: 'COV-001', id: 'cover-16x9' })).json()) as { design?: string; error?: string };
    assert.equal(applied.design, 'v2', applied.error);
    const prev = await fetch(`${ed.url}api/template-preview/${slug}/v1/1?t=${token}`);
    assert.match(prev.headers.get('content-security-policy') ?? '', /^sandbox allow-same-origin;/);
    assert.ok(!(await prev.text()).includes(SECRET), 'the preview of what goes out has no text of the user');

    assert.equal((await post(`publish/${slug}/v1/1`, { name: 'My offer', category: 'nope' })).status, 400);
    const saved = (await (await post(`publish/${slug}/v1/1`, { name: 'My offer', category: 'offer', tags: ['Sale'], share: false })).json()) as { id: string; url: null };
    assert.deepEqual(saved, { id: 'my-offer-9x16', url: null });
    const man = JSON.parse(fs.readFileSync(path.join(store.userComponentsDir(), 'my-offer-9x16', 'manifest.json'), 'utf8')) as { tags: string[]; category: string };
    assert.deepEqual([man.category, man.tags], ['offer', ['sale']]);
    assert.equal((await post(`publish/${slug}/v1/1`, { name: 'My offer', category: 'offer', share: true, sectors: [] })).status, 400, 'sharing needs a sector');
    await uploadChecks(slug, post);
  } finally {
    await ed.close();
  }
});

/** Publish with the browser: a checked folder to drag onto the GitHub upload page, no GitHub CLI. */
async function uploadChecks(slug: string, post: (p: string, body: unknown) => Promise<Response>): Promise<void> {
  const taxonomy = {
    categories: Object.fromEntries(CATEGORIES.map((c) => [c, { code: CATEGORY_CODES[c], label: c, description: c }])),
    sectors: { general: { label: 'General' }, food: { label: 'Food' } }, tags: ['sale'], retiredCodes: ['OFR-003'],
  };
  const other = { id: 'old-offer-4x5', code: 'OFR-002', category: 'offer', format: '4:5', name: 'Old', description: '', tags: [], sectors: [], version: '1.0.0', author: 'x', path: '', thumbnail: '', manifestUrl: '', templateUrl: '' };
  fs.writeFileSync(path.join(store.home(), 'cache', 'gallery-index.json'), JSON.stringify({ components: [other], collections: [], sectors: ['general', 'food'], taxonomy }));
  process.env.PROMPTPAINT_GALLERY_INDEX = 'http://127.0.0.1:9/index.json';   // offline: the cached index is enough
  try {
    const base = { name: 'Big sale', category: 'offer', tags: ['Sale', 'Shiny'], sectors: ['food'], upload: true };
    assert.equal((await post(`publish/${slug}/v1/1`, { ...base, author: 'bad name!' })).status, 400, 'a GitHub user name is needed');
    assert.equal((await post(`publish/${slug}/v1/1`, { ...base, author: 'someone', sectors: ['space'] })).status, 400, 'only sectors of the gallery');
    const r = (await (await post(`publish/${slug}/v1/1`, { ...base, author: '@someone' })).json()) as { id: string; code: string; folder: string; uploadUrl: string; dropped: string[]; error?: string };
    assert.equal(r.code, 'OFR-004', r.error ?? 'next free code, never a retired one');
    assert.equal(r.uploadUrl, 'https://github.com/molidestroyer/promptpaint-gallery/upload/main/components/offer');
    assert.deepEqual(r.dropped, ['shiny']);
    assert.equal(path.basename(r.folder), 'big-sale-9x16');
    assert.deepEqual(fs.readdirSync(r.folder).sort(), ['manifest.json', 'template.html', 'thumb.jpg']);
    const m = JSON.parse(fs.readFileSync(path.join(r.folder, 'manifest.json'), 'utf8')) as Record<string, unknown>;
    assert.deepEqual([m.code, m.author, m.version, m.license, m.sectors, m.tags], ['OFR-004', 'someone', '1.0.0', 'MIT', ['food'], ['sale']]);
    assert.ok(!fs.readFileSync(path.join(r.folder, 'template.html'), 'utf8').includes(SECRET));
    assert.deepEqual(fs.readdirSync(path.dirname(r.folder)), ['big-sale-9x16'], 'only this template waits in the upload folder');
    const steps = uploadSteps({ id: r.id, code: r.code, dir: r.folder, parent: path.dirname(r.folder), uploadUrl: r.uploadUrl, dropped: [] });
    assert.ok(steps.some((x) => x.includes(r.uploadUrl)) && steps.some((x) => x.includes('Create pull request')));
  } finally {
    delete process.env.PROMPTPAINT_GALLERY_INDEX;
  }
}
