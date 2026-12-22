// "Send to my phone": a QR code that opens the images on a phone in the same Wi-Fi.
// Instagram and TikTok are posted from the phone, so this is the shortest way, with no account,
// no cloud and no API of Meta.
//
// Safety: a second, separate server listens on the LAN address only while a share is alive.
// It serves ONLY /m/<token>/… for that design: the page, the PNGs and the ZIP. The token is random
// (16 bytes) and stops after 15 minutes. The editor API is never reachable from the network.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import QRCode from 'qrcode';
import { designFiles, makeZip } from '../exporter.js';
import { escapeHtml } from '../engine/index.js';

interface Share { campaign: string; design: string; expires: number }
const TTL_MS = 15 * 60 * 1000;
const shares = new Map<string, Share>();
let lan: { server: http.Server; host: string; port: number } | null = null;

/** The IPv4 address of this computer in the home / office network. */
export function lanAddress(): string | null {
  const all = Object.values(os.networkInterfaces()).flat().filter((i): i is os.NetworkInterfaceInfo => !!i && i.family === 'IPv4' && !i.internal);
  const priv = all.find((i) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address));
  return (priv ?? all[0])?.address ?? null;
}

function live(token: string): Share | null {
  const s = shares.get(token);
  if (!s) return null;
  if (Date.now() > s.expires) { shares.delete(token); return null; }
  return s;
}

function stopIfIdle(): void {
  for (const t of [...shares.keys()]) live(t);
  if (!shares.size && lan) { lan.server.close(); lan = null; }
}

const MOBILE_PAGE = (s: Share, token: string, count: number, caption: string): string => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>promptpaint · ${escapeHtml(s.campaign)}</title>
<style>
  body { margin: 0; font: 17px/1.5 system-ui, sans-serif; background: #0e1016; color: #eef0f6; padding: 18px; }
  h1 { font-size: 20px; margin: 0 0 14px; } h1 b { color: #ff5722; }
  .btn { display: block; text-align: center; background: #ff5722; color: #fff; text-decoration: none; font-weight: 700; border-radius: 14px; padding: 14px; margin: 10px 0; border: 0; width: 100%; font-size: 17px; }
  .btn.alt { background: #262c3a; }
  textarea { width: 100%; box-sizing: border-box; min-height: 120px; border-radius: 12px; background: #161a23; color: #eef0f6; border: 1px solid #262c3a; padding: 12px; font: inherit; }
  .slide { margin: 18px 0; } .slide img { width: 100%; border-radius: 12px; display: block; }
  .muted { color: #8b93a7; font-size: 14px; }
</style></head><body>
<h1>prompt<b>paint</b> · ${escapeHtml(s.design)}</h1>
<p class="muted">Long-press an image → Save, or download them all. This link stops in 15 minutes.</p>
<a class="btn" href="/m/${token}/pack.zip" download>Download all (.zip)</a>
${caption ? `<p><b>Text of the post</b></p><textarea id="cap" readonly>${escapeHtml(caption)}</textarea>
<button class="btn alt" id="copy" type="button">Copy the text</button>` : ''}
${Array.from({ length: count }, (_, i) => `<div class="slide"><img src="/m/${token}/${i + 1}.png" alt="Slide ${i + 1}">
<a class="btn alt" href="/m/${token}/${i + 1}.png" download="${String(i + 1).padStart(2, '0')}.png">Download ${i + 1} / ${count}</a></div>`).join('\n')}
<script>
  // The clipboard API needs https; on the home network the old copy command still works.
  var b = document.getElementById('copy');
  if (b) b.onclick = function () { var t = document.getElementById('cap'); t.select(); t.setSelectionRange(0, 99999); document.execCommand('copy'); b.textContent = 'Copied ✓'; };
</script>
</body></html>`;

function handle(req: http.IncomingMessage, res: http.ServerResponse): void {
  const send = (status: number, body: string | Buffer, type: string, extra: Record<string, string> = {}): void => {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...extra });
    res.end(body);
  };
  try {
    const m = /^\/m\/([A-Za-z0-9_-]{20,})(?:\/(pack\.zip|\d{1,2}\.png))?$/.exec(new URL(req.url ?? '/', 'http://x').pathname);
    const s = m?.[1] ? live(m[1]) : null;
    if (req.method !== 'GET' || !m || !s) return send(404, 'Not found or expired', 'text/plain; charset=utf-8');
    const token = m[1] as string;
    const { pngs, caption } = designFiles(s.campaign, s.design);
    const file = m[2];
    if (!file) return send(200, MOBILE_PAGE(s, token, pngs.length, caption), 'text/html; charset=utf-8', { 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'" });
    if (file === 'pack.zip') {
      const zip = makeZip([...pngs.map((p) => ({ name: p.name, data: fs.readFileSync(p.file) })), ...(caption ? [{ name: 'caption.txt', data: Buffer.from(caption) }] : [])]);
      return send(200, zip, 'application/zip', { 'Content-Disposition': `attachment; filename="${s.campaign}-${s.design}.zip"` });
    }
    const p = pngs[parseInt(file, 10) - 1];
    if (!p) return send(404, 'No such slide', 'text/plain; charset=utf-8');
    return send(200, fs.readFileSync(p.file), 'image/png');
  } catch {
    // Never show local paths or error details to the network.
    send(404, 'Not found or expired', 'text/plain; charset=utf-8');
  }
}

export interface ShareLink { url: string; expiresAt: string; qrPng: Buffer; qrSvg: string }

export async function shareToPhone(campaign: string, design: string): Promise<ShareLink> {
  designFiles(campaign, design);   // fails now if a slide is not rendered
  const host = lanAddress();
  if (!host) throw new Error('This computer is not on a network (no Wi-Fi or cable address found).');
  if (!lan || lan.host !== host) {
    if (lan) lan.server.close();
    const server = http.createServer(handle);
    const port = await new Promise<number>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, host, () => { const a = server.address(); resolve(typeof a === 'object' && a ? a.port : 0); });
    });
    server.unref();
    lan = { server, host, port };
    setInterval(stopIfIdle, 60_000).unref();
  }
  const token = crypto.randomBytes(16).toString('base64url');
  const expires = Date.now() + TTL_MS;
  shares.set(token, { campaign, design, expires });
  const url = `http://${lan.host}:${lan.port}/m/${token}`;
  return {
    url,
    expiresAt: new Date(expires).toISOString(),
    qrPng: await QRCode.toBuffer(url, { margin: 2, width: 360 }),
    qrSvg: await QRCode.toString(url, { type: 'svg', margin: 2 }),
  };
}
