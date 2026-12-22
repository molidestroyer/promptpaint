// Components = one folder per design: manifest.json (what it is, which fields it
// has) + template.html (HTML and CSS only, no JavaScript).
//
// Template fields:
//   {{key}}            text, HTML-escaped
//   {{key|rich}}       text, escaped; *word* = accent color (<em>), | = new line
//   {{key|list:chip}}  "a|b|c" → <span class="chip">a</span>… (escaped)
// There is no raw HTML field: a value can never add tags or scripts.
import fs from 'node:fs';
import path from 'node:path';
import { BUILTIN_COMPONENTS } from '../paths.js';
import type { Component, ComponentManifest } from '../types.js';

export const BUILTIN_DIR = BUILTIN_COMPONENTS;
const ID = /^[a-z0-9][a-z0-9-]{1,63}$/;

export function escapeHtml(s: unknown): string {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const FILTERS: Record<string, (v: string, arg?: string) => string> = {
  rich: (v) => escapeHtml(v).replace(/\*([^*]+)\*/g, '<em>$1</em>').replace(/\s*\|\s*/g, '<br>'),
  list: (v, cls) => v.split('|').map((x) => x.trim()).filter(Boolean)
    .map((x) => `<span class="${escapeHtml(cls || 'item')}">${escapeHtml(x)}</span>`).join(''),
};

// A field that is not given is EMPTY, never the example: an example price
// ("29,99 €") must not end up in a real post.
export function fillTemplate(html: string, props: Record<string, string | number | undefined> = {}): string {
  return html.replace(/\{\{\s*([\w.-]+)\s*(?:\|\s*(\w+)(?::([\w-]+))?\s*)?\}\}/g, (_m, key: string, filter?: string, arg?: string) => {
    const raw = props[key];
    const v = raw == null ? '' : String(raw);
    if (!filter) return escapeHtml(v);
    const f = FILTERS[filter];
    if (!f) throw new Error(`Unknown template filter "${filter}" in {{${key}|${filter}}}`);
    return f(v, arg);
  });
}

function readComponent(dir: string, id: string): Component | null {
  const folder = path.join(dir, id);
  const manifestFile = path.join(folder, 'manifest.json');
  const templateFile = path.join(folder, 'template.html');
  if (!fs.existsSync(manifestFile) || !fs.existsSync(templateFile)) return null;
  const m = JSON.parse(fs.readFileSync(manifestFile, 'utf8')) as Partial<ComponentManifest>;
  return {
    id,
    name: m.name || id,
    description: m.description || '',
    format: m.format || '1:1',
    category: m.category || 'other',
    tags: Array.isArray(m.tags) ? m.tags : [],
    params: Array.isArray(m.params) ? m.params : [],
    ...(m.code ? { code: m.code } : {}),
    // Installed from the gallery (its manifests always have both): written by other people.
    ...(m.code && m.author ? { community: true } : {}),
    html: fs.readFileSync(templateFile, 'utf8'),
    dir: folder,
  };
}

/** `dirs`: later folders win (the user's own components can replace a built-in one). */
export function listComponents(dirs: string[] = [BUILTIN_DIR]): Component[] {
  const byId = new Map<string, Component>();
  for (const dir of dirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    for (const id of fs.readdirSync(dir)) {
      if (!ID.test(id)) continue;
      try {
        const c = readComponent(dir, id);
        if (c) byId.set(id, c);
      } catch (e) {
        // A broken folder must not break the list.
        process.emitWarning(`promptpaint: component ${id} skipped: ${(e as Error).message}`);
      }
    }
  }
  return [...byId.values()];
}

export function getComponent(id: string, dirs: string[] = [BUILTIN_DIR]): Component {
  if (!ID.test(String(id))) throw new Error(`Bad component id "${id}"`);
  for (const dir of [...dirs].reverse()) {
    const c = dir ? readComponent(dir, id) : null;
    if (c) return c;
  }
  throw new Error(`Component "${id}" not found. Use list_components to see the ids.`);
}
