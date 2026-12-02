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
import { composeSlide } from '../engine/index.js';
import { duplicateSlide, layersOf, patchSlide, renderDesign, reorderSlides, setCaption } from '../designs.js';
import { exportPdf, exportToCloud, exportZip } from '../exporter.js';
import { checkForUpdate } from '../update.js';
import { shareToPhone } from './share.js';
import { ASSETS_DIR, PKG_ROOT } from '../paths.js';
import {
  activeSkin, campaignDir, componentDirs, getCampaign, getConfig, getDesign, listCampaigns, markSupportShown, renderFile, SUPPORT_URL, supportDue,
} from '../store.js';
import type { LayerAdjust } from '../types.js';

export interface EditorServer {
  url: string;
  port: number;
  close: () => Promise<void>;
}

let running: EditorServer | null = null;
const PREFERRED_PORT = Number(process.env.PROMPTPAINT_PORT) || 4747;

const HTML_FILE = path.join(PKG_ROOT, 'src', 'web', 'editor.html');
// The browser script is compiled from src/web/client/editor.ts.
const CLIENT_FILE = path.join(PKG_ROOT, 'dist', 'src', 'web', 'client', 'editor.js');

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function send(res: http.ServerResponse, status: number, body: string | Buffer, type: string, extra: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
  res.end(body);
}
const json = (res: http.ServerResponse, data: unknown, status = 200): void => send(res, status, JSON.stringify(data), 'application/json; charset=utf-8');

async function readBody(req: http.IncomingMessage): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 1024 * 1024) throw new HttpError(413, 'Body too big');
    chunks.push(c as Buffer);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

// frame-ancestors 'none': no other web site can show the editor (and read the token) in a frame.
const PAGE_CSP = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'";
// The preview: no scripts, a unique origin, only https/data for fonts and images.
const PREVIEW_CSP = "sandbox; default-src 'none'; img-src data: https:; style-src 'unsafe-inline' https:; font-src https: data:";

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
      if (p === '/editor.js') {
        if (!fs.existsSync(CLIENT_FILE)) throw new HttpError(500, 'Run npm run build first');
        return send(res, 200, fs.readFileSync(CLIENT_FILE), 'text/javascript; charset=utf-8');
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

      if (what === 'campaigns' && req.method === 'GET' && !c) {
        const update = await checkForUpdate();
        return json(res, {
          campaigns: listCampaigns(), skin: activeSkin().slug, support: supportDue() ? { url: SUPPORT_URL } : null,
          update: update.available ? update : null, cloud: !!getConfig().exportFolder,
        });
      }
      if (what === 'campaigns' && req.method === 'GET' && c) return json(res, getCampaign(c));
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
        const doc = composeSlide(slide, { skin: activeSkin().skin, componentDirs: componentDirs(), position });
        return send(res, 200, doc.html, 'text/html; charset=utf-8', { 'Content-Security-Policy': PREVIEW_CSP });
      }
      if (what === 'layers' && c && d && n && req.method === 'GET') return json(res, await layersOf(c, d, slideNo));
      if (what === 'adjust' && c && d && n && req.method === 'POST') {
        const body = (await readBody(req)) as { adjust?: Record<string, LayerAdjust | null> };
        return json(res, patchSlide(c, d, slideNo, { adjust: body.adjust ?? {} }, 'editor'));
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
      const status = e instanceof HttpError ? e.status : 400;
      json(res, { error: (e as Error).message }, status);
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
export async function startEditor({ keepAlive = false }: { keepAlive?: boolean } = {}): Promise<EditorServer> {
  if (running) return running;
  const token = crypto.randomBytes(18).toString('base64url');
  let port = PREFERRED_PORT;
  let server = http.createServer();
  try {
    port = await listen(server, port);
  } catch {
    server = http.createServer();
    port = await listen(server, 0);   // 4747 is in use: any free port
  }
  server.on('request', handler(token, port));
  if (!keepAlive) server.unref();
  running = {
    url: `http://127.0.0.1:${port}/`,
    port,
    close: () => new Promise<void>((r) => { running = null; server.close(() => r()); }),
  };
  return running;
}

/** Open a URL in the default browser of the user. */
export function openInBrowser(url: string): void {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url.replace(/&/g, '^&')]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd as string, args as string[], { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref();
}

export const editorLink = (e: EditorServer, campaign?: string): string => (campaign ? `${e.url}#c=${encodeURIComponent(campaign)}` : e.url);
