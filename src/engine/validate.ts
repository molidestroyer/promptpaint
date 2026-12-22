// Rules for a component. The same code runs in the tests, before a gallery
// install, before a share, and in the checks of the gallery repository.
// No AI here: the same input always gives the same result.
import fs from 'node:fs';
import path from 'node:path';
import { FORMATS } from './compose.js';
import { FONT_HOSTS } from './hosts.js';

export const CATEGORIES = ['offer', 'cover', 'carousel', 'announcement', 'event', 'quote', 'real-estate', 'food', 'education', 'other'] as const;
export type Category = (typeof CATEGORIES)[number];
/** 3-letter prefix of the component code of each category: OFR-003 = the third offer. */
export const CATEGORY_CODES: Record<Category, string> = {
  offer: 'OFR', cover: 'CVR', carousel: 'CRS', announcement: 'ANN', event: 'EVT',
  quote: 'QTE', 'real-estate': 'RES', food: 'FOD', education: 'EDU', other: 'OTH',
};
export const CODE = /^[A-Z]{3}-\d{3,4}$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
const FORMAT_SUFFIX: Record<string, string> = { '9:16': '9x16', '4:5': '4x5', '1:1': '1x1', '16:9': '16x9' };
const TAG = /^[a-z0-9][a-z0-9-]{1,23}$/;
const KEY = /^[A-Za-z]\w{0,31}$/;
export const COMPONENT_ID = /^[a-z0-9][a-z0-9-]{1,63}$/;
const MAX_TEMPLATE = 200 * 1024;

// Secrets and personal data. scripts/scan-secrets.ts uses the same list.
export const LEAK_RULES: ReadonlyArray<readonly [string, RegExp]> = [
  ['API key or token', /\b(sk-[A-Za-z0-9_-]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AIza[0-9A-Za-z_-]{35}|xox[abpr]-[A-Za-z0-9-]{10,})\b/],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['Telegram bot token', /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/],
  ['secret in an assignment', /\b(api[_-]?key|secret|password|token)\b\s*[:=]\s*["'][^"'\s]{12,}["']/i],
  ['email address', /\b[A-Za-z0-9._%+-]+@(?!example\.)[A-Za-z0-9.-]+\.[a-z]{2,}\b/i],
  ['path of a personal folder', /\b[A-Z]:[\\/]+Users[\\/]+(?!Public\b)[^\\/\s"']+|\/home\/(?!runner\b)[a-z][^/\s"']*|\/Users\/(?!Shared\b)[A-Za-z][^/\s"']*/],
];
export const ALLOWED_EMAIL = /noreply@(anthropic\.com|github\.com)|@users\.noreply\.github\.com/;

export function findLeaks(text: string): string[] {
  const out: string[] = [];
  for (const [what, re] of LEAK_RULES) {
    const m = text.match(re);
    if (m && !(what === 'email address' && ALLOWED_EMAIL.test(m[0]))) out.push(`${what}: ${m[0].slice(0, 12)}…`);
  }
  return out;
}

const FORBIDDEN: ReadonlyArray<readonly [RegExp, string]> = [
  [/<script\b/i, 'no <script> (components have no JavaScript)'],
  [/[\s"'/]on[a-z]+\s*=/i, 'no event attributes such as onclick='],
  [/javascript:/i, 'no javascript: links'],
  [/<(iframe|object|embed|frame|base|form|input)\b/i, 'no iframe, object, embed, base or form tags'],
  [/<meta[^>]+http-equiv/i, 'no <meta http-equiv>'],
  [/data:(?!image\/)[a-z]+\//i, 'data: URIs only for images'],
];

// The XML namespace of an inline <svg>: a name, never downloaded.
const NAMESPACE_HOST = 'www.w3.org';

const ENTITIES: Record<string, string> = { colon: ':', sol: '/', bsol: '\\', period: '.', Tab: '\t', NewLine: '\n', amp: '&' };
const char = (code: number): string => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '');
const decodeHtml = (s: string): string => s
  .replace(/&#x([0-9a-f]{1,6});?/gi, (_m, h: string) => char(parseInt(h, 16)))
  .replace(/&#(\d{1,7});?/g, (_m, d: string) => char(Number(d)))
  .replace(/&(colon|sol|bsol|period|Tab|NewLine|amp);/g, (_m, n: string) => ENTITIES[n] ?? '');
const decodeCss = (s: string): string => s
  .replace(/\\([0-9a-f]{1,6})[ \t\r\n\f]?/gi, (_m, h: string) => char(parseInt(h, 16)))
  .replace(/\\([^0-9a-f\r\n])/gi, '$1');

/**
 * The template as a browser reads its addresses: without inline picture bytes, with HTML entities and CSS
 * escapes decoded, and without the tabs and line breaks that a browser ignores inside an address.
 */
function addressViews(html: string): string[] {
  const text = decodeHtml(html.replace(/data:image\/[a-z+.-]+;base64,[A-Za-z0-9+/=]+/gi, 'data:'));
  const views = [text, decodeCss(text)];
  return [...views, ...views.map((v) => v.replace(/[\t\r\n]/g, ''))];
}

/** Web servers that the template itself names (https://host, //host…), without Google Fonts. */
export function remoteHosts(html: string): string[] {
  const out = new Set<string>();
  for (const view of addressViews(html)) {
    for (const m of view.matchAll(/(?:https?:[\\/]*|[\\/]{2,})([^\s\\/"'()<>?#;,]+)/gi)) {
      const host = (m[1] ?? '').toLowerCase();
      if (host !== NAMESPACE_HOST && !FONT_HOSTS.includes(host)) out.add(host);
    }
  }
  return [...out];
}

/** A {{field}} inside a web address would send the text of the user to that server. */
const fieldInAddress = (html: string): boolean => addressViews(html).some((v) => /(?:https?:|[\\/]{2})[^\s"'()<>]*\{\{/i.test(v));

interface ManifestLike {
  name?: unknown;
  description?: unknown;
  format?: unknown;
  category?: unknown;
  tags?: unknown;
  params?: unknown;
  code?: unknown;
  author?: unknown;
  version?: unknown;
  license?: unknown;
  sectors?: unknown;
  slideRole?: unknown;
}

export interface ValidateOptions {
  id?: string;
  /** Gallery mode: code, author, version, license and sectors are required, the id ends with the format, and the template names no web server except Google Fonts. */
  gallery?: boolean;
}

/** @returns the problems; an empty list means that the component is valid */
export function validateComponent(manifest: unknown, html: string, { id, gallery = false }: ValidateOptions = {}): string[] {
  const errs: string[] = [];
  const m = (manifest && typeof manifest === 'object' ? manifest : {}) as ManifestLike;
  if (id != null && !COMPONENT_ID.test(id)) errs.push(`id "${id}": lowercase letters, numbers and "-", 2-64 characters`);
  // Gallery fields: optional for local components, required in the gallery repository.
  const cat = typeof m.category === 'string' ? (m.category as Category) : null;
  if (m.code != null || gallery) {
    const prefix = cat && CATEGORY_CODES[cat];
    if (typeof m.code !== 'string' || !CODE.test(m.code)) errs.push('manifest.code: like OFR-003 (3 capital letters, "-", 3-4 digits)');
    else if (prefix && !m.code.startsWith(`${prefix}-`)) errs.push(`manifest.code: a ${cat} code starts with ${prefix}-`);
  }
  if (m.version != null || gallery) if (typeof m.version !== 'string' || !SEMVER.test(m.version)) errs.push('manifest.version: like 1.0.0');
  if (m.author != null || gallery) if (typeof m.author !== 'string' || !/^[A-Za-z0-9-]{1,39}$/.test(m.author)) errs.push('manifest.author: a GitHub user name');
  if (gallery && m.license !== 'MIT') errs.push('manifest.license: MIT');
  if (m.sectors != null || gallery) {
    if (!Array.isArray(m.sectors) || !m.sectors.length || m.sectors.length > 5 || !m.sectors.every((t) => typeof t === 'string' && TAG.test(t))) errs.push('manifest.sectors: 1-5 sectors from taxonomy.json');
  }
  if (m.slideRole != null && !['cover', 'body', 'cta'].includes(String(m.slideRole))) errs.push('manifest.slideRole: cover, body or cta');
  if (gallery && id && typeof m.format === 'string' && FORMAT_SUFFIX[m.format] && !id.endsWith(`-${FORMAT_SUFFIX[m.format]}`)) {
    errs.push(`id "${id}": ends with -${FORMAT_SUFFIX[m.format]} (its format)`);
  }
  if (typeof m.name !== 'string' || !m.name || m.name.length > 60) errs.push('manifest.name: required, max 60 characters');
  if (typeof m.description !== 'string' || m.description.length < 20) errs.push('manifest.description: required, min 20 characters');
  if (typeof m.format !== 'string' || !Object.hasOwn(FORMATS, m.format)) errs.push(`manifest.format: one of ${Object.keys(FORMATS).join(', ')}`);
  if (!(CATEGORIES as readonly unknown[]).includes(m.category)) errs.push(`manifest.category: one of ${CATEGORIES.join(', ')}`);
  if (!Array.isArray(m.tags) || m.tags.length > 10 || !m.tags.every((t) => typeof t === 'string' && TAG.test(t))) {
    errs.push('manifest.tags: max 10, lowercase words with "-"');
  }
  const params: unknown[] = Array.isArray(m.params) ? m.params : [];
  if (!params.length) errs.push('manifest.params: at least one field');
  const keys = new Set<string>();
  for (const raw of params) {
    const p = (raw && typeof raw === 'object' ? raw : {}) as { key?: unknown; label?: unknown; type?: unknown };
    const key = typeof p.key === 'string' ? p.key : '';
    if (!KEY.test(key)) errs.push(`param key "${key}": letters, numbers and _`);
    else if (keys.has(key)) errs.push(`param key "${key}" is repeated`);
    else keys.add(key);
    if (!p.label) errs.push(`param ${key}: label is required`);
    if (p.type != null && p.type !== 'text' && p.type !== 'image') errs.push(`param ${key}: type is text or image`);
  }

  if (!html.trim()) errs.push('template.html is empty');
  if (Buffer.byteLength(html) > MAX_TEMPLATE) errs.push('template.html: max 200 KB (put photos in fields, not in the file)');
  for (const [re, msg] of FORBIDDEN) if (re.test(html)) errs.push(`template.html: ${msg}`);
  for (const u of html.matchAll(/(?:src|href)\s*=\s*["']?\s*([a-z][a-z0-9+.-]*:|\/\/)/gi)) {
    if (!/^(https:|data:)$/i.test(u[1] ?? '')) errs.push(`template.html: only https: and data: addresses (found "${u[1]}")`);
  }
  for (const u of html.matchAll(/url\(\s*["']?\s*([a-z][a-z0-9+.-]*:|\/\/)/gi)) {
    if (!/^(https:|data:)$/i.test(u[1] ?? '')) errs.push(`template.html: only https: and data: in url() (found "${u[1]}")`);
  }
  if (fieldInAddress(html)) errs.push('template.html: no {{field}} inside a web address (it would send the text of the user to that server)');
  if (gallery) for (const h of remoteHosts(html)) errs.push(`template.html: only Google Fonts can load from the internet (found "${h.slice(0, 60)}"); pictures go in image fields`);
  if (!/data-layer-id\s*=/.test(html)) errs.push('template.html: give the movable parts a data-layer-id');
  for (const f of html.matchAll(/\{\{\s*([\w.-]+)/g)) {
    const k = f[1] ?? '';
    if (!keys.has(k) && k !== 'brand' && k !== 'brandLogo') errs.push(`template.html: field {{${k}}} is not in manifest.params`);
  }
  for (const leak of findLeaks(JSON.stringify(m) + '\n' + html)) errs.push(`personal data or secret: ${leak}`);
  return [...new Set(errs)];
}

export function validateComponentDir(dir: string, opts: Omit<ValidateOptions, 'id'> = {}): string[] {
  const id = path.basename(dir);
  const mf = path.join(dir, 'manifest.json');
  const tf = path.join(dir, 'template.html');
  if (!fs.existsSync(mf) || !fs.existsSync(tf)) return [`${id}: needs manifest.json and template.html`];
  let manifest: unknown;
  try {
    manifest = JSON.parse(fs.readFileSync(mf, 'utf8'));
  } catch (e) {
    return [`${id}: manifest.json is not valid JSON (${(e as Error).message})`];
  }
  return validateComponent(manifest, fs.readFileSync(tf, 'utf8'), { ...opts, id });
}
