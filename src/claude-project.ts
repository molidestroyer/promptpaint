// What to type in the "New project" form of the Claude desktop app (a beta for Pro plans at the end of 2026):
// Name, "What do you want to work on?" and Context (files or folders dragged in). One source for the start guide
// (`welcome.ts`), the MCP tool `project_setup` and the landing page text.
// A designer with several clients makes one project per client: each one names its brand, so every chat in it
// starts with that brand (`use_skin`), and its context folder is that brand's folder (BRAND.md, LEARNINGS.md, logos).
import path from 'node:path';
import type { Lang } from './setup.js';
import { activeSkin, home, skinOf } from './store.js';

export interface ProjectSetup {
  /** "Name" field. */
  name: string;
  /** "What do you want to work on?" field: also tells Claude how to start each chat. */
  work: string;
  /** Folders to drag into "Context" (absolute paths on this computer). */
  folders: string[];
  /** One line on what the folder holds. */
  folderNote: string;
}

const T = {
  en: {
    name: 'Social media images',
    clientName: (b: string) => `${b} · images`,
    work: 'Social media images for my business with promptpaint: posts, stories and carousels in my brand. '
      + 'Use promptpaint for every image: call get_state first, keep my brand and the rules I gave you, and give me the editor link to fine-tune.',
    clientWork: (b: string, slug: string, sector: string) => `Social media images for ${b}${sector ? ` (${sector})` : ''} with promptpaint. `
      + `At the start of every chat call use_skin "${slug}", so every image and every new campaign uses the ${b} brand. `
      + 'Never mix in the colors, logos or texts of my other clients.',
    folder: 'Your brand: BRAND.md (tone, audience, rules), LEARNINGS.md (what Claude learned) and your logos.',
    folderEmpty: 'Your brands live here. After the first chat (the brand interview) it has your brand inside.',
  },
  es: {
    name: 'Imágenes para redes',
    clientName: (b: string) => `${b} · imágenes`,
    work: 'Imágenes para las redes de mi negocio con promptpaint: posts, stories y carruseles con mi marca. '
      + 'Usa promptpaint para cada imagen: llama primero a get_state, respeta mi marca y las reglas que te di, y dame el enlace del editor para retocar.',
    clientWork: (b: string, slug: string, sector: string) => `Imágenes para redes de ${b}${sector ? ` (${sector})` : ''} con promptpaint. `
      + `Al empezar cada chat llama a use_skin "${slug}", para que cada imagen y cada campaña nueva usen la marca ${b}. `
      + 'No mezcles nunca colores, logos ni textos de mis otros clientes.',
    folder: 'Tu marca: BRAND.md (tono, público, reglas), LEARNINGS.md (lo que Claude ha aprendido) y tus logos.',
    folderEmpty: 'Aquí viven tus marcas. Después del primer chat (la entrevista de marca) tendrá tu marca dentro.',
  },
} as const;

/**
 * The texts for the form. With a brand slug: the project of that client. Without one: a general project with the folder
 * of the active brand, or, before the first brand, the folder of all brands (`writeWelcome` creates it, so that it can be dragged).
 */
export function projectSetup(lang: Lang, brand?: string | null): ProjectSetup {
  const t = T[lang];
  const s = brand ? skinOf(brand) : null;
  if (brand && !s?.slug) throw new Error(`Brand "${brand}" not found`);
  if (s?.slug) {
    const name = s.skin.name || s.slug;
    return { name: t.clientName(name), work: t.clientWork(name, s.slug, s.skin.sector ?? ''), folders: [s.dir], folderNote: t.folder };
  }
  const active = activeSkin();
  if (active.slug) return { name: t.name, work: t.work, folders: [active.dir], folderNote: t.folder };
  const skins = path.join(home(), 'skins');
  return { name: t.name, work: t.work, folders: [skins], folderNote: t.folderEmpty };
}
