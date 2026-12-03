// The app around the engine: data folder, MCP tools (through a real MCP client), editor server, gallery.
// Every test uses a new temporary PROMPTPAINT_HOME.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { BUILTIN_DIR, CATEGORIES, closeBrowser, findBrowser, validateComponent } from '../src/engine/index.js';
import { CATEGORY_CODES } from '../src/engine/validate.js';
import { createServer } from '../src/mcp/server.js';
import { searchEntries, templateFromSlide } from '../src/gallery.js';
import { startEditor } from '../src/web/server.js';
import * as store from '../src/store.js';
import type { GalleryEntry } from '../src/types.js';

let hasBrowser = true;
try { findBrowser(); } catch { hasBrowser = false; }
const needsBrowser = { skip: !hasBrowser && 'no Chrome or Edge' };

process.env.PROMPTPAINT_NO_UPDATE_CHECK = '1';
beforeEach(() => { process.env.PROMPTPAINT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-home-')); });
after(closeBrowser);

async function connect(): Promise<Client> {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  await Promise.all([createServer().connect(a), client.connect(b)]);
  return client;
}
async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<CallToolResult> {
  return (await client.callTool({ name, arguments: args })) as CallToolResult;
}
const textOf = (r: CallToolResult): string => r.content.filter((c) => c.type === 'text').map((c) => (c as { text: string }).text).join('\n');
const SKIN = { name: 'Valles Homes', handle: '@valleshomes', colors: { accent: '#0ea5e9' }, fonts: { heading: 'Outfit' } };

test('learnings: replace a rule with the same start, keep max 40', () => {
  store.saveSkin('test', SKIN, '# Brand');
  store.addLearning('Logo always at the top left');
  store.addLearning('Logo always at the top left corner, small');
  const text = fs.readFileSync(path.join(store.home(), 'skins', 'test', 'LEARNINGS.md'), 'utf8');
  assert.equal(text.match(/^- /gm)?.length, 1);
  for (let i = 0; i < 50; i++) store.addLearning(`Rule number ${i} about something`);
  assert.equal(store.addLearning('Last rule').rules, store.LEARNINGS_MAX);
});

test('support reminder: after 20 images, once in 30 days', () => {
  assert.equal(store.supportDue(), false);
  store.setConfig({ renders: 20 });
  assert.equal(store.supportDue(), true);
  store.markSupportShown();
  assert.equal(store.supportDue(), false);
  assert.equal(store.supportDue(Date.now() + 31 * 86400e3), true);
});

test('slugs and bad names are refused', () => {
  assert.equal(store.slugify('Campaña Verano 2026!'), 'campana-verano-2026');
  assert.throws(() => store.getCampaign('../x'), /Bad campaign/);
  assert.throws(() => store.saveSkin('ok', { name: 'x', colors: { accent: 'red;}' } }, ''), /hex color/);
});

test('MCP: the server blocks images until the first-time interview is done', async () => {
  const client = await connect();
  const state = JSON.parse(textOf(await call(client, 'get_state'))) as { onboardingCompleted: boolean; skinTemplate: unknown };
  assert.equal(state.onboardingCompleted, false);
  assert.ok(state.skinTemplate);
  const r = await call(client, 'create_campaign', { title: 'x' });
  assert.equal(r.isError, true);
  assert.match(textOf(r), /first-time interview/);
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const t of ['get_state', 'save_skin', 'render_design', 'edit_slide', 'open_editor', 'share_component']) assert.ok(tools.includes(t), t);
  assert.match(client.getInstructions() ?? '', /Rule 0/);
});

test('MCP: interview → campaign → design → edit → close → reference', needsBrowser, async () => {
  const client = await connect();
  assert.ok(!(await call(client, 'save_skin', { slug: 'valles', skin: SKIN, brand_md: '# Valles Homes\nCalm luxury.' })).isError);
  assert.match(textOf(await call(client, 'create_campaign', { title: 'Summer sale' })), /summer-sale/);

  const r = await call(client, 'render_design', {
    campaign: 'summer-sale',
    slides: [{ component: 'carousel-hook-4x5', props: { title: 'Big *sale*', total: '2' } }, { component: 'carousel-end-4x5', props: { title: 'Bye' } }],
  });
  assert.ok(!r.isError, textOf(r));
  assert.equal(r.content.filter((c) => c.type === 'image').length, 2, 'two thumbnails for the AI');
  assert.ok(fs.existsSync(store.renderFile('summer-sale', 'v1', 2)));

  const bad = await call(client, 'render_design', { campaign: 'summer-sale', slides: [{ component: 'cover-16x9', props: { nope: 'x' } }] });
  assert.match(textOf(bad), /has no field "nope"/);

  const e = await call(client, 'edit_slide', { campaign: 'summer-sale', design: 'v1', slide: 1, adjust: { title: { y: -30 } }, props: { kicker: 'NEW' } });
  assert.ok(!e.isError, textOf(e));
  const d = store.getDesign('summer-sale', 'v1').design;
  assert.deepEqual(d.slides[0]?.adjust?.title, { y: -30 });
  assert.equal(d.slides[0]?.props?.kicker, 'NEW');
  assert.equal(d.manualEditAt, undefined, 'an AI edit is not a manual edit');

  const layers = JSON.parse(textOf(await call(client, 'inspect_layers', { campaign: 'summer-sale', design: 'v1', slide: 1 }))) as { layers: { id: string }[] };
  assert.ok(layers.layers.some((l) => l.id === 'title'));

  await call(client, 'close_campaign', { campaign: 'summer-sale', summary: 'Blue accent worked.' });
  assert.match(textOf(await call(client, 'render_design', { campaign: 'summer-sale', slides: [{ component: 'cover-16x9' }] })), /closed/);
  assert.match(textOf(await call(client, 'create_campaign', { title: 'Autumn', references: ['summer-sale'] })), /Blue accent worked/);
});

test('MCP: playbooks become prompts', async () => {
  const client = await connect();
  await call(client, 'save_skin', { slug: 'valles', skin: SKIN, brand_md: '# B' });
  const r = await call(client, 'save_playbook', { title: 'New flat', inputs: [{ label: 'Price' }, { label: 'Main photo' }], component: 'offer-9x16', format: '9:16' });
  assert.ok(!r.isError, textOf(r));
  const prompts = (await client.listPrompts()).prompts.map((p) => p.name);
  assert.ok(prompts.includes('playbook-new-flat'));
  const p = await client.getPrompt({ name: 'playbook-new-flat' });
  assert.match(JSON.stringify(p.messages), /Price; Main photo/);
});

test('editor server: host check, token and sandboxed preview', needsBrowser, async () => {
  store.saveSkin('valles', SKIN, '# B');
  const c = store.createCampaign({ title: 'Ed' });
  c.designs.v1 = { slides: [{ component: 'cover-16x9', props: { title: 'Hi' } }], createdAt: new Date().toISOString() };
  store.saveCampaign(c);
  const ed = await startEditor();
  try {
    const page = await (await fetch(ed.url)).text();
    const token = /name="pp-token" content="([^"]+)"/.exec(page)?.[1] ?? '';
    assert.ok(token.length > 10);
    assert.equal((await fetch(`${ed.url}api/campaigns`)).status, 403, 'no token');
    // fetch() cannot change the Host header, so use http.get (a DNS rebinding attack sends another host name).
    const rebound = await new Promise<number>((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: ed.port, path: '/api/campaigns', headers: { Host: 'evil.example', 'X-PP-Token': token } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      }).on('error', reject);
    });
    assert.equal(rebound, 421, 'DNS rebinding');
    const list = (await (await fetch(`${ed.url}api/campaigns`, { headers: { 'X-PP-Token': token } })).json()) as { campaigns: { slug: string }[] };
    assert.equal(list.campaigns[0]?.slug, 'ed');
    const prev = await fetch(`${ed.url}api/preview/ed/v1/1?t=${token}`);
    assert.match(prev.headers.get('content-security-policy') ?? '', /^sandbox allow-same-origin;/);
    const adj = await fetch(`${ed.url}api/adjust/ed/v1/1`, { method: 'POST', headers: { 'X-PP-Token': token }, body: JSON.stringify({ adjust: { title: { x: 12 } } }) });
    assert.equal(adj.status, 200);
    assert.ok(store.getDesign('ed', 'v1').design.manualEditAt, 'editor change is marked as manual');
  } finally {
    await ed.close();
  }
});

test('gallery: search is deterministic, templateFromSlide keeps manual moves', () => {
  let n = 0;
  const e = (id: string, name: string, tags: string[], category = 'offer', sectors = ['general']): GalleryEntry => ({
    id, code: `OFR-00${++n}`, path: `components/${category}/${id}`, name, description: `${name} description`, format: '4:5', category, tags, sectors,
    version: '1.0.0', author: 'a', thumbnail: '', manifestUrl: '', templateUrl: '',
  });
  const list = [e('a', 'Flat for sale', ['photo'], 'offer', ['real-estate']), e('b', 'Pizza night', ['food'], 'food', ['food']), e('c', 'Sale banner', ['sale'])];
  assert.deepEqual(searchEntries(list, { query: 'sale' }).map((x) => x.id), ['c', 'a'], 'name + tag beats name only');
  assert.deepEqual(searchEntries(list, { category: 'food' }).map((x) => x.id), ['b']);
  assert.deepEqual(searchEntries(list, { query: 'sale', tag: 'sale' }).map((x) => x.id), ['c']);
  assert.deepEqual(searchEntries(list, { sector: 'real-estate' }).map((x) => x.id), ['a']);
  assert.equal(searchEntries(list, { query: 'ofr-002' })[0]?.id, 'b', 'a code finds its template first');
  assert.deepEqual(searchEntries(list, { codes: ['OFR-003'] }).map((x) => x.id), ['c'], 'a pack');

  const html = templateFromSlide({ component: 'cover-16x9', adjust: { title: { x: 10, scale: 1.2 } } });
  assert.match(html, /\[data-layer-id="title"\] \{ translate: 10px 0px; scale: 1.2; \}/);
  const manifest = { name: 'Cover moved', description: 'The cover with the title moved right', format: '16:9', category: 'cover', tags: ['youtube'],
    params: [{ key: 'kicker', label: 'k' }, { key: 'title', label: 't' }, { key: 'sub', label: 's' }, { key: 'image', label: 'i', type: 'image' }, { key: 'photoFit', label: 'f' }, { key: 'stamp', label: 's' }] };
  assert.deepEqual(validateComponent(manifest, html, { id: 'cover-moved' }), []);
});

test('gallery repo: category folders, codes, taxonomy, duplicates, thumbnails and the index', async () => {
  const { cli } = await import('../src/cli.js');
  const { lintGalleryRepo, nextCode, jpegSize } = await import('../src/gallery-repo.js');
  const { CATEGORY_CODES } = await import('../src/engine/index.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-gallery-'));
  const categories = Object.fromEntries(Object.entries(CATEGORY_CODES).map(([c, code]) => [c, { code, label: c, description: c }]));
  fs.writeFileSync(path.join(root, 'taxonomy.json'), JSON.stringify({ categories, sectors: { general: { label: 'General' } }, tags: ['youtube', 'thumbnail', 'banner', 'title'] }));
  // Smallest JPEG header that says 360 x 640.
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x80, 0x01, 0x68, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(jpegSize(jpeg), { w: 360, h: 640 });
  const add = (cat: string, id: string, code: string, extra: Record<string, unknown> = {}): string => {
    const dir = path.join(root, 'components', cat, id);
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(path.join('components', 'cover-16x9', 'template.html'), path.join(dir, 'template.html'));
    const m = JSON.parse(fs.readFileSync(path.join('components', 'cover-16x9', 'manifest.json'), 'utf8')) as Record<string, unknown>;
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ schemaVersion: 1, code, ...m, sectors: ['general'], author: 'someone', version: '1.0.0', license: 'MIT', ...extra }));
    fs.writeFileSync(path.join(dir, 'thumb.jpg'), jpeg);
    return dir;
  };
  const a = add('cover', 'cover-copy-16x9', 'CVR-001');
  assert.deepEqual(lintGalleryRepo(root), []);
  assert.equal(nextCode('cover', ['CVR-001', 'CVR-007', 'OFR-009']), 'CVR-008');

  const b = add('offer', 'cover-other-16x9', 'CVR-001', { tags: ['nope'] });
  fs.appendFileSync(path.join(b, 'template.html'), ' ');
  const errs = lintGalleryRepo(root).join('\n');
  assert.match(errs, /category is "cover" but the folder is "offer"/);
  assert.match(errs, /code CVR-001 is also used/);
  assert.match(errs, /same template as/, 'whitespace does not hide a copy');
  assert.match(errs, /tag "nope" is not in taxonomy/);
  assert.deepEqual(lintGalleryRepo(root, [a]).filter((e) => e.startsWith('components/offer')).filter((e) => /tag|folder/.test(e)), [], 'only changed folders get the deep checks');
  fs.rmSync(b, { recursive: true });

  const log = console.log;
  console.log = () => {};
  try {
    assert.equal(await cli(['gallery', 'lint', root]), 0);
    assert.equal(await cli(['gallery', 'index', root, 'https://raw.githubusercontent.com/o/r/abc', path.join(root, 'index.json')]), 0);
  } finally {
    console.log = log;
  }
  const index = JSON.parse(fs.readFileSync(path.join(root, 'index.json'), 'utf8')) as { components: GalleryEntry[] };
  assert.equal(index.components[0]?.code, 'CVR-001');
  assert.equal(index.components[0]?.path, 'components/cover/cover-copy-16x9');
  assert.equal(index.components[0]?.templateUrl, 'https://raw.githubusercontent.com/o/r/abc/components/cover/cover-copy-16x9/template.html');
});

test('install-claude keeps other settings, makes a backup and can be undone', async () => {
  const { installClaude, uninstallClaude } = await import('../src/install.js');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-claude-')), 'claude_desktop_config.json');
  process.env.PROMPTPAINT_CLAUDE_CONFIG = file;
  try {
    fs.writeFileSync(file, '﻿{"preferences":{"x":1},"mcpServers":{"other":{"command":"a"}}}');
    const [r] = installClaude();
    assert.ok(r?.backup && fs.existsSync(r.backup));
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8')) as { preferences: unknown; mcpServers: Record<string, { command: string; args: string[] }> };
    assert.deepEqual(cfg.preferences, { x: 1 });
    assert.equal(cfg.mcpServers.other?.command, 'a');
    assert.equal(cfg.mcpServers.promptpaint?.command, process.execPath);
    assert.equal(cfg.mcpServers.promptpaint?.args[1], 'mcp');
    assert.equal(uninstallClaude()[0]?.removed, true);
    assert.equal('promptpaint' in (JSON.parse(fs.readFileSync(file, 'utf8')) as { mcpServers: object }).mcpServers, false);
    fs.writeFileSync(file, '{ not json');
    assert.throws(() => installClaude(), /not valid JSON/);
  } finally {
    delete process.env.PROMPTPAINT_CLAUDE_CONFIG;
  }
});

test('install for Codex (TOML) and Antigravity (JSON) keeps the other servers and can be undone', async () => {
  const { install, uninstall, detectClients, tomlWith } = await import('../src/install.js');
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-clients-'));
  process.env.PROMPTPAINT_TEST_HOME = h;
  process.env.PROMPTPAINT_CLAUDE_CONFIG = path.join(h, 'claude', 'claude_desktop_config.json');
  try {
    fs.mkdirSync(path.join(h, '.codex'));
    fs.writeFileSync(path.join(h, '.codex', 'config.toml'), '# my settings\nmodel = "x"\n\n[mcp_servers.other]\ncommand = "a"\n');
    fs.mkdirSync(path.join(h, '.gemini', 'antigravity'), { recursive: true });
    fs.writeFileSync(path.join(h, '.gemini', 'antigravity', 'mcp_config.json'), '{"mcpServers":{"other":{"command":"b"}}}');
    assert.deepEqual(detectClients().sort(), ['antigravity', 'codex']);
    const r = install();
    assert.deepEqual(r.map((x) => x.client).sort(), ['antigravity', 'antigravity', 'codex'], 'Antigravity: the shared file and the older one');
    const toml = fs.readFileSync(path.join(h, '.codex', 'config.toml'), 'utf8');
    assert.match(toml, /# my settings/);
    assert.match(toml, /\[mcp_servers\.other\]\ncommand = "a"/);
    assert.match(toml, /\[mcp_servers\.promptpaint\]\ncommand = ".+"\nargs = \[".+promptpaint\.js", "mcp"\]/);
    assert.equal(tomlWith(toml).match(/\[mcp_servers\.promptpaint\]/g)?.length, 1, 'install twice = one table');
    const ag = JSON.parse(fs.readFileSync(path.join(h, '.gemini', 'antigravity', 'mcp_config.json'), 'utf8')) as { mcpServers: Record<string, unknown> };
    assert.ok(ag.mcpServers.other && ag.mcpServers.promptpaint, 'older Antigravity file keeps its servers');
    const shared = JSON.parse(fs.readFileSync(path.join(h, '.gemini', 'config', 'mcp_config.json'), 'utf8')) as { mcpServers: Record<string, { command: string; args: string[] }> };
    assert.match(shared.mcpServers.promptpaint?.args.join(' ') ?? '', /promptpaint\.js mcp$/, 'current Antigravity reads ~/.gemini/config/mcp_config.json');
    uninstall('all');
    assert.doesNotMatch(fs.readFileSync(path.join(h, '.codex', 'config.toml'), 'utf8'), /promptpaint/);
    assert.match(fs.readFileSync(path.join(h, '.codex', 'config.toml'), 'utf8'), /mcp_servers\.other/);
    assert.doesNotMatch(fs.readFileSync(path.join(h, '.gemini', 'config', 'mcp_config.json'), 'utf8'), /promptpaint/);
  } finally {
    delete process.env.PROMPTPAINT_TEST_HOME;
    delete process.env.PROMPTPAINT_CLAUDE_CONFIG;
  }
});

test('Antigravity today: found by its ~/.gemini folders, writes only the shared config', async () => {
  const { install, detectClients } = await import('../src/install.js');
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-ag-'));
  process.env.PROMPTPAINT_TEST_HOME = h;
  process.env.PROMPTPAINT_CLAUDE_CONFIG = path.join(h, 'claude', 'claude_desktop_config.json');
  try {
    fs.mkdirSync(path.join(h, '.gemini'));
    assert.deepEqual(detectClients(), [], 'a bare ~/.gemini (Gemini CLI) is not Antigravity');
    fs.mkdirSync(path.join(h, '.gemini', 'antigravity-ide'));
    assert.deepEqual(detectClients(), ['antigravity']);
    const r = install();
    assert.deepEqual(r.map((x) => x.file), [path.join(h, '.gemini', 'config', 'mcp_config.json')]);
    assert.equal(fs.existsSync(path.join(h, '.gemini', 'antigravity', 'mcp_config.json')), false);
  } finally {
    delete process.env.PROMPTPAINT_TEST_HOME;
    delete process.env.PROMPTPAINT_CLAUDE_CONFIG;
  }
});

test('carousel: auto numbers, manual edits reach the AI once, ZIP and PDF exports', needsBrowser, async () => {
  const { patchSlide, takeManualEdits } = await import('../src/designs.js');
  const { exportZip, exportPdf, crc32 } = await import('../src/exporter.js');
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926, 'standard CRC-32 check value');
  const client = await connect();
  await call(client, 'save_skin', { slug: 'valles', skin: SKIN, brand_md: '# B' });
  await call(client, 'create_campaign', { title: 'Tips' });
  const r = await call(client, 'render_design', {
    campaign: 'tips', caption: 'Three tips #home',
    slides: [{ component: 'carousel-item-4x5', props: { title: 'One' } }, { component: 'carousel-item-4x5', props: { title: 'Two' } }],
  });
  assert.ok(!r.isError, textOf(r));
  const info = JSON.parse(textOf(await call(client, 'inspect_layers', { campaign: 'tips', design: 'v1', slide: 2 }))) as { layers: { id: string; text?: string }[] };
  assert.equal(info.layers.find((l) => l.id === 'count')?.text, '2 / 2', 'index and total filled automatically');

  patchSlide('tips', 'v1', 1, { adjust: { title: { x: 30 } } }, 'editor');
  const e = await call(client, 'edit_slide', { campaign: 'tips', design: 'v1', slide: 2, props: { title: 'Two!' } });
  assert.match(textOf(e), /MANUAL EDITS[\s\S]*slide 1: "title" moved 30,0 px/);
  assert.deepEqual(takeManualEdits('tips'), [], 'told once');

  const zip = fs.readFileSync(exportZip('tips', 'v1'));
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  assert.ok(zip.includes(Buffer.from('caption.txt')) && zip.includes(Buffer.from('02.png')));
  const pdf = fs.readFileSync(await exportPdf('tips', 'v1'));
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length, 2, 'one page per slide');
});

test('share to phone: LAN page with a token, nothing else reachable', needsBrowser, async () => {
  const { shareToPhone, lanAddress } = await import('../src/web/share.js');
  if (!lanAddress()) return;   // no network on this machine
  store.saveSkin('valles', SKIN, '# B');
  const { saveAndRender } = await import('../src/designs.js');
  const c = store.createCampaign({ title: 'Phone' });
  await saveAndRender(c.slug, [{ component: 'cover-16x9', props: { title: 'Hi' } }], { caption: 'Hello #x' });
  const s = await shareToPhone(c.slug, 'v1');
  assert.match(s.url, /^http:\/\/[\d.]+:\d+\/m\/[\w-]{20,}$/);
  assert.equal(s.qrPng.readUInt32BE(0), 0x89504e47);
  const page = await (await fetch(s.url)).text();
  assert.match(page, /Hello #x/);
  assert.equal((await fetch(`${s.url}/1.png`)).headers.get('content-type'), 'image/png');
  const origin = new URL(s.url).origin;
  assert.equal((await fetch(`${origin}/api/campaigns`)).status, 404, 'the editor API is not on the network');
  assert.equal((await fetch(`${origin}/m/${'x'.repeat(22)}`)).status, 404, 'unknown token');
});

test('MCP share_component without the GitHub CLI: asks for the GitHub name, then prepares the folder and gives the steps', async () => {
  process.env.PROMPTPAINT_NO_OPEN = '1';
  process.env.PROMPTPAINT_GALLERY_INDEX = 'http://127.0.0.1:9/index.json';
  try {
    const client = await connect();
    const src = path.join(BUILTIN_DIR, 'offer-9x16');
    const manifest = JSON.parse(fs.readFileSync(path.join(src, 'manifest.json'), 'utf8')) as Record<string, unknown>;
    const saved = await call(client, 'save_component', {
      id: 'shared-offer-9x16', template_html: fs.readFileSync(path.join(src, 'template.html'), 'utf8'),
      manifest: { name: 'Shared offer', description: 'A big offer with a price and a photo', format: '9:16', category: 'offer', tags: ['sale'], params: manifest.params },
    });
    assert.ok(!saved.isError, JSON.stringify(saved.content));
    fs.mkdirSync(path.join(store.home(), 'cache'), { recursive: true });
    const taxonomy = { categories: Object.fromEntries(CATEGORIES.map((c) => [c, { code: CATEGORY_CODES[c], label: c, description: c }])), sectors: { general: { label: 'General' } }, tags: ['sale'] };
    fs.writeFileSync(path.join(store.home(), 'cache', 'gallery-index.json'), JSON.stringify({ components: [], collections: [], sectors: ['general'], taxonomy }));
    const ask = await call(client, 'share_component', { id: 'shared-offer-9x16', sectors: ['general'], method: 'browser', user_confirmed: true });
    assert.match(textOf(ask), /GitHub user name/);
    const ready = await call(client, 'share_component', { id: 'shared-offer-9x16', sectors: ['general'], method: 'browser', github_user: 'someone', user_confirmed: true });
    assert.ok(!ready.isError, textOf(ready));
    assert.match(textOf(ready), /OFR-001/);
    assert.match(textOf(ready), /upload\/main\/components\/offer/);
    assert.ok(fs.existsSync(path.join(store.home(), 'gallery-upload', 'shared-offer-9x16', 'thumb.jpg')));
  } finally {
    delete process.env.PROMPTPAINT_GALLERY_INDEX;
    delete process.env.PROMPTPAINT_NO_OPEN;
  }
});
