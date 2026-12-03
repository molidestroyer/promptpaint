// What to type in the "New project" form of the Claude desktop app (a beta for Pro plans at the end of 2026):
// Name, "What do you want to work on?" and Context (files or folders dragged in). One source for the start guide
// (`welcome.ts`), the MCP tool `project_setup` and the landing page text.
// A designer with several clients makes one project per client: each one names its brand, so every chat in it
// starts with that brand (`use_skin`). The Context folder is the work folder in Documents (`workspace.ts`), never the
// hidden data folder: `Documents/promptpaint`, or `Documents/promptpaint/<Client>` for one client.
import type { Lang } from './setup.js';
import { skinOf } from './store.js';
import { clientFolder, ensureWorkFolder, friendlyFolder, workFolder } from './workspace.js';

export interface ProjectSetup {
  /** "Name" field. */
  name: string;
  /** "What do you want to work on?" field: also tells Claude how to start each chat. */
  work: string;
  /** The folder to add in "Context" (absolute path on this computer: what the Copy button copies). */
  folder: string;
  /** The same folder in words: "Documents › promptpaint". */
  folderLabel: string;
  /** One line on what the folder is for. */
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
    folder: 'The installer made it for you. Put your logo and photos of your work in its "Logos and photos" folder: Claude can use them.',
    clientFolder: (b: string) => `The folder of ${b}: put the logo and photos of this client in it. Claude only uses them for ${b}.`,
  },
  es: {
    name: 'Imágenes para redes',
    clientName: (b: string) => `${b} · imágenes`,
    work: 'Imágenes para las redes de mi negocio con promptpaint: posts, stories y carruseles con mi marca. '
      + 'Usa promptpaint para cada imagen: llama primero a get_state, respeta mi marca y las reglas que te di, y dame el enlace del editor para retocar.',
    clientWork: (b: string, slug: string, sector: string) => `Imágenes para redes de ${b}${sector ? ` (${sector})` : ''} con promptpaint. `
      + `Al empezar cada chat llama a use_skin "${slug}", para que cada imagen y cada campaña nueva usen la marca ${b}. `
      + 'No mezcles nunca colores, logos ni textos de mis otros clientes.',
    folder: 'El instalador la ha creado por ti. Pon tu logo y fotos de tu trabajo en su carpeta «Logos y fotos»: Claude puede usarlos.',
    clientFolder: (b: string) => `La carpeta de ${b}: pon dentro el logo y las fotos de este cliente. Claude solo los usa para ${b}.`,
  },
} as const;

/**
 * The texts for the form. With a brand slug: the project of that client (its own subfolder). Without one: one general
 * project with the work folder. Pure: `ensureProjectFolder` makes the folder.
 */
export function projectSetup(lang: Lang, brand?: string | null): ProjectSetup {
  const t = T[lang];
  const s = brand ? skinOf(brand) : null;
  if (brand && !s?.slug) throw new Error(`Brand "${brand}" not found`);
  if (s?.slug) {
    const name = s.skin.name || s.slug;
    const folder = clientFolder(name);
    return { name: t.clientName(name), work: t.clientWork(name, s.slug, s.skin.sector ?? ''), folder, folderLabel: friendlyFolder(folder, lang), folderNote: t.clientFolder(name) };
  }
  const folder = workFolder();
  return { name: t.name, work: t.work, folder, folderLabel: friendlyFolder(folder, lang), folderNote: t.folder };
}

/** Make the folder of the project (with its README and its photos folder) and return the texts. */
export function ensureProjectFolder(lang: Lang, brand?: string | null): ProjectSetup {
  const p = projectSetup(lang, brand);
  const s = brand ? skinOf(brand) : null;
  ensureWorkFolder(lang, s?.slug ? { name: s.skin.name || s.slug, slug: s.slug } : undefined);
  return p;
}
