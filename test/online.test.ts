// Share online: the cloudflared download, the tunnel process, and the guest server behind it
// (invite → HttpOnly cookie, device limit, new link, rate limits, headers, read-only, clean stop).
// A fake cloudflared written in Node prints a trycloudflare.com address, so no network is needed.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { assetCandidates, downloadCloudflared, fileFromTgz, findCloudflared, localBinary } from '../src/web/cloudflared.js';
import { COOKIE, type OnlineDeps, newOnlineLink, onlineLocalPort, onlineStatus, parseCookies, RateLimiter, startOnlineShare, stopOnlineShare } from '../src/web/online.js';
import { cleanStaleTunnel, TUNNEL_URL } from '../src/web/tunnel.js';
import { createServer } from '../src/mcp/server.js';
import * as store from '../src/store.js';

process.env.PROMPTPAINT_NO_UPDATE_CHECK = '1';
process.env.PROMPTPAINT_NO_DNS_WAIT = '1';   // the MCP test runs the real wait: never ask DNS for a fake name
beforeEach(async () => { await stopOnlineShare(); process.env.PROMPTPAINT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-online-')); });
after(() => stopOnlineShare());

const HOST = 'quiet-fox-test-words.trycloudflare.com';
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

/** A fake cloudflared: prints the address like the real one (on stderr), then waits to be stopped. */
function fakeCloudflared(registerAfterMs = 60): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-fake-cf-'));
  const file = path.join(dir, 'fake-cloudflared.mjs');
  fs.writeFileSync(file, `#!/usr/bin/env node
setTimeout(() => process.stderr.write('INF |  https://${HOST}  |\\n'), 50);
setTimeout(() => process.stderr.write('INF Registered tunnel connection connIndex=0 location=mad06 protocol=quic\\n'), ${registerAfterMs});
setInterval(() => {}, 1000);
`, { mode: 0o755 });
  return file;
}
const deps = (registerAfterMs = 60, dns = true): OnlineDeps => ({ command: process.execPath, args: [fakeCloudflared(registerAfterMs)], waitDns: async () => dns });

/** A campaign with two designs whose PNGs exist (no browser needed). */
function campaignWithPngs(): string {
  store.saveSkin('valles', { name: 'Valles', colors: { accent: '#0ea5e9' } }, '# B');
  const c = store.createCampaign({ title: 'Spring' });
  const slide = { component: 'offer-9x16', props: { name: 'Big deal' } };
  c.designs.v1 = { slides: [slide, slide] as never, caption: 'Hello <b>world</b>', createdAt: new Date().toISOString() };
  c.designs.v2 = { slides: [slide] as never, createdAt: new Date().toISOString() };
  store.saveCampaign(c);
  for (const [d, n] of [['v1', 1], ['v1', 2], ['v2', 1]] as const) {
    fs.mkdirSync(path.dirname(store.renderFile(c.slug, d, n)), { recursive: true });
    fs.writeFileSync(store.renderFile(c.slug, d, n), PNG);
  }
  return c.slug;
}

interface Res { status: number; headers: http.IncomingHttpHeaders; body: Buffer }
function get(port: number, p: string, { cookie, ip = '203.0.113.7', host = HOST, method = 'GET' }: { cookie?: string; ip?: string; host?: string; method?: string } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers: { Host: host, 'CF-Connecting-IP': ip, ...(cookie ? { Cookie: `${COOKIE}=${cookie}` } : {}) } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}
const invitePath = (link: string): string => new URL(link).pathname;
const cookieOf = (r: Res): string => /__Host-pp_guest=([^;]+)/.exec(String(r.headers['set-cookie'] ?? ''))?.[1] ?? '';
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('rate limiter: limit per window, block, separate keys', () => {
  const r = new RateLimiter(3, 1000, 5000);
  assert.ok(r.hit('a', 0) && r.hit('a', 1) && r.hit('a', 2));
  assert.equal(r.hit('a', 3), false, 'over the limit');
  assert.equal(r.blocked('a', 4000), true, 'still blocked after the window');
  assert.equal(r.hit('a', 4000), false);
  assert.equal(r.hit('a', 6000), true, 'block over');
  assert.equal(r.hit('b', 3), true, 'other key');
  const noBlock = new RateLimiter(1, 1000);
  assert.ok(noBlock.hit('x', 0));
  assert.equal(noBlock.hit('x', 10), false);
  assert.equal(noBlock.hit('x', 1000), true, 'new window');
});

test('cookies and tunnel address parsing', () => {
  assert.deepEqual(parseCookies('a=1; __Host-pp_guest=abc ; b'), { a: '1', '__Host-pp_guest': 'abc' });
  assert.deepEqual(parseCookies(undefined), {});
  assert.equal(TUNNEL_URL.exec('2026 INF | https://some-random-words.trycloudflare.com |')?.[0], 'https://some-random-words.trycloudflare.com');
  assert.equal(TUNNEL_URL.exec('https://api.trycloudflare.com.evil.example'), null, 'only a full trycloudflare.com host');
  assert.equal(TUNNEL_URL.exec('https://evil.example/https://x'), null);
  assert.equal(TUNNEL_URL.exec('failed to request quick Tunnel: Post "https://api.trycloudflare.com/tunnel"'), null, 'the API address in an error is not the tunnel');
});

test('cloudflared: release file per platform, tgz reader, checked download', async () => {
  assert.deepEqual(assetCandidates('win32', 'x64'), ['cloudflared-windows-amd64.exe']);
  assert.deepEqual(assetCandidates('darwin', 'arm64'), ['cloudflared-darwin-arm64.tgz', 'cloudflared-darwin-amd64.tgz']);
  assert.deepEqual(assetCandidates('linux', 'x64'), ['cloudflared-linux-amd64']);
  assert.deepEqual(assetCandidates('aix', 'ppc64'), []);

  // A tar with one file, like the macOS release.
  const data = Buffer.from('binary!');
  const header = Buffer.alloc(512);
  header.write('cloudflared', 0);
  header.write(data.length.toString(8).padStart(11, '0'), 124);
  header.write('0', 156);
  const tar = Buffer.concat([header, data, Buffer.alloc(512 - data.length), Buffer.alloc(1024)]);
  assert.deepEqual(fileFromTgz(zlib.gzipSync(tar), 'cloudflared'), data);
  assert.throws(() => fileFromTgz(zlib.gzipSync(tar), 'other'), /no other inside/);

  const bin = Buffer.from('the real cloudflared');
  const sha = crypto.createHash('sha256').update(bin).digest('hex');
  const fakeFetch = (digest: string, url = 'https://github.com/cloudflare/cloudflared/releases/download/2026.11.0/cloudflared-linux-amd64'): typeof fetch => (async (u: string | URL | Request) => {
    if (String(u).includes('api.github.com')) return new Response(JSON.stringify({ tag_name: '2026.11.0', assets: [{ name: 'cloudflared-linux-amd64', browser_download_url: url, digest, size: bin.length }] }));
    return new Response(bin);
  }) as typeof fetch;
  await assert.rejects(downloadCloudflared({ fetchFn: fakeFetch(`sha256:${'0'.repeat(64)}`), platform: 'linux', arch: 'x64' }), /checksum mismatch/);
  await assert.rejects(downloadCloudflared({ fetchFn: fakeFetch(''), platform: 'linux', arch: 'x64' }), /no checksum/);
  await assert.rejects(downloadCloudflared({ fetchFn: fakeFetch(`sha256:${sha}`, 'https://evil.example/cf'), platform: 'linux', arch: 'x64' }), /Unexpected download address/);
  assert.equal(fs.existsSync(localBinary('linux')), false, 'nothing written on a failed check');
  const out = await downloadCloudflared({ fetchFn: fakeFetch(`sha256:${sha}`), platform: 'linux', arch: 'x64' });
  assert.deepEqual(fs.readFileSync(out), bin);
  if (process.platform === 'linux') assert.equal(findCloudflared({ PATH: '' }, 'linux'), out, 'our own copy is found');
  assert.equal(findCloudflared({ PATH: '', PROMPTPAINT_CLOUDFLARED: path.join(os.tmpdir(), 'nope-cf') }), null);
});

test('stale tunnel file: never kills a process that is not cloudflared', () => {
  fs.mkdirSync(store.home(), { recursive: true });
  fs.writeFileSync(path.join(store.home(), 'tunnel.json'), JSON.stringify({ pid: process.ppid }));
  assert.equal(cleanStaleTunnel(), false);
  assert.ok(alive(process.ppid));
  assert.equal(fs.existsSync(path.join(store.home(), 'tunnel.json')), false);
});

test('share online: invite → HttpOnly cookie, read-only pages, headers, limits, new link, clean stop', async () => {
  const c = campaignWithPngs();
  assert.equal(onlineStatus().online, false, 'off by default');
  await assert.rejects(startOnlineShare({ campaign: c, design: 'nope' }, deps()), /No design/);
  const s = await startOnlineShare({ campaign: c, maxDevices: 2, hours: 2 }, deps());
  assert.match(s.link, /^https:\/\/quiet-fox-test-words\.trycloudflare\.com\/j\/[\w-]{22}$/);
  assert.match(s.qrSvg, /<svg/);
  assert.equal(s.design, null);
  assert.equal(onlineStatus().online, true);

  assert.equal(onlineStatus().link, s.link);
  const guestPort = onlineLocalPort() ?? 0;
  const inv = invitePath(s.link);

  // Wrong Host (DNS rebinding, direct local calls): refused.
  assert.equal((await get(guestPort, '/', { host: `127.0.0.1:${guestPort}` })).status, 421);
  // Nothing without a session.
  assert.equal((await get(guestPort, '/')).status, 401);
  assert.equal((await get(guestPort, '/f/v1/1.png')).status, 401);
  // Only GET / HEAD.
  assert.equal((await get(guestPort, inv, { method: 'POST' })).status, 405);

  // The invite becomes a cookie and leaves the address bar.
  const join = await get(guestPort, inv, { ip: '198.51.100.1' });
  assert.equal(join.status, 302);
  assert.equal(join.headers.location, '/');
  const setCookie = String(join.headers['set-cookie']);
  for (const part of ['__Host-pp_guest=', 'HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=']) assert.ok(setCookie.includes(part), part);
  const cookie = cookieOf(join);
  assert.ok(cookie.length >= 32);

  const page = await get(guestPort, '/', { cookie });
  assert.equal(page.status, 200);
  const html = page.body.toString();
  assert.match(html, /\/f\/v1\/2\.png/);
  assert.match(html, /\/f\/v2\/1\.png/);
  assert.match(html, /Hello &lt;b&gt;world&lt;\/b&gt;/, 'caption escaped');
  assert.equal(page.headers['x-frame-options'], 'DENY');
  assert.equal(page.headers['x-content-type-options'], 'nosniff');
  assert.equal(page.headers['cache-control'], 'no-store');
  const nonce = /script-src 'nonce-([^']+)'/.exec(String(page.headers['content-security-policy']))?.[1];
  assert.ok(nonce && html.includes(`<script nonce="${nonce}">`), 'only the page script runs');
  assert.ok(!html.includes(store.home()), 'no local path');

  const img = await get(guestPort, '/f/v1/2.png', { cookie });
  assert.equal(img.status, 200);
  assert.equal(img.headers['content-type'], 'image/png');
  assert.deepEqual(img.body, PNG);
  assert.equal((await get(guestPort, '/f/v1/9.png', { cookie })).status, 404);
  assert.equal((await get(guestPort, '/f/..%2F..%2Fconfig/1.png', { cookie })).status, 404);
  const zip = await get(guestPort, '/f/v1/pack.zip', { cookie });
  assert.equal(zip.status, 200);
  assert.equal((await get(guestPort, '/f/v1/pack.zip', { cookie })).status, 429, 'one ZIP per 10 s');

  // A second device fits (max 2), a third does not.
  assert.equal((await get(guestPort, inv, { ip: '198.51.100.2' })).status, 302);
  assert.equal((await get(guestPort, inv, { ip: '198.51.100.3' })).status, 403);
  assert.equal(onlineStatus().devices, 2);
  // The same browser opening the link again does not take another place.
  assert.equal((await get(guestPort, inv, { cookie })).status, 302);

  // Guessing invites: 10 failures from one address block it for 5 minutes.
  for (let i = 0; i < 10; i++) assert.equal((await get(guestPort, '/j/wrong-invite-0000000000', { ip: '192.0.2.9' })).status, 404);
  assert.equal((await get(guestPort, '/j/wrong-invite-0000000000', { ip: '192.0.2.9' })).status, 429);
  assert.equal((await get(guestPort, inv, { ip: '192.0.2.9' })).status, 429, 'blocked even with the good invite');

  // New link: the old invite and the old devices stop, the tunnel stays.
  const fresh = await newOnlineLink();
  assert.notEqual(fresh.link, s.link);
  assert.equal(new URL(fresh.link).host, HOST);
  assert.equal((await get(guestPort, '/', { cookie })).status, 401);
  assert.equal((await get(guestPort, inv, { ip: '198.51.100.4' })).status, 404);
  assert.equal(onlineStatus().devices, 0);

  // Changing what is shared while on: only that design.
  const one = await startOnlineShare({ campaign: c, design: 'v2' }, deps());
  const c2 = cookieOf(await get(guestPort, invitePath(one.link), { ip: '198.51.100.5' }));
  assert.equal((await get(guestPort, '/f/v2/1.png', { cookie: c2 })).status, 200);
  assert.equal((await get(guestPort, '/f/v1/1.png', { cookie: c2 })).status, 404, 'other designs are not shared');

  // Off: the process is gone and nothing answers.
  const pid = fakePid();
  assert.ok(alive(pid));
  await stopOnlineShare();
  assert.equal(onlineStatus().online, false);
  assert.equal(alive(pid), false, 'cloudflared stopped');
  await assert.rejects(get(guestPort, '/', { cookie: c2 }));
  await assert.rejects(newOnlineLink(), /off/);
});

test('share online: the link shows only after the tunnel is registered, and says when DNS is not confirmed', async () => {
  const c = campaignWithPngs();
  const t0 = Date.now();
  const s = await startOnlineShare({ campaign: c, design: 'v1' }, deps(700, false));
  assert.ok(Date.now() - t0 >= 600, 'waited for "Registered tunnel connection"');
  assert.equal(s.dnsReady, false);
  await stopOnlineShare();
  const ok = await startOnlineShare({ campaign: c, design: 'v1' }, deps());
  assert.equal(ok.dnsReady, true);
});

test('share online: the tunnel dying turns sharing off with a reason', async () => {
  const c = campaignWithPngs();
  await startOnlineShare({ campaign: c, design: 'v1' }, deps());
  process.kill(fakePid());
  for (let i = 0; i < 50 && onlineStatus().online; i++) await new Promise((r) => setTimeout(r, 50));
  const st = onlineStatus();
  assert.equal(st.online, false);
  assert.match(st.lastError ?? '', /tunnel stopped/);
});

test('MCP: online tools (status, share with a fake cloudflared, stop)', { skip: process.platform === 'win32' && 'the fake cloudflared is a script' }, async () => {
  const c = campaignWithPngs();
  const server = await createServer();
  const client = new Client({ name: 't', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<CallToolResult> => (await client.callTool({ name, arguments: args })) as CallToolResult;
  const textOf = (r: CallToolResult): string => (r.content[0] as { text: string }).text;
  assert.match(textOf(await call('online_status')), /OFF/);
  process.env.PROMPTPAINT_CLOUDFLARED = fakeCloudflared();
  try {
    const r = await call('share_online', { campaign: c, design: 'v1', hours: 1, max_devices: 3 });
    assert.ok(!r.isError, textOf(r));
    assert.match(textOf(r), /ON[\s\S]*trycloudflare\.com\/j\/[\s\S]*WARNING/);
    assert.equal(r.content[1]?.type, 'image', 'QR code');
    assert.match(textOf(await call('online_status')), /ON: design v1 .* 0\/3 devices/);
    assert.match(textOf(await call('share_online', { new_link: true })), /New link/);
    assert.match(textOf(await call('stop_sharing_online')), /OFF/);
    assert.equal(onlineStatus().online, false);
  } finally {
    delete process.env.PROMPTPAINT_CLOUDFLARED;
    await stopOnlineShare();
    await client.close();
  }
});

test('PROMPTPAINT_NO_ONLINE=1 turns the feature off', async () => {
  const c = campaignWithPngs();
  process.env.PROMPTPAINT_NO_ONLINE = '1';
  try { await assert.rejects(startOnlineShare({ campaign: c }, deps()), /turned off/); } finally { delete process.env.PROMPTPAINT_NO_ONLINE; }
});

// ---- helpers that read the running fake cloudflared ----
function fakePid(): number {
  const f = path.join(store.home(), 'tunnel.json');
  return (JSON.parse(fs.readFileSync(f, 'utf8')) as { pid: number }).pid;
}
