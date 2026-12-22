// "Share online": a link that works from anywhere (mobile data, another house, a client), not only on the same Wi-Fi.
// Off by default. Turned on by the person (editor Share tab) or by the AI when the person asks (MCP share_online).
//
// What reaches the internet: a SEPARATE little server on 127.0.0.1 that only shows the shared images,
// read-only. The editor and its API are never behind the tunnel, so there is nothing to administer from
// outside (no host PIN needed: the controls exist only on this computer).
//
// Safety, in order:
// 1. The tunnel (cloudflared Quick Tunnel) runs only while a share is on, and stops by itself at the end
//    of the chosen time, on "Turn off", and when promptpaint exits.
// 2. The QR / link carries a random invite (16 bytes). Opening it once turns it into a session cookie
//    (__Host-, HttpOnly, Secure, SameSite=Lax) and sends the browser to "/" so the invite leaves the address
//    bar. "New link" makes a new invite and logs out every device that used the old one.
// 3. At most N devices per link (default 10). Anything without a valid session gets 401.
// 4. Rate limits per IP (Cloudflare's CF-Connecting-IP) and per session; failed tries block an IP for 5 min.
// 5. GET/HEAD only, no request body, Host must be the tunnel address, strict headers (CSP with a nonce,
//    no framing, no referrer, noindex, no-store).
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import QRCode from 'qrcode';
import { escapeHtml } from '../engine/index.js';
import { designFiles, makeZip } from '../exporter.js';
import { designRows } from '../library.js';
import { envValue, getCampaign } from '../store.js';
import { ensureCloudflared } from './cloudflared.js';
import { cleanStaleTunnel, startTunnel, waitForDns, type Tunnel } from './tunnel.js';

export const ONLINE_DEFAULTS = { hours: 2, maxDevices: 10 } as const;
export const ONLINE_LIMITS = { hours: [0.25, 24], maxDevices: [1, 50] } as const;
export const COOKIE = '__Host-pp_guest';

// ---------- rate limiting (pure, tested) ----------

/** Fixed-window counter per key. hit() = false when the key went over the limit (or is blocked). */
export class RateLimiter {
  private hits = new Map<string, { count: number; start: number; blockedUntil: number }>();
  constructor(private limit: number, private windowMs: number, private blockMs = 0) {}
  hit(key: string, now = Date.now()): boolean {
    let h = this.hits.get(key);
    if (h && h.blockedUntil > now) return false;
    if (!h || now - h.start >= this.windowMs) { h = { count: 0, start: now, blockedUntil: 0 }; this.hits.set(key, h); }
    h.count++;
    if (h.count > this.limit) {
      if (this.blockMs) h.blockedUntil = now + this.blockMs;
      return false;
    }
    if (this.hits.size > 5000) this.sweep(now);
    return true;
  }
  blocked(key: string, now = Date.now()): boolean {
    const h = this.hits.get(key);
    return !!h && h.blockedUntil > now;
  }
  private sweep(now: number): void {
    for (const [k, h] of this.hits) if (h.blockedUntil <= now && now - h.start >= this.windowMs) this.hits.delete(k);
  }
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

const sameSecret = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// ---------- guest page words (by the phone's language) ----------

const WORDS = {
  en: {
    intro: 'Shared with you from promptpaint. Long-press an image to save it, or download.', until: 'This link stops at {t}.',
    all: 'Download all (.zip)', one: 'Download {n} / {total}', text: 'Text of the post', copy: 'Copy the text', copied: 'Copied ✓',
    notReady: 'This design is not ready yet.', nothing: 'Nothing to show yet.',
    gone: 'This link does not work (any more). Check that you opened the whole link, or ask the person who sent it for a new one.', full: 'This link was already opened on too many devices. Ask for a new one.',
    slow: 'Too many tries. Wait a few minutes.', closed: 'Sharing is off.',
  },
  es: {
    intro: 'Compartido contigo desde promptpaint. Mantén pulsada una imagen para guardarla, o descárgala.', until: 'Este enlace caduca a las {t}.',
    all: 'Descargar todo (.zip)', one: 'Descargar {n} / {total}', text: 'Texto de la publicación', copy: 'Copiar el texto', copied: 'Copiado ✓',
    notReady: 'Este diseño aún no está listo.', nothing: 'Todavía no hay nada que ver.',
    gone: 'Este enlace no funciona (ya). Comprueba que abriste el enlace entero, o pide uno nuevo a quien te lo envió.', full: 'Este enlace ya se abrió en demasiados dispositivos. Pide uno nuevo.',
    slow: 'Demasiados intentos. Espera unos minutos.', closed: 'Compartir está apagado.',
  },
} as const;
type Words = Record<keyof (typeof WORDS)['en'], string>;
const wordsFor = (req: http.IncomingMessage): Words => (/^\s*es\b/i.test(String(req.headers['accept-language'] ?? '')) ? WORDS.es : WORDS.en);

// ---------- state ----------

export interface OnlineOptions { campaign: string; design?: string | null; hours?: number; maxDevices?: number }
/** Tests (and power users) can point at another cloudflared-like program. */
export interface OnlineDeps { command?: string; args?: string[]; timeoutMs?: number; waitDns?: (host: string) => Promise<boolean> }

interface Session { createdAt: number }
interface State {
  campaign: string;
  design: string | null;
  invite: string;
  sessions: Map<string, Session>;
  maxDevices: number;
  startedAt: number;
  expiresAt: number;
  server: http.Server;
  port: number;
  tunnel: Tunnel;
  timer: NodeJS.Timeout;
}

export interface OnlineStatus {
  online: boolean;
  campaign?: string;
  design?: string | null;
  /** The address to send (QR): it carries the invite. */
  link?: string;
  publicUrl?: string;
  devices?: number;
  maxDevices?: number;
  expiresAt?: string;
  /** Why the last share ended by itself (tunnel lost), if it did. */
  lastError?: string | null;
}
/** dnsReady false = the new address could not be confirmed yet: a phone may need a minute before it opens. */
export interface OnlineShare extends OnlineStatus { online: true; link: string; qrSvg: string; qrPng: Buffer; downloaded: boolean; dnsReady: boolean }

let state: State | null = null;
let starting: Promise<OnlineShare> | null = null;
let lastError: string | null = null;
const failures = new RateLimiter(10, 60_000, 5 * 60_000);   // bad invites / no session, per IP
const perIp = new RateLimiter(600, 60_000);
const perSession = new RateLimiter(600, 60_000);
const zips = new RateLimiter(1, 10_000);

export const onlineDisabled = (): boolean => envValue(process.env.PROMPTPAINT_NO_ONLINE) === '1';
const clamp = (v: number | undefined, [lo, hi]: readonly [number, number], dflt: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt);
const linkOf = (s: State): string => `${s.tunnel.url}/j/${s.invite}`;

export function onlineStatus(): OnlineStatus {
  if (!state) return { online: false, lastError };
  return {
    online: true, campaign: state.campaign, design: state.design, link: linkOf(state), publicUrl: state.tunnel.url,
    devices: state.sessions.size, maxDevices: state.maxDevices, expiresAt: new Date(state.expiresAt).toISOString(), lastError: null,
  };
}

async function shareOf(s: State, downloaded: boolean, dnsReady = true): Promise<OnlineShare> {
  const link = linkOf(s);
  return {
    ...(onlineStatus() as OnlineStatus), online: true, link, downloaded, dnsReady,
    qrSvg: await QRCode.toString(link, { type: 'svg', margin: 2 }), qrPng: await QRCode.toBuffer(link, { margin: 2, width: 360 }),
  };
}

/** The local port of the guest server (the tunnel points at it), for tests. */
export const onlineLocalPort = (): number | null => state?.port ?? null;

/** The share that is on now, with its QR code (null = off). */
export async function currentOnlineShare(): Promise<OnlineShare | null> {
  return state ? shareOf(state, false) : null;
}

/** The designs this share shows: the one chosen, or every design of the campaign with a PNG (not archived, not in the bin). */
function sharedDesigns(s: State): string[] {
  const c = getCampaign(s.campaign);
  if (s.design) return c.designs[s.design] && !c.designs[s.design]?.trashedAt ? [s.design] : [];
  return designRows(c).filter((r) => !r.archived && !r.trashedAt && r.hasPng).map((r) => r.id);
}

function checkTarget(campaign: string, design: string | null): void {
  const c = getCampaign(campaign);
  if (design) {
    if (!c.designs[design]) throw new Error(`No design ${design} in ${campaign}`);
    designFiles(campaign, design);   // fails now if a slide is not rendered
  } else if (!designRows(c).some((r) => !r.archived && !r.trashedAt && r.hasPng)) throw new Error('This campaign has no rendered design to share yet.');
}

/** Turn sharing on (or, when it is on, change what it shares and make a new link). */
export async function startOnlineShare(opts: OnlineOptions, deps: OnlineDeps = {}): Promise<OnlineShare> {
  if (onlineDisabled()) throw new Error('Online sharing is turned off on this computer (PROMPTPAINT_NO_ONLINE=1).');
  const design = opts.design || null;
  checkTarget(opts.campaign, design);
  const hours = clamp(opts.hours, ONLINE_LIMITS.hours, ONLINE_DEFAULTS.hours);
  const maxDevices = Math.round(clamp(opts.maxDevices, ONLINE_LIMITS.maxDevices, ONLINE_DEFAULTS.maxDevices));
  if (starting) await starting.catch(() => null);
  if (state) {
    state.campaign = opts.campaign;
    state.design = design;
    state.maxDevices = maxDevices;
    setExpiry(state, Date.now() + hours * 3600_000);
    return newOnlineLink();
  }
  starting = (async () => {
    lastError = null;
    let downloaded = false;
    let command = deps.command;
    if (!command) {
      cleanStaleTunnel();
      const c = await ensureCloudflared();
      command = c.path;
      downloaded = c.downloaded;
    }
    const server = http.createServer();
    const port = await new Promise<number>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => { const a = server.address(); resolve(typeof a === 'object' && a ? a.port : 0); });
    });
    server.unref();
    let tunnel: Tunnel;
    try {
      tunnel = await startTunnel(port, {
        command, args: deps.args ?? [], ...(deps.timeoutMs ? { timeoutMs: deps.timeoutMs } : {}),
        onExit: (code) => { if (state?.tunnel === tunnel) void stopOnlineShare(`The tunnel stopped (code ${code ?? 'none'}). Turn sharing on again for a new link.`); },
      });
    } catch (e) {
      server.close();
      throw e;
    }
    // Show the link only once the new address exists, so nobody's phone remembers "site can't be reached".
    const dnsReady = await (deps.waitDns ?? waitForDns)(tunnel.host).catch(() => false);
    const s: State = {
      campaign: opts.campaign, design, invite: crypto.randomBytes(16).toString('base64url'), sessions: new Map(),
      maxDevices, startedAt: Date.now(), expiresAt: 0, server, port, tunnel, timer: setTimeout(() => {}, 0),
    };
    setExpiry(s, Date.now() + hours * 3600_000);
    server.on('request', (req, res) => handle(req, res, s));
    state = s;
    return shareOf(s, downloaded, dnsReady);
  })();
  try { return await starting; } finally { starting = null; }
}

function setExpiry(s: State, at: number): void {
  clearTimeout(s.timer);
  s.expiresAt = at;
  s.timer = setTimeout(() => { if (state === s) void stopOnlineShare(); }, Math.max(0, at - Date.now()));
  s.timer.unref();
}

/** A new invite: the old QR / link and every device that used it stop working. The tunnel stays. */
export async function newOnlineLink(): Promise<OnlineShare> {
  if (!state) throw new Error('Sharing online is off.');
  state.invite = crypto.randomBytes(16).toString('base64url');
  state.sessions.clear();
  return shareOf(state, false);
}

/** Turn sharing off: the tunnel process stops and every invite and session is forgotten. */
export async function stopOnlineShare(reason: string | null = null): Promise<OnlineStatus> {
  if (starting) await starting.catch(() => null);
  const s = state;
  state = null;
  lastError = reason;
  if (s) {
    clearTimeout(s.timer);
    s.sessions.clear();
    s.invite = '';
    s.server.close();
    s.server.closeAllConnections();
    await s.tunnel.stop();
  }
  return { online: false, lastError };
}

// ---------- the guest server ----------

function handle(req: http.IncomingMessage, res: http.ServerResponse, s: State): void {
  const w = wordsFor(req);
  const nonce = crypto.randomBytes(12).toString('base64');
  const send = (status: number, body: string | Buffer, type: string, extra: Record<string, string> = {}): void => {
    res.writeHead(status, {
      'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow', 'Cross-Origin-Resource-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Content-Security-Policy': `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      ...extra,
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  const page = (status: number, msg: string): void => send(status, shell(escapeHtml(msg), `<p>${escapeHtml(msg)}</p>`), 'text/html; charset=utf-8');
  const ip = String(req.headers['cf-connecting-ip'] ?? req.socket.remoteAddress ?? '?');
  try {
    if (state !== s) return page(410, w.closed);
    if (req.headers.host !== s.tunnel.host) return send(421, 'Misdirected request', 'text/plain; charset=utf-8');
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'Method not allowed', 'text/plain; charset=utf-8', { Allow: 'GET, HEAD' });
    if (Number(req.headers['content-length'] ?? 0) > 0 || req.headers['transfer-encoding']) return send(413, 'No body allowed', 'text/plain; charset=utf-8');
    if ((req.url ?? '').length > 300) return send(414, 'Too long', 'text/plain; charset=utf-8');
    if (failures.blocked(ip) || !perIp.hit(ip)) return page(429, w.slow);
    const url = new URL(req.url ?? '/', 'https://x');
    const parts = url.pathname.split('/').filter(Boolean);
    const sid = parseCookies(req.headers.cookie)[COOKIE] ?? '';
    const session = sid && s.sessions.has(sid) ? sid : null;

    if (parts[0] === 'j' && parts.length === 2) {
      if (session) return send(302, '', 'text/plain', { Location: '/' });
      if (!sameSecret(parts[1] ?? '', s.invite)) return failures.hit(ip) ? page(404, w.gone) : page(429, w.slow);
      // A HEAD request only looks (link checkers): it does not use up one of the devices.
      if (req.method === 'HEAD') return send(200, '', 'text/html; charset=utf-8');
      if (s.sessions.size >= s.maxDevices) return page(403, w.full);
      const id = crypto.randomBytes(24).toString('base64url');
      s.sessions.set(id, { createdAt: Date.now() });
      const maxAge = Math.max(1, Math.floor((s.expiresAt - Date.now()) / 1000));
      return send(302, '', 'text/plain', { Location: '/', 'Set-Cookie': `${COOKIE}=${id}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax` });
    }
    if (parts[0] === 'favicon.ico' || parts[0] === 'robots.txt') return send(404, '', 'text/plain');
    if (!session) return failures.hit(ip) ? page(401, w.gone) : page(429, w.slow);
    if (!perSession.hit(session)) return page(429, w.slow);

    const designs = sharedDesigns(s);
    if (!parts.length) return send(200, viewer(s, designs, w, nonce), 'text/html; charset=utf-8');
    // /f/<design>/<n>.png  ·  /f/<design>/pack.zip
    const [f, d, file] = parts;
    if (f !== 'f' || !d || !file || parts.length !== 3 || !designs.includes(d)) return send(404, 'Not found', 'text/plain; charset=utf-8');
    const { pngs, caption } = designFiles(s.campaign, d);
    if (file === 'pack.zip') {
      if (!zips.hit(session)) return page(429, w.slow);
      const zip = makeZip([...pngs.map((p) => ({ name: p.name, data: fs.readFileSync(p.file) })), ...(caption.trim() ? [{ name: 'caption.txt', data: Buffer.from(caption) }] : [])]);
      return send(200, zip, 'application/zip', { 'Content-Disposition': `attachment; filename="${d}.zip"` });
    }
    const n = /^(\d{1,2})\.png$/.exec(file)?.[1];
    const p = n ? pngs[parseInt(n, 10) - 1] : undefined;
    if (!p) return send(404, 'Not found', 'text/plain; charset=utf-8');
    return send(200, fs.readFileSync(p.file), 'image/png');
  } catch {
    // Never show local paths or error details to the internet.
    send(404, 'Not found', 'text/plain; charset=utf-8');
  }
}

const shell = (title: string, body: string, script = ''): string => `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>${title}</title>
<style>
  body { margin: 0; font: 17px/1.5 system-ui, sans-serif; background: #0e1016; color: #eef0f6; padding: 18px; max-width: 720px; margin: 0 auto; }
  h1 { font-size: 20px; margin: 0 0 10px; } h1 b { color: #ff5722; } h2 { font-size: 18px; margin: 28px 0 6px; }
  .btn { display: block; text-align: center; background: #ff5722; color: #fff; text-decoration: none; font-weight: 700; border-radius: 14px; padding: 14px; margin: 10px 0; border: 0; width: 100%; font-size: 17px; box-sizing: border-box; }
  .btn.alt { background: #262c3a; }
  textarea { width: 100%; box-sizing: border-box; min-height: 110px; border-radius: 12px; background: #161a23; color: #eef0f6; border: 1px solid #262c3a; padding: 12px; font: inherit; }
  .slide { margin: 16px 0; } .slide img { width: 100%; border-radius: 12px; display: block; }
  .muted { color: #8b93a7; font-size: 14px; }
</style></head><body>${body}${script}</body></html>`;

function viewer(s: State, designs: string[], w: Words, nonce: string): string {
  const c = getCampaign(s.campaign);
  const rows = designRows(c);
  const iso = new Date(s.expiresAt).toISOString();
  const until = `<time datetime="${iso}">${iso.slice(11, 16)} UTC</time>`;
  const blocks = designs.map((d) => {
    const row = rows.find((r) => r.id === d);
    const name = row?.label || row?.title || d;
    let files: ReturnType<typeof designFiles>;
    try { files = designFiles(s.campaign, d); } catch { return `<h2>${escapeHtml(name)}</h2><p class="muted">${escapeHtml(w.notReady)}</p>`; }
    const total = files.pngs.length;
    const v = row?.updatedAt ? `?v=${encodeURIComponent(row.updatedAt)}` : '';
    return `<h2>${escapeHtml(name)}</h2>
${total > 1 ? `<a class="btn" href="/f/${escapeHtml(d)}/pack.zip" download>${escapeHtml(w.all)}</a>` : ''}
${files.caption.trim() ? `<p><b>${escapeHtml(w.text)}</b></p><textarea readonly data-cap>${escapeHtml(files.caption)}</textarea><button class="btn alt" type="button" data-copy>${escapeHtml(w.copy)}</button>` : ''}
${files.pngs.map((_, i) => `<div class="slide"><img src="/f/${escapeHtml(d)}/${i + 1}.png${escapeHtml(v)}" alt="${i + 1}"><a class="btn alt" href="/f/${escapeHtml(d)}/${i + 1}.png" download="${escapeHtml(d)}-${String(i + 1).padStart(2, '0')}.png">${escapeHtml(w.one.replace('{n}', String(i + 1)).replace('{total}', String(total)))}</a></div>`).join('\n')}`;
  }).join('\n');
  const script = `<script nonce="${nonce}">
document.querySelectorAll('time[datetime]').forEach(function (t) {
  t.textContent = new Date(t.getAttribute('datetime')).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
});
document.querySelectorAll('[data-copy]').forEach(function (b) {
  b.addEventListener('click', function () {
    var t = b.previousElementSibling;
    navigator.clipboard.writeText(t.value).then(function () { b.textContent = ${JSON.stringify(w.copied)}; });
  });
});
</script>`;
  return shell(`promptpaint · ${escapeHtml(c.title ?? s.campaign)}`, `<h1>prompt<b>paint</b> · ${escapeHtml(c.title ?? s.campaign)}</h1>
<p class="muted">${escapeHtml(w.intro)} ${escapeHtml(w.until).replace('{t}', until)}</p>
${blocks || `<p>${escapeHtml(w.nothing)}</p>`}`, script);
}
