// Pure CSS builders shared by the engine (Node) and the visual editor (browser).
// No Node imports here: the editor loads the compiled file as a module.
//
// - adjustCss: move / scale / turn / fade / hide a data-layer-id part.
// - fieldStyleCss: the look of one field (font, size, color, fill, photo crop).
// - annotateFields: marks the element that shows {{field}} with data-pp-field, so that the
//   editor can edit the text in place and the style can target it.
// - mergeTheme: skin + design theme + slide theme.
import type { ExtraText, FieldStyle, LayerAdjust, Skin, ThemeOverride } from '../types.js';

export const LAYER_ID = /^[A-Za-z][\w-]{0,63}$/;
export const FIELD_KEY = /^[A-Za-z]\w{0,63}$/;
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const FONT = /^[A-Za-z0-9][\w ]{1,39}$/;

/** Brand tokens a color can point to: the color then follows the brand. */
export const COLOR_TOKENS: Record<string, string> = {
  primary: '--pp-primary', accent: '--pp-accent', 'accent-text': '--pp-accent-text', text: '--pp-text',
  muted: '--pp-muted', bg: '--pp-bg', surface: '--pp-surface', 'on-accent': '--pp-on-accent', 'on-primary': '--pp-on-primary',
};

/** Google Fonts the editor offers (the brand fonts are added on top). */
export const FONT_CHOICES = [
  'Outfit', 'Inter', 'Poppins', 'Montserrat', 'Raleway', 'Nunito', 'Rubik', 'Work Sans', 'Space Grotesk', 'Bricolage Grotesque',
  'Archivo Black', 'Anton', 'Bebas Neue', 'Oswald', 'Playfair Display', 'DM Serif Display', 'Fraunces', 'Lora', 'Merriweather', 'Caveat',
];

const num = (v: unknown, d: number): number =>
  (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) / 100 : d);
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export const isColor = (v: unknown): v is string => typeof v === 'string' && (HEX.test(v.trim()) || Object.hasOwn(COLOR_TOKENS, v.trim()));
export const isFont = (v: unknown): v is string => typeof v === 'string' && FONT.test(v.trim());

/** A checked color → CSS. Anything else → null (it can never close a rule). */
export function colorCss(v: unknown): string | null {
  if (!isColor(v)) return null;
  const c = v.trim();
  return HEX.test(c) ? c : `var(${COLOR_TOKENS[c]})`;
}

export function adjustCss(adjust: Record<string, LayerAdjust> | undefined): string {
  if (!adjust || typeof adjust !== 'object') return '';
  return Object.entries(adjust).filter(([id, a]) => LAYER_ID.test(id) && a).map(([id, a]) => {
    const scale = num(a.scale, 1);
    const rules = [
      `translate: ${num(a.x, 0)}px ${num(a.y, 0)}px !important`,
      `scale: ${scale > 0 ? scale : 1} !important`,
      num(a.rotate, 0) ? `rotate: ${num(a.rotate, 0)}deg !important` : '',
      a.opacity != null ? `opacity: ${clamp(num(a.opacity, 1), 0, 1)} !important` : '',
      a.hidden ? 'display: none !important' : '',
      a.z != null && Number.isFinite(Number(a.z)) ? `z-index: ${Math.round(clamp(num(a.z, 0), -50, 200))} !important` : '',
    ].filter(Boolean);
    return `[data-layer-id="${id}"] { ${rules.join('; ')}; }`;
  }).join('\n');
}

/**
 * Check a field style from the AI or the editor. Unknown keys and bad values fail with a clear message;
 * numbers are kept in a sane range.
 */
export function cleanFieldStyle(raw: unknown, field = 'field'): FieldStyle {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`style.${field} must be an object`);
  const out: FieldStyle = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === null || v === undefined || v === '') continue;
    const bad = (why: string): never => { throw new Error(`style.${field}.${k}: ${why}`); };
    switch (k) {
      case 'font': if (!isFont(v)) bad('a font name like "Poppins"'); out.font = String(v).trim(); break;
      case 'size': out.size = clamp(num(v, 40), 6, 600); break;
      case 'weight': out.weight = clamp(Math.round(num(v, 400) / 100) * 100, 100, 900); break;
      case 'align': if (v !== 'left' && v !== 'center' && v !== 'right') bad('left, center or right'); out.align = v as FieldStyle['align']; break;
      case 'lineHeight': out.lineHeight = clamp(num(v, 1.2), 0.6, 3); break;
      case 'letterSpacing': out.letterSpacing = clamp(num(v, 0), -20, 60); break;
      case 'uppercase': out.uppercase = !!v; break;
      case 'italic': out.italic = !!v; break;
      case 'color': if (!isColor(v)) bad(`a hex color (#ff5722) or a brand token (${Object.keys(COLOR_TOKENS).join(', ')})`); out.color = String(v).trim(); break;
      case 'fill': if (!isColor(v)) bad(`a hex color or a brand token (${Object.keys(COLOR_TOKENS).join(', ')})`); out.fill = String(v).trim(); break;
      case 'zoom': out.zoom = clamp(num(v, 1), 1, 5); break;
      case 'focusX': out.focusX = clamp(num(v, 50), 0, 100); break;
      case 'focusY': out.focusY = clamp(num(v, 50), 0, 100); break;
      case 'fit': if (v !== 'cover' && v !== 'contain') bad('cover or contain'); out.fit = v as FieldStyle['fit']; break;
      default: bad('unknown style key. Keys: font, size, weight, align, lineHeight, letterSpacing, uppercase, italic, color, fill, zoom, focusX, focusY, fit');
    }
  }
  return out;
}

/** Check an extra text (editor or AI). */
export function cleanExtraText(raw: unknown, i = 0): ExtraText {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`texts[${i}] must be an object with "text"`);
  const r = raw as Record<string, unknown>;
  const bad = (k: string, why: string): never => { throw new Error(`texts[${i}].${k}: ${why}`); };
  const out: ExtraText = { text: String(r.text ?? '').slice(0, 300) };
  for (const [k, v] of Object.entries(r)) {
    if (v === null || v === undefined || v === '' || k === 'text') continue;
    switch (k) {
      case 'x': case 'y': out[k] = clamp(num(v, 0), -4000, 4000); break;
      case 'w': out.w = clamp(num(v, 400), 20, 4000); break;
      case 'rotate': out.rotate = clamp(num(v, 0), -360, 360); break;
      case 'size': out.size = clamp(num(v, 48), 6, 600); break;
      case 'weight': out.weight = clamp(Math.round(num(v, 700) / 100) * 100, 100, 900); break;
      case 'font': if (!isFont(v)) bad(k, 'a font name like "Poppins"'); out.font = String(v).trim(); break;
      case 'color': case 'fill': if (!isColor(v)) bad(k, 'a hex color or a brand token'); out[k] = String(v).trim(); break;
      case 'align': if (v !== 'left' && v !== 'center' && v !== 'right') bad(k, 'left, center or right'); out.align = v as ExtraText['align']; break;
      default: bad(k, 'unknown key. Keys: text, x, y, w, font, size, weight, color, fill, align, rotate');
    }
  }
  return out;
}

/** Inline style of an extra text (all values checked: numbers, hex / token colors, font names). */
export function extraTextStyle(t: ExtraText): string {
  const color = colorCss(t.color) ?? 'var(--pp-text)';
  const fill = colorCss(t.fill);
  return [
    'position:absolute', `left:${num(t.x, 80)}px`, `top:${num(t.y, 80)}px`,
    t.w ? `width:${clamp(num(t.w, 400), 20, 4000)}px` : 'max-width:90%',
    `font-family:${isFont(t.font) ? `'${t.font.trim()}', ` : ''}var(--pp-font-heading)`,
    `font-size:${clamp(num(t.size, 56), 6, 600)}px`, `font-weight:${clamp(num(t.weight, 800), 100, 900)}`,
    `color:${color}`, fill ? `background:${fill};padding:.25em .6em;border-radius:.4em` : '',
    `text-align:${t.align === 'center' || t.align === 'right' ? t.align : 'left'}`,
    'line-height:1.1', 'z-index:60', 'white-space:pre-wrap',
    num(t.rotate, 0) ? `rotate:${num(t.rotate, 0)}deg` : '',
  ].filter(Boolean).join(';');
}

export function cleanTheme(raw: unknown): ThemeOverride {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('theme must be an object with colors and/or fonts');
  const r = raw as { colors?: Record<string, unknown>; fonts?: Record<string, unknown> };
  const out: ThemeOverride = {};
  const colors: NonNullable<ThemeOverride['colors']> = {};
  for (const [k, v] of Object.entries(r.colors ?? {})) {
    if (v === null || v === undefined || v === '') continue;
    if (!['primary', 'accent', 'background', 'text'].includes(k)) throw new Error(`theme.colors.${k}: use primary, accent, background or text`);
    if (typeof v !== 'string' || !HEX.test(v.trim())) throw new Error(`theme.colors.${k}: a hex color like #ff5722`);
    colors[k as keyof typeof colors] = v.trim().toLowerCase();
  }
  const fonts: NonNullable<ThemeOverride['fonts']> = {};
  for (const [k, v] of Object.entries(r.fonts ?? {})) {
    if (v === null || v === undefined || v === '') continue;
    if (k !== 'heading' && k !== 'body') throw new Error(`theme.fonts.${k}: use heading or body`);
    if (!isFont(v)) throw new Error(`theme.fonts.${k}: a font name like "Poppins"`);
    fonts[k] = v.trim();
  }
  if (Object.keys(colors).length) out.colors = colors;
  if (Object.keys(fonts).length) out.fonts = fonts;
  return out;
}

/** Skin with the design theme and the slide theme on top (later wins). */
export function mergeTheme(skin: Skin | undefined, ...overrides: (ThemeOverride | undefined)[]): Skin {
  const out: Skin = { ...(skin ?? { name: '' }), colors: { ...(skin?.colors ?? {}) }, fonts: { ...(skin?.fonts ?? {}) } };
  for (const o of overrides) {
    if (!o) continue;
    out.colors = { ...out.colors, ...(o.colors ?? {}) };
    out.fonts = { ...out.fonts, ...(o.fonts ?? {}) };
  }
  return out;
}

export function fieldStyleCss(style: Record<string, FieldStyle> | undefined): string {
  if (!style || typeof style !== 'object') return '';
  return Object.entries(style).filter(([k, s]) => FIELD_KEY.test(k) && s && typeof s === 'object').map(([k, s]) => {
    const color = colorCss(s.color);
    const fill = colorCss(s.fill);
    const fx = clamp(num(s.focusX, 50), 0, 100);
    const fy = clamp(num(s.focusY, 50), 0, 100);
    const photo = s.zoom != null || s.focusX != null || s.focusY != null || s.fit != null;
    const rules = [
      isFont(s.font) ? `font-family: '${s.font.trim()}', system-ui, sans-serif !important` : '',
      s.size != null ? `font-size: ${clamp(num(s.size, 40), 6, 600)}px !important` : '',
      s.weight != null ? `font-weight: ${clamp(num(s.weight, 400), 100, 900)} !important` : '',
      s.align === 'left' || s.align === 'center' || s.align === 'right' ? `text-align: ${s.align} !important; justify-content: ${s.align === 'left' ? 'flex-start' : s.align === 'right' ? 'flex-end' : 'center'} !important` : '',
      s.lineHeight != null ? `line-height: ${clamp(num(s.lineHeight, 1.2), 0.6, 3)} !important` : '',
      s.letterSpacing != null ? `letter-spacing: ${clamp(num(s.letterSpacing, 0), -20, 60)}px !important` : '',
      s.uppercase != null ? `text-transform: ${s.uppercase ? 'uppercase' : 'none'} !important` : '',
      s.italic != null ? `font-style: ${s.italic ? 'italic' : 'normal'} !important` : '',
      color ? `color: ${color} !important` : '',
      fill ? `background: ${fill} !important` : '',
      photo ? `object-fit: ${s.fit === 'contain' ? 'contain' : 'cover'} !important; object-position: ${fx}% ${fy}% !important` : '',
      s.zoom != null ? `transform-origin: ${fx}% ${fy}% !important; scale: ${clamp(num(s.zoom, 1), 1, 5)} !important` : '',
    ].filter(Boolean);
    return rules.length ? `[data-pp-field="${k}"] { ${rules.join('; ')}; }` : '';
  }).filter(Boolean).join('\n');
}

/** Fonts that a style or a theme uses, for the Google Fonts import. */
export function usedFonts(style: Record<string, FieldStyle> | undefined, ...themes: (ThemeOverride | Skin | undefined)[]): string[] {
  const set = new Set<string>();
  for (const s of Object.values(style ?? {})) if (isFont(s?.font)) set.add(s.font.trim());
  for (const t of themes) for (const f of [t?.fonts?.heading, t?.fonts?.body]) if (isFont(f)) set.add(f.trim());
  return [...set];
}

export function textFonts(texts: ExtraText[] | undefined): string[] {
  return [...new Set((texts ?? []).map((t) => t.font).filter(isFont).map((f) => f.trim()))];
}

export function fontImportCss(families: string[]): string {
  const list = families.filter(isFont);
  if (!list.length) return '';
  return `@import url('https://fonts.googleapis.com/css2?${list.map((n) => `family=${encodeURIComponent(n.trim())}:ital,wght@0,400;0,500;0,700;0,800;0,900;1,400;1,700`).join('&')}&display=swap');`;
}

/**
 * Mark each element that shows one field with data-pp-field="<field>" (and data-pp-rich for
 * *accent* | new line text, data-pp-kind="image" for a photo). Template text, before it is filled.
 * Only an element whose whole content is one {{field}}, or an <img src="{{field}}">.
 */
export function annotateFields(html: string): string {
  const text = /<([a-z][a-z0-9]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>(\s*)\{\{\s*([A-Za-z]\w*)\s*(?:\|\s*(\w+)(?::[\w-]+)?\s*)?\}\}(\s*)<\/\1\s*>/gi;
  let out = html.replace(text, (m, tag: string, attrs: string, a: string, key: string, filter: string | undefined, b: string) => {
    if (/\sdata-pp-field=/i.test(attrs) || (filter && filter !== 'rich')) return m;
    const extra = filter === 'rich' ? ' data-pp-rich=""' : '';
    return `<${tag}${attrs} data-pp-field="${key}"${extra}>${a}{{${key}${filter ? `|${filter}` : ''}}}${b}</${tag}>`;
  });
  out = out.replace(/<img\b((?:[^>"']|"[^"]*"|'[^']*')*?)\ssrc="\{\{\s*([A-Za-z]\w*)\s*\}\}"/gi, (m, attrs: string, key: string) =>
    (/\sdata-pp-field=/i.test(attrs) ? m : `<img${attrs} data-pp-field="${key}" data-pp-kind="image" src="{{${key}}}"`));
  return out;
}
