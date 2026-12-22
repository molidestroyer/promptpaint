// The campaign library of the editor: names, descriptions, versions, archive and bin.
// "Delete" moves a campaign or a design to the bin; only "Delete for good" (from the bin, or after
// 30 days in it) removes files. Every change here is a plain edit of campaign.json.
import fs from 'node:fs';
import path from 'node:path';
import { getComponent } from './engine/index.js';
import {
  campaignDir, closeCampaign, componentDirs, createCampaign, getCampaign, getConfig, getDesign, home, listCampaigns, nextDesignId, saveCampaign, setConfig,
  type CampaignRow,
} from './store.js';
import type { Campaign, Design, DesignOrigin } from './types.js';

export const BIN_DAYS = 30;
const DAY = 86400e3;

export interface DesignRow {
  id: string;
  label: string | null;
  origin: DesignOrigin;
  format: string;
  slides: number;
  archived: boolean;
  trashedAt: string | null;
  variantOf: string | null;
  copyOf: string | null;
  createdAt: string;
  updatedAt: string;
  /** First words of the design (its title), to recognise it in a list. */
  title: string;
  /** Slide 1 has a PNG (a thumbnail can show). */
  hasPng: boolean;
}

export interface LibraryRow extends CampaignRow {
  items: DesignRow[];
}

const cleanText = (s: unknown, max: number): string => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export const originOf = (d: Design): DesignOrigin => d.origin ?? (d.copyOf ? 'manual' : d.variantOf ? 'variant' : 'ai');

export function formatOf(d: Design): string {
  const s = d.slides[0];
  if (!s) return '';
  if (s.format) return s.format;
  try { return getComponent(s.component, componentDirs()).format; } catch { return ''; }
}

/** The main text of the first slide (title, name, headline…), without the *accent* and | marks. */
export function designTitle(d: Design): string {
  const p = d.slides[0]?.props ?? {};
  const v = p.title ?? p.name ?? p.headline ?? p.text ?? Object.values(p).find((x) => x && !/^(data:|https?:|\/|[a-z]:[\\/])/i.test(x)) ?? '';
  return cleanText(v.replace(/[*|]/g, ' '), 60);
}

export function designRows(c: Campaign): DesignRow[] {
  return Object.entries(c.designs).map(([id, d]) => ({
    id, label: d.label ?? null, origin: originOf(d), format: formatOf(d), slides: d.slides.length, archived: !!d.archived,
    trashedAt: d.trashedAt ?? null, variantOf: d.variantOf ?? null, copyOf: d.copyOf ?? null,
    createdAt: d.createdAt, updatedAt: d.updatedAt ?? d.createdAt, title: designTitle(d),
    hasPng: fs.existsSync(path.join(campaignDir(c.slug), 'renders', `${id}-1.png`)),
  }));
}

/** All campaigns with their designs, for the side bar of the editor (bin included). */
export function library(): LibraryRow[] {
  return listCampaigns().map((row) => {
    let items: DesignRow[] = [];
    try { items = designRows(getCampaign(row.slug)); } catch { /* a broken file shows without designs */ }
    return { ...row, items };
  });
}

// ── campaigns ─────────────────────────────────────────────────────────────
export function updateCampaignInfo(slug: string, info: { title?: string | undefined; description?: string | undefined }): Campaign {
  const c = getCampaign(slug);
  if (info.title !== undefined) {
    const title = cleanText(info.title, 80);
    if (!title) throw new Error('The name is empty');
    c.title = title;
  }
  if (info.description !== undefined) {
    const d = String(info.description).trim().slice(0, 280);
    if (d) c.description = d; else delete c.description;
  }
  saveCampaign(c);
  return getCampaign(slug);
}

/** Every string value that starts with `from` starts with `to` instead (paths of uploaded photos). */
function rewritePaths<T>(value: T, from: string, to: string): T {
  if (typeof value === 'string') return (value.startsWith(from) ? to + value.slice(from.length) : value) as T;
  if (Array.isArray(value)) return value.map((v: unknown) => rewritePaths(v, from, to)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewritePaths(v, from, to)])) as T;
  }
  return value;
}

/** A copy of the campaign with its designs, photos and images. Photos point to the copy, not to the original. */
export function duplicateCampaign(slug: string): Campaign {
  const old = getCampaign(slug);
  const fresh = createCampaign({ title: `${old.title} (copy)`, references: [] });
  const from = campaignDir(slug);
  const to = campaignDir(fresh.slug);
  for (const sub of ['uploads', 'renders']) {
    if (fs.existsSync(path.join(from, sub))) fs.cpSync(path.join(from, sub), path.join(to, sub), { recursive: true });
  }
  const designs = rewritePaths(structuredClone(old.designs), from, to);
  for (const d of Object.values(designs)) { delete d.pendingManual; delete d.trashedAt; }
  saveCampaign({
    ...fresh, ...(old.description ? { description: old.description } : {}), playbook: old.playbook, references: old.references,
    renders: 0, designs: Object.fromEntries(Object.entries(designs).filter(([id]) => !old.designs[id]?.trashedAt)),
  });
  return getCampaign(fresh.slug);
}

/** A short summary written for the person and for later chats when the editor archives a campaign. */
export function autoSummary(c: Campaign): string {
  const rows = designRows(c).filter((d) => !d.trashedAt);
  const lines = rows.map((d) => `- ${d.id} (${d.format}, ${d.slides} ${d.slides === 1 ? 'slide' : 'slides'})${d.title ? `: ${d.title}` : ''}`);
  return [`Archived in the editor.${c.description ? ` ${c.description}` : ''}`, '', 'Designs:', ...(lines.length ? lines : ['- none'])].join('\n');
}

/**
 * Archive from the editor: the campaign is closed with an automatic summary, and the next get_state asks the
 * AI to read it, write a better summary and save what it learns (the same as closing it from the chat).
 */
export function archiveCampaign(slug: string): Campaign {
  const c = getCampaign(slug);
  closeCampaign(slug, autoSummary(c));
  const list = getConfig().archivedInEditor ?? [];
  if (!list.includes(slug)) setConfig({ archivedInEditor: [...list, slug].slice(-10) });
  return getCampaign(slug);
}

export function unarchiveCampaign(slug: string): Campaign {
  const c = getCampaign(slug);
  c.archived = false;
  saveCampaign(c);
  setConfig({ archivedInEditor: (getConfig().archivedInEditor ?? []).filter((s) => s !== slug) });
  return getCampaign(slug);
}

/** The campaigns archived in the editor that the AI has not seen yet. Reading them clears the list. */
export function takeArchivedInEditor(): string[] {
  const list = (getConfig().archivedInEditor ?? []).filter((s) => {
    try { return getCampaign(s).archived; } catch { return false; }
  });
  if (getConfig().archivedInEditor?.length) setConfig({ archivedInEditor: [] });
  return list;
}

export function trashCampaign(slug: string, now = new Date()): Campaign {
  const c = getCampaign(slug);
  c.trashedAt = now.toISOString();
  saveCampaign(c);
  return getCampaign(slug);
}

export function untrashCampaign(slug: string): Campaign {
  const c = getCampaign(slug);
  delete c.trashedAt;
  saveCampaign(c);
  return getCampaign(slug);
}

/** Remove the campaign folder. Only from the bin: a campaign that is not in the bin is never deleted. */
export function deleteCampaignForever(slug: string): void {
  const c = getCampaign(slug);
  if (!c.trashedAt) throw new Error('Move the campaign to the bin first');
  const dir = campaignDir(slug);
  if (path.dirname(dir) !== path.join(home(), 'campaigns')) throw new Error('Bad campaign folder');
  fs.rmSync(dir, { recursive: true, force: true });
}

// ── designs (versions) ────────────────────────────────────────────────────
/** "Save version": a copy of the design as a new version (v2, v3…). The person keeps working on the copy. */
export function copyDesign(campaign: string, design: string, label?: string): { design: string; campaign: Campaign } {
  const { campaign: c, design: d } = getDesign(campaign, design);
  const id = nextDesignId(c);
  const now = new Date().toISOString();
  const copy: Design = structuredClone(d);
  delete copy.pendingManual;
  delete copy.trashedAt;
  delete copy.archived;
  delete copy.variantOf;
  delete copy.label;
  delete copy.manualEditAt;
  delete copy.aiEditAt;
  c.designs[id] = {
    ...copy, copyOf: design, origin: 'manual', createdAt: now, updatedAt: now, note: `copy of ${design} saved in the editor`,
    ...(label && cleanText(label, 40) ? { label: cleanText(label, 40) } : {}),
  };
  // The PNG files are per version: the copy has none yet.
  delete c.designs[id]?.png;
  saveCampaign(c);
  return { design: id, campaign: getCampaign(campaign) };
}

export function renameDesign(campaign: string, design: string, label: string): Campaign {
  const { campaign: c, design: d } = getDesign(campaign, design);
  const l = cleanText(label, 40);
  if (l) d.label = l; else delete d.label;
  saveCampaign(c);
  return getCampaign(campaign);
}

export function setDesignArchived(campaign: string, design: string, archived: boolean): Campaign {
  const { campaign: c, design: d } = getDesign(campaign, design);
  if (archived) d.archived = true; else delete d.archived;
  saveCampaign(c);
  return getCampaign(campaign);
}

export function setDesignTrashed(campaign: string, design: string, trashed: boolean, now = new Date()): Campaign {
  const { campaign: c, design: d } = getDesign(campaign, design);
  if (trashed) d.trashedAt = now.toISOString(); else delete d.trashedAt;
  saveCampaign(c);
  return getCampaign(campaign);
}

/** Remove a design from the bin with its PNG files. */
export function deleteDesignForever(campaign: string, design: string): Campaign {
  const { campaign: c, design: d } = getDesign(campaign, design);
  if (!d.trashedAt) throw new Error('Move the design to the bin first');
  const dir = path.join(campaignDir(campaign), 'renders');
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir)) if (f.startsWith(`${design}-`) && /^\d+(\.thumb\.jpg|\.png)$/.test(f.slice(design.length + 1))) fs.rmSync(path.join(dir, f));
  }
  delete c.designs[design];
  saveCampaign(c);
  return getCampaign(campaign);
}

/** Delete for good what is in the bin for more than 30 days. Returns what was deleted. */
export function emptyOldBin(now = Date.now()): { campaigns: string[]; designs: string[] } {
  const out = { campaigns: [] as string[], designs: [] as string[] };
  const old = (iso: string | null | undefined): boolean => !!iso && now - Date.parse(iso) > BIN_DAYS * DAY;
  for (const row of listCampaigns()) {
    try {
      if (old(row.trashedAt)) { deleteCampaignForever(row.slug); out.campaigns.push(row.slug); continue; }
      const c = getCampaign(row.slug);
      for (const [id, d] of Object.entries(c.designs)) {
        if (old(d.trashedAt)) { deleteDesignForever(row.slug, id); out.designs.push(`${row.slug}/${id}`); }
      }
    } catch { /* keep going with the others */ }
  }
  return out;
}
