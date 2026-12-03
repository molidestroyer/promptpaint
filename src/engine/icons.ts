// Icons: the Lucide set (ISC license, assets/icons/lucide.json, built by scripts/build-icons.ts) as image
// references. Any image field, background or extra picture can say "icon:<name>" or "icon:<name>:<color>"
// (a brand color token such as accent, or a hex color). It becomes an SVG data URI in that color, so an icon
// follows the brand like "brand:logo" does. Render pages load only data: and https:, so icons go in as data.
import fs from 'node:fs';
import path from 'node:path';
import { ASSETS_DIR } from '../paths.js';
import { COLOR_TOKENS } from './style.js';
import { parseHex, themeFromSkin } from './theme.js';
import type { Skin } from '../types.js';

interface IconSet { version: string; icons: Record<string, string>; words: Record<string, string> }
let set: IconSet | null = null;
const NAME = /^[a-z0-9-]{1,60}$/;

function icons(): IconSet {
  if (!set) {
    try { set = JSON.parse(fs.readFileSync(path.join(ASSETS_DIR, 'icons', 'lucide.json'), 'utf8')) as IconSet; } catch { set = { version: '', icons: {}, words: {} }; }
  }
  return set;
}

export const hasIcon = (name: string): boolean => NAME.test(name) && Object.hasOwn(icons().icons, name);
export const iconCount = (): number => Object.keys(icons().icons).length;

/** A brand token (accent, primary, text…) or a hex color → hex. Anything else → the accent. */
export function iconColor(color: string | undefined, skin?: Skin): string {
  const c = (color ?? '').trim();
  if (parseHex(c)) return c.startsWith('#') ? c : `#${c}`;
  const vars = themeFromSkin(skin).vars as Record<string, string>;
  const v = vars[COLOR_TOKENS[c] ?? '--pp-accent'] ?? vars['--pp-accent'] ?? '#ff5722';
  return v;
}

/** The SVG of one icon in one color (stroke width 2 on a 24 px grid, like Lucide). Unknown name → ''. */
export function iconSvg(name: string, hex: string, strokeWidth = 2): string {
  if (!hasIcon(name) || !parseHex(hex)) return '';
  const w = Math.min(4, Math.max(0.5, Number(strokeWidth) || 2));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 24 24" fill="none" stroke="${hex}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${icons().icons[name]}</svg>`;
}

export const iconDataUri = (name: string, hex: string): string => {
  const svg = iconSvg(name, hex);
  return svg ? `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}` : '';
};

/** "icon:star:accent" → { name: 'star', color: 'accent' }; not an icon reference → null. */
export function parseIconRef(value: string): { name: string; color: string } | null {
  const m = /^icon:([a-z0-9-]{1,60})(?::(#?[0-9a-fA-F]{3,8}|[a-z-]{2,20}))?$/.exec(value.trim());
  return m ? { name: m[1] ?? '', color: m[2] ?? 'accent' } : null;
}

/** "icon:<name>[:<color>]" → an SVG data URI in that color; another value stays as it is; a bad name → ''. */
export function resolveIconRef(value: string, skin?: Skin): string {
  if (!value.startsWith('icon:')) return value;
  const r = parseIconRef(value);
  return r ? iconDataUri(r.name, iconColor(r.color, skin)) : '';
}

// Spanish words people search with → the English words of the Lucide tags.
const ES: Record<string, string> = {
  casa: 'house home', hogar: 'home house', estrella: 'star', corazon: 'heart', 'corazón': 'heart', precio: 'tag price', etiqueta: 'tag label',
  oferta: 'percent tag badge', descuento: 'percent badge', rebajas: 'percent tag', regalo: 'gift', carrito: 'shopping-cart cart', compra: 'shopping cart bag',
  bolsa: 'shopping-bag bag', tienda: 'store shop', telefono: 'phone', 'teléfono': 'phone', movil: 'smartphone', 'móvil': 'smartphone', correo: 'mail',
  email: 'mail', mensaje: 'message-circle chat', chat: 'message-circle', ubicacion: 'map-pin location', 'ubicación': 'map-pin location',
  mapa: 'map', calendario: 'calendar', fecha: 'calendar date', reloj: 'clock', hora: 'clock time', tiempo: 'clock time timer', usuario: 'user',
  persona: 'user person', gente: 'users people', equipo: 'users team', comida: 'utensils food', restaurante: 'utensils chef-hat', cafe: 'coffee',
  'café': 'coffee', bebida: 'cup-soda drink', pizza: 'pizza', coche: 'car', auto: 'car', bici: 'bike', avion: 'plane', 'avión': 'plane', viaje: 'plane luggage',
  maleta: 'luggage', playa: 'umbrella sun', sol: 'sun', luna: 'moon', lluvia: 'cloud-rain', nube: 'cloud', fuego: 'flame', rayo: 'zap',
  energia: 'zap', 'energía': 'zap', check: 'check', ok: 'check circle-check', hecho: 'check', cruz: 'x', flecha: 'arrow', derecha: 'arrow-right',
  izquierda: 'arrow-left', arriba: 'arrow-up', abajo: 'arrow-down', mas: 'plus', 'más': 'plus', menos: 'minus', buscar: 'search', lupa: 'search',
  ajustes: 'settings', configuracion: 'settings', 'configuración': 'settings', candado: 'lock', seguridad: 'shield lock', escudo: 'shield',
  dinero: 'banknote coins dollar', euro: 'euro', pago: 'credit-card wallet', tarjeta: 'credit-card', cartera: 'wallet', grafico: 'chart',
  'gráfico': 'chart', crecimiento: 'trending-up', libro: 'book', escuela: 'school graduation-cap', curso: 'graduation-cap book', musica: 'music',
  'música': 'music', foto: 'camera image', camara: 'camera', 'cámara': 'camera', video: 'video', 'vídeo': 'video', idea: 'lightbulb',
  bombilla: 'lightbulb', cohete: 'rocket', lanzamiento: 'rocket', trofeo: 'trophy', premio: 'award trophy', medalla: 'medal award',
  fiesta: 'party-popper', evento: 'calendar ticket', entrada: 'ticket', salud: 'heart-pulse stethoscope', medico: 'stethoscope', 'médico': 'stethoscope',
  deporte: 'dumbbell trophy', gimnasio: 'dumbbell', perro: 'dog', gato: 'cat', mascota: 'paw-print dog', planta: 'leaf sprout', hoja: 'leaf',
  flor: 'flower', arbol: 'tree', 'árbol': 'tree', ecologico: 'leaf recycle', 'ecológico': 'leaf recycle', reciclar: 'recycle', herramienta: 'wrench hammer',
  envio: 'truck package', 'envío': 'truck package', paquete: 'package box', camion: 'truck', 'camión': 'truck', wifi: 'wifi', ordenador: 'laptop monitor',
  portatil: 'laptop', 'portátil': 'laptop', codigo: 'code', 'código': 'code', nuevo: 'sparkles badge', brillo: 'sparkles', magia: 'wand sparkles',
  like: 'thumbs-up heart', pulgar: 'thumbs-up', compartir: 'share', descargar: 'download', subir: 'upload', enlace: 'link', web: 'globe',
  mundo: 'globe', instagram: 'camera', informacion: 'info', 'información': 'info', ayuda: 'circle-help', alerta: 'triangle-alert', aviso: 'bell',
  campana: 'bell', notificacion: 'bell', 'notificación': 'bell', cita: 'quote', comillas: 'quote', llave: 'key', puerta: 'door-open', cama: 'bed',
  pan: 'croissant wheat sandwich', panaderia: 'croissant wheat cake', 'panadería': 'croissant wheat cake', pastel: 'cake', tarta: 'cake', helado: 'ice-cream',
  vino: 'wine', cerveza: 'beer', cocina: 'chef-hat cooking-pot', receta: 'chef-hat book',   hotel: 'bed hotel', edificio: 'building', oficina: 'building briefcase', trabajo: 'briefcase', inmobiliaria: 'house key building',
};

const fold = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Icons for a search (English or Spanish words): the name first, then the tags. Empty search → a useful start set. */
export function searchIcons(query: string, limit = 60): string[] {
  const { icons: all, words } = icons();
  const q = fold(query).trim();
  if (!q) return START.filter((n) => Object.hasOwn(all, n)).slice(0, limit);
  const terms = q.split(/\s+/).flatMap((w) => [w, ...(ES[w] ?? Object.entries(ES).find(([k]) => fold(k) === w)?.[1] ?? '').split(' ')]).filter(Boolean);
  const scored: [string, number][] = [];
  for (const name of Object.keys(all)) {
    const tags = words[name] ?? '';
    let score = 0;
    for (const t of terms) {
      if (name === t) score += 10;
      else if (name.split('-').includes(t)) score += 6;
      else if (name.includes(t)) score += 3;
      else if (tags.split(' ').includes(t)) score += 2;
      else if (tags.includes(t)) score += 1;
    }
    if (score) scored.push([name, score - name.length / 100]);
  }
  return scored.sort((a, b) => b[1] - a[1]).slice(0, limit).map(([n]) => n);
}

/** The icons shown before a search: the ones posts use most. */
const START = [
  'star', 'heart', 'check', 'circle-check', 'sparkles', 'percent', 'tag', 'gift', 'shopping-bag', 'shopping-cart', 'truck', 'package',
  'phone', 'mail', 'map-pin', 'calendar', 'clock', 'globe', 'message-circle', 'thumbs-up', 'award', 'trophy', 'rocket', 'lightbulb',
  'zap', 'flame', 'leaf', 'sun', 'house', 'store', 'utensils', 'coffee', 'users', 'user', 'shield-check', 'lock', 'credit-card', 'wallet',
  'trending-up', 'chart-column', 'camera', 'music', 'party-popper', 'ticket', 'graduation-cap', 'dumbbell', 'paw-print', 'plane',
  'arrow-right', 'arrow-down', 'chevron-right', 'plus', 'quote', 'info', 'bell', 'key', 'building-2', 'briefcase', 'smartphone', 'wifi',
];
