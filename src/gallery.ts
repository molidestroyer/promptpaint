// The community gallery: a public GitHub repository of components.
// - search: download index.json (GitHub Pages), filter on this computer. No AI, same result every time.
// - install: download one component, check it with the same rules as the built-in ones, save it.
// - share: check, make a thumbnail, and open a pull request from the user's own GitHub account (gh CLI).
//   The token stays in gh (system keychain). promptpaint never reads or stores it.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  BUILTIN_DIR, CATEGORIES, COMPONENT_ID, exampleProps, getComponent, isFormat, loadSkin, renderSlide, validateComponent,
} from './engine/index.js';
import { fieldStyleCss } from './engine/style.js';
import { DEFAULT_SKIN_DIR } from './paths.js';
import { componentDirs, home, userComponentsDir } from './store.js';
import { lintGalleryRepo, listRepoComponents, nextCode } from './gallery-repo.js';
import type { Category } from './engine/index.js';
import type { ComponentManifest, GalleryCollection, GalleryEntry, Slide } from './types.js';

const run = promisify(execFile);
export const GALLERY_REPO = 'molidestroyer/promptpaint-gallery';
const INDEX_URL = (): string => process.env.PROMPTPAINT_GALLERY_INDEX || 'https://molidestroyer.github.io/promptpaint-gallery/index.json';
const RAW_PREFIX = `https://raw.githubusercontent.com/${GALLERY_REPO}/`;
const CACHE_MS = 60 * 60 * 1000;

async function fetchText(url: string, maxBytes = 512 * 1024): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Gallery: ${res.status} for ${url}`);
  const text = await res.text();
  if (text.length > maxBytes) throw new Error(`Gallery: file too big (${url})`);
  return text;
}

export interface GalleryData { components: GalleryEntry[]; collections: GalleryCollection[]; sectors: string[] }

/** The gallery index (components + collections), cached for 1 hour in the data folder. */
export async function galleryData({ refresh = false } = {}): Promise<GalleryData> {
  const cache = path.join(home(), 'cache', 'gallery-index.json');
  if (!refresh && fs.existsSync(cache) && Date.now() - fs.statSync(cache).mtimeMs < CACHE_MS) {
    const c = JSON.parse(fs.readFileSync(cache, 'utf8')) as Partial<GalleryData> | GalleryEntry[];
    if (!Array.isArray(c) && Array.isArray(c.components)) return { components: c.components, collections: c.collections ?? [], sectors: c.sectors ?? [] };
  }
  const data = JSON.parse(await fetchText(INDEX_URL(), 5 * 1024 * 1024)) as Partial<GalleryData> & { taxonomy?: { sectors?: Record<string, unknown> } };
  const out: GalleryData = {
    components: Array.isArray(data.components) ? data.components : [], collections: Array.isArray(data.collections) ? data.collections : [],
    sectors: Object.keys(data.taxonomy?.sectors ?? {}),
  };
  fs.mkdirSync(path.dirname(cache), { recursive: true });
  fs.writeFileSync(cache, JSON.stringify(out));
  return out;
}

export async function galleryIndex({ refresh = false } = {}): Promise<GalleryEntry[]> {
  return (await galleryData({ refresh })).components;
}

export interface GalleryQuery {
  query?: string | undefined;
  category?: string | undefined;
  format?: string | undefined;
  tag?: string | undefined;
  sector?: string | undefined;
  slideRole?: string | undefined;
  /** Only the codes of this collection (pack). */
  codes?: string[] | undefined;
  limit?: number | undefined;
}

/** Pure filter + score, so that it is easy to test. */
export function searchEntries(list: GalleryEntry[], q: GalleryQuery): GalleryEntry[] {
  const words = String(q.query ?? '').toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  return list
    .filter((e) => (!q.category || e.category === q.category) && (!q.format || e.format === q.format) && (!q.tag || e.tags.includes(q.tag))
      && (!q.sector || (e.sectors ?? []).includes(q.sector)) && (!q.slideRole || e.slideRole === q.slideRole) && (!q.codes || q.codes.includes(e.code)))
    .map((e) => {
      const hay = { name: e.name.toLowerCase(), tags: [...e.tags, ...(e.sectors ?? [])].join(' '), text: `${e.description} ${e.category} ${e.id}`.toLowerCase() };
      // A code or an id written exactly wins over everything.
      const exact = words.some((w) => w === (e.code ?? '').toLowerCase() || w === e.id) ? 100 : 0;
      const score = exact + words.reduce((s, w) => s + (hay.name.includes(w) ? 3 : 0) + (hay.tags.includes(w) ? 2 : 0) + (hay.text.includes(w) ? 1 : 0), 0);
      return { e, score };
    })
    .filter((x) => !words.length || x.score > 0)
    .sort((a, b) => b.score - a.score || a.e.name.localeCompare(b.e.name))
    .slice(0, q.limit ?? 20)
    .map((x) => x.e);
}

export async function searchGallery(q: GalleryQuery): Promise<GalleryEntry[]> {
  return searchEntries(await galleryIndex(), q);
}

function writeComponent(id: string, manifest: ComponentManifest, html: string): string {
  const dir = path.join(userComponentsDir(), id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'template.html'), html);
  return dir;
}

function assertNotBuiltin(id: string): void {
  if (fs.existsSync(path.join(BUILTIN_DIR, id))) throw new Error(`"${id}" is a built-in component. Use another id.`);
}

/** Find a gallery component by its code ("OFR-003", any case) or its id. */
export function resolveRef(list: GalleryEntry[], ref: string): GalleryEntry | undefined {
  const r = ref.trim();
  return list.find((e) => (e.code ?? '').toUpperCase() === r.toUpperCase()) ?? list.find((e) => e.id === r.toLowerCase());
}

export async function installComponent(ref: string): Promise<{ id: string; code: string; dir: string }> {
  const entry = resolveRef(await galleryIndex(), ref) ?? resolveRef(await galleryIndex({ refresh: true }), ref);
  if (!entry) throw new Error(`"${ref}" is not in the gallery (use a code like OFR-003 or an id)`);
  const id = entry.id;
  if (!COMPONENT_ID.test(id)) throw new Error(`Bad component id "${id}"`);
  assertNotBuiltin(id);
  // Only files of the gallery repository: the index cannot send us to another server.
  for (const u of [entry.manifestUrl, entry.templateUrl]) {
    if (!u.startsWith(RAW_PREFIX)) throw new Error(`Gallery: unexpected address ${u}`);
  }
  const manifest = JSON.parse(await fetchText(entry.manifestUrl)) as ComponentManifest;
  const html = await fetchText(entry.templateUrl);
  const errs = validateComponent(manifest, html, { id });
  if (errs.length) throw new Error(`The gallery component "${id}" does not pass the checks:\n- ${errs.join('\n- ')}`);
  return { id, code: entry.code, dir: writeComponent(id, manifest, html) };
}

/** Save a component that the AI wrote, or a copy of a design (base template + its adjust CSS). */
export function saveComponent(id: string, manifest: ComponentManifest, html: string): { id: string; dir: string } {
  assertNotBuiltin(id);
  const errs = validateComponent(manifest, html, { id });
  if (errs.length) throw new Error(`The component does not pass the checks:\n- ${errs.join('\n- ')}`);
  return { id, dir: writeComponent(id, manifest, html) };
}

/**
 * Field styles of a design that may go into a shared template: sizes, weights, fonts, crop and brand color
 * tokens. A fixed hex color is the brand of the user: it stays out (the template follows each brand).
 */
export function shareableStyle(style: Slide['style']): Slide['style'] {
  const out: NonNullable<Slide['style']> = {};
  for (const [k, s] of Object.entries(style ?? {})) {
    const clean = { ...s };
    if (clean.color?.startsWith('#')) delete clean.color;
    if (clean.fill?.startsWith('#')) delete clean.fill;
    if (Object.keys(clean).length) out[k] = clean;
  }
  return out;
}

/** What a shared template shows: the layout of the slide with the example texts, no photos, the default brand. */
export function sanitizedSlide(slide: Slide): Slide {
  const comp = getComponent(slide.component, componentDirs());
  const props = exampleProps(comp);
  for (const p of comp.params) if (p.type === 'image') props[p.key] = '';
  return { component: slide.component, props, ...(slide.format ? { format: slide.format } : {}), ...(slide.adjust ? { adjust: slide.adjust } : {}), style: shareableStyle(slide.style) ?? {}, ...(slide.css ? { css: slide.css } : {}) };
}

/** A design slide → the HTML of a new component: the base template with the manual moves fixed into its CSS. */
export function templateFromSlide(slide: Slide): string {
  const comp = getComponent(slide.component, componentDirs());
  const adjust = Object.entries(slide.adjust ?? {}).map(([layer, a]) => {
    const rules = [
      a.x || a.y ? `translate: ${a.x ?? 0}px ${a.y ?? 0}px` : '',
      a.scale && a.scale !== 1 ? `scale: ${a.scale}` : '',
      a.rotate ? `rotate: ${a.rotate}deg` : '',
      a.opacity != null ? `opacity: ${a.opacity}` : '',
      a.hidden ? 'display: none' : '',
    ].filter(Boolean);
    return rules.length ? `  [data-layer-id="${layer}"] { ${rules.join('; ')}; }` : '';
  }).filter(Boolean).join('\n');
  const css = [adjust, fieldStyleCss(shareableStyle(slide.style)), (slide.css ?? '').replace(/</g, '')].filter(Boolean).join('\n');
  if (!css) return comp.html;
  const block = `<style id="from-design">\n${css}\n</style>`;
  return comp.html.includes('</head>') ? comp.html.replace('</head>', `${block}\n</head>`) : block + comp.html;
}

async function gh(args: string[], cwd?: string): Promise<string> {
  try {
    const { stdout } = await run('gh', args, { cwd, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
    return stdout.trim();
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { stderr?: string };
    if (err.code === 'ENOENT') throw new Error('Sharing needs the GitHub CLI. Install it from https://cli.github.com and run: gh auth login --web');
    throw new Error(`gh ${args[0]} failed: ${(err.stderr || err.message).trim().slice(0, 300)}`);
  }
}
const git = async (args: string[], cwd: string): Promise<void> => { await run('git', args, { cwd, windowsHide: true }); };

export interface ShareOptions {
  /** Business sectors from the gallery taxonomy, e.g. ["real-estate"]. */
  sectors: string[];
  slideRole?: 'cover' | 'body' | 'cta' | undefined;
}

const bumpPatch = (v: string): string => v.replace(/(\d+)$/, (n) => String(Number(n) + 1));

export async function shareComponent(id: string, opts: ShareOptions): Promise<{ url: string; code: string; path: string; thumbnail: string }> {
  const comp = getComponent(id, [userComponentsDir()]);
  const manifest: ComponentManifest = {
    name: comp.name, description: comp.description, format: comp.format, category: comp.category, tags: comp.tags, params: comp.params,
  };
  const errs = validateComponent(manifest, comp.html, { id });
  if (errs.length) throw new Error(`Fix these problems before you share:\n- ${errs.join('\n- ')}`);
  if (!(CATEGORIES as readonly string[]).includes(comp.category) || !isFormat(comp.format)) throw new Error('Bad category or format');

  // Thumbnail with the default skin and the example texts: no brand of the user goes out.
  const thumbFile = path.join(comp.dir, 'thumb.jpg');
  const png = path.join(os.tmpdir(), `promptpaint-share-${id}.png`);
  await renderSlide({ component: id, props: exampleProps(comp) }, {
    skin: loadSkin(DEFAULT_SKIN_DIR), componentDirs: componentDirs(), outFile: png, thumbnail: { file: thumbFile, width: 360 },
  });
  fs.rmSync(png, { force: true });

  const login = await gh(['api', 'user', '--jq', '.login']);
  await gh(['repo', 'fork', GALLERY_REPO, '--clone=false', '--remote=false']).catch(() => '');   // already forked = fine
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-gallery-'));
  try {
    await gh(['repo', 'clone', `${login}/promptpaint-gallery`, work, '--', '--depth', '1']);
    await git(['remote', 'add', 'upstream', `https://github.com/${GALLERY_REPO}.git`], work).catch(() => undefined);
    await git(['fetch', '--depth', '1', 'upstream', 'main'], work);
    const branch = `component/${id}`;
    await git(['checkout', '-B', branch, 'upstream/main'], work);
    // components/<category>/<id>/, with the next free code of the category and the gallery fields.
    const rel = `components/${comp.category}/${id}`;
    const dest = path.join(work, rel);
    const all = listRepoComponents(work);
    const existing = all.find((c) => c.id === id);
    const retired = (JSON.parse(fs.readFileSync(path.join(work, 'taxonomy.json'), 'utf8')) as { retiredCodes?: string[] }).retiredCodes ?? [];
    const code = existing?.manifest.code ?? nextCode(comp.category as Category, [...all.map((c) => c.manifest.code ?? ''), ...retired]);
    const full: ComponentManifest = {
      schemaVersion: 1, code, ...manifest, sectors: opts.sectors, ...(opts.slideRole ? { slideRole: opts.slideRole } : {}),
      author: login, version: existing?.manifest.version ? bumpPatch(existing.manifest.version) : '1.0.0', license: 'MIT',
    };
    fs.mkdirSync(dest, { recursive: true });
    fs.writeFileSync(path.join(dest, 'manifest.json'), JSON.stringify(full, null, 2) + '\n');
    fs.writeFileSync(path.join(dest, 'template.html'), comp.html);
    fs.copyFileSync(thumbFile, path.join(dest, 'thumb.jpg'));
    // The same checks as the gallery CI, before anything leaves this computer.
    const problems = lintGalleryRepo(work, [dest]);
    if (problems.length) throw new Error(`The gallery would refuse it:\n- ${problems.join('\n- ')}`);
    await git(['add', 'components'], work);
    await git(['-c', `user.name=${login}`, '-c', `user.email=${login}@users.noreply.github.com`, 'commit', '-m', `feat(component): add ${id}`], work);
    await git(['push', '--force', '-u', 'origin', branch], work);
    const body = `New component **${comp.name}** · ${code} (${comp.format}, ${comp.category}, sectors: ${opts.sectors.join(', ')}).\n\n${comp.description}\n\nTags: ${comp.tags.join(', ')}\n\nSent from promptpaint.`;
    const url = await gh(['pr', 'create', '--repo', GALLERY_REPO, '--head', `${login}:${branch}`, '--base', 'main', '--title', `New component: ${id}`, '--body', body], work)
      .catch(async (e: Error) => {
        // A pull request for this branch is already open: the push updated it.
        if (/already exists/i.test(e.message)) return gh(['pr', 'view', `${login}:${branch}`, '--repo', GALLERY_REPO, '--json', 'url', '--jq', '.url'], work);
        throw e;
      });
    return { url, code, path: rel, thumbnail: thumbFile };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
