// The visual editor: a small web page on this computer only (127.0.0.1).
// It shows the campaigns, and lets the user move, scale and hide the parts of a slide.
//
// Safety:
// - It listens on 127.0.0.1 only, and checks the Host header (against DNS rebinding).
// - Every /api call needs the random token of this run (other web sites cannot call it).
// - The slide preview has a CSP "sandbox" header and no scripts: a component cannot reach the API.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { CATEGORIES, composeSlide, cspHosts, FONT_CHOICES, FORMATS, getComponent, iconColor, iconSvg, isFormat, listComponents, loadSkin, searchIcons } from '../engine/index.js';
import { galleryData, ghReady, installComponent, prepareGalleryUpload, sanitizedSlide, saveComponent, searchEntries, shareComponent, templateFromSlide, uploadRoot } from '../gallery.js';
import {
  addSlide, applyTemplate, checkEditorBase, duplicateSlide, EditConflict, removeSlide, type NewSlide, layersOf, makeVariant, patchSlide, renderDesign, reorderSlides, restoreDesign, setCaption, setDesignTheme, slidePicture, staleSlides, variantComponents,
  type DesignSnapshot, type SlidePatch,
} from '../designs.js';
import {
  archiveCampaign, copyDesign, deleteCampaignForever, deleteDesignForever, duplicateCampaign, emptyOldBin, library, renameDesign, setDesignArchived,
  setDesignTrashed, trashCampaign, unarchiveCampaign, untrashCampaign, updateCampaignInfo,
} from '../library.js';
import { exportPdf, exportToCloud, exportZip } from '../exporter.js';
import { checkForUpdate, currentVersion, runUpdate } from '../update.js';
import { shareToPhone } from './share.js';
import { currentOnlineShare, newOnlineLink, onlineDisabled, onlineStatus, startOnlineShare, stopOnlineShare, type OnlineShare } from './online.js';
import { ASSETS_DIR, DEFAULT_SKIN_DIR, PKG_ROOT } from '../paths.js';
import {
  activeSkin, addBrandAsset, campaignSkin, listBrands, useSkin, brandKit, cropBrandPicture, cutoutBrandPicture, makeLightLogo, campaignDir, editBrandAsset, setBrandLogo, type BrandKit, componentDirs, getCampaign, getConfig, getDesign, markSupportShown, MAX_UPLOAD, renderFile, saveUpload,
  slugify, SUPPORT_URL, supportDue, updateSkinLook,
} from '../store.js';
import type { Campaign, ComponentManifest, LayerAdjust, ThemeOverride } from '../types.js';

/** The campaign as the editor needs it: plus the slides whose PNG is out of date, per design. */
const IMAGE_TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml' };

/** The brand kit for the editor: no local paths, only names and files to show. */
function kitView(): Omit<BrandKit, 'logo' | 'logoLight' | 'assets'> & { logo: boolean; logoLight: boolean; assets: { id: string; name: string }[] } {
  const k = brandKit();
  return { name: k.name, colors: k.colors, fonts: k.fonts, logo: !!k.logo, logoLight: !!k.logoLight, assets: k.assets.map((a) => ({ id: a.id, name: a.name })) };
}

export function campaignView(slug: string): Campaign & { stale: Record<string, number[]> } {
  const c = getCampaign(slug);
  const skin = campaignSkin(slug).skin;
  return { ...c, stale: Object.fromEntries(Object.entries(c.designs).map(([id, d]) => [id, staleSlides(d, skin)])) };
}

export interface EditorServer {
  url: string;
  port: number;
  close: () => Promise<void>;
}

let running: EditorServer | null = null;
const PREFERRED_PORT = Number(process.env.PROMPTPAINT_PORT) || 4747;

const HTML_FILE = path.join(PKG_ROOT, 'src', 'web', 'editor.html');
// The browser modules are compiled from src/web/client/*.ts, plus the pure CSS builders of the engine
// (the editor draws moves, styles and brand colors live with the same code as the PNG).
const DIST = path.join(PKG_ROOT, 'dist');
const CLIENT_MODULE = /^\/src\/(web\/client\/[a-z0-9-]+|engine\/(style|theme))\.js$/;

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function send(res: http.ServerResponse, status: number, body: string | Buffer, type: string, extra: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
  res.end(body);
}
const json = (res: http.ServerResponse, data: unknown, status = 200): void => send(res, status, JSON.stringify(data), 'application/json; charset=utf-8');

async function readRaw(req: http.IncomingMessage, max: number): Promise<Buffer> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > max) throw new HttpError(413, 'Body too big');
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}
async function readBody(req: http.IncomingMessage): Promise<unknown> {
  const raw = await readRaw(req, 1024 * 1024);
  return raw.length ? JSON.parse(raw.toString('utf8')) : {};
}

// frame-ancestors 'none': no other web site can show the editor (and read the token) in a frame.
// Gallery thumbnails come from the gallery repository (raw files pinned to a commit).
const PAGE_CSP = "default-src 'self'; img-src 'self' data: blob: https://raw.githubusercontent.com; style-src 'self' 'unsafe-inline'; frame-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
// The preview: NO scripts (sandbox without allow-scripts), only https/data for fonts and images.
// allow-same-origin lets the EDITOR page reach into the preview (measure the parts, draw moves and
// colors live, edit a text in place) without a slow headless-browser round trip. The preview itself
// can run no code, so it cannot use that origin. A gallery template loads only from the servers of the slide.
const previewCsp = (hosts: string[] | null): string => {
  const web = cspHosts(hosts);
  return `sandbox allow-same-origin; default-src 'none'; img-src data: ${web}; style-src 'unsafe-inline' ${web}; font-src ${web} data:; base-uri 'none'; form-action 'none'`;
};

function handler(token: string, port: number) {
  const okHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  return async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    try {
      if (!okHosts.has(String(req.headers.host))) throw new HttpError(421, 'Wrong host');
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
      const p = url.pathname;

      if (p === '/' && req.method === 'GET') {
        const html = fs.readFileSync(HTML_FILE, 'utf8').replace('__TOKEN__', token);
        return send(res, 200, html, 'text/html; charset=utf-8', { 'Content-Security-Policy': PAGE_CSP });
      }
      if (CLIENT_MODULE.test(p)) {
        const file = path.join(DIST, ...p.split('/').filter(Boolean));
        if (!fs.existsSync(file)) throw new HttpError(500, 'Run npm run build first');
        return send(res, 200, fs.readFileSync(file), 'text/javascript; charset=utf-8');
      }
      if (p === '/favicon.ico') return send(res, 204, '', 'image/x-icon');
      if (p === '/support.webp') return send(res, 200, fs.readFileSync(path.join(ASSETS_DIR, 'support-sad.webp')), 'image/webp');

      // Everything below needs the token: in a header for fetch, in ?t= for <img> and <iframe>.
      const given = String(req.headers['x-pp-token'] ?? url.searchParams.get('t') ?? '');
      if (given.length !== token.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(token))) throw new HttpError(403, 'Bad token');
      const parts = p.split('/').filter(Boolean).map(decodeURIComponent);   // ['api', 'x', …]
      const [api, what, c, d, n] = parts;
      if (api !== 'api') throw new HttpError(404, 'Not found');
      const slideNo = Number(n);
      // A change of the editor says which AI change it was made on: refused (409) when the AI changed the design since.
      const CHECKED = ['adjust', 'patch', 'design-theme', 'restore', 'order', 'duplicate', 'slide-add', 'slide-remove'];
      const base = req.headers['x-pp-base'];
      if (req.method === 'POST' && c && d && CHECKED.includes(what ?? '') && typeof base === 'string') checkEditorBase(c, d, base);

      if (what === 'campaigns' && req.method === 'GET' && !c) {
        const update = await checkForUpdate();
        const a = activeSkin();
        return json(res, {
          campaigns: library(), skin: a.slug, brand: { name: a.skin.name, colors: a.skin.colors ?? {}, fonts: a.skin.fonts ?? {}, logo: a.slug ? a.skin.logo ?? '' : '' }, fonts: FONT_CHOICES, support: supportDue() ? { url: SUPPORT_URL } : null,
          update: update.available ? update : null, cloud: !!getConfig().exportFolder,
          brands: listBrands().map((b) => ({ slug: b.slug, name: b.name })), version: currentVersion(), online: onlineStatus().online,
        });
      }
      // One brand per client: the side bar switches the active brand (the AI uses it for new campaigns too).
      if (what === 'use-skin' && req.method === 'POST') {
        const b = (await readBody(req)) as { slug?: string };
        useSkin(String(b.slug ?? ''));
        return json(res, { skin: String(b.slug) });
      }
      // "Share online": the editor turns the tunnel on and off (never reachable through the tunnel itself).
      if (what === 'online' && !c) {
        const view = (s: OnlineShare): Record<string, unknown> => ({ ...s, qrPng: undefined });
        if (req.method === 'GET') {
          const on = await currentOnlineShare();
          return json(res, on ? view(on) : { ...onlineStatus(), disabled: onlineDisabled() });
        }
        const b = (await readBody(req)) as { action?: string; campaign?: string; design?: string | null; hours?: number; maxDevices?: number };
        if (b.action === 'start') return json(res, view(await startOnlineShare({ campaign: String(b.campaign ?? ''), design: b.design ? String(b.design) : null, hours: Number(b.hours), maxDevices: Number(b.maxDevices) })));
        if (b.action === 'new-link') return json(res, view(await newOnlineLink()));
        if (b.action === 'stop') return json(res, await stopOnlineShare());
        throw new HttpError(400, 'action: start, new-link or stop');
      }
      if (what === 'campaigns' && req.method === 'GET' && c) return json(res, campaignView(c));
      // "Update now": the newest installer opens (or git pull for a clone); a .mcpb copy gets where to download.
      if (what === 'update' && req.method === 'POST') return json(res, await runUpdate());
      // The library: rename, describe, duplicate, archive, bin. Answers the whole list (and the campaign).
      if (what === 'campaign' && c && req.method === 'POST') {
        const b = (await readBody(req)) as { action?: string; title?: string; description?: string };
        let open: string | null = c;
        switch (b.action) {
          case 'info': updateCampaignInfo(c, { title: b.title, description: b.description }); break;
          case 'duplicate': open = duplicateCampaign(c).slug; break;
          case 'archive': archiveCampaign(c); break;
          case 'unarchive': unarchiveCampaign(c); break;
          case 'trash': trashCampaign(c); open = null; break;
          case 'untrash': untrashCampaign(c); break;
          case 'delete': deleteCampaignForever(c); open = null; break;
          default: throw new HttpError(400, 'action: info, duplicate, archive, unarchive, trash, untrash or delete');
        }
        return json(res, { campaigns: library(), open });
      }
      if (what === 'design' && c && d && req.method === 'POST') {
        const b = (await readBody(req)) as { action?: string; label?: string };
        let open: string | null = d;
        switch (b.action) {
          case 'copy': open = copyDesign(c, d, b.label).design; break;
          case 'rename': renameDesign(c, d, String(b.label ?? '')); break;
          case 'archive': setDesignArchived(c, d, true); break;
          case 'unarchive': setDesignArchived(c, d, false); break;
          case 'trash': setDesignTrashed(c, d, true); open = null; break;
          case 'untrash': setDesignTrashed(c, d, false); break;
          case 'delete': deleteDesignForever(c, d); open = null; break;
          default: throw new HttpError(400, 'action: copy, rename, archive, unarchive, trash, untrash or delete');
        }
        return json(res, { campaigns: library(), campaign: campaignView(c), open });
      }
      // The community gallery: search, apply to a design (a new version), publish a slide as a template.
      // Icons (Lucide): search in English or Spanish, drawn in a brand color for the picker.
      if (what === 'icons' && req.method === 'GET') {
        const color = iconColor(url.searchParams.get('color') ?? 'accent', activeSkin().skin);
        const names = searchIcons(url.searchParams.get('q') ?? '', 96);
        return json(res, { icons: names.map((name) => ({ name, src: `data:image/svg+xml;base64,${Buffer.from(iconSvg(name, color)).toString('base64')}` })) });
      }
      if (what === 'gallery' && req.method === 'GET') {
        let data;
        try { data = await galleryData(); } catch { throw new HttpError(502, 'The gallery is not reachable (no internet?)'); }
        const q = (k: string): string | undefined => url.searchParams.get(k) || undefined;
        const local = new Set(listComponents(componentDirs()).map((x) => x.id));
        const entries = searchEntries(data.components, { query: q('q'), category: q('category'), format: q('format'), sector: q('sector'), limit: 60 });
        return json(res, {
          entries: entries.map((e) => ({ code: e.code, id: e.id, name: e.name, description: e.description, format: e.format, category: e.category, tags: e.tags, sectors: e.sectors ?? [], thumbnail: e.thumbnail, installed: local.has(e.id) })),
          categories: CATEGORIES, sectors: data.sectors,
        });
      }
      if (what === 'gallery-apply' && c && d && req.method === 'POST') {
        const b = (await readBody(req)) as { ref?: string; id?: string; slide?: number };
        const ref = String(b.ref ?? '').trim();
        // Already on this computer (built in, or installed before): no download.
        const local = listComponents(componentDirs()).find((x) => x.id === b.id || x.id === ref || (!!x.code && x.code.toUpperCase() === ref.toUpperCase()));
        const id = local?.id ?? (await installComponent(ref)).id;
        const v = applyTemplate(c, d, id, b.slide ? Number(b.slide) : undefined);
        await renderDesign(c, v.design, { thumbnails: false });
        return json(res, { design: v.design, campaign: campaignView(c) });
      }
      if (what === 'template-preview' && c && d && n && req.method === 'GET') {
        const slide = getDesign(c, d).design.slides[slideNo - 1];
        if (!slide) throw new HttpError(404, 'No such slide');
        const doc = composeSlide(sanitizedSlide(slide), { skin: loadSkin(DEFAULT_SKIN_DIR), componentDirs: componentDirs() });
        return send(res, 200, doc.html, 'text/html; charset=utf-8', { 'Content-Security-Policy': previewCsp(doc.hosts), 'Referrer-Policy': 'no-referrer' });
      }
      if (what === 'publish' && c && d && n && req.method === 'POST') {
        const b = (await readBody(req)) as { name?: string; description?: string; category?: string; sectors?: string[]; tags?: string[]; share?: boolean; upload?: boolean; author?: string; open?: boolean };
        const slide = getDesign(c, d).design.slides[slideNo - 1];
        if (!slide) throw new HttpError(404, 'No such slide');
        const base = getComponent(slide.component, componentDirs());
        const name = String(b.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
        if (!name) throw new HttpError(400, 'Give the template a name');
        if (!(CATEGORIES as readonly string[]).includes(String(b.category))) throw new HttpError(400, `category: ${CATEGORIES.join(', ')}`);
        const sectors = (b.sectors ?? []).map(String).filter(Boolean).slice(0, 5);
        const id = `${slugify(name).slice(0, 40)}-${base.format.replace(':', 'x')}`;
        const manifest: ComponentManifest = {
          name, description: String(b.description ?? '').trim().slice(0, 300) || base.description, format: base.format,
          category: String(b.category), tags: (b.tags ?? []).map((x) => String(x).trim().toLowerCase()).filter(Boolean).slice(0, 10), params: base.params,
        };
        saveComponent(id, manifest, templateFromSlide(slide));
        // upload: a ready folder to drag onto the GitHub page (no tools needed); share: the GitHub CLI opens the pull request.
        if (b.upload) {
          let p;
          try { p = await prepareGalleryUpload(id, { sectors, author: String(b.author ?? '') }); } catch (e) { throw new HttpError(400, (e as Error).message); }
          if (b.open) openInBrowser(p.parent);
          return json(res, { id, code: p.code, folder: p.dir, parent: p.parent, uploadUrl: p.uploadUrl, dropped: p.dropped });
        }
        if (!b.share) return json(res, { id, url: null });
        if (!sectors.length) throw new HttpError(400, 'Choose at least one sector');
        const r = await shareComponent(id, { sectors });
        return json(res, { id, url: r.url, code: r.code });
      }
      // Is the GitHub CLI ready? Then the editor also offers "open the pull request for me".
      if (what === 'publish-status' && req.method === 'GET') return json(res, { gh: await ghReady() });
      if (what === 'upload-folder' && req.method === 'POST') {
        if (!fs.existsSync(uploadRoot())) throw new HttpError(404, 'Prepare the template first');
        openInBrowser(uploadRoot());
        return json(res, { ok: true });
      }
      if (what === 'components' && req.method === 'GET') {
        return json(res, Object.fromEntries(listComponents(componentDirs()).map((x) => [x.id, { name: x.name, format: x.format, params: x.params }])));
      }
      if (what === 'image' && c && d && n && req.method === 'GET') {
        const file = renderFile(c, d, slideNo);
        if (!file.startsWith(campaignDir(c)) || !fs.existsSync(file)) throw new HttpError(404, 'Not rendered yet');
        const headers: Record<string, string> = url.searchParams.has('download') ? { 'Content-Disposition': `attachment; filename="${c}-${d}-${slideNo}.png"` } : {};
        return send(res, 200, fs.readFileSync(file), 'image/png', headers);
      }
      if (what === 'preview' && c && d && n && req.method === 'GET') {
        const design = getDesign(c, d).design;
        const slide = design.slides[slideNo - 1];
        if (!slide) throw new HttpError(404, 'No such slide');
        const position = design.slides.length > 1 ? { index: slideNo, total: design.slides.length, seamless: !!design.seamless } : undefined;
        const live = url.searchParams.has('live');
        const doc = composeSlide(slide, { skin: campaignSkin(c).skin, componentDirs: componentDirs(), position, theme: design.theme, live });
        return send(res, 200, doc.html, 'text/html; charset=utf-8', { 'Content-Security-Policy': previewCsp(doc.hosts), 'Referrer-Policy': 'no-referrer' });
      }
      if (what === 'layers' && c && d && n && req.method === 'GET') return json(res, await layersOf(c, d, slideNo));
      if (what === 'adjust' && c && d && n && req.method === 'POST') {
        const body = (await readBody(req)) as { adjust?: Record<string, LayerAdjust | null> };
        return json(res, patchSlide(c, d, slideNo, { adjust: body.adjust ?? {} }, 'editor'));
      }
      // One change of the editor: moves, texts, styles, slide colors, background. Answers the campaign.
      if (what === 'patch' && c && d && n && req.method === 'POST') {
        const b = (await readBody(req)) as SlidePatch;
        const props = b.props ? Object.fromEntries(Object.entries(b.props).map(([k, v]) => [k, String(v ?? '')])) : undefined;
        patchSlide(c, d, slideNo, {
          adjust: b.adjust, props, style: b.style, theme: b.theme, texts: b.texts, images: b.images,
          ...(typeof b.background === 'string' ? { background: b.background } : {}),
          ...(typeof b.backgroundTint === 'string' ? { backgroundTint: b.backgroundTint } : {}),
        }, 'editor');
        return json(res, campaignView(c));
      }
      // Same design in another format: per format "template" (a template of the same kind exists) or "adapt"
      // (only the same template on the new canvas), and make one.
      if (what === 'variants' && c && d && req.method === 'GET') {
        const slides = getDesign(c, d).design.slides;
        const formats = Object.fromEntries(Object.keys(FORMATS).map((f) => [f, slides.every((s) => {
          try { return variantComponents(s.component, f as keyof typeof FORMATS).length > 0; } catch { return false; }
        }) ? 'template' : 'adapt']));
        return json(res, { formats, sizes: FORMATS });
      }
      if (what === 'variant' && c && d && req.method === 'POST') {
        const b = (await readBody(req)) as { format?: string; mode?: string };
        if (!isFormat(b.format)) throw new HttpError(400, 'format: 9:16, 4:5, 1:1 or 16:9');
        const v = makeVariant(c, d, b.format, b.mode === 'adapt' ? 'adapt' : 'template');
        await renderDesign(c, v.design, { thumbnails: false });
        return json(res, { design: v.design, adapted: v.adapted, campaign: campaignView(c) });
      }
      // Brand kit: logos and the picture library. Files are read only from the brand folder.
      if (what === 'brand-kit' && req.method === 'GET') return json(res, kitView());
      if (what === 'brand-file' && c && req.method === 'GET') {
        const k = brandKit();
        const file = c === 'logo' ? k.logo : c === 'logo-light' ? k.logoLight : k.assets.find((a) => a.id === c)?.file ?? null;
        const dir = activeSkin().dir;
        const type = IMAGE_TYPES[path.extname(file ?? '').toLowerCase()];
        if (!file || !type || !path.resolve(file).startsWith(path.resolve(dir) + path.sep) || !fs.existsSync(file)) throw new HttpError(404, 'Not found');
        // An SVG logo opened on its own must not run code in this origin.
        return send(res, 200, fs.readFileSync(file), type, { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" });
      }
      if (what === 'brand-logo' && (c === 'main' || c === 'light') && req.method === 'POST') {
        const raw = await readRaw(req, MAX_UPLOAD);
        setBrandLogo(c, raw.length ? raw : null);
        return json(res, kitView());
      }
      // Transparent logos: preview (nothing saved) or save; the white logo made from the main one.
      if (what === 'brand-cutout' && c && req.method === 'POST') {
        const b = (await readBody(req)) as { holes?: boolean; save?: boolean };
        const r = await cutoutBrandPicture(c, { holes: b.holes !== false, save: b.save === true });
        if (b.save) return json(res, kitView());
        return json(res, { preview: `data:image/png;base64,${r.png.toString('base64')}`, background: r.background });
      }
      if (what === 'brand-light-logo' && req.method === 'POST') {
        const b = (await readBody(req)) as { holes?: boolean };
        await makeLightLogo({ holes: b.holes !== false });
        return json(res, kitView());
      }
      if (what === 'brand-asset' && req.method === 'POST') {
        if (!c) { addBrandAsset(url.searchParams.get('name') ?? '', await readRaw(req, MAX_UPLOAD)); return json(res, kitView()); }
        const b = (await readBody(req)) as { action?: string; name?: string };
        if (b.action === 'remove') editBrandAsset(c, null);
        else if (b.action === 'rename') editBrandAsset(c, { name: String(b.name ?? '') });
        else throw new HttpError(400, 'action: rename or remove');
        return json(res, kitView());
      }
      if (what === 'design-theme' && c && d && req.method === 'POST') {
        const b = (await readBody(req)) as { theme?: ThemeOverride | null };
        setDesignTheme(c, d, b.theme ?? null, 'editor');
        return json(res, campaignView(c));
      }
      if (what === 'restore' && c && d && req.method === 'POST') {
        restoreDesign(c, d, (await readBody(req)) as DesignSnapshot);
        return json(res, campaignView(c));
      }
      if (what === 'brand' && req.method === 'POST') {
        const b = (await readBody(req)) as ThemeOverride;
        const skin = updateSkinLook({ colors: b.colors ?? {}, fonts: b.fonts ?? {} });
        return json(res, { name: skin.name, colors: skin.colors ?? {}, fonts: skin.fonts ?? {} });
      }
      // "Crop": the picture that one part of the slide shows (field:<key>, background or image:<n>), for the crop window.
      if (what === 'picture' && c && d && n && req.method === 'GET') {
        const part = url.searchParams.get('part') ?? '';
        const field = /^field:([A-Za-z][\w-]{0,63})$/.exec(part)?.[1];
        const image = /^image:(\d{1,3})$/.exec(part)?.[1];
        const pic = slidePicture(c, d, slideNo, field ? { field } : image ? { image: Number(image) } : part === 'background' ? { background: true } : (() => { throw new HttpError(400, 'part: field:<key>, background or image:<n>'); })());
        // An SVG opened on its own must not run code in this origin.
        return send(res, 200, pic.data, pic.type, { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'Cache-Control': 'no-store' });
      }
      if (what === 'brand-crop' && c && req.method === 'POST') {
        cropBrandPicture(c, await readRaw(req, MAX_UPLOAD));
        return json(res, kitView());
      }
      if (what === 'upload' && c && req.method === 'POST') {
        getCampaign(c);
        return json(res, { path: saveUpload(c, await readRaw(req, MAX_UPLOAD)) });
      }
      if (what === 'render' && c && d && req.method === 'POST') {
        const r = await renderDesign(c, d, { thumbnails: false });
        return json(res, { renders: r.map((x) => ({ slide: x.slide, width: x.width, height: x.height, bytes: x.bytes })) });
      }
      if (what === 'support-shown' && req.method === 'POST') { markSupportShown(); return json(res, { ok: true }); }
      // Carousel and sharing.
      if (what === 'caption' && c && d && req.method === 'POST') {
        const body = (await readBody(req)) as { caption?: string };
        return json(res, setCaption(c, d, String(body.caption ?? '')));
      }
      if (what === 'order' && c && d && req.method === 'POST') {
        const body = (await readBody(req)) as { order?: number[] };
        reorderSlides(c, d, (body.order ?? []).map(Number));
        await renderDesign(c, d, { thumbnails: false });   // numbers 1/5, 2/5… change with the order
        return json(res, { ok: true });
      }
      if (what === 'duplicate' && c && d && n && req.method === 'POST') {
        duplicateSlide(c, d, slideNo);
        await renderDesign(c, d, { thumbnails: false });
        return json(res, { ok: true });
      }
      // "+ Slide": a copy, the same layout with sample texts, or a template of the gallery (installed first).
      if (what === 'slide-add' && c && d && n && req.method === 'POST') {
        const b = (await readBody(req)) as { from?: string; ref?: string; id?: string };
        let how: NewSlide;
        if (b.from === 'copy' || b.from === 'layout') how = { from: b.from };
        else if (b.from === 'template') {
          const ref = String(b.ref ?? '').trim();
          const local = listComponents(componentDirs()).find((x) => x.id === b.id || x.id === ref || (!!x.code && x.code.toUpperCase() === ref.toUpperCase()));
          how = { from: 'template', component: local?.id ?? (await installComponent(ref)).id };
        } else throw new HttpError(400, 'from: copy, layout or template');
        addSlide(c, d, slideNo, how);
        await renderDesign(c, d, { thumbnails: false });
        return json(res, { slide: slideNo + 1, campaign: campaignView(c) });
      }
      if (what === 'slide-remove' && c && d && n && req.method === 'POST') {
        removeSlide(c, d, slideNo);
        await renderDesign(c, d, { thumbnails: false });
        return json(res, { campaign: campaignView(c) });
      }
      if (what === 'export' && c && d && req.method === 'POST') {
        const body = (await readBody(req)) as { format?: string };
        if (body.format === 'cloud') return json(res, { folder: exportToCloud(c, d) });
        const file = body.format === 'pdf' ? await exportPdf(c, d) : exportZip(c, d);
        return json(res, { file, download: `/api/file/${encodeURIComponent(c)}/${encodeURIComponent(path.basename(file))}` });
      }
      if (what === 'file' && c && d && req.method === 'GET') {
        const file = path.join(campaignDir(c), 'exports', path.basename(d));
        if (!fs.existsSync(file)) throw new HttpError(404, 'Not found');
        const type = file.endsWith('.pdf') ? 'application/pdf' : 'application/zip';
        return send(res, 200, fs.readFileSync(file), type, { 'Content-Disposition': `attachment; filename="${path.basename(file)}"` });
      }
      if (what === 'share' && c && d && req.method === 'POST') {
        const s = await shareToPhone(c, d);
        return json(res, { url: s.url, expiresAt: s.expiresAt, qrSvg: s.qrSvg });
      }
      throw new HttpError(404, 'Not found');
    } catch (e) {
      const status = e instanceof HttpError ? e.status : e instanceof EditConflict ? 409 : 400;
      json(res, { error: (e as Error).message, ...(e instanceof EditConflict ? { conflict: true } : {}) }, status);
    }
  };
}

function listen(server: http.Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      const addr = server.address();
      resolve(typeof addr === 'object' && addr ? addr.port : port);
    });
  });
}

/** Start the editor once per process. A second call gives the same URL. */
/** keepAlive=false (MCP server, tests): the editor does not keep the process running by itself. */
export async function startEditor(opts: { keepAlive?: boolean } = {}): Promise<EditorServer> {
  if (running) return running;
  // Two calls at the same moment share one start (and one server).
  starting ??= launchEditor(opts).finally(() => { starting = null; });
  return starting;
}
let starting: Promise<EditorServer> | null = null;

async function launchEditor({ keepAlive = false }: { keepAlive?: boolean }): Promise<EditorServer> {
  const token = crypto.randomBytes(18).toString('base64url');
  let port = PREFERRED_PORT;
  let server = http.createServer();
  try {
    port = await listen(server, port);
  } catch {
    server = http.createServer();
    port = await listen(server, 0);   // 4747 is in use: any free port
  }
  const handle = handler(token, port);
  // An answer that fails halfway (the browser went away) ends that request, never the whole program.
  server.on('request', (req, res) => { handle(req, res).catch(() => res.destroy()); });
  try { emptyOldBin(); } catch { /* the bin is emptied next time */ }
  if (!keepAlive) server.unref();
  running = {
    url: `http://127.0.0.1:${port}/`,
    port,
    close: () => new Promise<void>((r) => { running = null; server.close(() => r()); server.closeAllConnections(); }),
  };
  return running;
}

/** The program that opens a web address or a folder. A folder never goes through cmd: its name can have & or %. */
export function openCommand(target: string, platform: NodeJS.Platform = process.platform): [string, string[]] {
  if (platform === 'darwin') return ['open', [target]];
  if (platform !== 'win32') return ['xdg-open', [target]];
  return /^https?:/i.test(target) ? ['cmd', ['/c', 'start', '""', target.replace(/&/g, '^&')]] : ['explorer.exe', [target]];
}

/** Open a web address in the default browser, or a folder in the file explorer. */
export function openInBrowser(url: string): void {
  if (process.env.PROMPTPAINT_NO_OPEN === '1') return;   // tests and CI: nothing opens on the screen
  const [cmd, args] = openCommand(url);
  spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref();
}

export const editorLink = (e: EditorServer, campaign?: string): string => (campaign ? `${e.url}#c=${encodeURIComponent(campaign)}` : e.url);
