// Slide → one complete HTML document, ready for the browser. No browser here:
// this part is pure and fast to test.
//
// `adjust` keys are the data-layer-id values of the component. They are what the
// visual editor moves and scales.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { escapeHtml, fillTemplate, getComponent, BUILTIN_DIR } from './components.js';
import { luminance, parseHex, themeCss } from './theme.js';
import { resolveIconRef } from './icons.js';
import { FONT_HOSTS } from './hosts.js';
import { adjustCss, annotateFields, extraTextStyle, fieldStyleCss, fontImportCss, mergeTheme, textFonts, usedFonts } from './style.js';
import type { Component, ExtraImage, ExtraText, FormatId, Skin, Slide, ThemeOverride } from '../types.js';

export const FORMATS: Record<FormatId, { w: number; h: number; label: string }> = {
  '9:16': { w: 1080, h: 1920, label: 'Vertical: story, reel, status' },
  '4:5': { w: 1080, h: 1350, label: 'Instagram post and carousel' },
  '1:1': { w: 1080, h: 1080, label: 'Square post' },
  '16:9': { w: 1920, h: 1080, label: 'Horizontal: YouTube cover, web banner' },
};

/**
 * A template made for one format, shown on another canvas ("adapt"): it is laid out on a bigger canvas with
 * the shape of the new format that holds the whole original one, then scaled down to the real size. So
 * nothing is cut (the template keeps its heights) and the parts reflow to the new shape.
 * k = 1: the new canvas is already big enough (for example 4:5 → 9:16): no scaling.
 */
export function adaptBox(from: FormatId, to: FormatId): { w: number; h: number; k: number } {
  const a = FORMATS[from], b = FORMATS[to];
  const k = Math.max(1, a.w / b.w, a.h / b.h);
  return { w: Math.round(b.w * k), h: Math.round(b.h * k), k: Math.round(k * 10000) / 10000 };
}

export function isFormat(f: unknown): f is FormatId {
  return typeof f === 'string' && Object.hasOwn(FORMATS, f);
}

export function formatSize(format: unknown): { w: number; h: number; label: string } {
  if (!isFormat(format)) throw new Error(`Unknown format "${String(format)}". Use one of: ${Object.keys(FORMATS).join(', ')}`);
  return FORMATS[format];
}

const IMAGE_MIME: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.avif': 'image/avif', '.svg': 'image/svg+xml',
};

// The browser page cannot open local files (that is on purpose), so a local
// image goes inside the page as a data: URI. Only image files: a value can
// never make the page read another type of file.
export function imageToDataUri(value: unknown): string {
  const v = String(value ?? '').trim();
  if (!v || /^(https:|data:image\/)/i.test(v)) return v;
  // Another URL (http:, ftp:…) is not a local file: the page blocks it.
  if (/^[a-z][a-z0-9+.-]+:/i.test(v) && !/^(file:|[a-z]:[\\/])/i.test(v)) return v;
  const file = /^file:/i.test(v) ? fileURLToPath(v) : v;
  const mime = IMAGE_MIME[path.extname(file).toLowerCase()];
  if (!mime) return v;    // ordinary text, not an image
  if (!fs.existsSync(file)) throw new Error(`Image not found: ${file}`);
  return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
}

export { LAYER_ID, adjustCss } from './style.js';
const num = (v: unknown, d: number): number =>
  (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) / 100 : d);
const clamp01 = (v: unknown): number => Math.min(1, Math.max(0, num(v, 1)));
// Text that goes into a <style> or an attribute must not close it.
const safeCss = (s: unknown): string => String(s ?? '').replace(/<\/?\s*style/gi, '').replace(/</g, '');
const safeValue = (s: unknown): string => String(s ?? '').replace(/[;{}<>"]/g, '');

// The skin becomes the full --pp-* variable set (see theme.ts). Only parsed hex colors and
// plain font names get in, so a skin value can never close the CSS rule.
export const skinCss = (skin?: Skin): string => themeCss(skin);

export function imagesHtml(images: ExtraImage[] | undefined, skin?: Skin, colors: Skin | undefined = skin): string {
  if (!Array.isArray(images)) return '';
  return images.filter((l) => l && typeof l.src === 'string' && l.src.trim()).map((l) => ({ ...l, icon: l.src.trim().startsWith('icon:'), src: resolveImageRef(l.src.trim(), skin, colors) })).map((l, i) => {
    const style = [
      'position:absolute', `left:${num(l.x, 0)}px`, `top:${num(l.y, 0)}px`, `width:${Math.max(4, num(l.w, 300))}px`,
      Number(l.h) > 0 ? `height:${num(l.h, 0)}px` : 'height:auto',
      `object-fit:${l.fit === 'cover' ? 'cover' : 'contain'}`, `border-radius:${Math.max(0, num(l.radius, 0))}px`,
      `opacity:${clamp01(l.opacity)}`, 'z-index:50',
      num(l.rotate, 0) ? `rotate:${num(l.rotate, 0)}deg` : '',
      l.shadow ? 'box-shadow:0 18px 40px rgba(0,0,0,.45)' : '',
    ].filter(Boolean).join(';');
    return `<img data-layer-id="image-${i + 1}" data-layer-name="${l.icon ? 'Icon' : 'Image'} ${i + 1}" src="${imageToDataUri(l.src).replace(/"/g, '%22')}" style="${style}">`;
  }).join('\n');
}

/** Extra texts: escaped, with *accent* and | new lines like a rich field. */
export function textsHtml(texts: ExtraText[] | undefined): string {
  if (!Array.isArray(texts)) return '';
  return texts.filter((t) => t && typeof t.text === 'string').map((t, i) => {
    const body = escapeHtml(t.text).replace(/\*([^*]+)\*/g, '<em style="font-style:normal;color:var(--pp-accent-text)">$1</em>').replace(/\s*\|\s*/g, '<br>');
    return `<div data-layer-id="text-${i + 1}" data-layer-name="Text ${i + 1}" data-pp-extra="${i}" style="${extraTextStyle(t).replace(/"/g, '')}">${body}</div>`;
  }).join('\n');
}

// seamless: one wide photo crosses all the slides of a carousel (each slide shows its part).
function backgroundCss(bg: string | undefined, tint: string | undefined, seamless?: { index: number; total: number; width: number }): string {
  if (bg == null || bg === '') return '';
  const raw = String(bg).trim();
  const uri = imageToDataUri(raw);
  if (!/^(https:|data:image\/)/i.test(uri)) return `html, body { background: ${safeValue(raw)} !important; }`;
  const scrim = tint ? `linear-gradient(${safeValue(tint)}, ${safeValue(tint)}), ` : '';
  const place = seamless && seamless.total > 1
    ? `${-(seamless.index - 1) * seamless.width}px 0 / ${seamless.total * seamless.width}px 100%`
    : 'center/cover';
  return `html, body { background: ${scrim}url("${uri.replace(/"/g, '%22')}") ${place} no-repeat, #000 !important; }`;
}

/** The background of the brand is dark: the light logo reads better there. */
export function darkBrand(skin?: Skin): boolean {
  const bg = parseHex(skin?.colors?.background ?? '');
  return !!bg && luminance(bg) < 0.25;
}

/**
 * "brand:logo", "brand:logo-light" and "brand:<asset id>" → the file of the brand. The AI and the editor use
 * these names, so a design follows the brand (a new logo shows everywhere). Unknown name → empty (no image).
 */
/** brand:… → the brand file; icon:<name>[:<color>] → the icon in that color (a token of `colors`, the brand by default). */
export function resolveImageRef(value: string, skin?: Skin, colors: Skin | undefined = skin): string {
  return value.startsWith('icon:') ? resolveIconRef(value, colors) : resolveBrandRef(value, skin);
}

export function resolveBrandRef(value: string, skin?: Skin): string {
  if (!value.startsWith('brand:')) return value;
  const id = value.slice(6).trim();
  if (id === 'logo') return skin?.logo ?? '';
  if (id === 'logo-light') return skin?.logoLight ?? skin?.logo ?? '';
  return skin?.assets?.find((a) => a.id === id)?.file ?? '';
}

// Fields that come from the skin when the slide does not give them. On a dark brand background the light logo is used.
const skinProps = (skin?: Skin): Record<string, string> => ({
  brand: skin?.handle || skin?.name || '', brandLogo: (darkBrand(skin) && skin?.logoLight) || skin?.logo || '',
});

export interface ComposeOptions {
  skin?: Skin | undefined;
  componentDirs?: string[] | undefined;
  /** Place of the slide in a carousel: fills `index` / `total` fields that the slide does not give. */
  position?: { index: number; total: number; seamless?: boolean | undefined } | undefined;
  /** Brand colors / fonts of the design (the slide theme goes on top). */
  theme?: ThemeOverride | undefined;
  /**
   * Editor preview: leave out the parts the editor draws live (layer moves, field styles, design and
   * slide theme). The editor adds them with the same functions of style.ts.
   */
  live?: boolean | undefined;
}

const plainLength = (v: string): number => v.replace(/[*|]/g, ' ').replace(/\s+/g, ' ').trim().length;

/**
 * Elastic text: for each text field, --pp-fit-<key> is a size factor from its length
 * (area grows with the number of characters, so the factor is sqrt(reference / length)).
 * A component writes font-size: calc(120px * var(--pp-fit-title, 1)), and a title of
 * 3 words or of 10 words both fit, in the PNG and in the editor preview (no JavaScript).
 */
export function fitCss(props: Record<string, string>, reference = 22): string {
  const vars = Object.entries(props)
    .filter(([k, v]) => /^[A-Za-z]\w*$/.test(k) && v && !v.startsWith('data:') && !/^https?:/.test(v))
    .map(([k, v]) => `--pp-fit-${k}: ${Math.min(1.4, Math.max(0.62, Math.sqrt(reference / Math.max(1, plainLength(v))))).toFixed(3)};`);
  return vars.length ? `:root { ${vars.join(' ')} }` : '';
}

export interface ComposedSlide {
  html: string;
  width: number;
  height: number;
  format: FormatId;
  component: Component;
  /** Web servers this page may load from; null = any https server (a template of the user or a built-in one). */
  hosts: string[] | null;
}

/** The servers of the https addresses in the data of the user (photos, background, logo…). */
function hostsIn(...data: unknown[]): string[] {
  const out = new Set<string>();
  for (const m of JSON.stringify(data).matchAll(/https:\/\/[^\s"'()<>\\]+/gi)) {
    try { out.add(new URL(m[0]).host); } catch { /* not an address */ }
  }
  return [...out];
}

/** Content-Security-Policy sources for the servers of a slide. */
export const cspHosts = (hosts: string[] | null): string => (hosts ? hosts.map((h) => `https://${h}`).join(' ') : 'https:');

export function composeSlide(slide: Slide, { skin: baseSkin, componentDirs = [BUILTIN_DIR], position, theme, live }: ComposeOptions = {}): ComposedSlide {
  if (!slide || !slide.component) throw new Error('The slide needs a "component" id');
  const comp = getComponent(slide.component, componentDirs);
  const format = slide.format || comp.format;
  const { w, h } = formatSize(format);
  const box = format === comp.format ? { w, h, k: 1 } : adaptBox(comp.format, format);

  const skin = live ? baseSkin : mergeTheme(baseSkin, theme, slide.theme);
  const auto: Record<string, string> = position ? { index: String(position.index), total: String(position.total) } : {};
  const props: Record<string, string> = { ...skinProps(skin), ...auto, ...(slide.props ?? {}) };
  for (const p of comp.params) {
    const v = props[p.key];
    if (p.type === 'image' && v) props[p.key] = imageToDataUri(resolveImageRef(v, baseSkin, skin));
  }
  if (props.brandLogo) props.brandLogo = imageToDataUri(resolveImageRef(props.brandLogo, baseSkin, skin));

  const extraFonts = textFonts(slide.texts);
  const fonts = fontImportCss([...new Set([...(live ? [] : usedFonts(slide.style)), ...extraFonts])].filter((f) => f !== skin?.fonts?.heading && f !== skin?.fonts?.body));
  const style = `<style id="promptpaint">
${fonts}
${skinCss(skin)}
${box.k > 1
    ? `html { width: ${w}px; height: ${h}px; margin: 0; overflow: hidden; }\nbody { width: ${box.w}px !important; height: ${box.h}px !important; margin: 0; overflow: hidden; transform: scale(${1 / box.k}); transform-origin: 0 0; }`
    : `html, body { width: ${w}px; height: ${h}px; margin: 0; overflow: hidden; }`}
img[src=""], img:not([src]) { display: none !important; }
${fitCss(props)}
${backgroundCss(slide.background ? resolveImageRef(slide.background, baseSkin, skin) : slide.background, slide.backgroundTint, position?.seamless ? { ...position, width: w } : undefined)}
${live ? '' : adjustCss(slide.adjust)}
${live ? '' : fieldStyleCss(slide.style)}
${safeCss(slide.css)}
</style>`;
  let html = fillTemplate(annotateFields(comp.html), props);
  // The editor reads the scale of an adapted template, to move parts at the speed of the mouse.
  if (box.k > 1) html = html.replace(/<html\b/i, `<html data-pp-scale="${box.k}"`);
  html = html.includes('</head>') ? html.replace('</head>', `${style}\n</head>`) : style + html;
  const extra = [imagesHtml(slide.images, baseSkin, skin), textsHtml(slide.texts)].filter(Boolean).join('\n');
  if (extra) html = html.includes('</body>') ? html.replace(/<\/body>(?![\s\S]*<\/body>)/, `${extra}\n</body>`) : html + extra;
  // A gallery template comes from other people: its page reaches only Google Fonts and the servers that the
  // slide or the brand name, so it cannot send the texts of the user anywhere.
  const hosts = comp.community ? [...new Set([...FONT_HOSTS, ...hostsIn(slide, baseSkin)])] : null;
  return { html, width: w, height: h, format, component: comp, hosts };
}
