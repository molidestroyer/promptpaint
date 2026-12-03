// Names that the person sees for the parts and fields of a template, and for the designs of a campaign.
// Templates name their parts in English (data-layer-name, manifest labels). In Spanish the editor shows
// a fixed dictionary by part id / field key, so a technical key never reaches the person.
// Pure: tested in Node, used by the editor in the browser.

import type { Lang } from './i18n.js';
export type { Lang };

/** Usual part ids and field keys of the templates (built-in, gallery, the spec of the AI guide). */
const ES: Record<string, string> = {
  title: 'Título', name: 'Título', headline: 'Titular', subheadline: 'Subtítulo', subtitle: 'Subtítulo', sub: 'Subtítulo',
  kicker: 'Antetítulo', eyebrow: 'Antetítulo', body: 'Texto', text: 'Texto', description: 'Descripción', quote: 'Cita', author: 'Autor',
  price: 'Precio', prices: 'Precios', oldPrice: 'Precio anterior', discount: 'Descuento', 'discount-inline': 'Descuento (sin foto)',
  stamp: 'Sello', badge: 'Distintivo', tag: 'Etiqueta', chips: 'Etiquetas', pill: 'Píldora', cta: 'Botón / llamada', link: 'Enlace',
  actions: 'Acciones', swipe: 'Desliza', footnote: 'Letra pequeña', note: 'Nota', date: 'Fecha', place: 'Lugar', phone: 'Teléfono',
  image: 'Foto', photo: 'Foto', hero_image: 'Foto principal', heroImage: 'Foto principal', background: 'Fondo', photoFit: 'Encaje de la foto',
  logo: 'Logo', brand: 'Marca', brandLogo: 'Logo de la marca', count: 'Contador', number: 'Número', index: 'Número', total: 'Total',
  list: 'Lista', items: 'Lista', step: 'Paso', icon: 'Icono',
};

const EXTRA = /^(text|image)-(\d+)$/;

/** camelCase / kebab / snake → "Old price" (the last fallback, for an unknown key). */
export function humanize(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').trim().toLowerCase();
  return words ? words[0]?.toUpperCase() + words.slice(1) : key;
}

/** Name of a movable part (data-layer-id), e.g. "title" → "Título", "text-2" → "Texto añadido 2". */
export function layerLabel(id: string, name: string, lang: Lang): string {
  const extra = EXTRA.exec(id);
  if (extra) {
    const n = extra[2] ?? '';
    const icon = extra[1] === 'image' && name.startsWith('Icon');
    if (lang === 'es') return extra[1] === 'text' ? `Texto añadido ${n}` : icon ? `Icono ${n}` : `Imagen ${n}`;
    return extra[1] === 'text' ? `Extra text ${n}` : icon ? `Icon ${n}` : `Image ${n}`;
  }
  if (lang === 'es') return ES[id] ?? ES[id.toLowerCase()] ?? (name && name !== id ? name : humanize(id));
  return name || humanize(id);
}

/** Name of a field of the template. Manifest labels carry hints for the AI in brackets: never shown. */
export function fieldLabel(key: string, manifestLabel: string | undefined, lang: Lang): string {
  if (lang === 'es' && (ES[key] ?? ES[key.toLowerCase()])) return ES[key] ?? ES[key.toLowerCase()] ?? key;
  const short = manifestLabel?.split('(')[0]?.trim();
  return short || humanize(key);
}

export interface DesignInfo {
  label?: string | undefined;
  origin?: string | undefined;
  variantOf?: string | undefined;
  copyOf?: string | undefined;
  createdAt: string;
}

const FORMAT_NAMES: Record<Lang, Record<string, string>> = {
  es: { '9:16': 'Story', '4:5': 'Post', '1:1': 'Cuadrado', '16:9': 'Banner' },
  en: { '9:16': 'Story', '4:5': 'Post', '1:1': 'Square', '16:9': 'Banner' },
};
export const formatName = (format: string, lang: Lang): string => FORMAT_NAMES[lang][format] ?? format;

/** "14:05" in the local time of the browser (or the given time zone, for tests). */
export function clock(iso: string, timeZone?: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', hour12: false, ...(timeZone ? { timeZone } : {}) });
}

/** "2 dic 2026" / "Dec 2, 2026". */
export function day(iso: string, lang: Lang, timeZone?: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(lang === 'es' ? 'es-ES' : 'en-US', { day: 'numeric', month: 'short', year: 'numeric', ...(timeZone ? { timeZone } : {}) }).replace('.', '');
}

/**
 * Short name of a version, after its id: "IA", "Manual 15:20", "Story", or the name the person gave it.
 * Used on the version tabs ("v2 · Manual 15:20") and in the campaign list.
 */
export function designTag(d: DesignInfo, format: string, lang: Lang, timeZone?: string): string {
  if (d.label) return d.label;
  if (d.origin === 'gallery') return lang === 'es' ? 'Galería' : 'Gallery';
  if (d.origin === 'manual' || d.copyOf) return `Manual ${clock(d.createdAt, timeZone)}`;
  if (d.origin === 'variant' || d.variantOf) return formatName(format, lang);
  return lang === 'es' ? 'IA' : 'AI';
}

/**
 * "2 diseños", "1 carrusel (5 diapositivas)", "1 diseño y 1 carrusel (3 diapositivas)", plus "· 3 versiones" when
 * some are saved versions of another one (they are not new pieces).
 */
export function contentSummary(all: { slides: number; copyOf?: string | null }[], lang: Lang): string {
  const designs = all.filter((d) => !d.copyOf);
  const versions = all.length > designs.length ? ` · ${all.length} ${lang === 'es' ? 'versiones' : 'versions'}` : '';
  return pieces(designs, lang) + versions;
}

function pieces(designs: { slides: number }[], lang: Lang): string {
  const singles = designs.filter((d) => d.slides < 2).length;
  const carousels = designs.filter((d) => d.slides >= 2);
  const parts: string[] = [];
  if (lang === 'es') {
    if (singles) parts.push(`${singles} ${singles === 1 ? 'diseño' : 'diseños'}`);
    if (carousels.length === 1) parts.push(`1 carrusel (${carousels[0]?.slides} diapositivas)`);
    else if (carousels.length) parts.push(`${carousels.length} carruseles`);
    return parts.join(' y ') || 'Sin diseños todavía';
  }
  if (singles) parts.push(`${singles} ${singles === 1 ? 'design' : 'designs'}`);
  if (carousels.length === 1) parts.push(`1 carousel (${carousels[0]?.slides} slides)`);
  else if (carousels.length) parts.push(`${carousels.length} carousels`);
  return parts.join(' and ') || 'No designs yet';
}
