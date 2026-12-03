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
    en: {
      title: 'Create my logo', when: 'No logo yet? Claude writes the prompt for an image AI; promptpaint makes the background transparent.',
      prompt: 'Help me create a logo for [my business] with promptpaint: ask me 3 short questions, then write a prompt for an image AI (ChatGPT, Gemini…) for a flat logo on a plain white background. When I send you the picture, make its background transparent and save it in my brand with a white version.',
    },
    es: {
      title: 'Crear mi logo', when: '¿Aún sin logo? Claude escribe el prompt para una IA de imágenes; promptpaint deja el fondo transparente.',
      prompt: 'Ayúdame a crear un logo para [mi negocio] con promptpaint: hazme 3 preguntas cortas y escribe un prompt para una IA de imágenes (ChatGPT, Gemini…) de un logo plano sobre fondo blanco liso. Cuando te pase la imagen, deja su fondo transparente y guárdala en mi marca con una versión en blanco.',
    },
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
    en: { title: 'Show it to my client', when: 'A read-only link that works anywhere and stops by itself (no account).', prompt: 'Make an online link with promptpaint so my client can see the designs of [campaign] for [2 hours].' },
    es: { title: 'Enseñárselo a mi cliente', when: 'Un enlace solo para ver que funciona en cualquier sitio y se apaga solo (sin cuenta).', prompt: 'Crea con promptpaint un enlace online para que mi cliente vea los diseños de [campaña] durante [2 horas].' },
  },
  {
    en: { title: 'Every format at once', when: 'The same design as a story, a post and a banner.', prompt: 'Make this same promptpaint design as a 9:16 story, a 1:1 post and a 16:9 banner.' },
    es: { title: 'Todos los formatos de una vez', when: 'El mismo diseño como historia, post y banner.', prompt: 'Haz este mismo diseño de promptpaint como historia 9:16, post 1:1 y banner 16:9.' },
  },
  {
    en: { title: 'Add icons', when: 'Free line icons (Lucide) in your brand colors: delivery, place, time, price…', prompt: 'Add small icons to my last promptpaint design next to [the delivery time and the address].' },
    es: { title: 'Añadir iconos', when: 'Iconos de línea gratis (Lucide) en los colores de tu marca: envío, lugar, hora, precio…', prompt: 'Añade iconos pequeños a mi último diseño de promptpaint junto a [el plazo de entrega y la dirección].' },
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
  /** The name the user gave this version ("Black version"). */
  label?: string;
  /** The slide on screen (said only in a carousel). */
  slide?: number;
  /** The chosen part: its name as the editor shows it, and its text. */
  part?: { name: string; text?: string };
}

const quote = (v: string, n = 50): string => `"${v.length > n ? `${v.slice(0, n - 1)}…` : v}"`;

/** "In promptpaint, campaign "X", design v2 ("Black version"), slide 2 of 4: " */
function where(c: IdeaContext, lang: Lang, withSlide = true): string {
  const es = lang === 'es';
  const label = c.label ? ` (${quote(c.label, 40)})` : '';
  const slide = withSlide && c.slide && c.slides > 1 ? (es ? `, diapositiva ${c.slide} de ${c.slides}` : `, slide ${c.slide} of ${c.slides}`) : '';
  return es ? `En promptpaint, campaña "${c.campaign}", diseño ${c.design}${label}${slide}: ` : `In promptpaint, campaign "${c.campaign}", design ${c.design}${label}${slide}: `;
}

/** "Campaign X · v2 (Black version) · slide 2 of 4 · Title": what the ideas are about, for the editor header. */
export function ideasTarget(c: IdeaContext, lang: Lang): string {
  const es = lang === 'es';
  return [
    `${es ? 'Campaña' : 'Campaign'} "${c.campaign}"`,
    `${c.design}${c.label ? ` (${quote(c.label, 40)})` : ''}`,
    c.slide && c.slides > 1 ? (es ? `diapositiva ${c.slide} de ${c.slides}` : `slide ${c.slide} of ${c.slides}`) : '',
    c.part?.name ?? '',
  ].filter(Boolean).join(' · ');
}

/** Prompts about the open design, most useful first. Each names the campaign and the design. */
export function editorIdeas(c: IdeaContext, lang: Lang): Recipe[] {
  const es = lang === 'es';
  const w = where(c, lang);
  const wDesign = where(c, lang, false);
  const out: Recipe[] = [];
  if (c.part) {
    const what = `${es ? 'la parte' : 'the part'} "${c.part.name}"${c.part.text ? ` (${es ? 'ahora dice' : 'now'} ${quote(c.part.text)})` : ''}`;
    out.push(es
      ? { title: `Cambiar «${c.part.name}»`, when: 'La parte que tienes elegida en el editor.', prompt: `${w}cambia ${what}: [lo que quieres].` }
      : { title: `Change "${c.part.name}"`, when: 'The part you have chosen in the editor.', prompt: `${w}change ${what}: [what you want].` });
  }
  if (c.problems > 0) out.push(es
    ? { title: 'Arreglar lo que marca el revisor', when: `El revisor ve ${c.problems} problema(s) en este diseño.`, prompt: `${w}arregla los problemas que marca la revisión automática, sin cambiar el mensaje.` }
    : { title: 'Fix what the review marks', when: `The review sees ${c.problems} problem(s) in this design.`, prompt: `${w}fix the problems of the automatic review, without changing the message.` });
  if (c.manual) out.push(es
    ? { title: 'Aprender de tus cambios', when: 'Has cambiado cosas a mano: que la IA lo tenga en cuenta la próxima vez.', prompt: `${w}mira los cambios que hice a mano y recuerda lo que te sirva como regla de mi marca.` }
    : { title: 'Learn from your changes', when: 'You changed things by hand: let the AI keep it in mind next time.', prompt: `${w}look at the changes I made by hand and remember what helps as a rule of my brand.` });
  out.push(es
    ? { title: 'Tres alternativas', when: 'Versiones nuevas para comparar; la actual no se toca.', prompt: `${wDesign}hazme 3 alternativas con otros estilos y el mismo texto, como versiones nuevas.` }
    : { title: 'Three alternatives', when: 'New versions to compare; the current one stays.', prompt: `${wDesign}make 3 alternatives with other styles and the same text, as new versions.` });
  out.push(es
    ? { title: 'Un título con más gancho', when: 'Más corto y más claro.', prompt: `${w}reescribe el título más corto y con más gancho; dame 3 opciones antes de cambiarlo.` }
    : { title: 'A catchier title', when: 'Shorter and clearer.', prompt: `${w}rewrite the title shorter and catchier; give me 3 options before you change it.` });
  if (c.slides > 1) out.push(es
    ? { title: 'Mejorar el carrusel', when: 'Que la primera enganche y la última pida algo.', prompt: `${wDesign}haz que la primera diapositiva enganche y que la última tenga una llamada a la acción clara.` }
    : { title: 'Improve the carousel', when: 'A first slide that hooks, a last one that asks for something.', prompt: `${wDesign}make the first slide hook people and give the last one a clear call to action.` });
  else out.push(es
    ? { title: 'Convertirlo en carrusel', when: 'Contar más en varias diapositivas.', prompt: `${w}conviértelo en un carrusel de 4 diapositivas con el mismo estilo.` }
    : { title: 'Turn it into a carousel', when: 'Tell more over several slides.', prompt: `${w}turn it into a 4-slide carousel in the same style.` });
  if (!c.hasLogo) out.push(es
    ? { title: 'Añadir tu logo', when: 'Tu marca aún no tiene logo. ¿No tienes? Pide «Crear mi logo».', prompt: 'Quiero añadir mi logo a mi marca de promptpaint, con el fondo transparente y una versión en blanco. Te lo paso.' }
    : { title: 'Add your logo', when: 'Your brand has no logo yet. None at all? Ask for "Create my logo".', prompt: 'I want to add my logo to my promptpaint brand, with a transparent background and a white version. Here it is.' });
  out.push(es
    ? { title: 'Añadir iconos', when: 'Iconos pequeños en el color de tu marca junto a los datos clave.', prompt: `${w}añade 2 o 3 iconos pequeños junto a los datos clave, en el color de mi marca.` }
    : { title: 'Add icons', when: 'Small icons in your brand color next to the key facts.', prompt: `${w}add 2 or 3 small icons next to the key facts, in my brand color.` });
  out.push(es
    ? { title: 'Texto para publicar', when: 'El pie de foto y los hashtags.', prompt: `${wDesign}escríbeme el texto para publicarlo, con 5 hashtags.` }
    : { title: 'Caption to post it', when: 'The caption and the hashtags.', prompt: `${wDesign}write me the caption to post it, with 5 hashtags.` });
  out.push(es
    ? { title: 'Otro formato', when: `Ahora es ${c.format ?? 'un formato'}; también historia, post o banner.`, prompt: `${wDesign}hazlo también en los demás formatos (9:16, 4:5, 1:1, 16:9).` }
    : { title: 'Another format', when: `It is ${c.format ?? 'one format'} now; also a story, a post or a banner.`, prompt: `${wDesign}make it in the other formats too (9:16, 4:5, 1:1, 16:9).` });
  return out;
}
