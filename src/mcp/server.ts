// promptpaint MCP server: the bridge between the AI (Claude Desktop, Claude Code, any MCP client) and the engine.
// Rules for tool results: short text, file paths and small JPEG thumbnails. Never a full PNG or a big HTML.
import fs from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { CATEGORIES, closeBrowser, FORMATS, getComponent, listComponents } from '../engine/index.js';
import { layersOf, patchSlide, renderDesign, saveAndRender, type RenderedSlide } from '../designs.js';
import { installComponent, saveComponent, searchGallery, shareComponent, templateFromSlide } from '../gallery.js';
import { PKG_ROOT } from '../paths.js';
import {
  activeSkin, addLearning, campaignSummary, closeCampaign, componentDirs, createCampaign, getCampaign, getConfig, getDesign,
  getPlaybook, home, listCampaigns, listPlaybooks, listSkins, markSupportShown, saveSkin, savePlaybook, SUPPORT_URL, supportDue, useSkin,
} from '../store.js';
import { editorLink, openInBrowser, startEditor } from '../web/server.js';
import type { ComponentManifest } from '../types.js';

const VERSION = (JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8')) as { version: string }).version;
const LONG_CAMPAIGN = 15;   // renders: after this, suggest to close the campaign and open a new chat

const text = (data: unknown): CallToolResult => ({ content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 1) }] });

function needOnboarding(): void {
  if (!getConfig().onboardingCompleted) {
    throw new Error('The brand is not set up yet. Do the first-time interview (see get_state) and call save_skin first.');
  }
}

function notes(campaign: string): string[] {
  const out: string[] = [];
  const c = getCampaign(campaign);
  if (c.renders >= LONG_CAMPAIGN) {
    out.push(`Note: this campaign has ${c.renders} images. If the user is happy, suggest close_campaign and a new chat (faster and cheaper).`);
  }
  if (supportDue()) {
    markSupportShown();
    out.push(`Support note (show once, one friendly line): promptpaint is free; a coffee helps: ${SUPPORT_URL}`);
  }
  return out;
}

/** Text + review warnings + editor link + up to 4 thumbnails, so that the AI can check its own work. */
async function renderResult(campaign: string, design: string, renders: RenderedSlide[], extra: string[] = []): Promise<CallToolResult> {
  const review = renders.flatMap((r) => (r.review ?? []).map((i) => `- slide ${r.slide}: ${i.message}`));
  const editor = await startEditor().then((e) => editorLink(e, campaign)).catch(() => null);
  const lines = [
    `Design ${design} of campaign ${campaign}: ${renders.length} image(s).`,
    ...renders.map((r) => `- slide ${r.slide}: ${r.file} (${r.width}x${r.height}, ${Math.round(r.bytes / 1024)} KB)`),
    review.length
      ? `Automatic review found ${review.length} problem(s). Fix them with edit_slide before you show the result (max 2 tries):\n${review.join('\n')}`
      : 'Automatic review: no problems found (cut text, contrast, overlaps, empty areas, app buttons).',
    'Also LOOK at the thumbnails below: balance, photo crop, hierarchy (one big thing, then the rest).',
    ...(editor ? [`Visual editor (tell the user once per chat that they can move and scale parts by hand here): ${editor}`] : []),
    ...extra,
    ...notes(campaign),
  ];
  const images = renders.filter((r) => r.thumbnail && fs.existsSync(r.thumbnail)).slice(0, 4)
    .map((r) => ({ type: 'image' as const, data: fs.readFileSync(r.thumbnail as string).toString('base64'), mimeType: 'image/jpeg' }));
  return { content: [{ type: 'text', text: lines.join('\n') }, ...images] };
}

const formatEnum = z.enum(Object.keys(FORMATS) as [keyof typeof FORMATS, ...(keyof typeof FORMATS)[]]);
const adjustSchema = z.object({
  x: z.number().optional(), y: z.number().optional(), scale: z.number().positive().optional(),
  rotate: z.number().optional(), opacity: z.number().min(0).max(1).optional(), hidden: z.boolean().optional(),
}).describe('px of the canvas; x/y move from the original place');
const imageSchema = z.object({
  src: z.string().describe('local image path or https URL'), x: z.number().optional(), y: z.number().optional(), w: z.number().optional(), h: z.number().optional(),
  fit: z.enum(['contain', 'cover']).optional(), radius: z.number().optional(), shadow: z.boolean().optional(), rotate: z.number().optional(), opacity: z.number().optional(),
});
const slideSchema = z.object({
  component: z.string().describe('component id from list_components'),
  props: z.record(z.string(), z.string()).optional().describe('field values; image fields take a local path or https URL'),
  format: formatEnum.optional(),
  background: z.string().optional().describe('CSS color/gradient, or a photo path/URL'),
  backgroundTint: z.string().optional().describe('e.g. rgba(0,0,0,.4) to darken a photo background'),
  adjust: z.record(z.string(), adjustSchema).optional().describe('by data-layer-id'),
  images: z.array(imageSchema).optional().describe('extra pictures on top (logos, stickers)'),
  css: z.string().optional().describe('extra CSS rules, only if adjust and props are not enough'),
});

export function createServer(): McpServer {
  const instructions = fs.readFileSync(path.join(PKG_ROOT, 'AGENTS.md'), 'utf8');
  const server = new McpServer({ name: 'promptpaint', version: VERSION }, { instructions });

  server.registerTool('get_state', {
    title: 'Get state',
    description: 'Call first in every chat. Brand (skin, BRAND.md, learnings), onboarding status, campaigns, playbooks, formats.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, async () => {
    const cfg = getConfig();
    const s = activeSkin();
    return text({
      onboardingCompleted: cfg.onboardingCompleted,
      ...(cfg.onboardingCompleted ? {} : { interview: 'Do Rule 0 of the instructions. Fill this template:', skinTemplate: s.skin, brandTemplate: s.brand }),
      activeSkin: s.slug, skins: listSkins(), skin: cfg.onboardingCompleted ? s.skin : undefined,
      brand: cfg.onboardingCompleted ? s.brand : undefined, learnings: s.learnings || undefined,
      campaigns: listCampaigns().filter((c) => !c.archived).slice(0, 10).map((c) => `${c.slug} (${c.designs} designs)`),
      archivedCampaigns: listCampaigns().filter((c) => c.archived).slice(0, 10).map((c) => c.slug),
      playbooks: listPlaybooks().map((p) => `${p.id}: ${p.title}`),
      formats: Object.fromEntries(Object.entries(FORMATS).map(([k, v]) => [k, `${v.w}x${v.h} ${v.label}`])),
      dataFolder: home(),
    });
  });

  server.registerTool('save_skin', {
    title: 'Save brand',
    description: 'End of the first-time interview (or a new brand): save the skin and BRAND.md, and make it active.',
    inputSchema: {
      slug: z.string().describe('short id, lowercase-with-dashes, e.g. "valles-homes"'),
      skin: z.object({
        name: z.string(), handle: z.string().optional(), sector: z.string().optional(),
        colors: z.object({ primary: z.string().optional(), accent: z.string().optional(), background: z.string().optional(), text: z.string().optional() }).optional(),
        fonts: z.object({ heading: z.string().optional(), body: z.string().optional() }).optional().describe('Google Fonts family names'),
        logo: z.string().optional().describe('local path of the logo file (it is copied into the skin)'),
        formats: z.array(formatEnum).optional(),
      }),
      brand_md: z.string().describe('BRAND.md: audience, tone, visual rules, forbidden things'),
    },
  }, async ({ slug, skin, brand_md }) => {
    const dir = saveSkin(slug, skin, brand_md);
    return text(`Brand "${skin.name}" saved in ${dir} and active. Ask the user for the first image.`);
  });

  server.registerTool('use_skin', {
    title: 'Switch brand', description: 'Make another saved skin active (for users with more than one brand).',
    inputSchema: { slug: z.string() },
  }, async ({ slug }) => { useSkin(slug); return text(`Active brand: ${slug}`); });

  server.registerTool('list_components', {
    title: 'List components',
    description: 'Designs that you can fill: id, format, category and fields. Choose one before you design.',
    inputSchema: { format: formatEnum.optional(), category: z.string().optional() },
    annotations: { readOnlyHint: true },
  }, async ({ format, category }) => {
    const rows = listComponents(componentDirs())
      .filter((c) => (!format || c.format === format) && (!category || c.category === category))
      .map((c) => `${c.id}\t${c.format}\t${c.category}\t${c.description}\n  fields: ${c.params.map((p) => `${p.key}${p.type === 'image' ? '(image)' : ''}${p.max ? `≤${p.max}` : ''}`).join(', ')}`);
    return text(rows.join('\n') || 'No components for this filter.');
  });

  server.registerTool('get_component', {
    title: 'Get component', description: 'Fields of one component with labels and examples. html=true also gives the template (only to make a new component).',
    inputSchema: { id: z.string(), html: z.boolean().optional() },
    annotations: { readOnlyHint: true },
  }, async ({ id, html }) => {
    const c = getComponent(id, componentDirs());
    return text({ id: c.id, name: c.name, format: c.format, category: c.category, description: c.description, params: c.params, ...(html ? { template: c.html } : {}) });
  });

  server.registerTool('create_campaign', {
    title: 'Create campaign', description: 'Start a campaign (one per chat). references = slugs of old campaigns to use as context.',
    inputSchema: { title: z.string(), playbook: z.string().optional(), references: z.array(z.string()).optional() },
  }, async ({ title, playbook, references }) => {
    needOnboarding();
    if (playbook) getPlaybook(playbook);
    const c = createCampaign({ title, playbook: playbook ?? null, references: references ?? [] });
    const refs = c.references.map((r) => `\n--- ${r} ---\n${campaignSummary(r)}`).join('');
    return text(`Campaign "${c.slug}" created.${refs}`);
  });

  server.registerTool('render_design', {
    title: 'Make a design',
    description: 'Save a new design (1-10 slides; a carousel = several slides) in the campaign and render it to PNG. Gives thumbnails to check.',
    inputSchema: {
      campaign: z.string(), slides: z.array(slideSchema).min(1).max(10),
      design: z.string().optional().describe('give an existing id (v2) to replace it; empty = new design'),
      note: z.string().optional(),
    },
  }, async ({ campaign, slides, design, note }) => {
    needOnboarding();
    const r = await saveAndRender(campaign, slides, { design, note });
    return await renderResult(campaign, r.design, r.renders);
  });

  server.registerTool('edit_slide', {
    title: 'Change a slide',
    description: 'Small change to one slide, then render the design again. adjust merges per layer (null removes); props change only the given fields.',
    inputSchema: {
      campaign: z.string(), design: z.string(), slide: z.number().int().min(1).default(1),
      adjust: z.record(z.string(), adjustSchema.nullable()).optional(),
      props: z.record(z.string(), z.string()).optional(),
      images: z.array(imageSchema).optional(), css: z.string().optional(), background: z.string().optional(),
    },
  }, async ({ campaign, design, slide, adjust, props, images, css, background }) => {
    needOnboarding();
    patchSlide(campaign, design, slide, { adjust, props, images, css, background }, 'ai');
    return await renderResult(campaign, design, await renderDesign(campaign, design));
  });

  server.registerTool('inspect_layers', {
    title: 'Inspect layers', description: 'Where each movable part of a slide is (id, name, box in px, visible, text). Use before you move things.',
    inputSchema: { campaign: z.string(), design: z.string(), slide: z.number().int().min(1).default(1) },
    annotations: { readOnlyHint: true },
  }, async ({ campaign, design, slide }) => text(await layersOf(campaign, design, slide)));

  server.registerTool('get_design', {
    title: 'Get design', description: 'The slides of a design, with the manual changes of the editor (manualEditAt).',
    inputSchema: { campaign: z.string(), design: z.string() },
    annotations: { readOnlyHint: true },
  }, async ({ campaign, design }) => text(getDesign(campaign, design).design));

  server.registerTool('close_campaign', {
    title: 'Close campaign', description: 'Archive the campaign with a 5-10 line summary (goal, decisions, what worked). Later chats read it with references.',
    inputSchema: { campaign: z.string(), summary: z.string() },
  }, async ({ campaign, summary }) => {
    const r = closeCampaign(campaign, summary);
    return text(`Closed. Summary: ${r.summaryFile}. Tell the user to open a new chat for the next piece of work (they can say "@${campaign}" to use it).`);
  });

  server.registerTool('read_campaign_summary', {
    title: 'Read campaign summary', description: 'Summary and final images of an old campaign (cheap context, no old chat).',
    inputSchema: { campaign: z.string() }, annotations: { readOnlyHint: true },
  }, async ({ campaign }) => text(campaignSummary(campaign)));

  server.registerTool('remember', {
    title: 'Remember a rule', description: 'Save a permanent brand rule ("never red prices", "logo always top left"). Max 40 rules; the oldest go first.',
    inputSchema: { rule: z.string().max(200) },
  }, async ({ rule }) => { const r = addLearning(rule); return text(`Remembered (${r.rules}/${r.max} rules).`); });

  server.registerTool('save_playbook', {
    title: 'Save playbook',
    description: 'Save a recurring campaign: the data that changes each time (inputs), the component and format, and fixed instructions.',
    inputSchema: {
      id: z.string().optional(), title: z.string(), description: z.string().optional(),
      component: z.string().optional(), format: formatEnum.optional(),
      inputs: z.array(z.object({ key: z.string().optional(), label: z.string() })).min(1),
      instructions: z.string().optional(),
    },
  }, async (pb) => {
    if (pb.component) getComponent(pb.component, componentDirs());
    const saved = savePlaybook(pb);
    registerPlaybookPrompt(server, saved.id);
    return text(`Playbook "${saved.id}" saved. The user can start it from the prompts menu ("playbook-${saved.id}") or by asking.`);
  });

  server.registerTool('open_editor', {
    title: 'Open the visual editor', description: 'Open the local editor in the browser: move, scale and hide parts with the mouse, download PNG.',
    inputSchema: { campaign: z.string().optional() },
  }, async ({ campaign }) => {
    const e = await startEditor();
    const link = editorLink(e, campaign);
    openInBrowser(link);
    return text(`Editor open: ${link}`);
  });

  server.registerTool('search_gallery', {
    title: 'Search the gallery', description: 'Community components. Filter by words, category, format or tag.',
    inputSchema: { query: z.string().optional(), category: z.enum(CATEGORIES).optional(), format: formatEnum.optional(), tag: z.string().optional() },
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, async (q) => {
    const list = await searchGallery(q);
    return text(list.map((e) => `${e.id}\t${e.format}\t${e.category}\t${e.name}: ${e.description} [${e.tags.join(', ')}] by ${e.author}`).join('\n') || 'Nothing found.');
  });

  server.registerTool('install_component', {
    title: 'Install a gallery component', description: 'Download a component from the gallery (it is checked first).',
    inputSchema: { id: z.string() }, annotations: { openWorldHint: true },
  }, async ({ id }) => { const r = await installComponent(id); return text(`Installed "${r.id}". It is in list_components now.`); });

  server.registerTool('save_component', {
    title: 'Save a component',
    description: 'Save a new component on this computer. Give template_html (HTML+CSS, no JavaScript, {{field}}s, data-layer-id on parts) or from (a design slide: its layout with the manual moves).',
    inputSchema: {
      id: z.string().describe('lowercase-with-dashes, not a built-in id'),
      manifest: z.object({
        name: z.string(), description: z.string(), format: formatEnum, category: z.enum(CATEGORIES), tags: z.array(z.string()).max(10),
        params: z.array(z.object({ key: z.string(), label: z.string(), type: z.enum(['text', 'image']).optional(), example: z.string().optional(), max: z.number().optional() })).min(1),
      }),
      template_html: z.string().optional(),
      from: z.object({ campaign: z.string(), design: z.string(), slide: z.number().int().min(1).default(1) }).optional(),
    },
  }, async ({ id, manifest, template_html, from }) => {
    let html = template_html;
    if (!html && from) {
      const slide = getDesign(from.campaign, from.design).design.slides[from.slide - 1];
      if (!slide) throw new Error('No such slide');
      html = templateFromSlide(slide);
    }
    if (!html) throw new Error('Give template_html or from');
    const r = saveComponent(id, manifest as ComponentManifest, html);
    return text(`Component "${r.id}" saved in ${r.dir}.`);
  });

  server.registerTool('share_component', {
    title: 'Share a component', description: 'Open a pull request to the community gallery with the GitHub account of the user. Only after a clear yes from the user.',
    inputSchema: { id: z.string(), user_confirmed: z.literal(true).describe('the user said yes to sharing in this chat') },
    annotations: { openWorldHint: true },
  }, async ({ id }) => {
    const r = await shareComponent(id);
    return text(`Pull request open: ${r.url}\nThumbnail: ${r.thumbnail}\nThe gallery checks it automatically. Thank the user.`);
  });

  for (const p of listPlaybooks()) registerPlaybookPrompt(server, p.id);
  server.registerPrompt('new-campaign', {
    title: 'New campaign', description: 'Start a new campaign with promptpaint',
    argsSchema: { idea: z.string().optional() },
  }, ({ idea }) => ({
    messages: [{ role: 'user', content: { type: 'text', text: `Use promptpaint. Call get_state first. Then start a new campaign${idea ? ` for: ${idea}` : ''}.` } }],
  }));
  return server;
}

const promptIds = new WeakMap<McpServer, Set<string>>();
function registerPlaybookPrompt(server: McpServer, id: string): void {
  const ids = promptIds.get(server) ?? new Set<string>();
  promptIds.set(server, ids);
  if (ids.has(id)) return;   // saving a playbook again only changes its file
  ids.add(id);
  server.registerPrompt(`playbook-${id}`, { title: `Playbook: ${id}`, description: 'Start this recurring campaign' }, () => {
    const p = getPlaybook(id);
    return {
      messages: [{
        role: 'user',
        content: {
          type: 'text',
          text: `Use promptpaint. Start the playbook "${p.title}" (id ${p.id}). Call get_state, then create_campaign with playbook "${p.id}". `
            + `Ask me only for: ${p.inputs.map((i) => i.label).join('; ')}. Component: ${p.component ?? 'your choice'}. Format: ${p.format ?? 'your choice'}. `
            + `Fixed instructions: ${p.instructions || 'none'}`,
        },
      }],
    };
  });
}

export async function main(): Promise<void> {
  const server = createServer();
  await server.connect(new StdioServerTransport());
  const stop = async (): Promise<void> => { await closeBrowser(); process.exit(0); };
  process.stdin.on('close', () => void stop());
  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());
}
