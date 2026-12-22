// Design operations shared by the MCP server and the visual editor.
// A design is a list of slides in a campaign (v1, v2, …). Each slide renders to one PNG.
// A design with 2+ slides is a carousel: slides get their number automatically (index/total)
// and can share one background photo (seamless).
import {
  adaptBox, darkBrand, imageToDataUri, resolveBrandRef, inspectLayers, renderSlide, getComponent, isFormat, FORMATS, listComponents, LAYER_ID, cleanExtraText, cleanFieldStyle, cleanTheme, type LayerReport,
} from './engine/index.js';
import {
  activeSkin, campaignSkin, checkDesignId, componentDirs, countRender, getCampaign, getDesign, nextDesignId, renderFile, saveCampaign, thumbFile,
} from './store.js';
import crypto from 'node:crypto';
import type { Design, ExtraText, FieldStyle, FormatId, LayerAdjust, RenderResult, Slide, ThemeOverride } from './types.js';

/** Check a slide before it is saved: a bad slide must fail here, not later in the editor. */
export function checkSlide(raw: unknown): Slide {
  if (!raw || typeof raw !== 'object') throw new Error('A slide must be an object');
  const s = raw as Slide;
  const comp = getComponent(s.component, componentDirs());
  if (s.format != null && !isFormat(s.format)) throw new Error(`Slide format "${String(s.format)}": use 9:16, 4:5, 1:1 or 16:9`);
  const keys = new Set([...comp.params.map((p) => p.key), 'brand', 'brandLogo']);
  for (const k of Object.keys(s.props ?? {})) {
    if (!keys.has(k)) throw new Error(`Component "${comp.id}" has no field "${k}". Fields: ${[...keys].join(', ')}`);
  }
  for (const id of Object.keys(s.adjust ?? {})) if (!LAYER_ID.test(id)) throw new Error(`Bad layer id "${id}"`);
  const props: Record<string, string> = {};
  for (const [k, v] of Object.entries(s.props ?? {})) props[k] = String(v ?? '');
  const out: Slide = { ...s, props };
  delete out.style;
  delete out.theme;
  if (s.style && Object.keys(s.style).length) {
    const style: Record<string, FieldStyle> = {};
    for (const [k, v] of Object.entries(s.style)) {
      if (!keys.has(k)) throw new Error(`style: component "${comp.id}" has no field "${k}". Fields: ${[...keys].join(', ')}`);
      const clean = cleanFieldStyle(v, k);
      if (Object.keys(clean).length) style[k] = clean;
    }
    if (Object.keys(style).length) out.style = style;
  }
  if (s.theme) {
    const theme = cleanTheme(s.theme);
    if (theme.colors || theme.fonts) out.theme = theme;
  }
  delete out.texts;
  if (s.texts != null) {
    if (!Array.isArray(s.texts) || s.texts.length > 10) throw new Error('texts: a list of max 10 extra texts');
    if (s.texts.length) out.texts = s.texts.map((x, i) => cleanExtraText(x, i));
  }
  return out;
}

/**
 * Fingerprint of everything that shows in the PNG of one slide: the slide, the design look, its place in the
 * carousel and the brand. The PNG is out of date when the fingerprint at its render is not the same any more.
 */
export function slideFingerprint(d: Design, i: number, skin: unknown = activeSkin().skin): string {
  const data = JSON.stringify([d.slides[i] ?? null, d.theme ?? null, !!d.seamless, d.slides.length, i, skin]);
  return crypto.createHash('sha1').update(data).digest('hex').slice(0, 16);
}

/** Slide numbers whose PNG is missing or older than the design (1-based). */
export function staleSlides(d: Design, skin: unknown = activeSkin().skin): number[] {
  return d.slides.map((_, i) => i + 1).filter((n) => d.png?.[String(n)] !== slideFingerprint(d, n - 1, skin));
}

export interface RenderedSlide extends RenderResult {
  slide: number;
}

const positionOf = (d: Design, i: number) => (d.slides.length > 1 ? { index: i + 1, total: d.slides.length, seamless: !!d.seamless } : undefined);

export async function renderSlideOf(campaign: string, design: string, slideNo: number, { thumbnail = true } = {}): Promise<RenderedSlide> {
  const { design: d } = getDesign(campaign, design);
  const slide = d.slides[slideNo - 1];
  if (!slide) throw new Error(`Design ${design} has ${d.slides.length} slide(s), not ${slideNo}`);
  const r = await renderSlide(slide, {
    skin: campaignSkin(campaign).skin, componentDirs: componentDirs(), outFile: renderFile(campaign, design, slideNo),
    thumbnail: thumbnail ? { file: thumbFile(campaign, design, slideNo) } : undefined,
    review: true, position: positionOf(d, slideNo - 1), theme: d.theme,
  });
  return { ...r, slide: slideNo };
}

/**
 * Render all the slides (or only `only`), one after the other.
 * Not in parallel: headless Chromium can wait forever on a screenshot of a page that is not in front.
 */
export async function renderDesign(campaign: string, design: string, { thumbnails = true, only }: { thumbnails?: boolean; only?: number[] | undefined } = {}): Promise<RenderedSlide[]> {
  const { design: d } = getDesign(campaign, design);
  const todo = (only?.length ? only : d.slides.map((_, i) => i + 1)).filter((n) => n >= 1 && n <= d.slides.length);
  const out: RenderedSlide[] = [];
  for (const n of todo) out.push(await renderSlideOf(campaign, design, n, { thumbnail: thumbnails }));
  const c = getCampaign(campaign);
  const dd = c.designs[design];
  if (dd) {
    dd.review = { ...(dd.review ?? {}), ...Object.fromEntries(out.map((r) => [String(r.slide), r.review ?? []])) };
    const skin = campaignSkin(campaign).skin;
    dd.png = { ...(dd.png ?? {}), ...Object.fromEntries(out.map((r) => [String(r.slide), slideFingerprint(dd, r.slide - 1, skin)])) };
  }
  saveCampaign({ ...c, renders: c.renders + out.length });
  countRender(out.length);
  return out.sort((a, b) => a.slide - b.slide);
}

export interface DesignOptions {
  design?: string | undefined;
  note?: string | undefined;
  caption?: string | undefined;
  seamless?: boolean | undefined;
}

/** Save a new design (or replace one) and render it. */
export async function saveAndRender(campaign: string, slides: unknown[], { design, note, caption, seamless }: DesignOptions = {}) {
  if (!Array.isArray(slides) || !slides.length) throw new Error('Give at least one slide');
  if (slides.length > 10) throw new Error('Max 10 slides in one design');
  const clean = slides.map(checkSlide);
  const c = getCampaign(campaign);
  if (c.archived) throw new Error(`Campaign "${campaign}" is closed. Make a new campaign and reference this one.`);
  const id = checkDesignId(design || nextDesignId(c));
  const now = new Date().toISOString();
  const old = Object.hasOwn(c.designs, id) ? c.designs[id] : undefined;
  c.designs[id] = {
    slides: clean, createdAt: old?.createdAt ?? now, updatedAt: now, origin: old?.origin ?? 'ai',
    ...(old?.label ? { label: old.label } : {}),
    ...(note ? { note } : {}), ...(caption != null ? { caption } : old?.caption ? { caption: old.caption } : {}),
    ...(seamless ? { seamless: true } : {}),
    ...(old ? { aiEditAt: now } : {}),
  };
  saveCampaign(c);
  return { design: id, renders: await renderDesign(campaign, id) };
}

export interface SlidePatch {
  adjust?: Record<string, LayerAdjust | null> | undefined;
  props?: Record<string, string> | undefined;
  images?: Slide['images'] | undefined;
  css?: string | undefined;
  background?: string | undefined;
  backgroundTint?: string | undefined;
  component?: string | undefined;
  /** Merge per field and per key; null removes the style of that field. */
  style?: Record<string, FieldStyle | null> | undefined;
  /** Brand colors / fonts of this slide only; null removes them. */
  theme?: ThemeOverride | null | undefined;
  /** The whole list of extra texts (replaces the old one). */
  texts?: ExtraText[] | undefined;
}

const short = (v: string): string => (v.length > 70 ? `${v.slice(0, 67)}…` : v);
const styleWords = (s: FieldStyle): string => Object.entries(s).map(([k, v]) => `${k} ${String(v)}`).join(', ');
const themeWords = (t: ThemeOverride): string =>
  [...Object.entries(t.colors ?? {}).map(([k, v]) => `${k} ${v}`), ...Object.entries(t.fonts ?? {}).map(([k, v]) => `${k} font ${v}`)].join(', ');

/** Put a manual change in words in `pendingManual` (the next tool result tells the AI once). */
function noteManual(d: Design, key: string, slide: number, change: string, now: string): void {
  d.pendingManual = { ...(d.pendingManual ?? {}), [key]: { slide, layer: key.split(':')[1] ?? '', adjust: null, at: now, change } };
}

/**
 * Change one slide without writing it again. `adjust` values merge per layer
 * (null removes the adjustment of that layer). `source` "editor" marks a manual edit
 * and keeps it in `pendingManual` until the AI sees it.
 */
export function patchSlide(campaign: string, design: string, slideNo: number, patch: SlidePatch, source: 'ai' | 'editor'): Slide {
  const { campaign: c, design: d } = getDesign(campaign, design);
  const slide = d.slides[slideNo - 1];
  if (!slide) throw new Error(`Design ${design} has ${d.slides.length} slide(s), not ${slideNo}`);
  const adjust: Record<string, LayerAdjust> = { ...(slide.adjust ?? {}) };
  const now = new Date().toISOString();
  for (const [id, a] of Object.entries(patch.adjust ?? {})) {
    if (!LAYER_ID.test(id)) throw new Error(`Bad layer id "${id}"`);
    if (source === 'ai' && adjust[id]?.locked && (a === null || ['x', 'y', 'scale', 'rotate', 'hidden'].some((k) => k in a))) {
      throw new Error(`Layer "${id}" is locked by the user in the editor: do not move it (ask the user to unlock it).`);
    }
    if (a === null) delete adjust[id];
    else adjust[id] = { ...(adjust[id] ?? {}), ...a };
    if (source === 'editor') {
      d.pendingManual = { ...(d.pendingManual ?? {}), [`${slideNo}:${id}`]: { slide: slideNo, layer: id, adjust: adjust[id] ?? null, at: now } };
    }
  }
  const style: Record<string, FieldStyle> = { ...(slide.style ?? {}) };
  for (const [k, v] of Object.entries(patch.style ?? {})) {
    if (v === null) delete style[k];
    else {
      // A key set to null / '' in the patch removes that key only.
      const merged: Record<string, unknown> = { ...(style[k] ?? {}) };
      for (const [sk, sv] of Object.entries(v)) { if (sv === null || sv === '') delete merged[sk]; else merged[sk] = sv; }
      style[k] = merged as FieldStyle;
    }
  }
  let theme = slide.theme;
  if (patch.theme === null) theme = undefined;
  else if (patch.theme) theme = { colors: { ...(slide.theme?.colors ?? {}), ...(patch.theme.colors ?? {}) }, fonts: { ...(slide.theme?.fonts ?? {}), ...(patch.theme.fonts ?? {}) } };
  const { style: _s, theme: _t, ...rest } = slide;
  const next = checkSlide({
    ...rest,
    ...(patch.component ? { component: patch.component } : {}),
    adjust,
    props: { ...(slide.props ?? {}), ...(patch.props ?? {}) },
    ...(patch.images !== undefined ? { images: patch.images } : {}),
    ...(patch.texts !== undefined ? { texts: patch.texts } : {}),
    ...(patch.css !== undefined ? { css: patch.css } : {}),
    ...(patch.background !== undefined ? { background: patch.background } : {}),
    ...(patch.backgroundTint !== undefined ? { backgroundTint: patch.backgroundTint } : {}),
    ...(Object.keys(style).length ? { style } : {}),
    ...(theme ? { theme } : {}),
  });
  if (source === 'editor') {
    for (const [k, v] of Object.entries(patch.props ?? {})) {
      noteManual(d, `${slideNo}:text-${k}`, slideNo, v.startsWith('/') || /^[a-z]:[\\/]/i.test(v) || v.startsWith('data:')
        ? `photo "${k}" replaced by the user (${v.startsWith('data:') ? 'pasted image' : v})` : `text "${k}" set to "${short(v)}"`, now);
    }
    for (const [k, v] of Object.entries(patch.style ?? {})) {
      const st = next.style?.[k];
      noteManual(d, `${slideNo}:style-${k}`, slideNo, v === null || !st ? `style of "${k}" reset` : `style of "${k}": ${styleWords(st)}`, now);
    }
    if (patch.theme !== undefined) noteManual(d, `${slideNo}:theme`, slideNo, next.theme ? `brand look of this slide: ${themeWords(next.theme)}` : 'slide brand look reset', now);
    if (patch.texts !== undefined) {
      noteManual(d, `${slideNo}:texts`, slideNo, next.texts?.length
        ? `extra texts on top: ${next.texts.map((x, i) => `text-${i + 1} "${short(x.text)}" at ${x.x ?? 80},${x.y ?? 80}`).join('; ')}`
        : 'extra texts removed', now);
    }
    if (patch.images !== undefined) {
      noteManual(d, `${slideNo}:images`, slideNo, next.images?.length ? `extra pictures on top: ${next.images.length} (logo / sticker)` : 'extra pictures removed', now);
    }
    if (patch.background !== undefined) noteManual(d, `${slideNo}:background`, slideNo, `background set to ${short(patch.background)}`, now);
  }
  d.slides[slideNo - 1] = next;
  d.updatedAt = now;
  if (source === 'editor') d.manualEditAt = now;
  else d.aiEditAt = now;
  saveCampaign(c);
  return next;
}

const describe = (e: { slide: number; layer: string; adjust: LayerAdjust | null; change?: string | undefined }): string => {
  if (e.change) return `${e.slide ? `slide ${e.slide}` : 'whole design'}: ${e.change}`;
  if (!e.adjust) return `slide ${e.slide}: "${e.layer}" reset to its original place`;
  const a = e.adjust;
  const bits = [
    a.x || a.y ? `moved ${a.x ?? 0},${a.y ?? 0} px` : '',
    a.scale && a.scale !== 1 ? `scale ${a.scale}` : '',
    a.rotate ? `turned ${a.rotate}°` : '',
    a.hidden ? 'hidden' : '',
    a.opacity != null && a.opacity !== 1 ? `opacity ${a.opacity}` : '',
    a.z != null ? (a.z > 0 ? 'brought to the front' : 'sent to the back') : '',
    a.locked ? 'LOCKED by the user (never move it)' : '',
  ].filter(Boolean);
  return `slide ${e.slide}: "${e.layer}" ${bits.join(', ') || 'back to normal'}`;
};

/**
 * Manual edits made in the editor since the AI last saw this campaign, as short lines.
 * Reading them clears them: each edit is told to the AI once, in the next tool result.
 */
export function takeManualEdits(campaign: string): string[] {
  const c = getCampaign(campaign);
  const lines: string[] = [];
  let changed = false;
  for (const [id, d] of Object.entries(c.designs)) {
    const edits = Object.values(d.pendingManual ?? {});
    if (!edits.length) continue;
    lines.push(...edits.sort((a, b) => a.slide - b.slide).map((e) => `design ${id}, ${describe(e)}`));
    delete d.pendingManual;
    changed = true;
  }
  if (changed) saveCampaign(c);
  return lines;
}

/** The AI changed this design (manage_slides…): the editor must not save a change made on an older view. */
export function markAiEdit(campaign: string, design: string): void {
  const { campaign: c, design: d } = getDesign(campaign, design);
  d.aiEditAt = new Date().toISOString();
  saveCampaign(c);
}

/**
 * The editor sends the last AI change it knows (`base`). When the AI changed the design after that, the change
 * was made on an old view: refuse it (the editor shows the AI version and offers to apply the change on top).
 */
export function checkEditorBase(campaign: string, design: string, base: string | undefined): void {
  if (base === undefined) return;
  const d = getDesign(campaign, design).design;
  if ((d.aiEditAt ?? '') !== base) throw new EditConflict();
}
export class EditConflict extends Error {
  constructor() { super('The AI changed this design while you were editing.'); }
}

/** Carousel order: `order` is the new list of old slide numbers (1-based), e.g. [2, 1, 3]. Can drop slides. */
export function reorderSlides(campaign: string, design: string, order: number[]): Design {
  const { campaign: c, design: d } = getDesign(campaign, design);
  if (!order.length || new Set(order).size !== order.length || order.some((n) => !d.slides[n - 1])) {
    throw new Error(`order must list existing slide numbers once (1-${d.slides.length})`);
  }
  d.slides = order.map((n) => d.slides[n - 1] as Slide);
  delete d.pendingManual;   // the slide numbers changed: the AI reads the design again
  d.updatedAt = new Date().toISOString();
  d.manualEditAt = d.updatedAt;
  saveCampaign(c);
  return d;
}

/** Brand colors / fonts for the whole design (null removes them). */
export function setDesignTheme(campaign: string, design: string, theme: ThemeOverride | null, source: 'ai' | 'editor'): Design {
  const { campaign: c, design: d } = getDesign(campaign, design);
  const clean = theme ? cleanTheme(theme) : null;
  if (clean && (clean.colors || clean.fonts)) d.theme = clean;
  else delete d.theme;
  const now = new Date().toISOString();
  d.updatedAt = now;
  if (source === 'editor') {
    d.manualEditAt = now;
    noteManual(d, '0:design-theme', 0, d.theme ? `brand look of the whole design: ${themeWords(d.theme)}` : 'design brand look reset to the brand', now);
  } else d.aiEditAt = now;
  saveCampaign(c);
  return d;
}

/** Components that can carry a design to another format: same category, that format. */
export function variantComponents(component: string, format: FormatId): string[] {
  const from = getComponent(component, componentDirs());
  return listComponents(componentDirs()).filter((c) => c.format === format && c.category === from.category).map((c) => c.id);
}

export type VariantMode = 'template' | 'adapt' | 'auto';

/** Extra texts and pictures keep their place in proportion when the canvas changes size. */
type Box = { w: number; h: number };
function placeOnCanvas<T extends { x?: number | undefined; y?: number | undefined; w?: number | undefined }>(list: T[] | undefined, a: Box, b: Box): T[] | undefined {
  if (!list) return undefined;
  const k = Math.min(b.w / a.w, b.h / a.h);
  return list.map((x) => ({
    ...structuredClone(x),
    ...(x.x != null ? { x: Math.round((x.x * b.w) / a.w) } : {}),
    ...(x.y != null ? { y: Math.round((x.y * b.h) / a.h) } : {}),
    ...(x.w != null ? { w: Math.round(x.w * k) } : {}),
  }));
}

/**
 * The same design in another format, as a new design, with the same texts, photos, field styles and colors.
 * mode "template": for each slide a component of the same category in that format (throws when there is none).
 * mode "adapt": the same component on the new canvas (the layouts are flexible; the automatic review tells
 * what does not fit). mode "auto": a template when there is one, else adapt. Moves are not kept.
 */
export function makeVariant(campaign: string, design: string, format: FormatId, mode: VariantMode = 'template'): { design: string; slides: number; adapted: number[] } {
  if (!isFormat(format)) throw new Error('format: use 9:16, 4:5, 1:1 or 16:9');
  const c = getCampaign(campaign);
  if (c.archived) throw new Error(`Campaign "${campaign}" is closed.`);
  const d = getDesign(campaign, design).design;
  const adapted: number[] = [];
  const slides = d.slides.map((s, i) => {
    const comp = getComponent(s.component, componentDirs());
    // Extra texts and pictures live in the coordinates of the page: the canvas, or the bigger one of an adapted template.
    const space = (c: { format: FormatId }, f: FormatId): Box => (c.format === f ? FORMATS[f] : adaptBox(c.format, f));
    const from = space(comp, s.format ?? comp.format);
    const target = mode === 'adapt' ? undefined : comp.format === format ? comp.id : variantComponents(s.component, format)[0];
    if (!target && mode === 'template') throw new Error(`Slide ${i + 1}: no "${comp.category}" template in ${format}. Ask the AI to make this format (or install one from the gallery).`);
    if (!target) adapted.push(i + 1);
    const t = target ? getComponent(target, componentDirs()) : comp;
    const keys = new Set([...t.params.map((p) => p.key), 'brand', 'brandLogo']);
    const pick = <T>(rec: Record<string, T> | undefined): Record<string, T> => Object.fromEntries(Object.entries(rec ?? {}).filter(([k]) => keys.has(k)));
    const out: Slide = { component: t.id, props: pick(s.props), ...(t.format !== format ? { format } : {}) };
    const style = pick(s.style);
    if (Object.keys(style).length) out.style = style;
    for (const k of ['background', 'backgroundTint', 'theme'] as const) if (s[k] !== undefined) (out as unknown as Record<string, unknown>)[k] = structuredClone(s[k]);
    const to = space(t, format);
    const texts = placeOnCanvas(s.texts, from, to);
    const images = placeOnCanvas(s.images, from, to);
    if (texts) out.texts = texts;
    if (images) out.images = images;
    return checkSlide(out);
  });
  const id = nextDesignId(c);
  const now = new Date().toISOString();
  c.designs[id] = {
    slides, createdAt: now, updatedAt: now, variantOf: design, origin: 'variant', note: `${format} version of ${design}`,
    ...(d.caption ? { caption: d.caption } : {}), ...(d.theme ? { theme: structuredClone(d.theme) } : {}), ...(d.seamless ? { seamless: true } : {}),
  };
  saveCampaign(c);
  return { design: id, slides: slides.length, adapted };
}

export interface DesignSnapshot {
  slides: Slide[];
  theme?: ThemeOverride | null | undefined;
}

/** Undo / redo of the editor: put back an earlier version of the slides (same number or not). */
export function restoreDesign(campaign: string, design: string, snap: DesignSnapshot): Design {
  const { campaign: c, design: d } = getDesign(campaign, design);
  if (!Array.isArray(snap.slides) || !snap.slides.length || snap.slides.length > 10) throw new Error('slides: 1 to 10 slides');
  d.slides = snap.slides.map(checkSlide);
  const theme = snap.theme ? cleanTheme(snap.theme) : null;
  if (theme && (theme.colors || theme.fonts)) d.theme = theme;
  else delete d.theme;
  const now = new Date().toISOString();
  delete d.pendingManual;
  d.updatedAt = now;
  d.manualEditAt = now;
  noteManual(d, '0:restore', 0, 'the user went back to an earlier version in the editor (undo/redo): read the design again with get_design before you change it', now);
  saveCampaign(c);
  return d;
}

export function duplicateSlide(campaign: string, design: string, slideNo: number): Design {
  const { campaign: c, design: d } = getDesign(campaign, design);
  const s = d.slides[slideNo - 1];
  if (!s) throw new Error(`No slide ${slideNo}`);
  if (d.slides.length >= 10) throw new Error('Max 10 slides in one design');
  d.slides.splice(slideNo, 0, structuredClone(s));
  d.updatedAt = new Date().toISOString();
  saveCampaign(c);
  return d;
}

/** How a new carousel slide starts: a copy of a slide, the same layout with sample texts, or another template. */
export type NewSlide = { from: 'copy' } | { from: 'layout' } | { from: 'template'; component: string };

/**
 * A new slide right after slide `after` (the editor "+ Slide"). `layout` keeps the template, photos, background
 * and brand look of that slide, with the sample texts of the template to write over (an empty text would leave
 * nothing to click). `template` uses another template of the same format, with the texts and photos of that slide.
 */
export function addSlide(campaign: string, design: string, after: number, how: NewSlide, source: 'ai' | 'editor' = 'editor'): Design {
  const { campaign: c, design: d } = getDesign(campaign, design);
  const s = d.slides[after - 1];
  if (!s) throw new Error(`No slide ${after}`);
  if (d.slides.length >= 10) throw new Error('Max 10 slides in one design');
  let next: Slide;
  if (how.from === 'copy') next = structuredClone(s);
  else {
    const from = getComponent(s.component, componentDirs());
    const keep = <K extends 'background' | 'backgroundTint' | 'theme' | 'format'>(k: K): Partial<Slide> => (s[k] !== undefined ? { [k]: structuredClone(s[k]) } : {});
    const brandProps = Object.fromEntries(Object.entries(s.props ?? {}).filter(([k]) => k === 'brand' || k === 'brandLogo'));
    if (how.from === 'layout') {
      const props: Record<string, string> = { ...brandProps };
      for (const p of from.params) {
        if (['brand', 'brandLogo', 'index', 'total'].includes(p.key)) continue;   // the brand, and filled automatically
        props[p.key] = p.type === 'image' || !p.example ? (s.props?.[p.key] ?? '') : p.example;
      }
      next = checkSlide({ component: s.component, props, ...keep('background'), ...keep('backgroundTint'), ...keep('theme'), ...keep('format') });
    } else {
      const t = getComponent(how.component, componentDirs());
      const fmt = s.format ?? from.format;
      if (t.format !== fmt) throw new Error(`The template "${t.name}" is ${t.format}; this design is ${fmt}. Pick a ${fmt} template.`);
      const props = mapFields(from.params, s.props ?? {}, [...t.params, { key: 'brand' }, { key: 'brandLogo', type: 'image' }]);
      next = checkSlide({ component: t.id, props, ...keep('background'), ...keep('backgroundTint'), ...keep('theme') });
    }
  }
  d.slides.splice(after, 0, next);
  const now = new Date().toISOString();
  d.updatedAt = now;
  if (source === 'editor') {
    delete d.pendingManual;   // the slide numbers after it moved: the AI reads the design again
    d.manualEditAt = now;
    const what = how.from === 'copy' ? `a copy of slide ${after}` : how.from === 'layout' ? `the layout of slide ${after} with sample texts` : `the template ${how.component}`;
    noteManual(d, '0:slides', 0, `the user added slide ${after + 1} (${what}); slide numbers after it moved: read the design again with get_design before you change it`, now);
  }
  saveCampaign(c);
  return d;
}

/** Remove one slide of a carousel (a design keeps at least one). */
export function removeSlide(campaign: string, design: string, slideNo: number, source: 'ai' | 'editor' = 'editor'): Design {
  const d0 = getDesign(campaign, design).design;
  if (!d0.slides[slideNo - 1]) throw new Error(`No slide ${slideNo}`);
  if (d0.slides.length < 2) throw new Error('A design keeps at least one slide');
  reorderSlides(campaign, design, d0.slides.map((_, i) => i + 1).filter((n) => n !== slideNo));
  if (source === 'editor') {
    const { campaign: c, design: d } = getDesign(campaign, design);
    noteManual(d, '0:slides', 0, `the user removed slide ${slideNo}; slide numbers after it moved: read the design again with get_design before you change it`, d.updatedAt ?? new Date().toISOString());
    saveCampaign(c);
  }
  return getDesign(campaign, design).design;
}

export function setCaption(campaign: string, design: string, caption: string): Design {
  const { campaign: c, design: d } = getDesign(campaign, design);
  d.caption = String(caption).slice(0, 2200);   // Instagram limit
  d.updatedAt = new Date().toISOString();
  saveCampaign(c);
  return d;
}

export async function layersOf(campaign: string, design: string, slideNo: number): Promise<LayerReport> {
  const { design: d } = getDesign(campaign, design);
  const slide = d.slides[slideNo - 1];
  if (!slide) throw new Error(`Design ${design} has ${d.slides.length} slide(s), not ${slideNo}`);
  return inspectLayers(slide, { skin: campaignSkin(campaign).skin, componentDirs: componentDirs(), position: positionOf(d, slideNo - 1), theme: d.theme });
}

/** Fields that mean the same thing in different templates (first = most usual name). */
const FIELD_ROLES: string[][] = [
  ['title', 'name', 'headline'], ['subtitle', 'sub', 'subheadline'], ['kicker', 'eyebrow', 'tag'], ['text', 'body', 'description', 'quote'],
  ['image', 'photo', 'hero_image', 'heroImage'], ['cta', 'link', 'button'], ['price'], ['oldPrice'], ['badge', 'pill', 'stamp'],
  ['discount'], ['footnote', 'note'], ['brand'], ['brandLogo'],
];

/**
 * Texts and photos of one template → the fields of another: the same key first, then a field with the same
 * meaning (title ↔ name ↔ headline, image ↔ photo…). A photo never goes into a text field, or the other way.
 */
export function mapFields(from: { key: string; type?: 'text' | 'image' | undefined }[], props: Record<string, string>, to: { key: string; type?: 'text' | 'image' | undefined }[]): Record<string, string> {
  const kind = (list: typeof from, k: string): string => list.find((p) => p.key === k)?.type ?? (k === 'brandLogo' ? 'image' : 'text');
  const out: Record<string, string> = {};
  const used = new Set<string>();
  const give = (target: string, source: string): void => { out[target] = props[source] ?? ''; used.add(source); };
  for (const p of to) if (props[p.key] && kind(from, p.key) === kind(to, p.key)) give(p.key, p.key);
  for (const p of to) {
    if (out[p.key] !== undefined) continue;
    const role = FIELD_ROLES.find((r) => r.includes(p.key));
    const source = role?.find((k) => props[k] && !used.has(k) && kind(from, k) === kind(to, p.key));
    if (source) give(p.key, source);
  }
  return out;
}

/**
 * A gallery (or any) template applied to a design, as a new version: each slide (or only `slideNo`) uses the
 * template, with its texts and photos moved to the matching fields. Moves and field styles do not carry over
 * (another layout); brand look, background and extra texts / pictures do.
 */
export function applyTemplate(campaign: string, design: string, component: string, slideNo?: number): { design: string } {
  const c = getCampaign(campaign);
  const d = getDesign(campaign, design).design;
  const t = getComponent(component, componentDirs());
  const slides = d.slides.map((s, i) => {
    if (slideNo && slideNo !== i + 1) return structuredClone(s);
    const from = getComponent(s.component, componentDirs());
    const out: Slide = { component: t.id, props: mapFields(from.params, s.props ?? {}, [...t.params, { key: 'brand' }, { key: 'brandLogo', type: 'image' }]) };
    for (const k of ['background', 'backgroundTint', 'theme', 'texts', 'images'] as const) if (s[k] !== undefined) (out as unknown as Record<string, unknown>)[k] = structuredClone(s[k]);
    return checkSlide(out);
  });
  const id = nextDesignId(c);
  const now = new Date().toISOString();
  c.designs[id] = {
    slides, createdAt: now, updatedAt: now, origin: 'gallery', copyOf: design, note: `${design} with the template ${t.code ?? t.id}`,
    ...(d.caption ? { caption: d.caption } : {}), ...(d.theme ? { theme: structuredClone(d.theme) } : {}),
  };
  saveCampaign(c);
  return { design: id };
}

/** Which picture of a slide: a template field, the background or extra picture n (1, 2…). */
export type SlidePart = { field: string } | { background: true } | { image: number };

/**
 * The picture that a part of a slide shows, as bytes (the editor "Crop" opens it). Only pictures of that slide:
 * a local file, a brand picture or a data: image. Icons, colors and web addresses are refused.
 */
export function slidePicture(campaign: string, design: string, slideNo: number, part: SlidePart): { data: Buffer; type: string } {
  const slide = getDesign(campaign, design).design.slides[slideNo - 1];
  if (!slide) throw new Error(`No slide ${slideNo}`);
  const skin = campaignSkin(campaign).skin;
  let value = '';
  if ('field' in part) {
    value = slide.props?.[part.field] ?? '';
    if (!value && part.field === 'brandLogo') value = (darkBrand(skin) && skin.logoLight) || skin.logo || '';
  } else if ('background' in part) value = slide.background ?? '';
  else value = slide.images?.[part.image - 1]?.src ?? '';
  value = value.trim();
  if (!value) throw new Error('This part has no picture');
  if (value.startsWith('icon:')) throw new Error('Icons cannot be cropped');
  const uri = imageToDataUri(resolveBrandRef(value, skin));
  const m = /^data:(image\/(?:png|jpeg|webp|gif|avif|svg\+xml));base64,(.*)$/is.exec(uri);
  if (!m?.[1] || m[2] == null) throw new Error(/^https:/i.test(uri) ? 'This picture is on the internet: download it and add it again to crop it' : 'This part has no picture');
  return { data: Buffer.from(m[2], 'base64'), type: m[1].toLowerCase() };
}
