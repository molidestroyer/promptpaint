// Knowledge that the MCP server offers from the first chat, without a Claude Project:
// - prompts: the "+" menu of Claude (Make a post, Brand interview, New campaign, Carousel, Search the gallery),
//   each one with the part of the guide that it needs;
// - resources: the design guide, the workflows, the active brand and the gallery catalog.
// The guide is the same text as the promptpaint skill (skill/promptpaint/), so there is one source.
// Everything the AI reads is in English (it answers in the user's language); only the menu titles are translated.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { GetPromptResult, ReadResourceResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { FORMATS } from '../engine/index.js';
import { galleryData } from '../gallery.js';
import { pickLang, type Lang } from '../setup.js';
import { readSkillFile } from '../skill.js';
import { activeSkin, getConfig } from '../store.js';

export const GUIDE_DESIGN = 'references/design-guide.md';
export const GUIDE_WORKFLOWS = 'references/workflows.md';

export const RESOURCES = {
  design: 'promptpaint://guide/design',
  workflows: 'promptpaint://guide/workflows',
  brand: 'promptpaint://brand/active',
  gallery: 'promptpaint://gallery/catalog',
} as const;

/** Language of the menu titles: PROMPTPAINT_LANG, else the language of the computer. */
export const menuLang = (): Lang => pickLang(process.env.PROMPTPAINT_LANG || undefined);

/** One "## Heading" section of a markdown text (up to the next "## "). */
export function section(md: string, heading: string): string {
  const start = md.indexOf(`\n## ${heading}`);
  if (start < 0) throw new Error(`No section "${heading}"`);
  const rest = md.slice(start + 1);
  const end = rest.indexOf('\n## ', 3);
  return (end < 0 ? rest : rest.slice(0, end)).trim();
}

// ── resources ─────────────────────────────────────────────────────────────
export function brandMarkdown(): string {
  const cfg = getConfig();
  if (!cfg.onboardingCompleted) {
    return '# Active brand\n\nNo brand yet. Do the brand interview first (prompt "brand-interview") and save it with `save_skin`.\n';
  }
  const s = activeSkin();
  return [
    `# Active brand: ${s.skin.name}`,
    '',
    '## skin.json',
    '```json', JSON.stringify(s.skin, null, 2), '```',
    '',
    '## BRAND.md',
    s.brand.trim() || '(empty)',
    '',
    '## Learned rules (obey every one)',
    s.learnings.trim() || '(none yet)',
    '',
  ].join('\n');
}

export async function galleryMarkdown(): Promise<string> {
  let data;
  try {
    data = await galleryData();
  } catch (e) {
    return `# Community gallery\n\nThe catalog could not be read (${(e as Error).message}). Try again later with \`search_gallery\`.\n`;
  }
  const rows = [...data.components]
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((e) => `| ${e.code} | ${e.name} | ${e.format} | ${e.category} | ${(e.sectors ?? []).join(', ')} |`);
  const packs = data.collections.map((c) => `- **${c.id}** (${c.name}): ${c.description} → ${c.codes.join(', ')}`);
  return [
    '# Community gallery',
    '',
    'Install a template with `install_component` and its code (for example `OFR-009`). Search with `search_gallery`.',
    '',
    '| Code | Name | Format | Category | Sectors |',
    '|---|---|---|---|---|',
    ...(rows.length ? rows : ['| – | (empty) | | | |']),
    ...(packs.length ? ['', '## Packs', ...packs] : []),
    '',
  ].join('\n');
}

const md = (uri: string, text: string): ReadResourceResult => ({ contents: [{ uri, mimeType: 'text/markdown', text }] });

// ── prompts ───────────────────────────────────────────────────────────────
const T = {
  es: {
    post: ['Crear post', 'Una imagen para redes en tu marca'],
    interview: ['Entrevista de marca', 'Primera vez: tu negocio, colores, fuentes y tono'],
    campaign: ['Campaña nueva', 'Empieza una campaña (un chat = una campaña)'],
    carousel: ['Carrusel', 'Un carrusel de 2 a 10 diapositivas que cuenta una historia'],
    gallery: ['Buscar en la galería', 'Plantillas de la comunidad por sector o pack'],
    idea: 'Qué quieres comunicar (opcional)',
    format: `Formato (opcional): ${Object.keys(FORMATS).join(', ')}`,
    topic: 'Tema del carrusel (opcional)',
    slides: 'Número de diapositivas (opcional)',
    query: 'Qué buscas (opcional)',
    sector: 'Sector del negocio (opcional), p. ej. food, beauty, real-estate',
    reply: 'Responde en español.',
  },
  en: {
    post: ['Make a post', 'One social media image in your brand'],
    interview: ['Brand interview', 'First time: your business, colors, fonts and tone'],
    campaign: ['New campaign', 'Start a campaign (one chat = one campaign)'],
    carousel: ['Carousel', 'A 2-10 slide carousel that tells a story'],
    gallery: ['Search the gallery', 'Community templates by sector or pack'],
    idea: 'What you want to say (optional)',
    format: `Format (optional): ${Object.keys(FORMATS).join(', ')}`,
    topic: 'Topic of the carousel (optional)',
    slides: 'Number of slides (optional)',
    query: 'What you look for (optional)',
    sector: 'Business sector (optional), e.g. food, beauty, real-estate',
    reply: 'Answer in English.',
  },
} as const;

const prompt = (lang: Lang, ask: string, ...knowledge: string[]): GetPromptResult => ({
  messages: [{
    role: 'user',
    content: {
      type: 'text',
      text: [`${ask} ${T[lang].reply}`, ...knowledge.map((k) => `---\n${k.trim()}`)].join('\n\n'),
    },
  }],
});

export function registerKnowledge(server: McpServer, lang: Lang = menuLang()): void {
  const t = T[lang];
  const design = (): string => readSkillFile(GUIDE_DESIGN);
  const flows = (): string => readSkillFile(GUIDE_WORKFLOWS);
  const opt = (d: string) => z.string().optional().describe(d);

  // Resources
  server.registerResource('design-guide', RESOURCES.design, {
    title: lang === 'es' ? 'Guía de diseño' : 'Design guide',
    description: 'Formats, hierarchy, text, color, photos and carousels: best practices of promptpaint',
    mimeType: 'text/markdown',
  }, (uri) => md(uri.href, design()));
  server.registerResource('workflows', RESOURCES.workflows, {
    title: lang === 'es' ? 'Flujos de trabajo' : 'Workflows',
    description: 'Brand interview, post, carousel, campaign, playbooks, gallery and sharing, step by step',
    mimeType: 'text/markdown',
  }, (uri) => md(uri.href, flows()));
  server.registerResource('active-brand', RESOURCES.brand, {
    title: lang === 'es' ? 'Marca activa' : 'Active brand',
    description: 'The active brand: skin (colors, fonts, logo), BRAND.md and the learned rules',
    mimeType: 'text/markdown',
  }, (uri) => md(uri.href, brandMarkdown()));
  server.registerResource('gallery-catalog', RESOURCES.gallery, {
    title: lang === 'es' ? 'Catálogo de la galería' : 'Gallery catalog',
    description: 'Community templates with their codes (OFR-009…), formats, categories, sectors and packs',
    mimeType: 'text/markdown',
  }, async (uri) => md(uri.href, await galleryMarkdown()));

  // Prompts
  server.registerPrompt('create-post', {
    title: t.post[0], description: t.post[1], argsSchema: { idea: opt(t.idea), format: opt(t.format) },
  }, ({ idea, format }) => prompt(lang,
    `Use promptpaint to make one social media image${idea ? ` about: ${idea}` : ''}${format ? `, format ${format}` : ''}. `
      + 'Call get_state first. If there is no brand yet, do the brand interview first. Then create_campaign, choose a component and render_design. '
      + 'Fix the automatic review before you show it. If the idea is vague, propose 2 concrete options.',
    design(), section(flows(), 'Make a post')));

  server.registerPrompt('brand-interview', {
    title: t.interview[0], description: t.interview[1],
  }, () => prompt(lang,
    'Use promptpaint. Call get_state, then do the brand interview (also when a brand exists: then it is a new brand, and use_skin can switch back). '
      + 'Ask at most 2 questions per message and end with save_skin.',
    section(flows(), 'Brand interview')));

  server.registerPrompt('new-campaign', {
    title: t.campaign[0], description: t.campaign[1], argsSchema: { idea: opt(t.idea) },
  }, ({ idea }) => prompt(lang,
    `Use promptpaint. Call get_state first. Then start a new campaign${idea ? ` for: ${idea}` : ''} with create_campaign. `
      + 'If I name an old campaign, give it in references and read its summary.',
    section(flows(), 'Campaign'), section(design(), 'Hierarchy')));

  server.registerPrompt('carousel', {
    title: t.carousel[0], description: t.carousel[1], argsSchema: { topic: opt(t.topic), slides: opt(t.slides) },
  }, ({ topic, slides }) => prompt(lang,
    `Use promptpaint to make a carousel${topic ? ` about: ${topic}` : ''}${slides ? ` with ${slides} slides` : ''}. `
      + 'Call get_state first. Propose the story as a short list (hook, ideas, call to action) and wait for my OK. '
      + 'Then render all slides in one render_design call, with a caption.',
    section(design(), 'Carousels'), section(design(), 'Text'), section(flows(), 'Carousel')));

  server.registerPrompt('search-gallery', {
    title: t.gallery[0], description: t.gallery[1], argsSchema: { query: opt(t.query), sector: opt(t.sector) },
  }, ({ query, sector }) => prompt(lang,
    `Use promptpaint. Call get_state, then search_gallery${query ? ` for "${query}"` : ''}${sector ? ` in the sector ${sector}` : ' in the sector of my brand'}. `
      + 'Show me the best 3-5 templates with their codes, and install the one I choose with install_component.',
    section(flows(), 'Community gallery')));
}
