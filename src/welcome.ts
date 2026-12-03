// The "start here" guide that the installers open at the end: a local HTML page for people who are not
// technical. Two big numbered steps (open Claude with a new chat; paste the first message, with a Copy
// button). Then an optional Claude project (Claude Desktop "New project" form, field by field, with the real folder of
// this computer to drag, see `claude-project.ts`). promptpaint works without the skill (the server sends its instructions, prompts and resources),
// so the skill upload is not a step here: it is an optional extra on the website. Below the steps, a cookbook of
// ready prompts (`ideas.ts`, the same source as the editor's Ideas).
// Both languages are in the page (English and Spanish): it opens in the installer's language and a switch at
// the top changes it (remembered in the browser). One file, no network, no external fonts or scripts.
import fs from 'node:fs';
import path from 'node:path';
import type { Lang } from './setup.js';
import { home } from './store.js';
import { cookbook } from './web/client/ideas.js';
import { projectSetup, type ProjectSetup } from './claude-project.js';
import { currentVersion } from './update.js';

export const WELCOME_FILE = 'promptpaint-start.html';
export const LANDING_URL = 'https://molidestroyer.github.io/promptpaint/';

export interface WelcomeOptions {
  lang: Lang;
  /** The AI apps that promptpaint was connected to (display names). */
  apps: string[];
  /** Texts for the "New project" form of Claude Desktop (default: made from the promptpaint data folder). */
  project?: ProjectSetup;
  /** Version shown at the bottom (default: this package). */
  version?: string;
}

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const T = {
  es: {
    title: 'promptpaint está listo',
    lead: 'Dos pasos y a crear imágenes con tu marca.',
    connected: (apps: string) => `Conectado a: ${apps}.`,
    openH: 'Abre Claude y empieza un chat nuevo',
    openP: 'En Claude Desktop pulsa <b>Nuevo chat</b>. promptpaint ya está conectado.',
    askH: 'Pide tu primera imagen',
    askP: 'Copia este mensaje y pégalo en el chat:',
    prompt: 'Hazme un post con promptpaint',
    copy: 'Copiar',
    copied: '¡Copiado!',
    askNote: 'La primera vez, Claude te hará unas preguntas sobre tu negocio (nombre, colores, logo) para crear tu marca. Después, cada imagen la usa.',
    bookH: 'Recetario: ideas para pedir',
    bookP: 'Cópialas, cambia lo que va entre [corchetes] y pégalas en el chat.',
    tipsH: 'Atajos',
    tips: 'En el menú <b>+</b> del chat tienes atajos de promptpaint: Crear post, Carrusel, Campaña nueva, Entrevista de marca y Buscar en la galería.',
    more: 'Más ayuda en la web de promptpaint',
    projH: 'Extra: un proyecto de Claude para tu marca',
    projBadge: 'beta · plan Pro',
    projP: 'Un proyecto guarda tu marca y tus instrucciones: cada chat que abras dentro ya sabe con qué marca trabajar. En Claude Desktop pulsa <b>Proyectos</b> → <b>Nuevo proyecto</b> y rellena así:',
    fName: 'Nombre',
    fWork: '¿En qué quieres trabajar?',
    fContext: 'Contexto',
    fContextP: 'Arrastra esta carpeta al recuadro (o pulsa <b>+</b> y búscala):',
    clientsH: '¿Diseñas para varios clientes?',
    clientsP: 'Haz una marca y un proyecto por cliente. En un chat di: <b>«Crea la marca de mi cliente [nombre]»</b> y después <b>«Dame los textos del proyecto de Claude para [nombre]»</b>. Cada proyecto trabaja solo con su marca, y en el editor eliges el cliente en la barra lateral.',
    version: (v: string) => `Versión ${v}`,
  },
  en: {
    title: 'promptpaint is ready',
    lead: 'Two steps and you are making images in your brand.',
    connected: (apps: string) => `Connected to: ${apps}.`,
    openH: 'Open Claude and start a new chat',
    openP: 'In Claude Desktop click <b>New chat</b>. promptpaint is already connected.',
    askH: 'Ask for your first image',
    askP: 'Copy this message and paste it in the chat:',
    prompt: 'Make me a post with promptpaint',
    copy: 'Copy',
    copied: 'Copied!',
    askNote: 'The first time, Claude asks a few questions about your business (name, colors, logo) to make your brand. Then every image uses it.',
    bookH: 'Cookbook: ideas to ask for',
    bookP: 'Copy one, change the part in [square brackets] and paste it in the chat.',
    tipsH: 'Shortcuts',
    tips: 'The <b>+</b> menu of the chat has promptpaint shortcuts: Make a post, Carousel, New campaign, Brand interview and Search the gallery.',
    more: 'More help on the promptpaint website',
    projH: 'Extra: a Claude project for your brand',
    projBadge: 'beta · Pro plan',
    projP: 'A project keeps your brand and your instructions: every chat you open in it already knows which brand to use. In Claude Desktop click <b>Projects</b> → <b>New project</b> and fill it in like this:',
    fName: 'Name',
    fWork: 'What do you want to work on?',
    fContext: 'Context',
    fContextP: 'Drag this folder onto the box (or click <b>+</b> and find it):',
    clientsH: 'Do you design for several clients?',
    clientsP: 'Make one brand and one project per client. In a chat say: <b>"Make the brand of my client [name]"</b>, then <b>"Give me the Claude project texts for [name]"</b>. Each project works only with its brand, and in the editor you pick the client in the side bar.',
    version: (v: string) => `Version ${v}`,
  },
} as const;

/** One language of the guide: a <main> with that lang. The page holds both; a switch at the top shows one. */
function guideFor(lang: Lang, o: WelcomeOptions, p: ProjectSetup): string {
  const t = T[lang];
  const steps: string[] = [];
  steps.push(`<li class="step"><h2>${t.openH}</h2><p>${t.openP}</p></li>`);
  steps.push(`<li class="step"><h2>${t.askH}</h2><p>${t.askP}</p>
  <div class="prompt"><span>${t.prompt}</span><button class="btn primary" type="button" data-copy="${t.prompt}" data-done="${t.copied}">${t.copy}</button></div>
  <p class="note">${t.askNote}</p></li>`);
  const copyBox = (value: string, cls = 'small'): string => `<div class="prompt ${cls}"><span>${esc(value)}</span><button class="btn" type="button" data-copy="${esc(value)}" data-done="${t.copied}">${t.copy}</button></div>`;
  const project = `<section class="proj"><h2>${t.projH} <span class="pill">${t.projBadge}</span></h2><p>${t.projP}</p>
  <ol class="fields">
    <li><h3>${t.fName}</h3>${copyBox(p.name)}</li>
    <li><h3>${t.fWork}</h3>${copyBox(p.work)}</li>
    <li><h3>${t.fContext}</h3><p>${t.fContextP}</p>${p.folders.map((f) => copyBox(f, 'small path')).join('')}<p class="note">${esc(p.folderNote)}</p></li>
  </ol>
  <h3 class="clients">${t.clientsH}</h3><p>${t.clientsP}</p></section>`;
  const recipes = cookbook(lang).map((r) => `<li class="recipe"><h3>${esc(r.title)}</h3><p>${esc(r.when)}</p>
    <div class="prompt small"><span>${esc(r.prompt)}</span><button class="btn" type="button" data-copy="${esc(r.prompt)}" data-done="${t.copied}">${t.copy}</button></div></li>`);
  return `<main lang="${lang}" data-title="${esc(t.title)}">
  <h1><b>✔</b> ${t.title}</h1>
  <p class="lead">${t.lead}</p>
  ${o.apps.length ? `<p class="apps">${esc(t.connected(o.apps.join(', ')))}</p>` : ''}
  <ol class="steps">
  ${steps.join('\n  ')}
  </ol>
  ${project}
  <section class="book"><h2>${t.bookH}</h2><p>${t.bookP}</p>
  <ul class="recipes">
  ${recipes.join('\n  ')}
  </ul></section>
  <p class="tips"><b>${t.tipsH}:</b> ${t.tips}</p>
  <footer><a href="${LANDING_URL}${lang === 'es' ? '?lang=es' : ''}" target="_blank" rel="noopener">${t.more}</a> · <span class="ver">${esc(t.version(o.version ?? currentVersion()))}</span></footer>
</main>`;
}

const LANGS: Lang[] = ['en', 'es'];
const LANG_NAMES: Record<Lang, string> = { en: 'English', es: 'Español' };

export function welcomeHtml(o: WelcomeOptions): string {
  // The project texts of the other language keep the same folders (they are this computer's paths).
  const projectFor = (l: Lang): ProjectSetup => {
    if (o.project && l === o.lang) return o.project;
    const p = projectSetup(l);
    return o.project ? { ...p, folders: o.project.folders } : p;
  };
  const guides = LANGS.map((l) => guideFor(l, o, projectFor(l))).join('\n');
  const switcher = `<nav class="langs" aria-label="Language / Idioma">${LANGS.map((l) => `<button type="button" class="lang" data-lang="${l}" aria-pressed="${l === o.lang}">${LANG_NAMES[l]}</button>`).join('')}</nav>`;

  return `<!doctype html>
<html lang="${o.lang}" data-lang="${o.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(T[o.lang].title)}</title>
<style>
  :root { --bg: #f6f4ef; --panel: #fff; --text: #1d1b18; --muted: #5f5a52; --line: #e6e1d7; --accent: #e8572a; --on-accent: #fff; --code: #f1ede5; }
  @media (prefers-color-scheme: dark) { :root { --bg: #161513; --panel: #211f1c; --text: #f3efe8; --muted: #b5ada1; --line: #36322c; --accent: #ff7a4d; --on-accent: #1a0d07; --code: #2b2824; } }
  * { box-sizing: border-box; margin: 0; }
  body { background: var(--bg); color: var(--text); font: 18px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; padding: 40px 16px 64px; }
  main { max-width: 720px; margin: 0 auto; }
  h1 { font-size: 40px; line-height: 1.1; letter-spacing: -0.02em; }
  h1 b { color: var(--accent); }
  .lead { color: var(--muted); font-size: 20px; margin-top: 8px; }
  .apps { color: var(--muted); font-size: 15px; margin-top: 4px; }
  ol.steps { list-style: none; padding: 0; margin-top: 32px; counter-reset: s; display: grid; gap: 18px; }
  .step { background: var(--panel); border: 1px solid var(--line); border-radius: 20px; padding: 24px 24px 24px 88px; position: relative; counter-increment: s; }
  .step::before { content: counter(s); position: absolute; left: 24px; top: 22px; width: 44px; height: 44px; border-radius: 12px; background: var(--accent); color: var(--on-accent); font-weight: 900; font-size: 22px; display: flex; align-items: center; justify-content: center; }
  .step h2 { font-size: 23px; line-height: 1.25; margin-bottom: 6px; }
  .step p { color: var(--muted); }
  .pill { font-size: 13px; font-weight: 700; background: var(--code); color: var(--muted); border-radius: 99px; padding: 3px 10px; vertical-align: middle; white-space: nowrap; }
  ol.sub { margin: 12px 0 0 20px; padding: 0; display: grid; gap: 6px; }
  .row { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 16px; }
  .btn { font: inherit; font-weight: 700; font-size: 17px; border: 1px solid var(--line); background: var(--panel); color: var(--text); border-radius: 12px; padding: 11px 18px; cursor: pointer; text-decoration: none; display: inline-block; }
  .btn.primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
  .btn:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
  .prompt { display: flex; align-items: center; gap: 12px; justify-content: space-between; background: var(--code); border-radius: 14px; padding: 14px 14px 14px 20px; margin-top: 12px; flex-wrap: wrap; }
  .prompt span { font-size: 21px; font-weight: 700; }
  .path { font-size: 14px; margin-top: 12px; overflow-wrap: anywhere; }
  code { background: var(--code); border-radius: 6px; padding: 2px 6px; font-size: 14px; }
  .note { font-size: 15px; margin-top: 12px; }
  .book { margin-top: 36px; } .book h2 { font-size: 26px; } .book > p { color: var(--muted); margin-top: 4px; }
  ul.recipes { list-style: none; padding: 0; margin-top: 16px; display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; }
  .recipe { background: var(--panel); border: 1px solid var(--line); border-radius: 16px; padding: 16px 18px; display: flex; flex-direction: column; }
  .recipe h3 { font-size: 18px; } .recipe p { color: var(--muted); font-size: 15px; margin-top: 2px; flex: 1; }
  .prompt.small { padding: 10px 10px 10px 14px; } .prompt.small span { font-size: 15px; font-weight: 600; flex: 1 1 180px; }
  .proj { margin-top: 36px; background: var(--panel); border: 1px solid var(--line); border-radius: 20px; padding: 24px; }
  .proj h2 { font-size: 24px; line-height: 1.25; } .proj > p { color: var(--muted); margin-top: 6px; }
  ol.fields { margin: 14px 0 0 22px; padding: 0; display: grid; gap: 14px; } ol.fields h3 { font-size: 17px; } ol.fields p { color: var(--muted); font-size: 15px; }
  .prompt.path span { font-family: ui-monospace, Consolas, monospace; font-size: 14px; overflow-wrap: anywhere; }
  .proj h3.clients { font-size: 18px; margin-top: 18px; }
  .tips { margin-top: 24px; color: var(--muted); font-size: 16px; }
  footer { margin-top: 28px; font-size: 15px; color: var(--muted); } footer a { color: var(--accent); }
  html[data-lang="en"] main[lang="es"], html[data-lang="es"] main[lang="en"] { display: none; }
  .langs { max-width: 720px; margin: 0 auto 18px; display: flex; justify-content: flex-end; gap: 6px; }
  .lang { font: inherit; font-size: 15px; font-weight: 600; border: 1px solid var(--line); background: var(--panel); color: var(--muted); border-radius: 99px; padding: 5px 14px; cursor: pointer; }
  .lang[aria-pressed="true"] { background: var(--text); color: var(--bg); border-color: var(--text); }
  .lang:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
  @media (max-width: 560px) { h1 { font-size: 32px; } .step { padding: 74px 18px 20px; } .step::before { left: 18px; top: 18px; } }
</style>
</head>
<body>
${switcher}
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
      var label = b.textContent;
      var done = function () { b.textContent = b.getAttribute('data-done'); setTimeout(function () { b.textContent = label; }, 1800); };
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

/** Write the guide into the promptpaint data folder and return its path. */
export function writeWelcome(o: WelcomeOptions, file: string = path.join(home(), WELCOME_FILE)): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // The guide asks to drag the brands folder into a Claude project: it must exist before the first brand.
  try { fs.mkdirSync(path.join(home(), 'skins'), { recursive: true }); } catch { /* the path in the guide is still right */ }
  fs.writeFileSync(file, welcomeHtml(o));
  return file;
}
