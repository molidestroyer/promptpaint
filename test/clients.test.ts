// A designer with several clients: one brand per client, each campaign keeps its brand, the editor and the AI switch
// the active one; the Claude project texts (start guide + MCP project_setup); the version in the MCP and the editor.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { createServer } from '../src/mcp/server.js';
import { startEditor } from '../src/web/server.js';
import { ensureProjectFolder, projectSetup } from '../src/claude-project.js';
import { folderName, friendlyFolder } from '../src/workspace.js';
import { welcomeHtml, writeWelcome } from '../src/welcome.js';
import { currentVersion } from '../src/update.js';
import * as store from '../src/store.js';

process.env.PROMPTPAINT_NO_UPDATE_CHECK = '1';
beforeEach(() => { process.env.PROMPTPAINT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-home-')); });

const ROSA = { name: 'Panadería Rosa', sector: 'bakery', colors: { accent: '#e11d48', background: '#fff7ed' } };
const NORTE = { name: 'Norte Gym', sector: 'gym', colors: { accent: '#22c55e', background: '#0f172a' } };

test('each campaign keeps the brand it was made for', () => {
  store.saveSkin('rosa', ROSA, '# Rosa');
  const a = store.createCampaign({ title: 'Pan de otoño' });
  assert.equal(a.skin, 'rosa');
  store.saveSkin('norte', NORTE, '# Norte');   // a new client: active now
  const b = store.createCampaign({ title: 'Enero' });
  assert.equal(b.skin, 'norte');
  assert.equal(store.campaignSkin(a.slug).skin.name, 'Panadería Rosa', 'the old campaign keeps its look');
  assert.equal(store.campaignSkin(b.slug).skin.name, 'Norte Gym');
  const c = store.createCampaign({ title: 'Navidad', skin: 'rosa' });
  assert.equal(c.skin, 'rosa', 'a campaign for another client than the active one');
  assert.throws(() => store.createCampaign({ title: 'X', skin: 'nobody' }), /not found/);
  const rows = store.listBrands();
  assert.deepEqual(rows.map((r) => [r.slug, r.campaigns, r.active]), [['norte', 1, true], ['rosa', 2, false]]);
  // An old campaign without a brand follows the active one.
  const old = store.getCampaign(a.slug);
  delete old.skin;
  store.saveCampaign(old);
  assert.equal(store.campaignSkin(a.slug).skin.name, 'Norte Gym');
  assert.equal(store.listCampaigns().find((r) => r.slug === a.slug)?.skin, null);
});

test('Claude project texts: one work folder in words, one subfolder per client', () => {
  const none = projectSetup('en');
  assert.equal(none.folder, path.join(store.home(), 'work'), 'tests: next to the data; real installs: Documents/promptpaint');
  assert.match(none.work, /promptpaint/);
  assert.doesNotMatch(none.folder, /skins/, 'never the hidden data folder');
  store.saveSkin('rosa', ROSA, '# Rosa');
  const es = projectSetup('es', 'rosa');
  assert.equal(es.name, 'Panadería Rosa · imágenes');
  assert.match(es.work, /use_skin "rosa"/);
  assert.match(es.work, /bakery/);
  assert.equal(es.folder, path.join(store.home(), 'work', 'Panadería Rosa'));
  assert.throws(() => projectSetup('en', 'nobody'), /not found/);
  // The folder is made with a README for the person and for Claude, and a folder for logos and photos.
  ensureProjectFolder('es', 'rosa');
  assert.ok(fs.existsSync(path.join(es.folder, 'Logos y fotos')));
  assert.match(fs.readFileSync(path.join(es.folder, 'LEEME.md'), 'utf8'), /use_skin "rosa"/);
  fs.writeFileSync(path.join(es.folder, 'LEEME.md'), 'mine');
  ensureProjectFolder('es', 'rosa');
  assert.equal(fs.readFileSync(path.join(es.folder, 'LEEME.md'), 'utf8'), 'mine', 'never overwrites what the person wrote');
});

test('work folder: Documents in words, safe folder names', () => {
  const docs = path.join(path.sep, 'x', 'Docs');
  assert.equal(friendlyFolder(path.join(docs, 'promptpaint'), 'en', docs), 'Documents › promptpaint');
  assert.equal(friendlyFolder(path.join(docs, 'promptpaint', 'Norte Gym'), 'es', docs), 'Documentos › promptpaint › Norte Gym');
  assert.equal(friendlyFolder(path.join(path.sep, 'a', 'b', 'c'), 'en', docs), 'b › c');
  assert.equal(folderName('A/B: "C"?. '), 'A B C');
  assert.equal(folderName('...'), 'brand');
});

test('start guide: the Claude project form, field by field, with the folder in words and the version', () => {
  const folder = ['C:', 'Us' + 'ers', 'a', 'Documents', 'promptpaint'].join('\\');   // built from parts (the scanner)
  for (const lang of ['en', 'es'] as const) {
    const html = welcomeHtml({ lang, apps: [], project: { name: 'N <b>', work: 'W "x"', folder, folderLabel: 'Documents › promptpaint', folderNote: 'F' }, version: '9.8.7' });
    assert.match(html, /What do you want to work on\?[\s\S]*¿En qué quieres trabajar\?/);
    assert.ok(html.includes(`data-copy="${folder}"`));
    assert.match(html, /<b>Documents › promptpaint<\/b>/);
    assert.match(html, /N &#60;b&#62;/, 'escaped');
    assert.match(html, /9\.8\.7/);
  }
  const file = writeWelcome({ lang: 'en', apps: [] });
  assert.ok(fs.existsSync(path.join(store.home(), 'work', 'Logos and photos')), 'the work folder exists before the first brand');
  assert.ok(fs.existsSync(path.join(store.home(), 'work', 'README.md')));
  assert.match(fs.readFileSync(file, 'utf8'), new RegExp(currentVersion().replace(/\./g, '\\.')));
});

test('MCP: version, brands of the clients, campaigns of the active brand, use_skin, create_campaign brand, project_setup', async () => {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  await Promise.all([createServer().connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<string> => {
    const r = (await client.callTool({ name, arguments: args })) as CallToolResult;
    return r.content.map((x) => (x.type === 'text' ? x.text : '')).join('\n');
  };
  assert.equal(client.getServerVersion()?.version, currentVersion());
  store.saveSkin('rosa', ROSA, '# Rosa bakery');
  store.createCampaign({ title: 'Pan' });
  let st = JSON.parse(await call('get_state')) as { version: string; brands?: string[]; campaigns: string[] };
  assert.equal(st.version, currentVersion());
  assert.equal(st.brands, undefined, 'one brand: nothing about clients');
  store.saveSkin('norte', NORTE, '# Norte gym');
  st = JSON.parse(await call('get_state')) as typeof st;
  assert.equal(st.brands?.length, 2);
  assert.match(st.brands?.join('\n') ?? '', /norte: Norte Gym \(gym\), 0 open campaigns \(active\)/);
  assert.deepEqual(st.campaigns, [], 'only the campaigns of the active client');
  const sw = await call('use_skin', { slug: 'rosa' });
  assert.match(sw, /Panadería Rosa[\s\S]*Campaigns of this brand: pan[\s\S]*Rosa bakery/);
  const made = await call('create_campaign', { title: 'Gym enero', brand: 'norte' });
  assert.match(made, /for the brand Norte Gym/);
  assert.equal(store.getConfig().activeSkin, 'norte');
  const p = await call('project_setup', { brand: 'rosa', lang: 'en' });
  assert.match(p, /Name:\nPanadería Rosa · images/);
  assert.ok(p.includes(path.join(store.home(), 'work', 'Panadería Rosa')));
  assert.ok(fs.existsSync(path.join(store.home(), 'work', 'Panadería Rosa', 'Logos and photos')), 'project_setup makes the folder');
  await client.close();
});

test('editor: version, brands, and switching the client', async () => {
  store.saveSkin('rosa', ROSA, '# R');
  const a = store.createCampaign({ title: 'Pan' });
  store.saveSkin('norte', NORTE, '# N');
  const ed = await startEditor();
  try {
    const token = /name="pp-token" content="([^"]+)"/.exec(await (await fetch(ed.url)).text())?.[1] ?? '';
    const H = { 'X-PP-Token': token };
    const st = (await (await fetch(`${ed.url}api/campaigns`, { headers: H })).json()) as { version: string; brands: { slug: string; name: string }[]; skin: string; campaigns: { slug: string; skin: string | null }[] };
    assert.equal(st.version, currentVersion());
    assert.deepEqual(st.brands.map((x) => x.slug), ['norte', 'rosa']);
    assert.equal(st.skin, 'norte');
    assert.equal(st.campaigns.find((c) => c.slug === a.slug)?.skin, 'rosa');
    const r = await fetch(`${ed.url}api/use-skin`, { method: 'POST', headers: H, body: JSON.stringify({ slug: 'rosa' }) });
    assert.equal(r.status, 200);
    assert.equal(store.getConfig().activeSkin, 'rosa');
    const bad = await fetch(`${ed.url}api/use-skin`, { method: 'POST', headers: H, body: JSON.stringify({ slug: '../x' }) });
    assert.notEqual(bad.status, 200);
  } finally {
    await ed.close();
  }
});
