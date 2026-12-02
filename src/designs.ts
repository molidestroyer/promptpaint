// Design operations shared by the MCP server and the visual editor.
// A design is a list of slides in a campaign (v1, v2, …). Each slide renders to one PNG.
// A design with 2+ slides is a carousel: slides get their number automatically (index/total)
// and can share one background photo (seamless).
import { inspectLayers, renderSlide, getComponent, isFormat, LAYER_ID, cleanFieldStyle, cleanTheme, type LayerReport } from './engine/index.js';
import {
  activeSkin, componentDirs, countRender, getCampaign, getDesign, nextDesignId, renderFile, saveCampaign, thumbFile,
} from './store.js';
import type { Design, FieldStyle, LayerAdjust, RenderResult, Slide, ThemeOverride } from './types.js';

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
  return out;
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
    skin: activeSkin().skin, componentDirs: componentDirs(), outFile: renderFile(campaign, design, slideNo),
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
  const id = design || nextDesignId(c);
  const now = new Date().toISOString();
  const old = c.designs[id];
  c.designs[id] = {
    slides: clean, createdAt: old?.createdAt ?? now, updatedAt: now,
    ...(note ? { note } : {}), ...(caption != null ? { caption } : old?.caption ? { caption: old.caption } : {}),
    ...(seamless ? { seamless: true } : {}),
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
    if (patch.background !== undefined) noteManual(d, `${slideNo}:background`, slideNo, `background set to ${short(patch.background)}`, now);
  }
  d.slides[slideNo - 1] = next;
  d.updatedAt = now;
  if (source === 'editor') d.manualEditAt = now;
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
  }
  saveCampaign(c);
  return d;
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
  return inspectLayers(slide, { skin: activeSkin().skin, componentDirs: componentDirs(), position: positionOf(d, slideNo - 1), theme: d.theme });
}
