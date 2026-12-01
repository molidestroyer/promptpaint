// Skin → the full set of CSS variables that every component uses.
// The skin gives a few colors; here we derive the rest (text on accent, card surface,
// muted text, lines, shadows) so that the SAME component looks right on a light or a dark brand.
// Components never need a fallback value and never need !important patches.
import type { Skin } from '../types.js';

type RGB = [number, number, number];
const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

export function parseHex(hex: unknown): RGB | null {
  if (typeof hex !== 'string' || !HEX.test(hex.trim())) return null;
  let h = hex.trim().slice(1);
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
}

const toHex = (c: RGB): string => `#${c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** WCAG relative luminance, 0 (black) … 1 (white). */
export function luminance(c: RGB): number {
  const lin = (v: number): number => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
}

export function contrast(a: RGB, b: RGB): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

const WHITE: RGB = [255, 255, 255];
const INK: RGB = [15, 18, 28];
/** Black-ish or white text, whichever reads better on `bg`. */
const readableOn = (bg: RGB): RGB => (contrast(bg, WHITE) >= contrast(bg, INK) ? WHITE : INK);

export interface Theme {
  scheme: 'light' | 'dark';
  vars: Record<string, string>;
}

const DEFAULTS = { background: '#0b0d18', accent: '#ff5722' };
const safeFont = (s: string | undefined): string | undefined => (s && /^[\w ]{2,40}$/.test(s) ? s : undefined);

export function themeFromSkin(skin: Skin = { name: '' }): Theme {
  const c = skin.colors ?? {};
  const bg = parseHex(c.background) ?? (parseHex(DEFAULTS.background) as RGB);
  const scheme = luminance(bg) > 0.4 ? 'light' : 'dark';
  let text = parseHex(c.text) ?? readableOn(bg);
  if (contrast(text, bg) < 4.5) text = readableOn(bg);   // a bad skin text color never makes text unreadable
  const accent = parseHex(c.accent) ?? (parseHex(DEFAULTS.accent) as RGB);
  const primary = parseHex(c.primary) ?? accent;
  // Accent used AS TEXT on the background must still be readable: darken or lighten it if needed.
  // It must also read on the soft accent tint that chips and kickers use (4.5:1 = normal text).
  const soft = mix(bg, accent, scheme === 'light' ? 0.14 : 0.22);
  let accentText = accent;
  for (let i = 0; i < 14 && Math.min(contrast(accentText, bg), contrast(accentText, soft)) < 4.5; i++) {
    accentText = mix(accentText, scheme === 'light' ? INK : WHITE, 0.12);
  }
  // An accent close to the background cannot reach it: use the normal text color.
  if (Math.min(contrast(accentText, bg), contrast(accentText, soft)) < 4.5) accentText = text;
  // Muted text (small print): as soft as possible, but 5:1 on both background colors (4.5 is the minimum; gradients vary).
  const bg2 = mix(bg, scheme === 'light' ? accent : WHITE, scheme === 'light' ? 0.08 : 0.04);
  let muted = mix(text, bg, 0.4);
  for (let t = 0.4; t > 0 && Math.min(contrast(muted, bg), contrast(muted, bg2)) < 5; t -= 0.05) muted = mix(text, bg, t);
  const surface: RGB = scheme === 'light' ? WHITE : mix(bg, WHITE, 0.07);
  const f = skin.fonts ?? {};
  const heading = safeFont(f.heading) ?? 'Outfit';
  const body = safeFont(f.body) ?? heading;
  return {
    scheme,
    vars: {
      '--pp-bg': toHex(bg),
      '--pp-bg-2': toHex(bg2),
      '--pp-text': toHex(text),
      '--pp-muted': toHex(muted),
      '--pp-line': toHex(mix(text, bg, 0.82)),
      '--pp-surface': toHex(surface),
      '--pp-on-surface': toHex(readableOn(surface)),
      '--pp-primary': toHex(primary),
      '--pp-on-primary': toHex(readableOn(primary)),
      '--pp-accent': toHex(accent),
      '--pp-on-accent': toHex(readableOn(accent)),
      '--pp-accent-text': toHex(accentText),
      '--pp-accent-soft': toHex(soft),
      '--pp-shadow': scheme === 'light' ? '0 24px 60px rgba(15,23,42,.14)' : '0 30px 80px rgba(0,0,0,.55)',
      '--pp-text-shadow': scheme === 'light' ? 'none' : '0 6px 24px rgba(0,0,0,.45)',
      '--pp-font-heading': `'${heading}', system-ui, sans-serif`,
      '--pp-font-body': `'${body}', system-ui, sans-serif`,
      'color-scheme': scheme,
    },
  };
}

export function themeCss(skin?: Skin): string {
  const t = themeFromSkin(skin);
  const f = skin?.fonts ?? {};
  const families = [...new Set([safeFont(f.heading) ?? 'Outfit', safeFont(f.body) ?? safeFont(f.heading) ?? 'Outfit'])];
  const fontImport = `@import url('https://fonts.googleapis.com/css2?${families.map((n) => `family=${encodeURIComponent(n)}:wght@400;500;700;800;900`).join('&')}&display=swap');`;
  return `${fontImport}\n:root { ${Object.entries(t.vars).map(([k, v]) => `${k}: ${v};`).join(' ')} }`;
}
