// What changed in a design between two versions, in a few words for a person ("Slide 2: Title, Price").
// The editor shows it when the AI changes the open design. Pure module: it runs in Node and in the browser.
import type { Lang } from './i18n.js';
import type { Slide, ThemeOverride } from '../../types.js';

export interface DesignState { slides: Slide[]; theme?: ThemeOverride | null | undefined }

const WORDS = {
  en: { slide: 'Slide', slides: 'Slides', template: 'another template', moved: 'moved parts', texts: 'extra texts', pictures: 'pictures', background: 'background', colors: 'colors', designColors: 'colors of the whole design', more: '{n} more' },
  es: { slide: 'Diapositiva', slides: 'Diapositivas', template: 'otra plantilla', moved: 'partes movidas', texts: 'textos añadidos', pictures: 'imágenes', background: 'fondo', colors: 'colores', designColors: 'colores de todo el diseño', more: '{n} más' },
} satisfies Record<Lang, Record<string, string>>;

/** Nothing, an empty object and an empty list are the same ("adjust: {}" is no move). */
const norm = (v: unknown): unknown => (v == null || (typeof v === 'object' && Object.keys(v).length === 0) ? null : v);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(norm(a)) === JSON.stringify(norm(b));
const keysChanged = (a: Record<string, unknown> | undefined, b: Record<string, unknown> | undefined): string[] =>
  [...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])].filter((k) => !same(a?.[k], b?.[k]));

/**
 * The changes from `before` to `after`, at most `max` lines. `label` names a field of a template
 * (the name the editor shows, never a technical key).
 */
export function describeChanges(before: DesignState, after: DesignState, lang: Lang, label: (component: string, key: string) => string, max = 4): string[] {
  const w = WORDS[lang];
  const out: string[] = [];
  if (before.slides.length !== after.slides.length) out.push(`${w.slides}: ${before.slides.length} → ${after.slides.length}`);
  if (!same(before.theme, after.theme)) out.push(w.designColors);
  const n = Math.min(before.slides.length, after.slides.length);
  for (let i = 0; i < n; i++) {
    const a = before.slides[i] as Slide;
    const b = after.slides[i] as Slide;
    if (same(a, b)) continue;
    const bits: string[] = [];
    if (a.component !== b.component) bits.push(w.template);
    else {
      const fields = [...new Set([...keysChanged(a.props, b.props), ...keysChanged(a.style, b.style)])];
      bits.push(...fields.map((k) => label(b.component, k)));
    }
    if (!same(a.adjust, b.adjust)) bits.push(w.moved);
    if (!same(a.texts, b.texts)) bits.push(w.texts);
    if (!same(a.images, b.images)) bits.push(w.pictures);
    if (!same(a.background, b.background) || !same(a.backgroundTint, b.backgroundTint)) bits.push(w.background);
    if (!same(a.theme, b.theme)) bits.push(w.colors);
    if (bits.length) out.push(`${w.slide} ${i + 1}: ${[...new Set(bits)].join(', ')}`);
  }
  if (out.length > max) return [...out.slice(0, max - 1), w.more.replace('{n}', String(out.length - max + 1))];
  return out;
}
