// Ready prompts for the AI, in English and Spanish. ONE source for the start guide (the cookbook: what you
// can ask, with a Copy button) and the editor ("Ideas": prompts that name the open campaign and design, so the
// AI knows exactly what to change). Pure module: it runs in Node and in the browser. [square brackets] = the
// part the person fills in.
import type { Lang } from './i18n.js';

export interface Recipe {
  /** Short name of the idea. */
  title: string;
  /** When it helps, one line. */
  when: string;
  /** The message to paste in the chat. */
  prompt: string;
}

type Pair = Record<Lang, Recipe>;

const COOKBOOK: Pair[] = [
  {
    en: { title: 'Set up my brand', when: 'The first time, or when your brand changes.', prompt: 'Set up my brand in promptpaint: my business is [name], we sell [what], my colors are [colors]. Here is my logo.' },
    es: { title: 'Crear mi marca', when: 'La primera vez, o cuando cambie tu marca.', prompt: 'Crea mi marca en promptpaint: mi negocio es [nombre], vendemos [qué], mis colores son [colores]. Te paso mi logo.' },
  },
  {
    en: { title: 'Copy a style you like', when: 'Attach a picture you like (a post, an ad, a flyer).', prompt: 'Make a post like this image with promptpaint, but with my brand and this text: [your text].' },
    es: { title: 'Copiar un estilo que te gusta', when: 'Adjunta una imagen que te guste (un post, un anuncio, un cartel).', prompt: 'Hazme con promptpaint un post como esta imagen, pero con mi marca y este texto: [tu texto].' },
  },
  {
    en: { title: 'Ask for a style', when: 'Say the mood in a few words.', prompt: 'Make an Instagram story with promptpaint for [your offer]: minimal style, a big photo, few words.' },
    es: { title: 'Pedir un estilo', when: 'Di el ambiente en pocas palabras.', prompt: 'Hazme con promptpaint una historia de Instagram para [tu oferta]: estilo minimalista, foto grande, pocas palabras.' },
  },
  {
    en: { title: 'Use a gallery template', when: 'Every template of the gallery has a code, like OFR-009.', prompt: 'Use the promptpaint gallery template [OFR-009] for [your offer].' },
    es: { title: 'Usar una plantilla de la galería', when: 'Cada plantilla de la galería tiene un código, como OFR-009.', prompt: 'Usa la plantilla [OFR-009] de la galería de promptpaint para [tu oferta].' },
  },
  {
    en: { title: 'Carousel to my phone', when: 'Several slides that tell a story; then a QR code to get them on your phone.', prompt: 'Make a 5-slide carousel with promptpaint that explains [topic], then open the editor so I can send it to my phone.' },
    es: { title: 'Carrusel al móvil', when: 'Varias diapositivas que cuentan algo; luego un código QR para tenerlas en el móvil.', prompt: 'Hazme con promptpaint un carrusel de 5 diapositivas que explique [tema], y abre el editor para mandarlo a mi móvil.' },
  },
  {
    en: { title: 'Every format at once', when: 'The same design as a story, a post and a banner.', prompt: 'Make this same promptpaint design as a 9:16 story, a 1:1 post and a 16:9 banner.' },
    es: { title: 'Todos los formatos de una vez', when: 'El mismo diseño como historia, post y banner.', prompt: 'Haz este mismo diseño de promptpaint como historia 9:16, post 1:1 y banner 16:9.' },
  },
  {
    en: { title: 'Teach it your taste', when: 'It remembers the rule for every next image.', prompt: 'Remember for my promptpaint brand: [never use red text / always put the price big / ...].' },
    es: { title: 'Enséñale tu gusto', when: 'Recuerda la regla para todas las imágenes siguientes.', prompt: 'Recuerda para mi marca de promptpaint: [nunca texto rojo / el precio siempre grande / ...].' },
  },
  {
    en: { title: 'Share a template with everyone', when: 'Your design goes out without your texts, photos or colors.', prompt: 'Publish my last promptpaint design as a template in the community gallery.' },
    es: { title: 'Compartir una plantilla con todos', when: 'Tu diseño sale sin tus textos, fotos ni colores.', prompt: 'Publica mi último diseño de promptpaint como plantilla en la galería de la comunidad.' },
  },
];

/** What you can ask promptpaint, for the start guide. */
export function cookbook(lang: Lang): Recipe[] {
  return COOKBOOK.map((p) => p[lang]);
}

/** What the editor knows about the open design. */
export interface IdeaContext {
  campaign: string;
  design: string;
  /** Number of slides (more than 1 = carousel). */
  slides: number;
  /** Problems of the automatic review on this design. */
  problems: number;
  hasLogo: boolean;
  /** The open design was changed by hand since the AI last saw it. */
  manual: boolean;
  format?: string;
}

const where = (c: IdeaContext, lang: Lang): string => lang === 'es'
  ? `En promptpaint, campaña "${c.campaign}", diseño ${c.design}: `
  : `In promptpaint, campaign "${c.campaign}", design ${c.design}: `;

/** Prompts about the open design, most useful first. Each names the campaign and the design. */
export function editorIdeas(c: IdeaContext, lang: Lang): Recipe[] {
  const es = lang === 'es';
  const w = where(c, lang);
  const out: Recipe[] = [];
  if (c.problems > 0) out.push(es
    ? { title: 'Arreglar lo que marca el revisor', when: `El revisor ve ${c.problems} problema(s) en este diseño.`, prompt: `${w}arregla los problemas que marca la revisión automática, sin cambiar el mensaje.` }
    : { title: 'Fix what the review marks', when: `The review sees ${c.problems} problem(s) in this design.`, prompt: `${w}fix the problems of the automatic review, without changing the message.` });
  if (c.manual) out.push(es
    ? { title: 'Aprender de tus cambios', when: 'Has cambiado cosas a mano: que la IA lo tenga en cuenta la próxima vez.', prompt: `${w}mira los cambios que hice a mano y recuerda lo que te sirva como regla de mi marca.` }
    : { title: 'Learn from your changes', when: 'You changed things by hand: let the AI keep it in mind next time.', prompt: `${w}look at the changes I made by hand and remember what helps as a rule of my brand.` });
  out.push(es
    ? { title: 'Tres alternativas', when: 'Versiones nuevas para comparar; la actual no se toca.', prompt: `${w}hazme 3 alternativas con otros estilos y el mismo texto, como versiones nuevas.` }
    : { title: 'Three alternatives', when: 'New versions to compare; the current one stays.', prompt: `${w}make 3 alternatives with other styles and the same text, as new versions.` });
  out.push(es
    ? { title: 'Un título con más gancho', when: 'Más corto y más claro.', prompt: `${w}reescribe el título más corto y con más gancho; dame 3 opciones antes de cambiarlo.` }
    : { title: 'A catchier title', when: 'Shorter and clearer.', prompt: `${w}rewrite the title shorter and catchier; give me 3 options before you change it.` });
  if (c.slides > 1) out.push(es
    ? { title: 'Mejorar el carrusel', when: 'Que la primera enganche y la última pida algo.', prompt: `${w}haz que la primera diapositiva enganche y que la última tenga una llamada a la acción clara.` }
    : { title: 'Improve the carousel', when: 'A first slide that hooks, a last one that asks for something.', prompt: `${w}make the first slide hook people and give the last one a clear call to action.` });
  else out.push(es
    ? { title: 'Convertirlo en carrusel', when: 'Contar más en varias diapositivas.', prompt: `${w}conviértelo en un carrusel de 4 diapositivas con el mismo estilo.` }
    : { title: 'Turn it into a carousel', when: 'Tell more over several slides.', prompt: `${w}turn it into a 4-slide carousel in the same style.` });
  if (!c.hasLogo) out.push(es
    ? { title: 'Añadir tu logo', when: 'Tu marca aún no tiene logo.', prompt: 'Quiero añadir mi logo a mi marca de promptpaint. Te lo paso.' }
    : { title: 'Add your logo', when: 'Your brand has no logo yet.', prompt: 'I want to add my logo to my promptpaint brand. Here it is.' });
  out.push(es
    ? { title: 'Texto para publicar', when: 'El pie de foto y los hashtags.', prompt: `${w}escríbeme el texto para publicarlo, con 5 hashtags.` }
    : { title: 'Caption to post it', when: 'The caption and the hashtags.', prompt: `${w}write me the caption to post it, with 5 hashtags.` });
  out.push(es
    ? { title: 'Otro formato', when: `Ahora es ${c.format ?? 'un formato'}; también historia, post o banner.`, prompt: `${w}hazlo también en los demás formatos (9:16, 4:5, 1:1, 16:9).` }
    : { title: 'Another format', when: `It is ${c.format ?? 'one format'} now; also a story, a post or a banner.`, prompt: `${w}make it in the other formats too (9:16, 4:5, 1:1, 16:9).` });
  return out;
}
