// Tools for the gallery repository (promptpaint-gallery). Deterministic: no AI, same result every time.
//
// Layout:
//   components/<category>/<id>/manifest.json · template.html · thumb.jpg
//   taxonomy.json          categories (with their code prefix), sectors and allowed tags
//   collections/<id>.json  curated packs: { name, description, codes: ["OFR-001", …] }
//
// Every component has a short stable code (OFR-003 = offer number 3). The index resolves a code
// (or an id) to its folder, so the app and the AI know exactly where to go.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CATEGORIES, CATEGORY_CODES, validateComponentDir, type Category } from './engine/index.js';
import type { ComponentManifest, GalleryCollection, GalleryEntry } from './types.js';

export interface Taxonomy {
  categories: Record<string, { code: string; label: string; description: string }>;
  sectors: Record<string, { label: string }>;
  tags: string[];
  /** Codes of removed templates. They are never used again. */
  retiredCodes?: string[];
}

export interface RepoComponent { id: string; category: string; dir: string; rel: string; manifest: ComponentManifest }

const readJson = <T>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8')) as T;

export function loadTaxonomy(root: string): Taxonomy {
  const file = path.join(root, 'taxonomy.json');
  if (!fs.existsSync(file)) throw new Error('taxonomy.json is missing at the root of the gallery');
  return readJson<Taxonomy>(file);
}

/** All component folders: components/<category>/<id>/. */
export function listRepoComponents(root: string): RepoComponent[] {
  const base = path.join(root, 'components');
  if (!fs.existsSync(base)) return [];
  const out: RepoComponent[] = [];
  for (const category of fs.readdirSync(base).sort()) {
    const catDir = path.join(base, category);
    if (!fs.statSync(catDir).isDirectory()) continue;
    for (const id of fs.readdirSync(catDir).sort()) {
      const dir = path.join(catDir, id);
      if (!fs.statSync(dir).isDirectory()) continue;
      const mf = path.join(dir, 'manifest.json');
      let manifest = {} as ComponentManifest;
      try { manifest = readJson<ComponentManifest>(mf); } catch { /* reported by lint */ }
      out.push({ id, category, dir, rel: `components/${category}/${id}`, manifest });
    }
  }
  return out;
}

/** Size of a JPEG from its SOF marker. */
export function jpegSize(buf: Buffer): { w: number; h: number } | null {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1] ?? 0;
    const len = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}

const normalized = (html: string): string => html.replace(/\s+/g, ' ').trim();

/**
 * Check the whole repository. `only` = component folders to check deeply (a pull request);
 * the cross checks (unique ids and codes, duplicates) always look at all components.
 */
export function lintGalleryRepo(root: string, only?: string[]): string[] {
  const errs: string[] = [];
  const tax = loadTaxonomy(root);
  for (const c of CATEGORIES) {
    if (tax.categories[c]?.code !== CATEGORY_CODES[c]) errs.push(`taxonomy.json: category ${c} must have code ${CATEGORY_CODES[c]}`);
  }
  const all = listRepoComponents(root);
  const focus = only?.length ? new Set(only.map((p) => path.resolve(p))) : null;
  const ids = new Map<string, string>(), codes = new Map<string, string>(), hashes = new Map<string, string>();
  for (const c of all) {
    const where = c.rel;
    const deep = !focus || focus.has(path.resolve(c.dir));
    if (!(CATEGORIES as readonly string[]).includes(c.category)) errs.push(`${where}: "${c.category}" is not a category (${CATEGORIES.join(', ')})`);
    if (ids.has(c.id)) errs.push(`${where}: id "${c.id}" is also used by ${ids.get(c.id)}`);
    ids.set(c.id, where);
    const m = c.manifest;
    if (m.code) {
      if (codes.has(m.code)) errs.push(`${where}: code ${m.code} is also used by ${codes.get(m.code)}`);
      if (tax.retiredCodes?.includes(m.code)) errs.push(`${where}: code ${m.code} belonged to a removed template; use the next free code`);
      codes.set(m.code, where);
    }
    const tf = path.join(c.dir, 'template.html');
    if (fs.existsSync(tf)) {
      const h = crypto.createHash('sha1').update(normalized(fs.readFileSync(tf, 'utf8'))).digest('hex');
      if (hashes.has(h)) errs.push(`${where}: same template as ${hashes.get(h)}`);
      hashes.set(h, where);
    }
    if (!deep) continue;
    // A link could make the checks (and the published page) read a file from outside the template.
    const links = [c.dir, ...fs.readdirSync(c.dir).map((f) => path.join(c.dir, f))].filter((f) => fs.lstatSync(f).isSymbolicLink());
    if (links.length) { errs.push(`${where}: symbolic links are not allowed`); continue; }
    for (const e of validateComponentDir(c.dir, { gallery: true })) errs.push(`${where}: ${e}`);
    if (m.category && m.category !== c.category) errs.push(`${where}: manifest.category is "${m.category}" but the folder is "${c.category}"`);
    for (const t of m.tags ?? []) if (!tax.tags.includes(t)) errs.push(`${where}: tag "${t}" is not in taxonomy.json (add it there in a separate pull request)`);
    for (const s of m.sectors ?? []) if (!tax.sectors[s]) errs.push(`${where}: sector "${s}" is not in taxonomy.json`);
    const extra = fs.readdirSync(c.dir).filter((f) => !['manifest.json', 'template.html', 'thumb.jpg'].includes(f));
    if (extra.length) errs.push(`${where}: unexpected files ${extra.join(', ')}`);
    const thumb = path.join(c.dir, 'thumb.jpg');
    if (!fs.existsSync(thumb)) errs.push(`${where}: thumb.jpg is missing`);
    else {
      const buf = fs.readFileSync(thumb);
      const size = jpegSize(buf);
      if (!size) errs.push(`${where}: thumb.jpg is not a JPEG`);
      else if (size.w < 240 || size.w > 480 || size.h > 860) errs.push(`${where}: thumb.jpg is ${size.w}x${size.h}; use 240-480 px wide`);
      if (buf.length > 300 * 1024) errs.push(`${where}: thumb.jpg is bigger than 300 KB`);
    }
  }
  const cdir = path.join(root, 'collections');
  if (fs.existsSync(cdir)) {
    for (const f of fs.readdirSync(cdir).filter((x) => x.endsWith('.json'))) {
      const col = readJson<Partial<GalleryCollection>>(path.join(cdir, f));
      if (!col.name || !Array.isArray(col.codes)) errs.push(`collections/${f}: needs name and codes`);
      for (const code of col.codes ?? []) if (!codes.has(code)) errs.push(`collections/${f}: unknown code ${code}`);
    }
  }
  return errs;
}

/** The next free code of a category, e.g. "OFR-012". */
export function nextCode(category: Category, used: Iterable<string>): string {
  const prefix = CATEGORY_CODES[category];
  let max = 0;
  for (const c of used) if (c.startsWith(`${prefix}-`)) max = Math.max(max, parseInt(c.slice(4), 10) || 0);
  return `${prefix}-${String(max + 1).padStart(3, '0')}`;
}

export interface GalleryIndex {
  schemaVersion: 2;
  generatedAt: string;
  components: GalleryEntry[];
  collections: GalleryCollection[];
  taxonomy: Taxonomy;
}

/** index.json for GitHub Pages. `rawBase` points to one commit, so a later change cannot alter an installed file. */
export function buildGalleryIndex(root: string, rawBase: string): GalleryIndex {
  const base = rawBase.replace(/\/$/, '');
  const components: GalleryEntry[] = listRepoComponents(root).map((c) => {
    const m = c.manifest;
    const url = (f: string): string => `${base}/${c.rel}/${f}`;
    return {
      id: c.id, code: m.code ?? '', path: c.rel, name: m.name, description: m.description, format: m.format,
      category: m.category, tags: m.tags ?? [], sectors: m.sectors ?? [], ...(m.slideRole ? { slideRole: m.slideRole } : {}),
      version: m.version ?? '1.0.0', author: m.author ?? 'unknown',
      thumbnail: url('thumb.jpg'), manifestUrl: url('manifest.json'), templateUrl: url('template.html'),
    };
  }).sort((a, b) => a.code.localeCompare(b.code));
  const cdir = path.join(root, 'collections');
  const collections: GalleryCollection[] = fs.existsSync(cdir)
    ? fs.readdirSync(cdir).filter((f) => f.endsWith('.json')).sort().map((f) => ({ id: f.replace(/\.json$/, ''), ...readJson<Omit<GalleryCollection, 'id'>>(path.join(cdir, f)) }))
    : [];
  return { schemaVersion: 2, generatedAt: new Date().toISOString(), components, collections, taxonomy: loadTaxonomy(root) };
}
