// The "start here" guide that the installers open at the end: a local HTML page for people who are not
// technical. A header (name, version, language switch), a short hero, then two big numbered steps (open Claude with
// a new chat; paste the first message, with a Copy button). Then an optional Claude project: the Claude Desktop
// "New project" form drawn as it looks, field by field with Copy buttons, and the work folder that the installer
// made in Documents (`workspace.ts`), shown in words ("Documents › promptpaint") and copied as a full path.
// promptpaint works without the skill (the server sends its instructions, prompts and resources), so the skill
// upload is not a step here: it is an optional extra on the website. Last, a cookbook of ready prompts (`ideas.ts`,
// the same source as the editor's Ideas).
// Both languages are in the page (English and Spanish): it opens in the installer's language and a switch at
// the top changes it (remembered in the browser). One file, no network, no external fonts or scripts. Light and
// dark mode follow the system.
import fs from 'node:fs';
import path from 'node:path';
import type { Lang } from './setup.js';
import type { ClientId } from './install.js';
import { home } from './store.js';
import { cookbook } from './web/client/ideas.js';
import { ensureProjectFolder, projectSetup, type ProjectSetup } from './claude-project.js';
import { currentVersion } from './update.js';

export const WELCOME_FILE = 'promptpaint-start.html';
export const LANDING_URL = 'https://molidestroyer.github.io/promptpaint/';

export interface WelcomeOptions {
  lang: Lang;
  /** The AI apps that promptpaint was connected to (display names). */
  apps: string[];
  /** The same apps by id: the steps name only these (none known = Claude Desktop, what the installer prepares). */
  clients?: ClientId[];
  /** Texts for the "New project" form of Claude Desktop, in `lang` (default: the work folder of this computer). */
  project?: ProjectSetup;
  /** Version shown in the header (default: this package). */
  version?: string;
}

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const T = {
  es: {
    title: 'promptpaint está listo',
    badge: 'Instalado',
    lead: 'Dos pasos y estarás creando imágenes con tu marca, hablando con Claude.',
    leadAny: 'Dos pasos y estarás creando imágenes con tu marca, hablando con tu IA.',
    connected: 'Conectado a',
    startH: 'Empieza',
    openH: 'Abre Claude y empieza un chat nuevo',
    openHAny: 'Abre tu app de IA y empieza un chat nuevo',
    ready: 'promptpaint ya está conectado: no tienes que configurar nada.',
    how: {
      claude: 'En <b>Claude Desktop</b> pulsa <b>Nuevo chat</b>.',
      'claude-code': 'En <b>Claude Code</b> empieza una sesión nueva.',
      antigravity: 'En <b>Antigravity</b> abre el panel del agente y empieza una conversación nueva. Si no ves promptpaint, cierra Antigravity y ábrelo otra vez.',
      codex: 'En <b>Codex</b> empieza un chat nuevo.',
      cursor: 'En <b>Cursor</b> abre el chat del agente.',
    },
    askH: 'Pide tu primera imagen',
    askP: 'Copia este mensaje y pégalo en el chat:',
    prompt: 'Hazme un post con promptpaint',
    copy: 'Copiar',
    copied: 'Copiado',
    askNoteAny: 'La primera vez, tu IA te hará unas preguntas sobre tu negocio (nombre, colores, logo) para crear tu marca. Después, cada imagen la usa.',
    askNote: 'La primera vez, Claude te hará unas preguntas sobre tu negocio (nombre, colores, logo) para crear tu marca. Después, cada imagen la usa.',
    projKicker: 'Opcional',
    projH: 'Un proyecto de Claude para tu marca',
    projBadge: 'Beta · plan Pro',
    projP: 'Un proyecto guarda tus instrucciones y tu carpeta de trabajo: cada chat que abras dentro ya sabe qué hacer.',
    how1: 'En Claude Desktop, abre <b>Proyectos</b> en la barra lateral y pulsa <b>Nuevo proyecto</b>.',
    how2: 'Copia cada texto en su campo, tal como ves a la derecha.',
    how3: 'En <b>Contexto</b> pulsa <b>+</b> y elige la carpeta (o pega la ruta en la barra de direcciones de la ventana).',
    how4: 'Pulsa <b>Crear proyecto</b> y abre un chat dentro.',
    formTitle: 'Nuevo proyecto',
    fName: 'Nombre',
    fWork: '¿En qué quieres trabajar?',
    fContext: 'Contexto',
    copyPath: 'Copiar ruta',
    clientsH: '¿Diseñas para varios clientes?',
    clientsP: 'Haz una marca y un proyecto por cliente. En un chat di <b>«Crea la marca de mi cliente [nombre]»</b> y después <b>«Dame los textos del proyecto de Claude para [nombre]»</b>. Claude te crea su carpeta dentro de la tuya, y en el editor eliges el cliente en la barra lateral.',
    bookH: 'Recetario: ideas para pedir',
    bookP: 'Copia una, cambia lo que va entre [corchetes] y pégala en el chat.',
    tipsH: 'Atajos',
    tips: 'En el menú <b>+</b> del chat tienes atajos de promptpaint: Crear post, Carrusel, Campaña nueva, Entrevista de marca y Buscar en la galería.',
    more: 'Más ayuda en la web de promptpaint',
    version: (v: string) => `Versión ${v}`,
  },
  en: {
    title: 'promptpaint is ready',
    badge: 'Installed',
    lead: 'Two steps and you are making images in your brand, by chatting with Claude.',
    leadAny: 'Two steps and you are making images in your brand, by chatting with your AI.',
    connected: 'Connected to',
    startH: 'Get started',
    openH: 'Open Claude and start a new chat',
    openHAny: 'Open your AI app and start a new chat',
    ready: 'promptpaint is already connected: there is nothing to set up.',
    how: {
      claude: 'In <b>Claude Desktop</b> click <b>New chat</b>.',
      'claude-code': 'In <b>Claude Code</b> start a new session.',
      antigravity: 'In <b>Antigravity</b> open the agent panel and start a new conversation. If promptpaint does not show, close Antigravity and open it again.',
      codex: 'In <b>Codex</b> start a new chat.',
      cursor: 'In <b>Cursor</b> open the agent chat.',
    },
    askH: 'Ask for your first image',
    askP: 'Copy this message and paste it in the chat:',
    prompt: 'Make me a post with promptpaint',
    copy: 'Copy',
    copied: 'Copied',
    askNoteAny: 'The first time, your AI asks a few questions about your business (name, colors, logo) to make your brand. Then every image uses it.',
    askNote: 'The first time, Claude asks a few questions about your business (name, colors, logo) to make your brand. Then every image uses it.',
    projKicker: 'Optional',
    projH: 'A Claude project for your brand',
    projBadge: 'Beta · Pro plan',
    projP: 'A project keeps your instructions and your work folder: every chat you open in it already knows what to do.',
    how1: 'In Claude Desktop, open <b>Projects</b> in the side bar and click <b>New project</b>.',
    how2: 'Copy each text into its field, as you see on the right.',
    how3: 'In <b>Context</b> click <b>+</b> and choose the folder (or paste the path in the address bar of the window).',
    how4: 'Click <b>Create project</b> and open a chat in it.',
    formTitle: 'New project',
    fName: 'Name',
    fWork: 'What do you want to work on?',
    fContext: 'Context',
    copyPath: 'Copy path',
    clientsH: 'Do you design for several clients?',
    clientsP: 'Make one brand and one project per client. In a chat say <b>"Make the brand of my client [name]"</b>, then <b>"Give me the Claude project texts for [name]"</b>. Claude makes its folder inside yours, and in the editor you pick the client in the side bar.',
    bookH: 'Cookbook: ideas to ask for',
    bookP: 'Copy one, change the part in [square brackets] and paste it in the chat.',
    tipsH: 'Shortcuts',
    tips: 'The <b>+</b> menu of the chat has promptpaint shortcuts: Make a post, Carousel, New campaign, Brand interview and Search the gallery.',
    more: 'More help on the promptpaint website',
    version: (v: string) => `Version ${v}`,
  },
} as const;

// Small line icons (Lucide shapes, ISC), drawn with the text color.
const ICON = {
  copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
  folder: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>',
  users: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
  chat: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg>',
  spark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.9 5.8L20 10l-6.1 1.2L12 17l-1.9-5.8L4 10l6.1-1.2Z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8Z"/></svg>',
};

/** A button that copies `value`: the label changes to "Copied" for a moment. */
const copyBtn = (value: string, label: string, done: string, cls = ''): string =>
  `<button class="copy${cls ? ` ${cls}` : ''}" type="button" data-copy="${esc(value)}" data-done="${esc(done)}">${ICON.copy}${ICON.check}<span>${esc(label)}</span></button>`;

/** One language of the guide: a <main> with that lang. The page holds both; a switch at the top shows one. */
function guideFor(lang: Lang, o: WelcomeOptions, p: ProjectSetup, version: string): string {
  const t = T[lang];
  const apps = o.apps.filter(Boolean);
  // Only the apps of this computer: Claude Desktop gets the project and the + menu; Claude or not sets the words.
  const clients: ClientId[] = o.clients?.length ? [...new Set(o.clients)] : ['claude'];
  const desktop = clients.includes('claude');
  const claude = desktop || clients.includes('claude-code');
  const how = clients.map((c) => t.how[c]);
  const open = how.length === 1 ? `<p>${how[0]} ${t.ready}</p>` : `<ul class="apps-how">${how.map((h) => `<li>${h}</li>`).join('')}</ul><p>${t.ready}</p>`;
  const steps = [
    `<li class="step"><span class="num">1</span><div><h3>${claude && clients.length === 1 ? t.openH : t.openHAny}</h3>${open}</div></li>`,
    `<li class="step"><span class="num">2</span><div><h3>${t.askH}</h3><p>${t.askP}</p>
      <div class="bubble"><span class="say">${esc(t.prompt)}</span>${copyBtn(t.prompt, t.copy, t.copied, 'primary')}</div>
      <p class="note">${claude ? t.askNote : t.askNoteAny}</p></div></li>`,
  ];
  const field = (label: string, value: string, tall = false): string => `<div class="field"><div class="flabel">${label}</div>
        <div class="fbox${tall ? ' tall' : ''}"><span>${esc(value)}</span>${copyBtn(value, t.copy, t.copied, 'mini')}</div></div>`;
  const project = `<section class="card proj" aria-labelledby="proj-${lang}">
    <div class="proj-text">
      <p class="kicker">${t.projKicker} <span class="pill">${t.projBadge}</span></p>
      <h2 id="proj-${lang}">${t.projH}</h2>
      <p class="muted">${t.projP}</p>
      <ol class="how"><li>${t.how1}</li><li>${t.how2}</li><li>${t.how3}</li><li>${t.how4}</li></ol>
    </div>
    <div class="form" role="group" aria-label="${esc(t.formTitle)}">
      <div class="form-head"><b>${t.formTitle}</b><span class="x" aria-hidden="true">×</span></div>
      ${field(t.fName, p.name)}
      ${field(t.fWork, p.work, true)}
      <div class="field"><div class="flabel">${t.fContext}</div>
        <div class="drop"><span class="ficon">${ICON.folder}</span><div class="where"><b>${esc(p.folderLabel)}</b><small>${esc(p.folder)}</small></div>${copyBtn(p.folder, t.copyPath, t.copied, 'mini')}</div>
        <p class="fnote">${esc(p.folderNote)}</p></div>
    </div>
    <div class="clients"><span class="cicon">${ICON.users}</span><div><h3>${t.clientsH}</h3><p>${t.clientsP}</p></div></div>
  </section>`;
  const recipes = cookbook(lang).map((r) => `<li class="recipe"><h3>${esc(r.title)}</h3><p class="when">${esc(r.when)}</p>
      <blockquote>${esc(r.prompt)}</blockquote>${copyBtn(r.prompt, t.copy, t.copied, 'ghost')}</li>`);
  return `<main lang="${lang}" data-title="${esc(t.title)}">
  <section class="hero">
    <span class="ok">${ICON.check}</span>
    <div>
      <p class="kicker">${t.badge} · ${esc(t.version(version))}</p>
      <h1>${t.title}</h1>
      <p class="lead">${claude ? t.lead : t.leadAny}</p>
      ${apps.length ? `<p class="apps"><span>${t.connected}</span>${apps.map((a) => `<span class="chip">${esc(a)}</span>`).join('')}</p>` : ''}
    </div>
  </section>
  <section aria-labelledby="start-${lang}">
    <h2 class="sect" id="start-${lang}">${ICON.chat}${t.startH}</h2>
    <ol class="steps">
    ${steps.join('\n    ')}
    </ol>
  </section>
  ${desktop ? project : ''}
  <section class="book" aria-labelledby="book-${lang}">
    <h2 class="sect" id="book-${lang}">${ICON.spark}${t.bookH}</h2>
    <p class="muted">${t.bookP}</p>
    <ul class="recipes">
    ${recipes.join('\n    ')}
    </ul>
  </section>
  ${desktop ? `<p class="tips"><b>${t.tipsH}.</b> ${t.tips}</p>` : ''}
  <footer><a href="${LANDING_URL}${lang === 'es' ? '?lang=es' : ''}" target="_blank" rel="noopener">${t.more} →</a><span class="ver">promptpaint ${esc(version)}</span></footer>
</main>`;
}

const LANGS: Lang[] = ['en', 'es'];
const LANG_NAMES: Record<Lang, string> = { en: 'English', es: 'Español' };

export function welcomeHtml(o: WelcomeOptions): string {
  const version = o.version ?? currentVersion();
  // The other language keeps the same folder (it is this computer's path), with its own words.
  const projectFor = (l: Lang): ProjectSetup => {
    if (o.project && l === o.lang) return o.project;
    const p = projectSetup(l);
    return o.project ? { ...p, folder: o.project.folder, folderLabel: o.project.folderLabel } : p;
  };
  const guides = LANGS.map((l) => guideFor(l, o, projectFor(l), version)).join('\n');
  const switcher = `<nav class="langs" aria-label="Language / Idioma">${LANGS.map((l) => `<button type="button" class="lang" data-lang="${l}" aria-pressed="${l === o.lang}">${LANG_NAMES[l]}</button>`).join('')}</nav>`;

  return `<!doctype html>
<html lang="${o.lang}" data-lang="${o.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(T[o.lang].title)}</title>
<style>
  :root {
    --bg: #f5f3ee; --bg2: #ece8df; --panel: #ffffff; --panel2: #faf8f4; --text: #1b1916; --muted: #625c53; --faint: #8d867b;
    --line: #e4ded3; --line2: #d6cfc2; --accent: #e5522a; --accent2: #ff8a3d; --on-accent: #ffffff; --soft: #fdeee7;
    --ok: #16a34a; --shadow: 0 1px 2px rgba(28, 22, 14, .06), 0 8px 24px rgba(28, 22, 14, .06);
    --radius: 18px; --mono: ui-monospace, "Cascadia Mono", Consolas, Menlo, monospace;
  }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #121110; --bg2: #191715; --panel: #1d1b19; --panel2: #232120; --text: #f4f1ec; --muted: #b3aca1; --faint: #8a8378;
      --line: #2f2c28; --line2: #3b3732; --accent: #ff6a3d; --accent2: #ffa04d; --on-accent: #1a0c06; --soft: #2b1d17;
      --ok: #4ade80; --shadow: 0 1px 2px rgba(0, 0, 0, .4), 0 10px 30px rgba(0, 0, 0, .35); }
  }
  * { box-sizing: border-box; margin: 0; }
  html { -webkit-text-size-adjust: 100%; }
  body { background: radial-gradient(1200px 500px at 50% -120px, var(--soft), transparent 70%), var(--bg); color: var(--text);
    font: 17px/1.6 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; padding: 0 20px 72px; min-height: 100vh; }
  svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; flex: none; }
  b { font-weight: 650; }
  .top { max-width: 960px; margin: 0 auto; padding: 22px 0; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .brand { font-weight: 800; font-size: 20px; letter-spacing: -.02em; }
  .brand span { background: linear-gradient(90deg, var(--accent), var(--accent2)); -webkit-background-clip: text; background-clip: text; color: transparent; }
  .langs { display: inline-flex; padding: 3px; gap: 2px; background: var(--panel); border: 1px solid var(--line); border-radius: 99px; box-shadow: var(--shadow); }
  .lang { font: inherit; font-size: 14px; font-weight: 600; border: 0; background: transparent; color: var(--muted); border-radius: 99px; padding: 6px 14px; cursor: pointer; }
  .lang[aria-pressed="true"] { background: var(--text); color: var(--bg); }
  html[data-lang="en"] main[lang="es"], html[data-lang="es"] main[lang="en"] { display: none; }
  main { max-width: 960px; margin: 0 auto; display: grid; gap: 28px; }
  .hero { display: flex; gap: 22px; align-items: flex-start; padding: 28px 0 6px; }
  .ok { width: 56px; height: 56px; border-radius: 16px; display: grid; place-items: center; flex: none; color: var(--on-accent);
    background: linear-gradient(135deg, var(--accent), var(--accent2)); box-shadow: 0 8px 24px color-mix(in srgb, var(--accent) 35%, transparent); }
  .ok svg { width: 30px; height: 30px; stroke-width: 3; }
  .kicker { font-size: 13px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--accent); }
  h1 { font-size: clamp(32px, 5vw, 46px); line-height: 1.08; letter-spacing: -.03em; margin-top: 4px; }
  .lead { font-size: 19px; color: var(--muted); margin-top: 10px; max-width: 620px; }
  .apps { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 14px; font-size: 14px; color: var(--faint); }
  .apps > span:first-child { margin-right: 4px; }
  .chip { background: var(--panel); border: 1px solid var(--line); border-radius: 99px; padding: 2px 10px; color: var(--muted); font-weight: 600; }
  h2.sect { display: flex; align-items: center; gap: 10px; font-size: 22px; letter-spacing: -.01em; margin-bottom: 14px; }
  h2.sect svg { color: var(--accent); width: 22px; height: 22px; }
  .muted { color: var(--muted); }
  .card { background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); box-shadow: var(--shadow); }
  ol.steps { list-style: none; padding: 0; display: grid; grid-template-columns: 1fr 1.35fr; gap: 16px; }
  .step { background: var(--panel); border: 1px solid var(--line); border-radius: var(--radius); box-shadow: var(--shadow); padding: 24px; display: flex; gap: 16px; }
  .num { width: 36px; height: 36px; border-radius: 11px; flex: none; display: grid; place-items: center; font-weight: 800; font-size: 17px;
    background: var(--soft); color: var(--accent); border: 1px solid color-mix(in srgb, var(--accent) 25%, transparent); }
  .step h3 { font-size: 19px; line-height: 1.3; margin: 5px 0 6px; }
  .step p { color: var(--muted); font-size: 16px; }
  .apps-how { color: var(--muted); font-size: 16px; margin: 0 0 8px; padding-left: 20px; display: grid; gap: 6px; }
  .bubble { margin-top: 14px; display: flex; align-items: center; gap: 12px; justify-content: space-between; flex-wrap: wrap;
    background: var(--panel2); border: 1px solid var(--line2); border-radius: 16px 16px 16px 4px; padding: 12px 12px 12px 18px; }
  .say { font-size: 20px; font-weight: 700; letter-spacing: -.01em; }
  .note { font-size: 14px; color: var(--faint); margin-top: 12px; }
  .copy { font: inherit; font-size: 14px; font-weight: 650; display: inline-flex; align-items: center; gap: 7px; cursor: pointer; white-space: nowrap;
    border: 1px solid var(--line2); background: var(--panel); color: var(--text); border-radius: 10px; padding: 8px 14px; transition: background .15s, border-color .15s, transform .05s; }
  .copy:hover { border-color: var(--faint); } .copy:active { transform: translateY(1px); }
  .copy svg { width: 16px; height: 16px; } .copy svg + svg { display: none; }
  .copy.done svg:first-child { display: none; } .copy.done svg + svg { display: block; } .copy.done { color: var(--ok); border-color: var(--ok); }
  .copy.primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent); padding: 10px 18px; font-size: 15px; }
  .copy.primary:hover { filter: brightness(1.06); } .copy.primary.done { background: var(--ok); border-color: var(--ok); color: #fff; }
  .copy.mini { padding: 5px 10px; font-size: 13px; border-radius: 8px; flex: none; }
  .copy.ghost { align-self: flex-start; margin-top: auto; }
  button:focus-visible, a:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 2px; }
  .proj { padding: 28px; display: grid; grid-template-columns: 1fr 1.1fr; gap: 28px; align-items: start; }
  .proj h2 { font-size: 26px; line-height: 1.2; letter-spacing: -.02em; margin: 6px 0 8px; }
  .pill { display: inline-block; margin-left: 6px; font-size: 11px; letter-spacing: .04em; background: var(--soft); color: var(--accent); border-radius: 99px; padding: 2px 9px; vertical-align: 1px; }
  ol.how { list-style: none; padding: 0; margin-top: 18px; display: grid; gap: 12px; counter-reset: h; }
  ol.how li { position: relative; padding-left: 38px; font-size: 15px; color: var(--muted); counter-increment: h; }
  ol.how li::before { content: counter(h); position: absolute; left: 0; top: 0; width: 26px; height: 26px; border-radius: 99px; display: grid; place-items: center;
    font-size: 13px; font-weight: 800; background: var(--text); color: var(--bg); }
  ol.how b { color: var(--text); }
  .form { background: var(--panel2); border: 1px solid var(--line2); border-radius: 16px; padding: 18px; display: grid; gap: 14px; }
  .form-head { display: flex; justify-content: space-between; align-items: center; font-size: 17px; }
  .x { color: var(--faint); font-size: 22px; line-height: 1; }
  .flabel { font-size: 14px; font-weight: 650; margin-bottom: 6px; }
  .fbox { display: flex; align-items: center; gap: 10px; background: var(--panel); border: 1px solid var(--line2); border-radius: 12px; padding: 9px 9px 9px 14px; font-size: 15px; }
  .fbox span { flex: 1; min-width: 0; }
  .fbox.tall { align-items: flex-start; } .fbox.tall span { font-size: 14px; color: var(--muted); line-height: 1.5; }
  .drop { display: flex; align-items: center; gap: 12px; border: 1.5px dashed var(--line2); border-radius: 12px; padding: 14px; background: var(--panel); }
  .ficon { width: 40px; height: 40px; border-radius: 10px; display: grid; place-items: center; background: var(--soft); color: var(--accent); flex: none; }
  .ficon svg { width: 22px; height: 22px; }
  .where { flex: 1; min-width: 0; display: grid; } .where b { font-size: 16px; }
  .where small { font-family: var(--mono); font-size: 12px; color: var(--faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .fnote { font-size: 13px; color: var(--faint); margin-top: 8px; }
  .clients { grid-column: 1 / -1; display: flex; gap: 14px; border-top: 1px solid var(--line); padding-top: 22px; }
  .cicon { width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; background: var(--panel2); border: 1px solid var(--line); flex: none; }
  .clients h3 { font-size: 17px; } .clients p { font-size: 15px; color: var(--muted); margin-top: 2px; } .clients b { color: var(--text); }
  ul.recipes { list-style: none; padding: 0; margin-top: 16px; display: grid; grid-template-columns: repeat(auto-fill, minmax(270px, 1fr)); gap: 14px; }
  .recipe { background: var(--panel); border: 1px solid var(--line); border-radius: 16px; padding: 18px; display: flex; flex-direction: column; box-shadow: var(--shadow); }
  .recipe h3 { font-size: 16px; } .recipe .when { color: var(--faint); font-size: 14px; margin-top: 2px; }
  blockquote { margin: 12px 0 14px; font-size: 14px; line-height: 1.5; background: var(--panel2); border-left: 3px solid var(--accent); border-radius: 4px 10px 10px 4px; padding: 10px 12px; }
  .tips { font-size: 15px; color: var(--muted); background: var(--panel2); border: 1px solid var(--line); border-radius: 14px; padding: 14px 18px; }
  .tips b { color: var(--text); }
  footer { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; font-size: 14px; color: var(--faint); padding-top: 4px; }
  footer a { color: var(--accent); font-weight: 650; text-decoration: none; } footer a:hover { text-decoration: underline; }
  @media (max-width: 820px) { ol.steps, .proj { grid-template-columns: 1fr; } .proj { padding: 22px; } }
  @media (max-width: 520px) { body { padding: 0 14px 56px; } .hero { flex-direction: column; gap: 14px; } .step { padding: 18px; flex-direction: column; gap: 10px; } .say { font-size: 18px; } }
  @media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
</style>
</head>
<body>
<header class="top"><div class="brand">prompt<span>paint</span></div>${switcher}</header>
${guides}
<script>
  var root = document.documentElement;
  function setLang(l, save) {
    var main = document.querySelector('main[lang="' + l + '"]');
    if (!main) return;
    root.setAttribute('data-lang', l); root.setAttribute('lang', l);
    document.title = main.getAttribute('data-title') || document.title;
    document.querySelectorAll('.lang').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-lang') === l)); });
    if (save) { try { localStorage.setItem('promptpaint-start-lang', l); } catch (e) { /* private mode: only this visit */ } }
  }
  try { var saved = localStorage.getItem('promptpaint-start-lang'); if (saved) setLang(saved, false); } catch (e) { /* no storage */ }
  document.querySelectorAll('.lang').forEach(function (b) { b.addEventListener('click', function () { setLang(b.getAttribute('data-lang'), true); }); });
  document.querySelectorAll('[data-copy]').forEach(function (b) {
    b.addEventListener('click', function () {
      var text = b.getAttribute('data-copy') || '';
      var label = b.querySelector('span');
      var before = label ? label.textContent : '';
      var done = function () {
        b.classList.add('done'); if (label) label.textContent = b.getAttribute('data-done');
        setTimeout(function () { b.classList.remove('done'); if (label) label.textContent = before; }, 1800);
      };
      var fallback = function () {
        var a = document.createElement('textarea'); a.value = text; document.body.appendChild(a); a.select();
        try { document.execCommand('copy'); done(); } catch (e) { /* the text stays visible on the page */ }
        a.remove();
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
    });
  });
</script>
</body>
</html>
`;
}

/**
 * Write the guide into the promptpaint data folder and return its path. It also makes the work folder (Documents/
 * promptpaint, with its README and a folder for logos and photos) that the guide asks to add to a Claude project.
 */
export function writeWelcome(o: WelcomeOptions, file: string = path.join(home(), WELCOME_FILE)): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let project = o.project;
  try { project ??= ensureProjectFolder(o.lang); } catch { /* the guide still shows where the folder goes */ }
  fs.writeFileSync(file, welcomeHtml({ ...o, ...(project ? { project } : {}) }));
  return file;
}
