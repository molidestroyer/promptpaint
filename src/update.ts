// Updates.
// - Engine: once a day, a short check of the latest GitHub release (2 s limit, never blocks the start).
//   The result is shown in the editor banner and once in get_state, never on stdout (stdout is the MCP channel).
// - `promptpaint update`: for a git clone, git pull + npm install (build) in place. For the .mcpb install,
//   it tells the user to download the new .mcpb. User data live in PROMPTPAINT_HOME, so nothing is lost.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PKG_ROOT } from './paths.js';
import { getConfig, setConfig } from './store.js';

export const RELEASES_URL = 'https://github.com/molidestroyer/promptpaint/releases/latest';
const API = 'https://api.github.com/repos/molidestroyer/promptpaint/releases/latest';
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

export interface UpdateInfo { current: string; latest: string | null; available: boolean; url: string }

/** Cached result; asks GitHub at most once a day. Never throws. */
export async function checkForUpdate({ force = false } = {}): Promise<UpdateInfo> {
  const current = currentVersion();
  const cfg = getConfig();
  let latest = cfg.latestVersion ?? null;
  const stale = !cfg.updateCheckedAt || Date.now() - Date.parse(cfg.updateCheckedAt) > DAY;
  if ((force || stale) && process.env.PROMPTPAINT_NO_UPDATE_CHECK !== '1') {
    try {
      const res = await fetch(API, { signal: AbortSignal.timeout(2000), headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'promptpaint' } });
      if (res.ok) latest = String(((await res.json()) as { tag_name?: string }).tag_name ?? '').replace(/^v/, '') || latest;
      setConfig({ updateCheckedAt: new Date().toISOString(), latestVersion: latest });
    } catch {
      // Offline or GitHub slow: try again tomorrow.
      setConfig({ updateCheckedAt: new Date().toISOString() });
    }
  }
  return { current, latest, available: !!latest && newer(latest, current), url: RELEASES_URL };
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
