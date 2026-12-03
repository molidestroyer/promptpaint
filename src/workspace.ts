// The work folder: a clear place for the person, made by the installer, that a Claude project can use as its
// Context. It is NOT the data folder (`~/promptpaint`, brands and campaigns, that nobody needs to open): it lives in
// Documents (`Documents/promptpaint`), with a README for the person and for Claude and a folder for logos and
// photos of the work. A designer with clients gets one subfolder per client (`Documents/promptpaint/<Client>`).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Lang } from './setup.js';
import { envValue, getConfig, home } from './store.js';

/** The Documents folder of this user (Windows: also when it was moved, e.g. into OneDrive). */
export function documentsDir(): string {
  if (process.platform === 'win32') {
    try {
      const out = execFileSync('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Shell Folders', '/v', 'Personal'],
        { encoding: 'utf8', timeout: 3000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      const m = /Personal\s+REG_\w+\s+(.+)/.exec(out);
      const dir = m?.[1]?.trim();
      if (dir && fs.existsSync(dir)) return dir;
    } catch { /* the usual place below */ }
  }
  return path.join(os.homedir(), 'Documents');
}

/**
 * Where the work folder is: PROMPTPAINT_WORK, else the one saved in config, else Documents/promptpaint.
 * With a custom PROMPTPAINT_HOME (tests, portable copies) it stays next to the data: `<home>/work`.
 */
export function workFolder(): string {
  const env = envValue(process.env.PROMPTPAINT_WORK);
  if (env) return path.resolve(env);
  const saved = getConfig().workFolder;
  if (saved) return saved;
  if (envValue(process.env.PROMPTPAINT_HOME)) return path.join(home(), 'work');
  return path.join(documentsDir(), 'promptpaint');
}

/** A brand name as a folder name that works on Windows and Mac. */
export function folderName(name: string): string {
  const clean = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
  return clean.slice(0, 60) || 'brand';
}

/** The folder of one client inside the work folder. */
export const clientFolder = (brandName: string): string => path.join(workFolder(), folderName(brandName));

const PHOTOS = { en: 'Logos and photos', es: 'Logos y fotos' } as const;

const README = {
  en: (o: { brand?: string; slug?: string; photos: string }) => `# promptpaint${o.brand ? ` · ${o.brand}` : ''}

This is your promptpaint work folder${o.brand ? ` for ${o.brand}` : ''}.

- **For you:** put your logo and photos of your work in "${o.photos}". In a chat, say "use the photo of the shop from my folder".
- **Claude project:** in Claude Desktop, Projects → New project → Context → add this folder.
- Your brand and campaigns are kept by promptpaint itself: you do not need to copy anything here.

## For Claude

Use the promptpaint tools for every image: call get_state first.${o.slug ? ` This folder is for the brand "${o.slug}": call use_skin "${o.slug}" at the start of every chat and never mix in other brands.` : ''}
Pictures in this folder can be used as image values by their full path.
`,
  es: (o: { brand?: string; slug?: string; photos: string }) => `# promptpaint${o.brand ? ` · ${o.brand}` : ''}

Esta es tu carpeta de trabajo de promptpaint${o.brand ? ` para ${o.brand}` : ''}.

- **Para ti:** pon tu logo y fotos de tu trabajo en "${o.photos}". En un chat, di «usa la foto de la tienda de mi carpeta».
- **Proyecto de Claude:** en Claude Desktop, Proyectos → Nuevo proyecto → Contexto → añade esta carpeta.
- Tu marca y tus campañas las guarda promptpaint: no hace falta copiar nada aquí.

## For Claude

Use the promptpaint tools for every image: call get_state first.${o.slug ? ` This folder is for the brand "${o.slug}": call use_skin "${o.slug}" at the start of every chat and never mix in other brands.` : ''}
Pictures in this folder can be used as image values by their full path.
`,
} as const;

/**
 * Make the work folder (or the folder of one client) with its README and its photos folder. Never overwrites
 * what the person wrote: the README is written only when it is not there. Returns the folder.
 */
export function ensureWorkFolder(lang: Lang, client?: { name: string; slug: string }): string {
  const dir = client ? clientFolder(client.name) : workFolder();
  const photos = PHOTOS[lang];
  fs.mkdirSync(path.join(dir, photos), { recursive: true });
  const readme = path.join(dir, lang === 'es' ? 'LEEME.md' : 'README.md');
  if (!fs.existsSync(path.join(dir, 'README.md')) && !fs.existsSync(path.join(dir, 'LEEME.md'))) {
    fs.writeFileSync(readme, README[lang]({ ...(client ? { brand: client.name, slug: client.slug } : {}), photos }));
  }
  return dir;
}

/**
 * The folder in words for the guide: "Documents › promptpaint" instead of the whole path with the user name.
 * Falls back to the last two parts of the path.
 */
export function friendlyFolder(dir: string, lang: Lang, docs: string = documentsDir()): string {
  const label = lang === 'es' ? 'Documentos' : 'Documents';
  const rel = path.relative(docs, dir);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return [label, ...rel.split(path.sep)].join(' › ');
  return dir.split(/[\\/]/).filter(Boolean).slice(-2).join(' › ');
}
