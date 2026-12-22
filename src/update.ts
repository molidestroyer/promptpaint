// Updates.
// - Engine: once a day, a short check of the latest GitHub release (2 s limit, never blocks the start).
//   The result is shown in the editor banner and once in get_state, never on stdout (stdout is the MCP channel).
// - `promptpaint update`: for a git clone, git pull + npm install (build) in place. For the one-click
//   installers (Windows .exe, macOS .pkg), it downloads the newest installer and opens it. For the .mcpb
//   install, it tells the user to download the new .mcpb. User data live in PROMPTPAINT_HOME, so nothing is lost.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PKG_ROOT } from './paths.js';
import { getConfig, setConfig } from './store.js';

export const RELEASES_URL = 'https://github.com/molidestroyer/promptpaint/releases/latest';
const API = 'https://api.github.com/repos/molidestroyer/promptpaint/releases/latest';
const DOWNLOAD_PREFIX = 'https://github.com/molidestroyer/promptpaint/releases/download/';
const DAY = 86400e3;

export const currentVersion = (): string => (JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8')) as { version: string }).version;

/** "0.10.1" > "0.9.3". Non-numeric parts count as 0. */
export function newer(a: string, b: string): boolean {
  const pa = a.replace(/^v/, '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = b.replace(/^v/, '').split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0;
  }
  return false;
}

export interface UpdateInfo {
  current: string; latest: string | null; available: boolean; url: string;
  /** "What's new" of the newest release, one short line per language (may be empty). */
  notes: ReleaseNotes;
  /** How this copy was installed: the one-click installer, a git clone, or else (the Claude Desktop .mcpb). */
  kind: InstallKind;
}
export type InstallKind = 'installer' | 'git' | 'mcpb';
export interface ReleaseNotes { en: string; es: string }

export function installKind(root: string = PKG_ROOT): InstallKind {
  if (installedByInstaller(root)) return 'installer';
  if (fs.existsSync(path.join(root, '.git'))) return 'git';
  return 'mcpb';
}

/**
 * The "What's new" list of release notes (the section titled "What's new", or "Novedades" in Spanish) → one short
 * line: the first 3 points, without Markdown, at most 240 characters.
 */
export function whatsNew(body: string, lang: 'en' | 'es' = 'en'): string {
  const lines = String(body ?? '').split(/\r?\n/);
  const start = lines.findIndex((l) => (lang === 'es' ? /^#{1,4}\s.*novedades/i : /^#{1,4}\s.*what'?s new/i).test(l));
  if (start < 0) return lang === 'es' ? whatsNew(body, 'en') : '';
  const points: string[] = [];
  for (const l of lines.slice(start + 1)) {
    if (/^#{1,4}\s/.test(l)) break;
    const m = /^\s*[-*]\s+(.+)$/.exec(l);
    if (m?.[1]) points.push(m[1].replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim());
  }
  const line = points.slice(0, 3).join('; ');
  return line.length > 240 ? `${line.slice(0, 239)}…` : line;
}

/** Cached result; asks GitHub at most once a day. Never throws. */
export async function checkForUpdate({ force = false } = {}): Promise<UpdateInfo> {
  const current = currentVersion();
  const cfg = getConfig();
  let latest = cfg.latestVersion ?? null;
  let notes: ReleaseNotes = { en: cfg.latestNotes?.en ?? '', es: cfg.latestNotes?.es ?? '' };
  const stale = !cfg.updateCheckedAt || Date.now() - Date.parse(cfg.updateCheckedAt) > DAY;
  if ((force || stale) && process.env.PROMPTPAINT_NO_UPDATE_CHECK !== '1') {
    try {
      const res = await fetch(API, { signal: AbortSignal.timeout(2000), headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'promptpaint' } });
      if (res.ok) {
        const r = (await res.json()) as { tag_name?: string; body?: string };
        latest = String(r.tag_name ?? '').replace(/^v/, '') || latest;
        notes = { en: whatsNew(r.body ?? '', 'en'), es: whatsNew(r.body ?? '', 'es') };
      }
      setConfig({ updateCheckedAt: new Date().toISOString(), latestVersion: latest, latestNotes: notes });
    } catch {
      // Offline or GitHub slow: try again tomorrow.
      setConfig({ updateCheckedAt: new Date().toISOString() });
    }
  }
  return { current, latest, available: !!latest && newer(latest, current), url: RELEASES_URL, notes, kind: installKind() };
}

// ── one-click installers ───────────────────────────────────────────────────
// The installers put an `installer.json` next to package.json. The release assets keep the same
// name in every version, so /releases/latest/download/<name> is always the newest one.
export const INSTALLER_ASSETS = { win32: 'promptpaint-windows.exe', darwin: 'promptpaint-mac.pkg' } as const;
export type InstallerPlatform = keyof typeof INSTALLER_ASSETS;
export const installerUrl = (p: InstallerPlatform): string => `${RELEASES_URL}/download/${INSTALLER_ASSETS[p]}`;

export function installedByInstaller(root: string = PKG_ROOT): boolean {
  return fs.existsSync(path.join(root, 'installer.json'));
}

interface Release { tag_name?: string; assets?: { name: string; browser_download_url: string; digest?: string | null }[] }

/** Download the newest installer, checked with the SHA-256 that GitHub publishes for that file. */
export async function downloadInstaller(platform: InstallerPlatform, fetchFn: typeof fetch = fetch): Promise<{ data: Buffer; version: string }> {
  const headers = { 'User-Agent': 'promptpaint' };
  const rel = await fetchFn(API, { signal: AbortSignal.timeout(20e3), headers: { ...headers, Accept: 'application/vnd.github+json' } });
  if (!rel.ok) throw new Error(`Could not reach GitHub (${rel.status}). Get the update from ${RELEASES_URL}`);
  const release = (await rel.json()) as Release;
  const asset = release.assets?.find((a) => a.name === INSTALLER_ASSETS[platform]);
  if (!asset) throw new Error(`The newest release has no installer for this computer yet. Try again in a few minutes, or see ${RELEASES_URL}`);
  if (!asset.browser_download_url.startsWith(DOWNLOAD_PREFIX)) throw new Error('Unexpected download address for the update.');
  const sha = /^sha256:([a-f0-9]{64})$/.exec(asset.digest ?? '')?.[1];
  if (!sha) throw new Error(`GitHub gave no checksum for the update, so it was not opened. Get it from ${RELEASES_URL}`);
  const res = await fetchFn(asset.browser_download_url, { signal: AbortSignal.timeout(10 * 60e3), headers });
  if (!res.ok) throw new Error(`Download failed (${res.status}). Get it from ${RELEASES_URL}`);
  const data = Buffer.from(await res.arrayBuffer());
  if (createHash('sha256').update(data).digest('hex') !== sha) throw new Error(`The update download is damaged (checksum mismatch), so it was not opened. Try again, or get it from ${RELEASES_URL}`);
  return { data, version: String(release.tag_name ?? '').replace(/^v/, '') };
}

/** Download the newest installer for this computer and open it. Returns the lines to show. */
export async function updateWithInstaller(platform: NodeJS.Platform = process.platform): Promise<string[]> {
  if (platform !== 'win32' && platform !== 'darwin') return [`Download the newest version from ${RELEASES_URL}.`];
  const u = await checkForUpdate({ force: true });
  if (u.latest && !u.available) return [`promptpaint ${u.current} is the newest version.`];
  const { data, version } = await downloadInstaller(platform);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-update-')), INSTALLER_ASSETS[platform]);
  fs.writeFileSync(file, data);
  // The installer replaces these files, so this process must not wait for it. On Windows, Explorer
  // starts it: then it is not a child of this process nor of the AI app that started it, and closing
  // that app during the update (setup closes Claude Desktop) cannot end the installer.
  const [cmd, args] = platform === 'win32' ? ['explorer.exe', [file]] : ['open', [file]];
  spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref();
  return [`Opening the installer of promptpaint ${version}`.trim() + '.'];
}

/**
 * "Update now" (editor button, MCP update_promptpaint, `promptpaint update`): the right way for this copy.
 * Installer copy: the newest installer opens (it replaces the program; the data stay). Git clone: pull + build.
 * Claude Desktop extension (.mcpb): it cannot replace itself, so it says where to get the new file.
 */
export async function runUpdate(): Promise<{ kind: InstallKind; started: boolean; lines: string[] }> {
  const kind = installKind();
  if (kind === 'installer') {
    const lines = await updateWithInstaller();
    return { kind, started: lines[0]?.startsWith('Opening') ?? false, lines };
  }
  if (kind === 'git') return { kind, started: true, lines: updateInstall() };
  const u = await checkForUpdate({ force: true });
  if (u.latest && !u.available) return { kind, started: false, lines: [`promptpaint ${u.current} is the newest version.`] };
  return { kind, started: false, lines: [`Download the newest promptpaint .mcpb from ${RELEASES_URL} and double-click it: Claude Desktop replaces the old one (your brands and campaigns stay).`] };
}

/** Update a git clone in place. Returns the lines to show. */
export function updateInstall(): string[] {
  if (!fs.existsSync(path.join(PKG_ROOT, '.git'))) {
    return [`This copy was not installed with git. Download the newest .mcpb from ${RELEASES_URL} and open it.`];
  }
  const run = (cmd: string, args: string[]): string => execFileSync(cmd, args, { cwd: PKG_ROOT, encoding: 'utf8', shell: process.platform === 'win32', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const before = currentVersion();
  const pull = run('git', ['pull', '--ff-only']);
  run('npm', ['install', '--no-audit', '--no-fund']);
  const after = currentVersion();
  return [pull.split('\n').pop() ?? '', before === after ? `promptpaint ${after} (already the newest code).` : `promptpaint ${before} → ${after}.`,
    'Close the AI app completely and open it again to use the new version.'];
}
