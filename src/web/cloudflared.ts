// cloudflared: the free Cloudflare "Quick Tunnel" program (Apache 2.0, github.com/cloudflare/cloudflared).
// It gives a random https://<words>.trycloudflare.com address that reaches one port of this computer,
// with no Cloudflare account and no router or firewall change.
//
// It is NOT in the installers: most people never share online, and it weighs about 20-40 MB per platform.
// The first "Share online" downloads it once from the official GitHub release into <PROMPTPAINT_HOME>/bin/,
// and the file is checked against the SHA-256 that GitHub publishes for that release asset.
// A cloudflared already on the computer (PATH) or PROMPTPAINT_CLOUDFLARED is used first.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { envValue, home } from '../store.js';

const RELEASE_API = 'https://api.github.com/repos/cloudflare/cloudflared/releases/latest';
const DOWNLOAD_PREFIX = 'https://github.com/cloudflare/cloudflared/releases/download/';

export const exeName = (platform: NodeJS.Platform = process.platform): string => (platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
export const localBinary = (platform: NodeJS.Platform = process.platform): string => path.join(home(), 'bin', exeName(platform));

/** Release asset names to try for this computer, best first. Windows on ARM runs the x64 build. */
export function assetCandidates(platform: NodeJS.Platform, arch: string): string[] {
  if (platform === 'win32') return arch === 'ia32' ? ['cloudflared-windows-386.exe'] : arch === 'arm64' ? ['cloudflared-windows-arm64.exe', 'cloudflared-windows-amd64.exe'] : ['cloudflared-windows-amd64.exe'];
  if (platform === 'darwin') return arch === 'arm64' ? ['cloudflared-darwin-arm64.tgz', 'cloudflared-darwin-amd64.tgz'] : ['cloudflared-darwin-amd64.tgz'];
  if (platform === 'linux') {
    const a = arch === 'x64' ? 'amd64' : arch === 'arm64' ? 'arm64' : arch === 'arm' ? 'arm' : arch === 'ia32' ? '386' : arch;
    return [`cloudflared-linux-${a}`];
  }
  return [];
}

/** The cloudflared to run: PROMPTPAINT_CLOUDFLARED, then our own copy, then the PATH. Null = not on this computer. */
export function findCloudflared(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | null {
  const own = envValue(env.PROMPTPAINT_CLOUDFLARED);
  if (own) return fs.existsSync(own) ? own : null;
  const local = localBinary(platform);
  if (fs.existsSync(local)) return local;
  const sep = platform === 'win32' ? ';' : ':';
  for (const dir of (env.PATH ?? env.Path ?? '').split(sep)) {
    if (!dir) continue;
    const f = path.join(dir, exeName(platform));
    try { if (fs.statSync(f).isFile()) return f; } catch { /* not here */ }
  }
  return null;
}

/** The one file of a .tgz (the macOS release is a tar.gz with only "cloudflared" in it). */
export function fileFromTgz(tgz: Buffer, name: string): Buffer {
  const tar = zlib.gunzipSync(tgz);
  let off = 0;
  while (off + 512 <= tar.length) {
    const header = tar.subarray(off, off + 512);
    if (header.every((b) => b === 0)) break;
    const field = (start: number, len: number): string => header.subarray(start, start + len).toString('utf8').replace(/\0.*$/s, '').trim();
    const prefix = field(345, 155);
    const entry = (prefix ? `${prefix}/` : '') + field(0, 100);
    const size = parseInt(field(124, 12) || '0', 8);
    const type = String.fromCharCode(header[156] ?? 0);
    const start = off + 512;
    if (!Number.isFinite(size) || size < 0 || start + size > tar.length) throw new Error('Broken tunnel download (tar)');
    if ((type === '0' || type === '\0') && path.posix.basename(entry) === name) return Buffer.from(tar.subarray(start, start + size));
    off = start + Math.ceil(size / 512) * 512;
  }
  throw new Error(`Broken tunnel download: no ${name} inside`);
}

interface ReleaseAsset { name: string; browser_download_url: string; digest?: string | null; size: number }

/** Download cloudflared from its official GitHub release into <home>/bin (checked with the SHA-256 GitHub publishes). */
export async function downloadCloudflared(opts: { fetchFn?: typeof fetch; platform?: NodeJS.Platform; arch?: string } = {}): Promise<string> {
  const fetchFn = opts.fetchFn ?? fetch;
  const platform = opts.platform ?? process.platform;
  const arch = opts.arch ?? process.arch;
  const wanted = assetCandidates(platform, arch);
  if (!wanted.length) throw new Error(`Online sharing is not available on ${platform}/${arch}.`);
  const rel = await fetchFn(RELEASE_API, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'promptpaint' }, signal: AbortSignal.timeout(20_000) });
  if (!rel.ok) throw new Error(`Could not reach GitHub to get the tunnel tool (HTTP ${rel.status}). Try again later.`);
  const release = (await rel.json()) as { tag_name?: string; assets?: ReleaseAsset[] };
  const asset = wanted.map((n) => release.assets?.find((a) => a.name === n)).find((a): a is ReleaseAsset => !!a);
  if (!asset) throw new Error(`The tunnel tool has no build for ${platform}/${arch}.`);
  if (!asset.browser_download_url.startsWith(DOWNLOAD_PREFIX)) throw new Error('Unexpected download address for the tunnel tool.');
  const sha = /^sha256:([a-f0-9]{64})$/.exec(asset.digest ?? '')?.[1];
  if (!sha) throw new Error('GitHub gave no checksum for the tunnel tool: not installing it.');
  const res = await fetchFn(asset.browser_download_url, { headers: { 'User-Agent': 'promptpaint' }, signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`Download of the tunnel tool failed (HTTP ${res.status}).`);
  const data = Buffer.from(await res.arrayBuffer());
  if (crypto.createHash('sha256').update(data).digest('hex') !== sha) throw new Error('The tunnel tool download is damaged (checksum mismatch): not installing it.');
  const binary = asset.name.endsWith('.tgz') ? fileFromTgz(data, 'cloudflared') : data;
  const out = localBinary(platform);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const tmp = `${out}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, binary, { mode: 0o755 });
  fs.renameSync(tmp, out);
  return out;
}

/** cloudflared, downloaded the first time. */
export async function ensureCloudflared(): Promise<{ path: string; downloaded: boolean }> {
  const found = findCloudflared();
  if (found) return { path: found, downloaded: false };
  return { path: await downloadCloudflared(), downloaded: true };
}
