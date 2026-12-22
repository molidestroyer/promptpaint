// All user data are plain files in one folder (PROMPTPAINT_HOME, default ~/promptpaint).
// It is outside the program folder, so an update or a new install never deletes your work.
//
// <home>/
//   config.json                      onboarding, active skin, counters
//   skins/<skin>/skin.json           colors, fonts, logo
//   skins/<skin>/BRAND.md            tone, audience, rules
//   skins/<skin>/LEARNINGS.md        rules learned between chats (max 40 lines)
//   skins/<skin>/playbooks/<id>.json recurring campaigns
//   components/<id>/                 your own components and the ones installed from the gallery
//   campaigns/<slug>/campaign.json   designs (slides) of the campaign; `skin` = the brand (client) it belongs to
//   campaigns/<slug>/renders/        PNG files
//   campaigns/<slug>/summary.md      written when the campaign is closed
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { BUILTIN_DIR, imageMime, isFormat, loadSkin, makeTransparent, makeWhiteVersion, type CutoutOptions } from './engine/index.js';
import { DEFAULT_SKIN_DIR } from './paths.js';
import type { Campaign, Config, Design, Playbook, Skin } from './types.js';

/** Read on each call, so that tests can point it to a temporary folder. */
// An unset option of the Claude Desktop installer can arrive as the text "${user_config.x}": ignore it.
export const envValue = (v: string | undefined): string | undefined => (v && !v.includes('${') ? v : undefined);
export const home = (): string => path.resolve(envValue(process.env.PROMPTPAINT_HOME) || path.join(os.homedir(), 'promptpaint'));
export const userComponentsDir = (): string => path.join(home(), 'components');
export const componentDirs = (): string[] => [BUILTIN_DIR, userComponentsDir()];
export const LEARNINGS_MAX = 40;
export const SUPPORT_URL = 'https://buymeacoffee.com/molidestroyer';

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
export function slugify(s: unknown): string {
  return String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'item';
}
export function checkSlug(s: unknown, what = 'name'): string {
  if (typeof s !== 'string' || !SLUG.test(s)) throw new Error(`Bad ${what} "${String(s)}": use lowercase letters, numbers and "-"`);
  return s;
}

/** Design ids are part of file names: letters, numbers, "-" and "_" only, so an id can never leave the campaign folder. */
const DESIGN_ID = /^[A-Za-z0-9][\w-]{0,63}$/;
export function checkDesignId(id: unknown): string {
  if (typeof id !== 'string' || !DESIGN_ID.test(id)) throw new Error(`Bad design id "${String(id).slice(0, 80)}": use letters, numbers, "-" and "_" (v1, v2…)`);
  return id;
}

/** For lists: a broken file is skipped with a warning, so it cannot hide everything else. */
function readJsonOrSkip<T>(f: string): T | null {
  try { return readJson<T | null>(f, null); } catch (e) {
    process.emitWarning(`promptpaint: ${f} skipped: ${(e as Error).message}`);
    return null;
  }
}

function readJson<T>(f: string, d: T): T {
  return fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, 'utf8')) as T) : d;
}
// Write to a temporary file and rename it: a crash never leaves half a file.
function writeJson(f: string, data: unknown): void {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, f);
}
const readText = (f: string): string => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');

// ── config ────────────────────────────────────────────────────────────────
const configFile = (): string => path.join(home(), 'config.json');
const DEFAULT_CONFIG: Config = { onboardingCompleted: false, activeSkin: null, renders: 0, supportShownAt: null };
export const getConfig = (): Config => ({ ...DEFAULT_CONFIG, ...readJson<Partial<Config>>(configFile(), {}) });
export function setConfig(patch: Partial<Config>): Config {
  const c = { ...getConfig(), ...patch };
  writeJson(configFile(), c);
  return c;
}

// ── skins ─────────────────────────────────────────────────────────────────
const skinDir = (slug: string): string => path.join(home(), 'skins', checkSlug(slug, 'skin'));
const HEX = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;

export function validateSkin(skin: unknown): Skin {
  if (!skin || typeof skin !== 'object') throw new Error('skin must be an object');
  const s = skin as Skin;
  if (!s.name || typeof s.name !== 'string') throw new Error('skin.name is required');
  for (const [k, v] of Object.entries(s.colors ?? {})) {
    if (v && !HEX.test(v)) throw new Error(`skin.colors.${k} must be a hex color like #ff5722`);
  }
  for (const [k, v] of Object.entries(s.fonts ?? {})) {
    if (v && !/^[\w ]{2,40}$/.test(v)) throw new Error(`skin.fonts.${k} must be a Google Fonts family name`);
  }
  if (s.formats && !s.formats.every(isFormat)) throw new Error('skin.formats: use 9:16, 4:5, 1:1 or 16:9');
  if (s.assets !== undefined) {
    if (!Array.isArray(s.assets) || s.assets.some((x) => !x || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(String(x.id)) || typeof x.name !== 'string' || typeof x.file !== 'string')) {
      throw new Error('skin.assets: a list of { id, name, file }');
    }
  }
  return s;
}

export function saveSkin(slug: string, skinIn: unknown, brandMd: string): string {
  let skin = validateSkin(skinIn);
  const dir = skinDir(slug);
  // The editor keeps the light logo and the picture library in skin.json: the interview does not lose them.
  const old = readJson<Skin | null>(path.join(dir, 'skin.json'), null);
  if (old?.assets && !skin.assets) skin = { ...skin, assets: old.assets };
  if (old?.logoLight && !skin.logoLight) skin = { ...skin, logoLight: old.logoLight };
  fs.mkdirSync(path.join(dir, 'playbooks'), { recursive: true });
  if (skin.logo && !/^(https:|data:)/i.test(skin.logo)) {
    // Copy the logo into the skin folder: the skin then works on any computer.
    if (!fs.existsSync(skin.logo)) throw new Error(`Logo not found: ${skin.logo}`);
    // Only a real picture gets in (checked by its bytes; AVIF by its name).
    if (path.extname(skin.logo).toLowerCase() !== '.avif' && !imageMime(fs.readFileSync(skin.logo))) throw new Error('The logo must be a picture: PNG, JPEG, WebP, GIF, AVIF or SVG');
    const name = `logo${path.extname(skin.logo).toLowerCase()}`;
    if (path.resolve(skin.logo) !== path.join(dir, name)) fs.copyFileSync(skin.logo, path.join(dir, name));
    skin = { ...skin, logo: name };
  }
  writeJson(path.join(dir, 'skin.json'), skin);
  fs.writeFileSync(path.join(dir, 'BRAND.md'), String(brandMd ?? '').trim() + '\n');
  if (!fs.existsSync(path.join(dir, 'LEARNINGS.md'))) fs.writeFileSync(path.join(dir, 'LEARNINGS.md'), '# Learnings\n');
  setConfig({ onboardingCompleted: true, activeSkin: slug });
  return dir;
}

/** Editor "save in my brand": new colors / fonts in skin.json of the active brand (the rest is kept). */
export function updateSkinLook(look: { colors?: Skin['colors']; fonts?: Skin['fonts'] }): Skin {
  const s = activeSkin();
  if (!s.slug) throw new Error('No brand yet: finish the first-time interview first (save_skin)');
  const file = path.join(s.dir, 'skin.json');
  const raw = readJson<Skin>(file, { name: s.slug });
  const next = validateSkin({ ...raw, colors: { ...(raw.colors ?? {}), ...(look.colors ?? {}) }, fonts: { ...(raw.fonts ?? {}), ...(look.fonts ?? {}) } });
  writeJson(file, next);
  return next;
}

// ── brand kit: logos and the picture library ─────────────────────────────
export interface BrandKit {
  name: string;
  colors: NonNullable<Skin['colors']>;
  fonts: NonNullable<Skin['fonts']>;
  logo: string | null;
  logoLight: string | null;
  assets: { id: string; name: string; file: string }[];
}

/** The brand as the editor shows it (absolute file paths). */
export function brandKit(): BrandKit {
  const { skin, slug } = activeSkin();
  return {
    name: skin.name, colors: skin.colors ?? {}, fonts: skin.fonts ?? {}, logo: slug ? skin.logo ?? null : null,
    logoLight: slug ? skin.logoLight ?? null : null, assets: slug ? (skin.assets ?? []).map((a) => ({ id: a.id, name: a.name, file: a.file })) : [],
  };
}

function editSkin(fn: (raw: Skin, dir: string) => Skin): Skin {
  const s = requireSkin();
  const file = path.join(s.dir, 'skin.json');
  const next = validateSkin(fn(readJson<Skin>(file, { name: s.slug }), s.dir));
  writeJson(file, next);
  return next;
}

function imageType(data: Buffer): string {
  if (data.length > MAX_UPLOAD) throw new Error('The image is bigger than 20 MB');
  const type = UPLOAD_TYPES.find((t) => t.test(data));
  if (!type) throw new Error('Use a PNG, JPEG, WebP or GIF image');
  return type.ext;
}

/** Main logo or the light (white) one for dark backgrounds. null removes it (the file stays: old PNGs keep it). */
export function setBrandLogo(kind: 'main' | 'light', data: Buffer | null): Skin {
  return editSkin((raw, dir) => {
    const key = kind === 'main' ? 'logo' : 'logoLight';
    if (!data) { const { [key]: _gone, ...rest } = raw; return rest; }
    const name = `${kind === 'main' ? 'logo' : 'logo-light'}-${crypto.createHash('sha256').update(data).digest('hex').slice(0, 8)}${imageType(data)}`;
    fs.writeFileSync(path.join(dir, name), data);
    return { ...raw, [key]: name };
  });
}

/** A picture for the brand library, with a short name. Its id ("foto-tienda") is what designs use: brand:foto-tienda. */
export function addBrandAsset(name: string, data: Buffer): { id: string; name: string } {
  const label = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!label) throw new Error('Give the picture a short name');
  const ext = imageType(data);
  let id = '';
  editSkin((raw, dir) => {
    const assets = raw.assets ?? [];
    if (assets.length >= 60) throw new Error('Max 60 pictures in the brand library');
    const base = slugify(label).slice(0, 32);
    id = base === 'logo' || base === 'logo-light' ? `${base}-img` : base;
    for (let n = 2; assets.some((a) => a.id === id); n++) id = `${base}-${n}`;
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
    const file = `assets/${id}-${crypto.createHash('sha256').update(data).digest('hex').slice(0, 8)}${ext}`;
    fs.writeFileSync(path.join(dir, file), data);
    return { ...raw, assets: [...assets, { id, name: label, file }] };
  });
  return { id, name: label };
}

/** Rename (the id stays: designs keep working) or remove a picture of the library. */
export function editBrandAsset(id: string, change: { name?: string } | null): Skin {
  return editSkin((raw) => {
    const assets = raw.assets ?? [];
    if (!assets.some((a) => a.id === id)) throw new Error(`No brand picture "${id}"`);
    if (!change) return { ...raw, assets: assets.filter((a) => a.id !== id) };
    const label = String(change.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!label) throw new Error('The name is empty');
    return { ...raw, assets: assets.map((a) => (a.id === id ? { ...a, name: label } : a)) };
  });
}

// ── transparent logos: take away a plain background (engine/cutout.ts) ──────
/** The file of a brand picture: logo, logo-light or a library id. */
function brandPictureFile(id: string): string {
  const k = brandKit();
  const file = id === 'logo' ? k.logo : id === 'logo-light' ? k.logoLight : k.assets.find((a) => a.id === id)?.file ?? null;
  if (!file) throw new Error(`No brand picture "${id}"`);
  const abs = path.isAbsolute(file) ? file : path.join(activeSkin().dir, file);
  if (!fs.existsSync(abs)) throw new Error(`The file of "${id}" is missing`);
  return abs;
}

/**
 * A brand picture without its plain background. Without save it is only a preview (nothing changes);
 * with save it replaces the picture (a new file: old PNGs keep the old one).
 */
export async function cutoutBrandPicture(id: string, opts: CutoutOptions & { save?: boolean } = {}): Promise<{ png: Buffer; background: string | null }> {
  const t = await makeTransparent(fs.readFileSync(brandPictureFile(id)), opts);
  if (opts.save) {
    if (id === 'logo' || id === 'logo-light') setBrandLogo(id === 'logo' ? 'main' : 'light', t.png);
    else {
      editSkin((raw, dir) => {
        const name = `assets/${id}-${crypto.createHash('sha256').update(t.png).digest('hex').slice(0, 8)}.png`;
        fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
        fs.writeFileSync(path.join(dir, name), t.png);
        return { ...raw, assets: (raw.assets ?? []).map((a) => (a.id === id ? { ...a, file: name } : a)) };
      });
    }
  }
  return { png: t.png, background: t.background };
}

/**
 * "Crop" in My brand: the cropped picture (made by the editor) replaces the brand picture. A new file, so
 * PNGs made before keep the old one; designs that say brand:<id> follow the new one.
 */
export function cropBrandPicture(id: string, data: Buffer): Skin {
  const ext = imageType(data);
  brandPictureFile(id);   // it must exist
  if (id === 'logo' || id === 'logo-light') return setBrandLogo(id === 'logo' ? 'main' : 'light', data);
  return editSkin((raw, dir) => {
    const name = `assets/${id}-${crypto.createHash('sha256').update(data).digest('hex').slice(0, 8)}${ext}`;
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(dir, name), data);
    return { ...raw, assets: (raw.assets ?? []).map((a) => (a.id === id ? { ...a, file: name } : a)) };
  });
}

/** The white logo for dark backgrounds, made from the main logo (its background is taken away first). */
export async function makeLightLogo(opts: CutoutOptions = {}): Promise<Buffer> {
  const png = await makeWhiteVersion(fs.readFileSync(brandPictureFile('logo')), opts);
  setBrandLogo('light', png);
  return png;
}

const UPLOAD_TYPES: { ext: string; test: (b: Buffer) => boolean }[] = [
  { ext: '.png', test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { ext: '.jpg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: '.webp', test: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
  { ext: '.gif', test: (b) => /^GIF8[79]a/.test(b.subarray(0, 6).toString('latin1')) },
];
export const MAX_UPLOAD = 20 * 1024 * 1024;

/**
 * A photo from the editor (drop, paste, file picker) saved in the campaign folder, named by its
 * content. Only real PNG / JPEG / WebP / GIF files (checked by their first bytes, not the name).
 */
export function saveUpload(campaign: string, data: Buffer): string {
  if (data.length > MAX_UPLOAD) throw new Error('The image is bigger than 20 MB');
  const type = UPLOAD_TYPES.find((t) => t.test(data));
  if (!type) throw new Error('Use a PNG, JPEG, WebP or GIF image');
  const dir = path.join(campaignDir(campaign), 'uploads');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${crypto.createHash('sha256').update(data).digest('hex').slice(0, 20)}${type.ext}`);
  if (!fs.existsSync(file)) fs.writeFileSync(file, data);
  return file;
}

export function listSkins(): string[] {
  const dir = path.join(home(), 'skins');
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((s) => fs.existsSync(path.join(dir, s, 'skin.json'))) : [];
}

export interface ActiveSkin {
  slug: string | null;
  dir: string;
  skin: Skin;
  brand: string;
  learnings: string;
}

export function activeSkin(): ActiveSkin {
  return skinOf(getConfig().activeSkin);
}

/** A saved brand by its slug (the default look when it does not exist). */
export function skinOf(slug: string | null | undefined): ActiveSkin {
  const dir = slug && SLUG.test(slug) ? skinDir(slug) : DEFAULT_SKIN_DIR;
  const real = !!slug && dir !== DEFAULT_SKIN_DIR && fs.existsSync(path.join(dir, 'skin.json'));
  const d = real ? dir : DEFAULT_SKIN_DIR;
  return {
    slug: real ? slug : null, dir: d, skin: loadSkin(d),
    brand: readText(path.join(d, 'BRAND.md')), learnings: real ? readText(path.join(d, 'LEARNINGS.md')) : '',
  };
}

/**
 * The brand of a campaign: a designer who works for several clients keeps one brand per client, and each campaign
 * remembers its brand, so it keeps its look when another brand is active. Old campaigns (no brand) follow the active one.
 */
export function campaignSkin(campaign: string): ActiveSkin {
  const c = getCampaign(campaign);
  const own = c.skin ? skinOf(c.skin) : null;
  return own?.slug ? own : activeSkin();
}

export interface BrandRow {
  slug: string;
  name: string;
  sector: string;
  /** Open campaigns (not closed, not in the bin) of this brand. */
  campaigns: number;
  active: boolean;
}

/** Every saved brand with its name and how many open campaigns it has (for a designer with several clients). */
export function listBrands(): BrandRow[] {
  const active = getConfig().activeSkin;
  const rows = listCampaigns().filter((c) => !c.archived && !c.trashedAt);
  return listSkins().map((slug) => {
    const s = skinOf(slug).skin;
    return { slug, name: s.name || slug, sector: s.sector ?? '', campaigns: rows.filter((c) => c.skin === slug).length, active: slug === active };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

export function useSkin(slug: string): void {
  if (!fs.existsSync(path.join(skinDir(slug), 'skin.json'))) throw new Error(`Skin "${slug}" not found. Skins: ${listSkins().join(', ') || 'none'}`);
  setConfig({ activeSkin: slug, onboardingCompleted: true });
}

function requireSkin(): ActiveSkin & { slug: string } {
  const s = activeSkin();
  if (!s.slug) throw new Error('No brand yet: finish the first-time interview first (save_skin)');
  return s as ActiveSkin & { slug: string };
}

// ── learnings ─────────────────────────────────────────────────────────────
// One rule per line. A new rule that starts like an old one (or the other way) replaces it:
// "Logo top left" → "Logo top left, small".
export function addLearning(rule: string): { rules: number; max: number } {
  const { dir } = requireSkin();
  const text = String(rule ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!text) throw new Error('The rule is empty');
  const file = path.join(dir, 'LEARNINGS.md');
  const norm = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').trim();
  const key = norm(text);
  let rules = readText(file).split('\n').filter((l) => l.startsWith('- '))
    .filter((l) => {
      const old = norm(l.slice(2));
      return !(old.startsWith(key) || key.startsWith(old));
    });
  rules.push(`- ${text}`);
  rules = rules.slice(-LEARNINGS_MAX);   // the oldest rules go first
  fs.writeFileSync(file, `# Learnings\n\n${rules.join('\n')}\n`);
  return { rules: rules.length, max: LEARNINGS_MAX };
}

// ── playbooks (recurring campaigns) ───────────────────────────────────────
export interface PlaybookInput {
  id?: string;
  title: string;
  description?: string;
  component?: string | null;
  format?: string | null;
  inputs?: { key?: string; label?: string }[];
  instructions?: string;
}

export function savePlaybook(pb: PlaybookInput): Playbook {
  const { dir } = requireSkin();
  if (!pb.title) throw new Error('playbook.title is required');
  const id = checkSlug(pb.id || slugify(pb.title), 'playbook id');
  if (pb.format && !isFormat(pb.format)) throw new Error('playbook.format: use 9:16, 4:5, 1:1 or 16:9');
  const clean: Playbook = {
    id, title: String(pb.title), description: String(pb.description ?? ''),
    component: pb.component || null, format: isFormat(pb.format) ? pb.format : null,
    inputs: (pb.inputs ?? []).map((i) => ({ key: slugify(i.key || i.label), label: String(i.label || i.key || '') })),
    instructions: String(pb.instructions ?? ''),
  };
  writeJson(path.join(dir, 'playbooks', `${id}.json`), clean);
  return clean;
}

export function listPlaybooks(): Playbook[] {
  const { slug, dir } = activeSkin();
  const pdir = path.join(dir, 'playbooks');
  if (!slug || !fs.existsSync(pdir)) return [];
  return fs.readdirSync(pdir).filter((f) => f.endsWith('.json')).map((f) => readJsonOrSkip<Playbook>(path.join(pdir, f)))
    .filter((p): p is Playbook => !!p);
}

export function getPlaybook(id: string): Playbook {
  const p = listPlaybooks().find((x) => x.id === id);
  if (!p) throw new Error(`Playbook "${id}" not found`);
  return p;
}

// ── campaigns and designs ─────────────────────────────────────────────────
export const campaignDir = (slug: string): string => path.join(home(), 'campaigns', checkSlug(slug, 'campaign'));
const campaignFile = (slug: string): string => path.join(campaignDir(slug), 'campaign.json');

export function createCampaign({ title, playbook, references, description, skin }: { title?: string; playbook?: string | null; references?: string[]; description?: string; skin?: string } = {}): Campaign {
  // The campaign belongs to a brand: the one given (a client) or the active one.
  const brand = skin ? skinOf(checkSlug(skin, 'brand')).slug : activeSkin().slug;
  if (skin && !brand) throw new Error(`Brand "${skin}" not found. Brands: ${listSkins().join(', ') || 'none'}`);
  let slug = slugify(title || 'campaign');
  if (fs.existsSync(campaignDir(slug))) slug = `${slug.slice(0, 42)}-${crypto.randomBytes(2).toString('hex')}`;
  for (const r of references ?? []) getCampaign(r);   // fail early on a bad reference
  const c: Campaign = {
    slug, title: String(title || slug), ...(brand ? { skin: brand } : {}), ...(description?.trim() ? { description: description.trim().slice(0, 280) } : {}), playbook: playbook || null,
    references: (references ?? []).map((r) => checkSlug(r, 'campaign')),
    archived: false, renders: 0, createdAt: new Date().toISOString(), designs: {},
  };
  writeJson(campaignFile(slug), c);
  return c;
}

export function getCampaign(slug: string): Campaign {
  const c = readJson<Campaign | null>(campaignFile(slug), null);
  if (!c) throw new Error(`Campaign "${slug}" not found`);
  return c;
}

export const saveCampaign = (c: Campaign): void => writeJson(campaignFile(c.slug), { ...c, updatedAt: new Date().toISOString() });

export interface CampaignRow {
  slug: string;
  title: string;
  description: string;
  /** The brand (client) of the campaign, or null for an old campaign that follows the active brand. */
  skin: string | null;
  archived: boolean;
  /** In the bin (ISO date) or null. */
  trashedAt: string | null;
  /** Designs that are not in the bin. */
  designs: number;
  renders: number;
  createdAt: string;
  updatedAt: string;
}

export function listCampaigns(): CampaignRow[] {
  const dir = path.join(home(), 'campaigns');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).map((s) => readJsonOrSkip<Campaign>(path.join(dir, s, 'campaign.json')))
    .filter((c): c is Campaign => !!c)
    .map((c) => ({
      slug: c.slug, title: c.title, description: c.description ?? '', skin: c.skin ?? null, archived: c.archived, trashedAt: c.trashedAt ?? null,
      designs: Object.values(c.designs).filter((d) => !d.trashedAt).length, renders: c.renders, createdAt: c.createdAt, updatedAt: c.updatedAt || c.createdAt,
    }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function getDesign(campaign: string, design: string): { campaign: Campaign; design: Design } {
  const c = getCampaign(campaign);
  const d = Object.hasOwn(c.designs, design) ? c.designs[design] : undefined;
  if (!d) throw new Error(`Design "${design}" not found in campaign "${campaign}". Designs: ${Object.keys(c.designs).join(', ') || 'none'}`);
  return { campaign: c, design: d };
}

/** v1, v2, … in the order they are made. */
export function nextDesignId(c: Campaign): string {
  let n = Object.keys(c.designs).length + 1;
  while (c.designs[`v${n}`]) n++;
  return `v${n}`;
}
export const renderFile = (campaign: string, design: string, n: number): string => path.join(campaignDir(campaign), 'renders', `${checkDesignId(design)}-${n}.png`);
export const thumbFile = (campaign: string, design: string, n: number): string => path.join(campaignDir(campaign), 'renders', `${checkDesignId(design)}-${n}.thumb.jpg`);

export function closeCampaign(slug: string, summary: string): { summaryFile: string } {
  const c = getCampaign(slug);
  const files = Object.entries(c.designs).flatMap(([id, d]) => d.slides.map((_, i) => `renders/${id}-${i + 1}.png`));
  const text = `# ${c.title}\n\n${String(summary ?? '').trim()}\n\n## Final images\n\n${files.map((f) => `- ${f}`).join('\n') || '- (none)'}\n`;
  const summaryFile = path.join(campaignDir(slug), 'summary.md');
  fs.writeFileSync(summaryFile, text);
  saveCampaign({ ...c, archived: true });
  return { summaryFile };
}

export function campaignSummary(slug: string): string {
  const c = getCampaign(slug);
  const file = path.join(campaignDir(slug), 'summary.md');
  return fs.existsSync(file) ? readText(file)
    : `# ${c.title}\n\n(Not closed yet.) Designs: ${Object.keys(c.designs).join(', ') || 'none'}.`;
}

// ── support reminder ──────────────────────────────────────────────────────
// After 20 images, at most once in 30 days.
export function supportDue(now = Date.now()): boolean {
  const c = getConfig();
  if (c.renders < 20) return false;
  return !c.supportShownAt || now - Date.parse(c.supportShownAt) > 30 * 86400e3;
}
export const markSupportShown = (): Config => setConfig({ supportShownAt: new Date().toISOString() });
export const countRender = (n = 1): Config => setConfig({ renders: getConfig().renders + n });
