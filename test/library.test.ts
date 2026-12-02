// The campaign library of the editor: names in Spanish, versions, archive, bin, PNG out of date,
// and what the AI learns from it (get_state). No browser needed.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { clock, contentSummary, day, designTag, fieldLabel, humanize, layerLabel } from '../src/web/client/labels.js';
import {
  archiveCampaign, copyDesign, deleteCampaignForever, deleteDesignForever, designRows, duplicateCampaign, emptyOldBin, library, renameDesign,
  setDesignArchived, setDesignTrashed, takeArchivedInEditor, trashCampaign, unarchiveCampaign, untrashCampaign, updateCampaignInfo,
} from '../src/library.js';
import { patchSlide, slideFingerprint, staleSlides } from '../src/designs.js';
import { createServer } from '../src/mcp/server.js';
import { startEditor } from '../src/web/server.js';
import * as store from '../src/store.js';

process.env.PROMPTPAINT_NO_UPDATE_CHECK = '1';
beforeEach(() => { process.env.PROMPTPAINT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-home-')); });

const SKIN = { name: 'Valles Homes', colors: { accent: '#0ea5e9' } };
const OFFER = { component: 'offer-9x16', props: { name: 'Big *deal*', price: '10 €' } };
function campaignWith(slides: unknown[], title = 'Spring'): string {
  store.saveSkin('valles', SKIN, '# B');
  const c = store.createCampaign({ title, description: 'Offers for April' });
  c.designs.v1 = { slides: slides as never, createdAt: '2026-12-02T14:05:00.000Z', origin: 'ai' };
  store.saveCampaign(c);
  return c.slug;
}

test('labels: parts and fields in Spanish, never a technical key; version names; content in words', () => {
  assert.equal(layerLabel('title', 'Title', 'es'), 'Título');
  assert.equal(layerLabel('cta', 'Call to action', 'es'), 'Botón / llamada');
  assert.equal(layerLabel('hero_image', '', 'es'), 'Foto principal');
  assert.equal(layerLabel('text-2', 'Text 2', 'es'), 'Texto añadido 2');
  assert.equal(layerLabel('image-1', 'Image 1', 'en'), 'Image 1');
  assert.equal(layerLabel('title', 'Title', 'en'), 'Title');
  assert.equal(layerLabel('weirdPart', '', 'es'), 'Weird part', 'unknown id: readable words, not the key');
  assert.equal(fieldLabel('oldPrice', 'Old price (crossed out)', 'es'), 'Precio anterior');
  assert.equal(fieldLabel('mood', 'Mood of the scene (one word)', 'es'), 'Mood of the scene', 'AI hints in brackets are never shown');
  assert.equal(fieldLabel('photoFit', '', 'en'), 'Photo fit');
  assert.equal(humanize('hero_image'), 'Hero image');

  const at = '2026-12-02T14:05:00.000Z';
  assert.equal(clock(at, 'Europe/Madrid'), '15:05');
  assert.equal(day(at, 'es', 'Europe/Madrid'), '2 dic 2026');
  assert.equal(designTag({ createdAt: at, origin: 'ai' }, '4:5', 'es'), 'IA');
  assert.equal(designTag({ createdAt: at, origin: 'manual', copyOf: 'v1' }, '4:5', 'es', 'Europe/Madrid'), 'Manual 15:05');
  assert.equal(designTag({ createdAt: at, variantOf: 'v1' }, '9:16', 'es'), 'Story');
  assert.equal(designTag({ createdAt: at, label: 'Final', origin: 'ai' }, '9:16', 'es'), 'Final');
  assert.equal(contentSummary([{ slides: 1 }, { slides: 1 }], 'es'), '2 diseños');
  assert.equal(contentSummary([{ slides: 5 }], 'es'), '1 carrusel (5 diapositivas)');
  assert.equal(contentSummary([{ slides: 1 }, { slides: 3 }], 'es'), '1 diseño y 1 carrusel (3 diapositivas)');
  assert.equal(contentSummary([], 'en'), 'No designs yet');
  assert.equal(contentSummary([{ slides: 3 }, { slides: 3, copyOf: 'v1' }], 'es'), '1 carrusel (3 diapositivas) · 2 versiones', 'a saved version is not a new piece');
});

test('versions: save a version, rename, archive, bin, delete for good with its PNG files', () => {
  const slug = campaignWith([OFFER]);
  const v = copyDesign(slug, 'v1');
  assert.equal(v.design, 'v2');
  const d2 = store.getDesign(slug, 'v2').design;
  assert.equal(d2.copyOf, 'v1');
  assert.equal(d2.origin, 'manual');
  assert.deepEqual(d2.slides, store.getDesign(slug, 'v1').design.slides);
  assert.equal(d2.png, undefined, 'a new version has no PNG yet');
  patchSlide(slug, 'v2', 1, { props: { name: 'Changed' } }, 'editor');
  assert.equal(store.getDesign(slug, 'v1').design.slides[0]?.props?.name, 'Big *deal*', 'the saved version does not change');

  renameDesign(slug, 'v2', '  Final   version  ');
  assert.equal(store.getDesign(slug, 'v2').design.label, 'Final version');
  setDesignArchived(slug, 'v2', true);
  assert.equal(designRows(store.getCampaign(slug)).find((d) => d.id === 'v2')?.archived, true);
  assert.throws(() => deleteDesignForever(slug, 'v2'), /bin first/, 'never deleted without the bin');

  const renders = path.join(store.campaignDir(slug), 'renders');
  fs.mkdirSync(renders, { recursive: true });
  for (const f of ['v2-1.png', 'v2-1.thumb.jpg', 'v2-10.png', 'v1-1.png', 'v20-1.png']) fs.writeFileSync(path.join(renders, f), 'x');
  setDesignTrashed(slug, 'v2', true);
  assert.equal(store.listCampaigns()[0]?.designs, 1, 'a design in the bin is not counted');
  setDesignTrashed(slug, 'v2', false);
  setDesignTrashed(slug, 'v2', true);
  deleteDesignForever(slug, 'v2');
  assert.equal(store.getCampaign(slug).designs.v2, undefined);
  assert.deepEqual(fs.readdirSync(renders).sort(), ['v1-1.png', 'v20-1.png'], 'only the PNG files of that design');
});

test('campaigns: name and description, duplicate with its photos, archive for the AI, bin, 30 days', () => {
  const slug = campaignWith([OFFER]);
  assert.equal(store.getCampaign(slug).description, 'Offers for April');
  updateCampaignInfo(slug, { title: 'Spring sale', description: '' });
  assert.equal(store.getCampaign(slug).title, 'Spring sale');
  assert.equal(store.getCampaign(slug).description, undefined);
  assert.throws(() => updateCampaignInfo(slug, { title: '  ' }), /empty/);

  const photo = store.saveUpload(slug, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(20)]));
  patchSlide(slug, 'v1', 1, { props: { image: photo } }, 'editor');
  const copy = duplicateCampaign(slug);
  assert.notEqual(copy.slug, slug);
  assert.match(copy.title, /\(copy\)$/);
  const copied = copy.designs.v1?.slides[0]?.props?.image ?? '';
  assert.ok(copied.startsWith(store.campaignDir(copy.slug)) && fs.existsSync(copied), 'the copy has its own photo');
  assert.equal(copy.designs.v1?.pendingManual, undefined);

  archiveCampaign(slug);
  assert.equal(store.getCampaign(slug).archived, true);
  assert.match(store.campaignSummary(slug), /Archived in the editor[\s\S]*v1 \(9:16, 1 slide\): Big deal/);
  assert.deepEqual(takeArchivedInEditor(), [slug]);
  assert.deepEqual(takeArchivedInEditor(), [], 'told once');
  archiveCampaign(slug);
  unarchiveCampaign(slug);
  assert.equal(store.getCampaign(slug).archived, false);
  assert.deepEqual(takeArchivedInEditor(), [], 'restored before the AI saw it: nothing to tell');

  assert.throws(() => deleteCampaignForever(slug), /bin first/);
  trashCampaign(slug);
  untrashCampaign(slug);
  assert.equal(store.getCampaign(slug).trashedAt, undefined);
  trashCampaign(slug, new Date(Date.now() - 31 * 86400e3));
  trashCampaign(copy.slug);
  const gone = emptyOldBin();
  assert.deepEqual(gone.campaigns, [slug], 'only what waited 30 days');
  assert.equal(fs.existsSync(store.campaignDir(slug)), false);
  assert.ok(fs.existsSync(store.campaignDir(copy.slug)));
});

test('PNG out of date: a slide changed since its last PNG, or the brand changed', () => {
  const slug = campaignWith([OFFER, OFFER]);
  let d = store.getDesign(slug, 'v1').design;
  assert.deepEqual(staleSlides(d), [1, 2], 'no PNG yet');
  const c = store.getCampaign(slug);
  const dd = c.designs.v1;
  assert.ok(dd);
  dd.png = { 1: slideFingerprint(dd, 0), 2: slideFingerprint(dd, 1) };
  store.saveCampaign(c);
  d = store.getDesign(slug, 'v1').design;
  assert.deepEqual(staleSlides(d), []);
  patchSlide(slug, 'v1', 2, { props: { price: '9 €' } }, 'editor');
  assert.deepEqual(staleSlides(store.getDesign(slug, 'v1').design), [2], 'only the changed slide');
  store.updateSkinLook({ colors: { primary: '#222222' } });
  assert.deepEqual(staleSlides(store.getDesign(slug, 'v1').design), [1, 2], 'a new brand color changes every PNG');
});

test('editor server: library list, campaign and design actions, PNG state', async () => {
  const slug = campaignWith([OFFER]);
  const ed = await startEditor();
  try {
    const token = /name="pp-token" content="([^"]+)"/.exec(await (await fetch(ed.url)).text())?.[1] ?? '';
    const get = async <T>(p: string): Promise<T> => (await fetch(`${ed.url}api/${p}`, { headers: { 'X-PP-Token': token } })).json() as Promise<T>;
    const post = (p: string, body: unknown) => fetch(`${ed.url}api/${p}`, { method: 'POST', headers: { 'X-PP-Token': token }, body: JSON.stringify(body) });

    for (const m of ['i18n', 'labels', 'editor']) assert.equal((await fetch(`${ed.url}src/web/client/${m}.js`)).status, 200, `${m}.js is served`);
    const state = await get<{ campaigns: { slug: string; description: string; items: { id: string; format: string; title: string }[] }[] }>('campaigns');
    assert.equal(state.campaigns[0]?.description, 'Offers for April');
    assert.deepEqual(state.campaigns[0]?.items.map((d) => [d.id, d.format, d.title]), [['v1', '9:16', 'Big deal']]);
    const view = await get<{ stale: Record<string, number[]> }>(`campaigns/${slug}`);
    assert.deepEqual(view.stale, { v1: [1] });

    const copy = (await (await post(`design/${slug}/v1`, { action: 'copy' })).json()) as { open: string; campaign: { designs: Record<string, unknown> } };
    assert.equal(copy.open, 'v2');
    assert.ok(copy.campaign.designs.v2);
    assert.equal((await post(`design/${slug}/v2`, { action: 'rename', label: 'Test' })).status, 200);
    assert.equal(store.getDesign(slug, 'v2').design.label, 'Test');
    assert.equal((await post(`design/${slug}/v2`, { action: 'delete' })).status, 400, 'not in the bin');
    assert.equal((await post(`design/${slug}/v2`, { action: 'trash' })).status, 200);
    assert.equal((await post(`design/${slug}/v2`, { action: 'nope' })).status, 400);

    assert.equal((await post(`campaign/${slug}`, { action: 'info', title: 'New name', description: 'Two lines' })).status, 200);
    assert.equal(store.getCampaign(slug).title, 'New name');
    const dup = (await (await post(`campaign/${slug}`, { action: 'duplicate' })).json()) as { open: string };
    assert.notEqual(dup.open, slug);
    assert.equal((await post(`campaign/${slug}`, { action: 'archive' })).status, 200);
    assert.equal(store.getCampaign(slug).archived, true);
    assert.equal((await post(`campaign/${slug}`, { action: 'trash' })).status, 200);
    assert.equal((await post(`campaign/${slug}`, { action: 'delete' })).status, 200);
    assert.equal(fs.existsSync(store.campaignDir(slug)), false);
    assert.equal((await post('campaign/..%2F..%2Fetc', { action: 'delete' })).status, 400, 'bad names never reach the disk');
    assert.equal(library().length, 1);
  } finally {
    await ed.close();
  }
});

test('MCP: description of a new campaign; get_state hides the bin and asks to close archived campaigns once', async () => {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  await Promise.all([createServer().connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<string> => {
    const r = (await client.callTool({ name, arguments: args })) as CallToolResult;
    return r.content.map((x) => (x.type === 'text' ? x.text : '')).join('\n');
  };
  store.saveSkin('valles', SKIN, '# B');
  await call('create_campaign', { title: 'Summer', description: 'Pool season posts' });
  assert.equal(store.getCampaign('summer').description, 'Pool season posts');
  const old = campaignWith([OFFER], 'Old');
  const gone = campaignWith([OFFER], 'Gone');
  archiveCampaign(old);
  trashCampaign(gone);
  const s1 = JSON.parse(await call('get_state')) as { campaigns: string[]; archivedCampaigns: string[]; archivedInEditor?: string };
  assert.deepEqual(s1.campaigns, ['summer (0 designs)']);
  assert.deepEqual(s1.archivedCampaigns, [old]);
  assert.match(s1.archivedInEditor ?? '', new RegExp(`${old}[\\s\\S]*close_campaign[\\s\\S]*remember`));
  const s2 = JSON.parse(await call('get_state')) as { archivedInEditor?: string };
  assert.equal(s2.archivedInEditor, undefined, 'once');
  await client.close();
});
