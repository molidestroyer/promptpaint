// promptpaint MCP server: the bridge between the AI (Claude Desktop, Claude Code, any MCP client) and the engine.
// Rules for tool results: short text, file paths and small JPEG thumbnails. Never a full PNG or a big HTML.
import fs from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { CATEGORIES, closeBrowser, FORMATS, getComponent, listComponents, makeTransparent, makeWhiteVersion, searchIcons, transparentPreview } from '../engine/index.js';
import {
  duplicateSlide, layersOf, makeVariant, markAiEdit, patchSlide, setDesignTheme, renderDesign, reorderSlides, saveAndRender, setCaption, takeManualEdits, type RenderedSlide,
} from '../designs.js';
import { exportPdf, exportToCloud, exportZip } from '../exporter.js';
import { checkForUpdate, runUpdate } from '../update.js';
import { shareToPhone } from '../web/share.js';
import { galleryData, ghReady, installComponent, prepareGalleryUpload, saveComponent, searchEntries, shareComponent, templateFromSlide, uploadSteps } from '../gallery.js';
import { PKG_ROOT } from '../paths.js';
import {
  activeSkin, addLearning, brandKit, campaignSummary, closeCampaign, componentDirs, createCampaign, getCampaign, getConfig, getDesign,
  getPlaybook, home, listBrands, listCampaigns, listPlaybooks, listSkins, markSupportShown, saveSkin, savePlaybook, setBrandLogo, setConfig, slugify, SUPPORT_URL, supportDue, useSkin,
} from '../store.js';
import { editorLink, openInBrowser, startEditor } from '../web/server.js';
import { newOnlineLink, ONLINE_DEFAULTS, ONLINE_LIMITS, onlineStatus, startOnlineShare, stopOnlineShare, type OnlineShare } from '../web/online.js';
import { takeArchivedInEditor } from '../library.js';
import { menuLang, registerKnowledge } from './knowledge.js';
import { ensureProjectFolder } from '../claude-project.js';
import type { ComponentManifest } from '../types.js';

const VERSION = (JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8')) as { version: string }).version;
const LONG_CAMPAIGN = 15;   // renders: after this, suggest to close the campaign and open a new chat

const text = (data: unknown): CallToolResult => ({ content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 1) }] });

function needOnboarding(): void {
  if (!getConfig().onboardingCompleted) {
    throw new Error('The brand is not set up yet. Do the first-time interview (see get_state) and call save_skin first.');
  }
}

/** Manual edits of the editor that the AI has not seen yet. They are told once, at the top of the next result. */
function manualNote(campaign: string): string[] {
  const edits = takeManualEdits(campaign);
  return edits.length
    ? [`MANUAL EDITS by the user in the visual editor (keep them; never move these parts back):\n${edits.map((e) => `- ${e}`).join('\n')}`]
    : [];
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
async function renderResult(campaign: string, design: string, renders: RenderedSlide[], extra: string[] = [], before: string[] = []): Promise<CallToolResult> {
  const review = renders.flatMap((r) => (r.review ?? []).map((i) => `- slide ${r.slide}: ${i.message}`));
  const editor = await startEditor().then((e) => editorLink(e, campaign)).catch(() => null);
  const lines = [
    ...before,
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
  z: z.number().optional().describe('stacking order, higher = in front'),
}).describe('px of the canvas; x/y move from the original place');
const textSchema = z.object({
  text: z.string().describe('*word* = accent color, | = new line'), x: z.number().optional(), y: z.number().optional(), w: z.number().optional(),
  font: z.string().optional(), size: z.number().optional(), weight: z.number().optional(),
  color: z.string().optional(), fill: z.string().optional(), align: z.enum(['left', 'center', 'right']).optional(), rotate: z.number().optional(),
}).describe('extra text on top of the component; colors = hex or brand token');
const imageSchema = z.object({
  src: z.string().describe('local image path or https URL'), x: z.number().optional(), y: z.number().optional(), w: z.number().optional(), h: z.number().optional(),
  fit: z.enum(['contain', 'cover']).optional(), radius: z.number().optional(), shadow: z.boolean().optional(), rotate: z.number().optional(), opacity: z.number().optional(),
});
const colorHelp = 'hex (#ff5722) or brand token: primary, accent, accent-text, text, muted, bg, surface';
const styleSchema = z.object({
  font: z.string().optional().describe('Google Fonts family'), size: z.number().optional().describe('px'), weight: z.number().optional(),
  align: z.enum(['left', 'center', 'right']).optional(), lineHeight: z.number().optional(), letterSpacing: z.number().optional().describe('px'),
  uppercase: z.boolean().optional(), italic: z.boolean().optional(), color: z.string().optional().describe(colorHelp),
  fill: z.string().optional().describe(`background of the element; ${colorHelp}`),
  zoom: z.number().optional().describe('photo zoom 1-5'), focusX: z.number().optional().describe('photo focus 0-100 %'), focusY: z.number().optional(),
  fit: z.enum(['cover', 'contain']).optional(),
}).describe('look of one field (the element that shows it)');
const themeSchema = z.object({
  colors: z.object({ primary: z.string().optional(), accent: z.string().optional(), background: z.string().optional(), text: z.string().optional() }).optional(),
  fonts: z.object({ heading: z.string().optional(), body: z.string().optional() }).optional(),
}).describe('brand colors (hex) / Google fonts that replace the skin here; contrast is kept automatically');
const slideSchema = z.object({
  component: z.string().describe('component id from list_components'),
  props: z.record(z.string(), z.string()).optional().describe('field values; image fields take a local path, an https URL, brand:<id> or icon:<name>[:<color>]'),
  format: formatEnum.optional(),
  background: z.string().optional().describe('CSS color/gradient, or a photo path/URL'),
  backgroundTint: z.string().optional().describe('e.g. rgba(0,0,0,.4) to darken a photo background'),
  adjust: z.record(z.string(), adjustSchema).optional().describe('by data-layer-id'),
  images: z.array(imageSchema).optional().describe('extra pictures on top (logos, stickers, icons: src icon:<name>[:<color>])'),
  texts: z.array(textSchema).optional().describe('extra texts on top, only when the component has no field for it'),
  css: z.string().optional().describe('extra CSS rules, only if adjust, style and props are not enough'),
  style: z.record(z.string(), styleSchema).optional().describe('by field key: font, size, weight, align, color, fill, photo crop'),
  theme: themeSchema.optional().describe('brand colors / fonts for this slide only'),
});

/** The brand library of the editor: the AI uses these names in image fields (brand:<id>). */
function brandPictures(): { brandPictures?: string[] } {
  if (!getConfig().onboardingCompleted) return {};
  const k = brandKit();
  const list = [
    ...(k.logo ? ['brand:logo = main logo'] : []),
    ...(k.logoLight ? ['brand:logo-light = white logo for dark backgrounds (brandLogo picks it by itself on a dark brand)'] : []),
    ...k.assets.map((a) => `brand:${a.id} = ${a.name}`),
  ];
  return list.length ? { brandPictures: list } : {};
}

/** Campaigns archived in the editor since the last chat: the AI closes them properly once. */
function archivedNote(): { archivedInEditor?: string } {
  if (!getConfig().onboardingCompleted) return {};
  const list = takeArchivedInEditor();
  return list.length ? {
    archivedInEditor: `The user archived ${list.join(', ')} in the editor (automatic summary). For each: read it (read_campaign_summary, get_design), `
      + 'call close_campaign again with a real 5-10 line summary, and call remember for any clear brand rule you see. Say it in one line.',
  } : {};
}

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
    const update = await checkForUpdate();
    const brands = listBrands();
    const open = listCampaigns().filter((c) => !c.archived && !c.trashedAt);
    // With several brands (a designer with clients), the campaigns listed are those of the active brand.
    const mine = (c: { skin: string | null }): boolean => brands.length < 2 || !c.skin || c.skin === s.slug;
    return text({
      version: VERSION,
      onboardingCompleted: cfg.onboardingCompleted,
      ...(cfg.onboardingCompleted ? {} : { interview: 'Do Rule 0 of the instructions. Fill this template:', skinTemplate: s.skin, brandTemplate: s.brand }),
      activeSkin: s.slug, skins: listSkins(), skin: cfg.onboardingCompleted ? s.skin : undefined,
      ...(brands.length > 1 ? {
        brands: brands.map((b) => `${b.slug}: ${b.name}${b.sector ? ` (${b.sector})` : ''}, ${b.campaigns} open campaigns${b.active ? ' (active)' : ''}`),
        brandsNote: 'Several brands (clients). Work for the one the user names: use_skin first. Campaigns below are those of the active brand; each campaign keeps its own brand.',
      } : {}),
      brand: cfg.onboardingCompleted ? s.brand : undefined, learnings: s.learnings || undefined,
      campaigns: open.filter(mine).slice(0, 10).map((c) => `${c.slug} (${c.designs} designs)`),
      archivedCampaigns: listCampaigns().filter((c) => c.archived && !c.trashedAt && mine(c)).slice(0, 10).map((c) => c.slug),
      ...archivedNote(),
      playbooks: listPlaybooks().map((p) => `${p.id}: ${p.title}`),
      ...brandPictures(),
      formats: Object.fromEntries(Object.entries(FORMATS).map(([k, v]) => [k, `${v.w}x${v.h} ${v.label}`])),
      dataFolder: home(),
      exportFolder: cfg.exportFolder ?? undefined,
      ...(update.available ? {
        update: `promptpaint ${update.latest} is available (this is ${update.current}).${update.notes.en ? ` New: ${update.notes.en}.` : ''} Tell the user once, and that they can say "update promptpaint" (update_promptpaint) or press "Update now" in the editor.`,
      } : {}),
    });
  });

  server.registerTool('update_promptpaint', {
    title: 'Update promptpaint',
    description: 'Only when the user asks to update promptpaint. Installer copy: downloads the newest installer and opens it (the AI app closes and opens again; brands and campaigns stay). Git copy: pulls and builds. Claude Desktop extension: says where to download the new file.',
    inputSchema: {},
    annotations: { openWorldHint: true },
  }, async () => {
    const r = await runUpdate();
    const after = r.kind === 'installer' && r.started
      ? 'Tell the user: the installer window is open; click through it. The AI app closes and opens again by itself; then start a new chat.'
      : r.kind === 'git' ? 'Tell the user to close the AI app completely and open it again.' : 'Tell the user these steps in one short message.';
    return text(`${r.lines.join('\n')}\n${after}`);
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

  server.registerTool('transparent_logo', {
    title: 'Transparent logo',
    description: 'Take away the plain background of a logo (white or one flat color, e.g. a logo made with an image AI) and make its white version for dark backgrounds. '
      + 'Runs on this computer, no AI model, no key. Without file it uses the brand\'s main logo. With a brand it saves both into the brand (brand:logo, brand:logo-light) unless set_brand_logo is false; '
      + 'before save_skin it only writes the files: pass the transparent one as skin.logo. A busy background (photo, gradient) is refused: ask the user for the logo "on a plain pure white background".',
    inputSchema: {
      file: z.string().optional().describe('local path of the logo picture (PNG, JPEG, WebP, GIF or SVG); default: the brand main logo'),
      holes: z.boolean().optional().describe('also clear the background inside letters (O, A, e); default true. false when white parts of the logo vanish'),
      set_brand_logo: z.boolean().optional().describe('save as the brand main logo + white logo (default true when a brand exists)'),
    },
  }, async ({ file, holes, set_brand_logo }) => {
    const hasBrand = !!activeSkin().slug;
    const src = file ?? (hasBrand ? brandKit().logo : null);
    if (!src) throw new Error('Give the path of the logo file (there is no brand logo yet).');
    if (!fs.existsSync(src)) throw new Error(`File not found: ${src}`);
    const data = fs.readFileSync(src);
    const t = await makeTransparent(data, { holes: holes !== false });
    const white = await makeWhiteVersion(data, { holes: holes !== false });
    const dir = path.join(home(), 'logos');
    fs.mkdirSync(dir, { recursive: true });
    const base = (slugify(path.basename(src).replace(/\.[a-z0-9]+$/i, '')) || 'logo').slice(0, 40);
    const out = path.join(dir, `${base}-transparent.png`), outWhite = path.join(dir, `${base}-white.png`);
    fs.writeFileSync(out, t.png);
    fs.writeFileSync(outWhite, white);
    const saved = hasBrand && set_brand_logo !== false;
    if (saved) { setBrandLogo('main', t.png); setBrandLogo('light', white); }
    const thumb = await transparentPreview(t.png, path.join(dir, `${base}-preview.jpg`));
    const lines = [
      t.background ? `Background ${t.background} taken away (${Math.round(t.cleared * 100)}% of the picture is now transparent). ${t.width}x${t.height} px.` : 'The picture was already transparent: only the empty border was cut.',
      `Transparent logo: ${out}`,
      `White logo for dark backgrounds: ${outWhite}`,
      saved ? 'Saved in the brand: designs use brand:logo, and brand:logo-light on dark backgrounds (brandLogo picks it by itself).'
        : hasBrand ? 'Not saved in the brand (set_brand_logo false).' : 'No brand yet: pass the transparent file as skin.logo in save_skin.',
      'LOOK at the preview below (white half, dark half). If white parts of the logo vanished, call again with holes false. In the editor: My brand → Remove background.',
    ];
    return { content: [{ type: 'text', text: lines.join('\n') }, { type: 'image', data: fs.readFileSync(thumb).toString('base64'), mimeType: 'image/jpeg' }] };
  });

  server.registerTool('use_skin', {
    title: 'Switch brand',
    description: 'Make another saved brand active: a designer keeps one brand per client. New campaigns, learnings and playbooks then belong to it; old campaigns keep their own brand.',
    inputSchema: { slug: z.string() },
  }, async ({ slug }) => {
    useSkin(slug);
    const s = activeSkin();
    const mine = listCampaigns().filter((c) => !c.archived && !c.trashedAt && c.skin === slug).slice(0, 10).map((c) => c.slug);
    return text(`Active brand: ${s.skin.name} (${slug}).\nCampaigns of this brand: ${mine.join(', ') || 'none yet'}.\n\nBRAND.md:\n${s.brand}${s.learnings ? `\n\nLEARNINGS:\n${s.learnings}` : ''}`);
  });

  server.registerTool('project_setup', {
    title: 'Claude project texts',
    description: 'When the user wants a Claude project for promptpaint (Claude Desktop: Projects → New project), or one project per client: '
      + 'what to type in Name and "What do you want to work on?", and which folder to drag into Context. Give each value in its own block to copy.',
    inputSchema: {
      brand: z.string().optional().describe('slug of a brand: the project of that client. Empty = one project for the active brand.'),
      lang: z.enum(['en', 'es']).optional().describe('language of the texts = the language of the user'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ brand, lang }) => {
    const p = ensureProjectFolder(lang ?? menuLang(), brand ?? null);
    return text([
      `Name:\n${p.name}`, `What do you want to work on?:\n${p.work}`,
      `Context (click + and choose this folder, or drag it from the file explorer; it is made now, with a README and a folder for logos and photos):\n${p.folderLabel}\n${p.folder}\n(${p.folderNote})`,
      'Tell the user: Projects are in the left bar of the Claude desktop app (a beta, Pro plan for now). Every chat inside the project then knows its brand.',
    ].join('\n\n'));
  });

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

  server.registerTool('find_icons', {
    title: 'Find icons',
    description: 'Free line icons (Lucide, ISC license) for posts: search in English or Spanish. Use one as an image value "icon:<name>" or "icon:<name>:<color>" (a brand token like accent / primary / text / on-accent, or hex): in an extra picture (images, e.g. w 160), an image field or a background. It takes the brand color.',
    inputSchema: { query: z.string().describe('words, e.g. "delivery truck", "precio", "star"') },
    annotations: { readOnlyHint: true },
  }, async ({ query }) => {
    const names = searchIcons(query, 30);
    return text(names.length ? `icon:${names.join('\nicon:')}` : 'No icon for these words. Try other words, in English.');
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
    inputSchema: {
      title: z.string(), playbook: z.string().optional(), references: z.array(z.string()).optional(),
      description: z.string().optional().describe('1-2 lines in the language of the user: what the campaign is for (shown in the editor)'),
      brand: z.string().optional().describe('slug of the brand (client) it is for; it becomes the active brand. Empty = the active brand'),
    },
  }, async ({ title, playbook, references, description, brand }) => {
    needOnboarding();
    if (brand) useSkin(brand);
    if (playbook) getPlaybook(playbook);
    const c = createCampaign({ title, playbook: playbook ?? null, references: references ?? [], ...(description ? { description } : {}) });
    const refs = c.references.map((r) => `\n--- ${r} ---\n${campaignSummary(r)}`).join('');
    return text(`Campaign "${c.slug}" created for the brand ${activeSkin().skin.name}.${refs}`);
  });

  server.registerTool('render_design', {
    title: 'Make a design',
    description: 'Save a new design (1-10 slides; a carousel = several slides) in the campaign and render it to PNG. Gives thumbnails to check.',
    inputSchema: {
      campaign: z.string(), slides: z.array(slideSchema).min(1).max(10),
      design: z.string().optional().describe('give an existing id (v2) to replace it; empty = new design'),
      note: z.string().optional(),
      caption: z.string().optional().describe('text of the post: copy + 3-5 hashtags (always write one)'),
      seamless: z.boolean().optional().describe('carousel: one background photo crosses all slides (give the same `background` to each slide)'),
    },
  }, async ({ campaign, slides, design, note, caption, seamless }) => {
    needOnboarding();
    const before = manualNote(campaign);
    const r = await saveAndRender(campaign, slides, { design, note, caption, seamless });
    return await renderResult(campaign, r.design, r.renders, [], before);
  });

  server.registerTool('edit_slide', {
    title: 'Change a slide',
    description: 'Small change to one slide, then render the design again. adjust merges per layer (null removes); props change only the given fields.',
    inputSchema: {
      campaign: z.string(), design: z.string(), slide: z.number().int().min(1).default(1),
      adjust: z.record(z.string(), adjustSchema.nullable()).optional(),
      props: z.record(z.string(), z.string()).optional(),
      images: z.array(imageSchema).optional(), texts: z.array(textSchema).optional().describe('the whole list of extra texts'),
      css: z.string().optional(), background: z.string().optional(),
      component: z.string().optional().describe('change the component of this slide (props of the same name are kept)'),
      style: z.record(z.string(), styleSchema.nullable()).optional().describe('by field key; merges per key, null removes'),
      theme: themeSchema.nullable().optional().describe('brand colors / fonts for this slide only; null removes'),
      designTheme: themeSchema.nullable().optional().describe('brand colors / fonts for ALL slides of the design; null removes'),
    },
  }, async ({ campaign, design, slide, adjust, props, images, texts, css, background, component, style, theme, designTheme }) => {
    needOnboarding();
    const before = manualNote(campaign);
    if (designTheme !== undefined) setDesignTheme(campaign, design, designTheme, 'ai');
    patchSlide(campaign, design, slide, { adjust, props, images, texts, css, background, component, style, theme }, 'ai');
    // Only this slide changes: render it alone (fast, and the other slides keep their files). A design theme changes all.
    return await renderResult(campaign, design, await renderDesign(campaign, design, designTheme !== undefined ? {} : { only: [slide] }), [], before);
  });

  server.registerTool('make_variant', {
    title: 'Same design, other format',
    description: 'Make the same design in another format (story 9:16, post 4:5, square 1:1, banner 16:9) as a new design: same texts, photos, styles and colors, with a template of the same category. When there is none, the same template is adapted to the new canvas: then fix what the automatic review says with edit_slide.',
    inputSchema: { campaign: z.string(), design: z.string(), format: formatEnum },
  }, async ({ campaign, design, format }) => {
    needOnboarding();
    const before = manualNote(campaign);
    const v = makeVariant(campaign, design, format, 'auto');
    const how = v.adapted.length ? ` Slide(s) ${v.adapted.join(', ')}: no ${format} template of that kind, so the same template was adapted to the new canvas; check the review and the thumbnails.` : '';
    return await renderResult(campaign, v.design, await renderDesign(campaign, v.design), [`New design ${v.design}: ${format} version of ${design}.${how}`], before);
  });

  server.registerTool('inspect_layers', {
    title: 'Inspect layers', description: 'Where each movable part of a slide is (id, name, box in px, visible, text). Use before you move things.',
    inputSchema: { campaign: z.string(), design: z.string(), slide: z.number().int().min(1).default(1) },
    annotations: { readOnlyHint: true },
  }, async ({ campaign, design, slide }) => text([...manualNote(campaign), JSON.stringify(await layersOf(campaign, design, slide), null, 1)].join('\n')));

  server.registerTool('get_design', {
    title: 'Get design', description: 'The slides of a design, with the manual changes of the editor (manualEditAt).',
    inputSchema: { campaign: z.string(), design: z.string() },
    annotations: { readOnlyHint: true },
  }, async ({ campaign, design }) => {
    const note = manualNote(campaign);
    const { pendingManual: _p, ...d } = getDesign(campaign, design).design;
    return text([...note, JSON.stringify(d, null, 1)].join('\n'));
  });

  server.registerTool('manage_slides', {
    title: 'Carousel slides', description: 'Reorder, remove or duplicate slides of a design, then render it again (slide numbers update).',
    inputSchema: {
      campaign: z.string(), design: z.string(),
      action: z.enum(['reorder', 'remove', 'duplicate']),
      order: z.array(z.number().int().min(1)).optional().describe('reorder: the old slide numbers in the new order, e.g. [2,1,3]'),
      slide: z.number().int().min(1).optional().describe('remove / duplicate: which slide'),
    },
  }, async ({ campaign, design, action, order, slide }) => {
    needOnboarding();
    const d = getDesign(campaign, design).design;
    if (action === 'reorder') reorderSlides(campaign, design, order ?? []);
    else if (action === 'remove') {
      if (!slide || d.slides.length < 2) throw new Error('Give the slide to remove (a design keeps at least one slide)');
      reorderSlides(campaign, design, d.slides.map((_, i) => i + 1).filter((n) => n !== slide));
    } else {
      if (!slide) throw new Error('Give the slide to duplicate');
      duplicateSlide(campaign, design, slide);
    }
    markAiEdit(campaign, design);
    return await renderResult(campaign, design, await renderDesign(campaign, design));
  });

  server.registerTool('set_caption', {
    title: 'Set post text', description: 'Save the text of the post (copy + hashtags) of a design. It goes in exports and on the phone page.',
    inputSchema: { campaign: z.string(), design: z.string(), caption: z.string().max(2200) },
  }, async ({ campaign, design, caption }) => { setCaption(campaign, design, caption); return text('Caption saved.'); });

  server.registerTool('export_design', {
    title: 'Export', description: 'zip = numbered PNGs + caption.txt (Instagram, any network). pdf = one page per slide (LinkedIn carousel). cloud = copy to the cloud folder (set_export_folder).',
    inputSchema: { campaign: z.string(), design: z.string(), format: z.enum(['zip', 'pdf', 'cloud']) },
  }, async ({ campaign, design, format }) => {
    if (format === 'cloud') return text(`Copied to ${exportToCloud(campaign, design)}. It appears on the phone in the Drive / OneDrive / iCloud app in a few seconds.`);
    const file = format === 'pdf' ? await exportPdf(campaign, design) : exportZip(campaign, design);
    return text(`File: ${file}${format === 'pdf' ? '\nOn LinkedIn: new post → add a document → this PDF. It shows as a swipeable carousel.' : ''}`);
  });

  server.registerTool('share_to_phone', {
    title: 'Send to my phone', description: 'QR code for the phone (same Wi-Fi): a page to download the images and copy the text. Link valid 15 minutes.',
    inputSchema: { campaign: z.string(), design: z.string() },
    annotations: { openWorldHint: true },
  }, async ({ campaign, design }) => {
    const s = await shareToPhone(campaign, design);
    return {
      content: [
        { type: 'text', text: `Scan this QR code with the phone camera (same Wi-Fi), or open ${s.url} on the phone. Valid until ${s.expiresAt}. If Windows asks about the firewall, allow private networks.` },
        { type: 'image', data: s.qrPng.toString('base64'), mimeType: 'image/png' },
      ],
    };
  });

  // Online sharing: a public link through a Cloudflare Quick Tunnel. Off by default; only when the user asks.
  const onlineText = (s: OnlineShare, intro: string): CallToolResult => ({
    content: [
      { type: 'text', text: `${intro}\nLink (send it, or scan the QR): ${s.link}\nShows: ${s.design ? `design ${s.design}` : 'every rendered design'} of ${s.campaign}, read-only. Up to ${s.maxDevices} devices. Stops by itself at ${s.expiresAt}.${s.downloaded ? '\nThe tunnel tool (cloudflared) was downloaded once.' : ''}${s.dnsReady ? '' : '\nThe new address may need up to a minute to work everywhere: if a phone says the site cannot be reached, wait a minute and try again.'}\nWARNING: anyone who has this link can see these images until it stops. Tell the user. If it reached the wrong person: share_online new_link=true. To stop now: stop_sharing_online.` },
      { type: 'image', data: s.qrPng.toString('base64'), mimeType: 'image/png' },
    ],
  });
  server.registerTool('share_online', {
    title: 'Share online (public link)',
    description: 'ONLY when the user asks to share over the internet (phone on mobile data, a client, another place). A read-only page with the rendered images through a free Cloudflare tunnel, no account. Without design = every rendered design of the campaign. Calling it again while on changes what it shows and makes a new link. new_link=true alone = new link, the old one and its devices stop. For the same Wi-Fi, share_to_phone is enough.',
    inputSchema: {
      campaign: z.string().optional(), design: z.string().optional(),
      hours: z.number().min(ONLINE_LIMITS.hours[0]).max(ONLINE_LIMITS.hours[1]).optional().describe(`default ${ONLINE_DEFAULTS.hours}`),
      max_devices: z.number().int().min(ONLINE_LIMITS.maxDevices[0]).max(ONLINE_LIMITS.maxDevices[1]).optional().describe(`default ${ONLINE_DEFAULTS.maxDevices}`),
      new_link: z.boolean().optional(),
    },
    annotations: { openWorldHint: true },
  }, async ({ campaign, design, hours, max_devices, new_link }) => {
    if (!campaign) {
      if (!new_link) throw new Error('campaign is required (design is optional).');
      return onlineText(await newOnlineLink(), 'New link: the old link and the devices that used it no longer work.');
    }
    const s = await startOnlineShare({ campaign, design: design ?? null, ...(hours ? { hours } : {}), ...(max_devices ? { maxDevices: max_devices } : {}) });
    return onlineText(s, 'Online sharing is ON.');
  });

  server.registerTool('online_status', {
    title: 'Online sharing status', description: 'Is the public link on? What it shows, how many devices opened it, when it stops.',
    inputSchema: {}, annotations: { readOnlyHint: true },
  }, async () => {
    const s = onlineStatus();
    if (!s.online) return text(`Online sharing is OFF.${s.lastError ? ` Last share ended: ${s.lastError}` : ''}`);
    return text(`Online sharing is ON: ${s.design ? `design ${s.design}` : 'every rendered design'} of ${s.campaign}. ${s.devices}/${s.maxDevices} devices. Stops at ${s.expiresAt}. Link: ${s.link}`);
  });

  server.registerTool('stop_sharing_online', {
    title: 'Stop sharing online', description: 'Turn the public link off now: the tunnel stops and every link and device stops working.',
    inputSchema: {}, annotations: { idempotentHint: true },
  }, async () => { await stopOnlineShare(); return text('Online sharing is OFF. The link no longer works.'); });

  server.registerTool('set_export_folder', {
    title: 'Set cloud folder', description: 'Folder synced to the phone (OneDrive, Google Drive, iCloud Drive…). export_design format=cloud copies there.',
    inputSchema: { folder: z.string() },
  }, async ({ folder }) => {
    if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) throw new Error(`Folder not found: ${folder}`);
    setConfig({ exportFolder: path.resolve(folder) });
    return text(`Cloud folder: ${path.resolve(folder)}`);
  });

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
    title: 'Search the gallery',
    description: 'Community templates. Each has a short code (e.g. OFR-003) that install_component accepts. Filter by words (a code works too), category, format, tag, sector (business type) or carousel role. collection = a curated pack.',
    inputSchema: {
      query: z.string().optional(), category: z.enum(CATEGORIES).optional(), format: formatEnum.optional(), tag: z.string().optional(),
      sector: z.string().optional().describe('e.g. real-estate, food, beauty, retail, services'),
      slideRole: z.enum(['cover', 'body', 'cta']).optional(), collection: z.string().optional().describe('pack id, e.g. starter'),
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, async ({ collection, ...q }) => {
    const data = await galleryData();
    const pack = collection ? data.collections.find((c) => c.id === collection) : undefined;
    if (collection && !pack) throw new Error(`No pack "${collection}". Packs: ${data.collections.map((c) => c.id).join(', ') || 'none'}`);
    const list = searchEntries(data.components, { ...q, codes: pack?.codes });
    const packs = data.collections.length ? `\nPacks: ${data.collections.map((c) => `${c.id} (${c.codes.length})`).join(', ')}` : '';
    const rows = list.map((e) => `${e.code}\t${e.id}\t${e.format}\t${e.category}\t${e.name}: ${e.description} [${e.tags.join(', ')}; sectors: ${(e.sectors ?? []).join(', ')}]`);
    return text((rows.join('\n') || 'Nothing found.') + packs);
  });

  server.registerTool('install_component', {
    title: 'Install a gallery template', description: 'Download a template from the gallery by its code (e.g. OFR-003) or id. It is checked first.',
    inputSchema: { ref: z.string().describe('code like OFR-003, or the id') }, annotations: { openWorldHint: true },
  }, async ({ ref }) => {
    const r = await installComponent(ref);
    return text(`Installed ${r.code} "${r.id}". Use component "${r.id}" in render_design.`);
  });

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
    title: 'Share a component',
    description: 'Share a saved template in the community gallery, only after a clear yes from the user. With the GitHub CLI signed in it opens the pull request '
      + 'from the account of the user. Without it (most people) it prepares a ready folder and opens it, and you guide the user step by step through the GitHub '
      + 'upload page (no tools to install): for that it needs their GitHub user name (github_user).',
    inputSchema: {
      id: z.string(),
      sectors: z.array(z.string()).min(1).max(5).describe('business sectors from the gallery taxonomy, e.g. ["real-estate"] or ["general"]'),
      slideRole: z.enum(['cover', 'body', 'cta']).optional().describe('only for carousel slides'),
      github_user: z.string().max(40).optional().describe('GitHub user name of the user (the author of the template); needed when the GitHub CLI is not ready'),
      method: z.enum(['auto', 'browser']).optional().describe('auto (default): GitHub CLI when it is signed in, else the browser upload; browser: always the upload page'),
      user_confirmed: z.literal(true).describe('the user said yes to sharing in this chat'),
    },
    annotations: { openWorldHint: true },
  }, async ({ id, sectors, slideRole, github_user, method }) => {
    if (method !== 'browser' && await ghReady()) {
      const r = await shareComponent(id, { sectors, slideRole });
      return text(`Pull request open: ${r.url}\nCode ${r.code}, folder ${r.path}. The gallery checks it automatically; the maintainer merges it. Thank the user.`);
    }
    if (!github_user) {
      return text('The GitHub CLI is not ready here, so the user uploads the template with the browser (nothing to install). Ask for their GitHub user name '
        + '(if they have no account: free at https://github.com/signup, then come back). Then call share_component again with github_user.');
    }
    const p = await prepareGalleryUpload(id, { sectors, slideRole, author: github_user });
    openInBrowser(p.parent);
    const steps = uploadSteps(p).map((x, i) => `${i + 1}. ${x}`).join('\n');
    return text(`Ready: folder ${p.dir} (code ${p.code}), checked like the gallery does. I opened its folder on the computer.${p.dropped.length ? ` Tags left out (not in the gallery): ${p.dropped.join(', ')}.` : ''}\n`
      + `Guide the user ONE step at a time in their language, wait for "done" after each, and help if something looks different:\n${steps}`);
  });

  for (const p of listPlaybooks()) registerPlaybookPrompt(server, p.id);
  registerKnowledge(server);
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
