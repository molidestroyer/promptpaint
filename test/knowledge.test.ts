// The knowledge that a new chat starts with: the promptpaint skill (SKILL.md + references), its install
// to Claude Code and its ZIP for Claude Desktop / claude.ai, and the MCP prompts and resources.
import { test, afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../src/mcp/server.js';
import { RESOURCES, section } from '../src/mcp/knowledge.js';
import {
  claudeCodeSkillDir, installSkill, parseSkill, readSkillFile, SKILL_DIR, SKILL_NAME, skillFiles, skillZip, uninstallSkill, writeSkillZip,
} from '../src/skill.js';
import * as store from '../src/store.js';

process.env.PROMPTPAINT_NO_UPDATE_CHECK = '1';
beforeEach(() => {
  process.env.PROMPTPAINT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-home-'));
  process.env.PROMPTPAINT_TEST_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-user-'));
  process.env.PROMPTPAINT_LANG = 'es';
});
afterEach(() => {
  delete process.env.PROMPTPAINT_TEST_HOME;
  delete process.env.PROMPTPAINT_LANG;
});

async function connect(): Promise<Client> {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  await Promise.all([createServer().connect(a), client.connect(b)]);
  return client;
}

/** Names and contents of the entries of a ZIP (local file headers, deflate). */
function readZip(buf: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  let i = 0;
  while (buf.readUInt32LE(i) === 0x04034b50) {
    const size = buf.readUInt32LE(i + 18);
    const nameLen = buf.readUInt16LE(i + 26);
    const extra = buf.readUInt16LE(i + 28);
    const name = buf.subarray(i + 30, i + 30 + nameLen).toString('utf8');
    const start = i + 30 + nameLen + extra;
    out.set(name, zlib.inflateRawSync(buf.subarray(start, start + size)).toString('utf8'));
    i = start + size;
  }
  return out;
}

test('skill: SKILL.md follows the Agent Skills format and every link points to a file', () => {
  const meta = parseSkill(readSkillFile('SKILL.md'));
  assert.equal(meta.name, SKILL_NAME);
  assert.equal(path.basename(SKILL_DIR), meta.name, 'the folder name is the skill name');
  assert.ok(meta.description.length > 50 && meta.description.length <= 1024);
  assert.ok(meta.body.split('\n').length < 500, 'SKILL.md stays short; details go to references/');
  const files = skillFiles();
  for (const [, link] of meta.body.matchAll(/\]\(([^)#]+)(#[^)]*)?\)/g)) {
    if (link && !/^https?:/.test(link)) assert.ok(files.includes(link), `link to ${link}`);
  }
  for (const f of files) assert.match(f, /^(SKILL\.md|references\/[a-z-]+\.md)$/);
});

test('skill: bad front matter is refused', () => {
  assert.throws(() => parseSkill('# no front matter'), /front matter/);
  assert.throws(() => parseSkill('---\nname: Prompt Paint\ndescription: x\n---\n'), /Bad skill name/);
  assert.throws(() => parseSkill('---\nname: promptpaint\ndescription: <b>\n---\n'), /description/);
  assert.throws(() => readSkillFile('../package.json'), /No skill file/);
});

test('skill: the ZIP holds the skill folder (promptpaint/SKILL.md), not files at its root', () => {
  const entries = readZip(skillZip());
  assert.deepEqual([...entries.keys()].sort(), skillFiles().map((f) => `${SKILL_NAME}/${f}`).sort());
  assert.equal(entries.get(`${SKILL_NAME}/SKILL.md`), readSkillFile('SKILL.md'));
  const file = writeSkillZip();
  assert.equal(path.dirname(file), store.home());
  assert.ok(fs.statSync(file).size > 1000);
});

test('skill: install to Claude Code, replace an old copy, never touch another skill, uninstall', () => {
  const dir = claudeCodeSkillDir();
  assert.ok(dir.startsWith(process.env.PROMPTPAINT_TEST_HOME ?? '-'));
  installSkill();
  assert.equal(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'), readSkillFile('SKILL.md'));
  fs.writeFileSync(path.join(dir, 'old.md'), 'old');
  installSkill();
  assert.ok(!fs.existsSync(path.join(dir, 'old.md')), 'an update replaces the whole folder');
  assert.deepEqual(uninstallSkill().map((r) => r.removed), [true]);
  assert.ok(!fs.existsSync(dir));

  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: other\ndescription: Someone else made this skill.\n---\n');
  assert.throws(() => installSkill(), /another skill/);
  assert.deepEqual(uninstallSkill().map((r) => r.removed), [false]);
  assert.ok(fs.existsSync(path.join(dir, 'SKILL.md')));
});

test('MCP prompts: the menu has the main jobs, in the language of the computer, with the guide inside', async () => {
  const client = await connect();
  const prompts = (await client.listPrompts()).prompts;
  const byName = new Map(prompts.map((p) => [p.name, p]));
  for (const n of ['create-post', 'brand-interview', 'new-campaign', 'carousel', 'search-gallery']) assert.ok(byName.has(n), n);
  assert.equal(byName.get('create-post')?.title, 'Crear post');
  assert.equal(byName.get('search-gallery')?.title, 'Buscar en la galería');

  const post = JSON.stringify((await client.getPrompt({ name: 'create-post', arguments: { idea: 'rebajas de verano', format: '4:5' } })).messages);
  assert.match(post, /rebajas de verano/);
  assert.match(post, /format 4:5/);
  assert.match(post, /get_state/);
  assert.match(post, /Guía de diseño/);
  assert.match(post, /Responde en español/);

  const carousel = JSON.stringify((await client.getPrompt({ name: 'carousel', arguments: { topic: 'errores al vender', slides: '5' } })).messages);
  assert.match(carousel, /with 5 slides/);
  assert.match(carousel, /## Carruseles/);
  assert.match(JSON.stringify((await client.getPrompt({ name: 'brand-interview' })).messages), /save_skin/);
  assert.match(JSON.stringify((await client.getPrompt({ name: 'search-gallery', arguments: { sector: 'food' } })).messages), /sector food/);
});

test('MCP prompts: English titles on an English computer', async () => {
  process.env.PROMPTPAINT_LANG = 'en';
  const client = await connect();
  const titles = (await client.listPrompts()).prompts.map((p) => p.title);
  assert.ok(titles.includes('Make a post'));
  assert.match(JSON.stringify((await client.getPrompt({ name: 'new-campaign', arguments: { idea: 'spring' } })).messages), /Answer in English[\s\S]*for: spring|for: spring[\s\S]*Answer in English/);
});

test('MCP resources: guide, workflows, active brand and gallery catalog', async () => {
  const client = await connect();
  const uris = (await client.listResources()).resources.map((r) => r.uri);
  assert.deepEqual(uris.sort(), Object.values(RESOURCES).sort());
  const read = async (uri: string): Promise<string> => {
    const c = (await client.readResource({ uri })).contents[0];
    assert.equal(c?.mimeType, 'text/markdown');
    return c && 'text' in c ? c.text : '';
  };

  assert.equal(await read(RESOURCES.design), readSkillFile('references/guia-diseno.md'));
  assert.match(await read(RESOURCES.workflows), /## Entrevista de marca/);

  assert.match(await read(RESOURCES.brand), /Todavía no hay marca/);
  store.saveSkin('valles', { name: 'Valles Homes', colors: { accent: '#0ea5e9' } }, '# Marca\nTono cercano.');
  store.addLearning('El logo siempre arriba a la izquierda.');
  const brand = await read(RESOURCES.brand);
  assert.match(brand, /Valles Homes/);
  assert.match(brand, /Tono cercano/);
  assert.match(brand, /logo siempre arriba/);

  // The gallery index comes from the cache (no network in the test).
  const cache = path.join(store.home(), 'cache', 'gallery-index.json');
  fs.mkdirSync(path.dirname(cache), { recursive: true });
  fs.writeFileSync(cache, JSON.stringify({
    components: [{ id: 'offer-big-4x5', code: 'OFR-009', path: 'components/offer/offer-big-4x5', name: 'Big offer', description: 'd', format: '4:5', category: 'offer', tags: [], sectors: ['food'], version: '1.0.0', author: 'x' }],
    collections: [{ id: 'starter', name: 'Starter', description: 'First pack', codes: ['OFR-009'] }],
  }));
  const gallery = await read(RESOURCES.gallery);
  assert.match(gallery, /\| OFR-009 \| Big offer \| 4:5 \| offer \| food \|/);
  assert.match(gallery, /\*\*starter\*\*/);
});

test('MCP resources: the gallery catalog explains a failure instead of breaking', async () => {
  process.env.PROMPTPAINT_GALLERY_INDEX = 'https://127.0.0.1:1/index.json';
  try {
    const client = await connect();
    const c = (await client.readResource({ uri: RESOURCES.gallery })).contents[0];
    assert.match(c && 'text' in c ? c.text : '', /No se ha podido leer el catálogo/);
  } finally {
    delete process.env.PROMPTPAINT_GALLERY_INDEX;
  }
});

test('section(): one "##" part of a guide', () => {
  const s = section('# T\n\n## A\none\n\n## B\ntwo\n', 'A');
  assert.equal(s, '## A\none');
  assert.equal(section('# T\n## B\ntwo', 'B'), '## B\ntwo');
  assert.throws(() => section('# T', 'C'), /No section/);
});
