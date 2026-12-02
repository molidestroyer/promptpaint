// The "start here" guide that the installers open at the end: a local HTML page for people who are not
// technical. Two big numbered steps (open Claude with a new chat; paste the first message, with a Copy
// button). promptpaint works without the skill (the server sends its instructions, prompts and resources),
// so the skill upload is not a step here: it is an optional extra on the website. Below the steps, a cookbook of
// ready prompts (`ideas.ts`, the same source as the editor's Ideas).
// One file, no network, no external fonts or scripts.
import fs from 'node:fs';
import path from 'node:path';
import type { Lang } from './setup.js';
import { home } from './store.js';
import { cookbook } from './web/client/ideas.js';

export const WELCOME_FILE = 'promptpaint-start.html';
export const LANDING_URL = 'https://molidestroyer.github.io/promptpaint/';

export interface WelcomeOptions {
  lang: Lang;
  /** The AI apps that promptpaint was connected to (display names). */
  apps: string[];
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
  },
} as const;

export function welcomeHtml(o: WelcomeOptions): string {
  const t = T[o.lang];
  const steps: string[] = [];
  steps.push(`<li class="step"><h2>${t.openH}</h2><p>${t.openP}</p></li>`);
  steps.push(`<li class="step"><h2>${t.askH}</h2><p>${t.askP}</p>
  <div class="prompt"><span>${t.prompt}</span><button class="btn primary" type="button" data-copy="${t.prompt}" data-done="${t.copied}">${t.copy}</button></div>
  <p class="note">${t.askNote}</p></li>`);
  const recipes = cookbook(o.lang).map((r) => `<li class="recipe"><h3>${esc(r.title)}</h3><p>${esc(r.when)}</p>
    <div class="prompt small"><span>${esc(r.prompt)}</span><button class="btn" type="button" data-copy="${esc(r.prompt)}" data-done="${t.copied}">${t.copy}</button></div></li>`);

  return `<!doctype html>
<html lang="${o.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>promptpaint</title>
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
  .tips { margin-top: 24px; color: var(--muted); font-size: 16px; }
  footer { margin-top: 28px; font-size: 15px; } footer a { color: var(--accent); }
  @media (max-width: 560px) { h1 { font-size: 32px; } .step { padding: 74px 18px 20px; } .step::before { left: 18px; top: 18px; } }
</style>
</head>
<body>
<main>
  <h1><b>✔</b> ${t.title}</h1>
  <p class="lead">${t.lead}</p>
  ${o.apps.length ? `<p class="apps">${esc(t.connected(o.apps.join(', ')))}</p>` : ''}
  <ol class="steps">
  ${steps.join('\n  ')}
  </ol>
  <section class="book"><h2>${t.bookH}</h2><p>${t.bookP}</p>
  <ul class="recipes">
  ${recipes.join('\n  ')}
  </ul></section>
  <p class="tips"><b>${t.tipsH}:</b> ${t.tips}</p>
  <footer><a href="${LANDING_URL}" target="_blank" rel="noopener">${t.more}</a></footer>
</main>
<script>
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
  fs.writeFileSync(file, welcomeHtml(o));
  return file;
}
