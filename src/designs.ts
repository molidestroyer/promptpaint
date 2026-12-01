// Design operations shared by the MCP server and the visual editor.
// A design is a list of slides in a campaign (v1, v2, …). Each slide renders to one PNG.
import { inspectLayers, renderSlide, getComponent, isFormat, LAYER_ID, type LayerReport } from './engine/index.js';
import {
  activeSkin, componentDirs, countRender, getCampaign, getDesign, nextDesignId, renderFile, saveCampaign, thumbFile,
} from './store.js';
import type { LayerAdjust, RenderResult, Slide } from './types.js';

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
  return { ...s, props };
}

export interface RenderedSlide extends RenderResult {
  slide: number;
}

export async function renderDesign(campaign: string, design: string, { thumbnails = true } = {}): Promise<RenderedSlide[]> {
  const { design: d } = getDesign(campaign, design);
  const { skin } = activeSkin();
  const out: RenderedSlide[] = [];
  for (const [i, slide] of d.slides.entries()) {
    const n = i + 1;
    const r = await renderSlide(slide, {
      skin, componentDirs: componentDirs(), outFile: renderFile(campaign, design, n),
      thumbnail: thumbnails ? { file: thumbFile(campaign, design, n) } : undefined,
      review: true,
    });
    out.push({ ...r, slide: n });
  }
  const c = getCampaign(campaign);
  saveCampaign({ ...c, renders: c.renders + out.length });
  countRender(out.length);
  return out;
}

/** Save a new design (or replace one) and render it. */
export async function saveAndRender(campaign: string, slides: unknown[], { design, note }: { design?: string | undefined; note?: string | undefined } = {}) {
  if (!Array.isArray(slides) || !slides.length) throw new Error('Give at least one slide');
  if (slides.length > 10) throw new Error('Max 10 slides in one design');
  const clean = slides.map(checkSlide);
  const c = getCampaign(campaign);
  if (c.archived) throw new Error(`Campaign "${campaign}" is closed. Make a new campaign and reference this one.`);
  const id = design || nextDesignId(c);
  const now = new Date().toISOString();
  c.designs[id] = { slides: clean, ...(note ? { note } : {}), createdAt: c.designs[id]?.createdAt ?? now, updatedAt: now };
  saveCampaign(c);
  return { design: id, renders: await renderDesign(campaign, id) };
}

export interface SlidePatch {
  adjust?: Record<string, LayerAdjust | null> | undefined;
  props?: Record<string, string> | undefined;
  images?: Slide['images'] | undefined;
  css?: string | undefined;
  background?: string | undefined;
}

/**
 * Change one slide without writing it again. `adjust` values merge per layer
 * (null removes the adjustment of that layer). `source` "editor" marks a manual edit.
 */
export function patchSlide(campaign: string, design: string, slideNo: number, patch: SlidePatch, source: 'ai' | 'editor'): Slide {
  const { campaign: c, design: d } = getDesign(campaign, design);
  const slide = d.slides[slideNo - 1];
  if (!slide) throw new Error(`Design ${design} has ${d.slides.length} slide(s), not ${slideNo}`);
  const adjust: Record<string, LayerAdjust> = { ...(slide.adjust ?? {}) };
  for (const [id, a] of Object.entries(patch.adjust ?? {})) {
    if (!LAYER_ID.test(id)) throw new Error(`Bad layer id "${id}"`);
    if (a === null) delete adjust[id];
    else adjust[id] = { ...(adjust[id] ?? {}), ...a };
  }
  const next = checkSlide({
    ...slide,
    adjust,
    props: { ...(slide.props ?? {}), ...(patch.props ?? {}) },
    ...(patch.images !== undefined ? { images: patch.images } : {}),
    ...(patch.css !== undefined ? { css: patch.css } : {}),
    ...(patch.background !== undefined ? { background: patch.background } : {}),
  });
  d.slides[slideNo - 1] = next;
  const now = new Date().toISOString();
  d.updatedAt = now;
  if (source === 'editor') d.manualEditAt = now;
  saveCampaign(c);
  return next;
}

export async function layersOf(campaign: string, design: string, slideNo: number): Promise<LayerReport> {
  const { design: d } = getDesign(campaign, design);
  const slide = d.slides[slideNo - 1];
  if (!slide) throw new Error(`Design ${design} has ${d.slides.length} slide(s), not ${slideNo}`);
  return inspectLayers(slide, { skin: activeSkin().skin, componentDirs: componentDirs() });
}
