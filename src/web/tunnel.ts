// The cloudflared child process: start it for one local port, read its public address, stop it for sure.
// Started without a shell, pointed at 127.0.0.1 only. Stopped by stopTunnel(), when promptpaint exits
// (exit / SIGINT / SIGTERM / SIGHUP), and on the next start if a crash left one behind (tunnel.json).
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import { home } from '../store.js';

export const TUNNEL_URL = /https:\/\/(?!api\.)[a-z0-9]+(?:-[a-z0-9]+)*\.trycloudflare\.com(?![\w.\/-])/;
export const START_TIMEOUT_MS = 30_000;
/** cloudflared prints this when the tunnel is connected to the Cloudflare edge (the address works only after it). */
export const REGISTERED = /Registered tunnel connection/i;
const REGISTER_WAIT_MS = 20_000;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Wait until the new trycloudflare.com name exists in DNS, asking Cloudflare's own name servers.
 * Why: a brand-new address takes a few seconds to exist. A phone (or the router, or 1.1.1.1) that asks too early
 * remembers "no such site" for minutes ("This site can't be reached"). So the link is shown only once the name
 * exists. Public resolvers are never asked here, so this wait cannot fill their caches with "no such site".
 * False = could not confirm (e.g. a network that blocks direct DNS): the link is shown anyway, with a hint.
 */
export async function waitForDns(host: string, timeoutMs = 20_000): Promise<boolean> {
  if (process.env.PROMPTPAINT_NO_DNS_WAIT === '1') return true;
  const end = Date.now() + timeoutMs;
  const zone = host.split('.').slice(-2).join('.');
  let servers: string[] = [];
  try {
    const ns = await dns.promises.resolveNs(zone);
    servers = (await Promise.all(ns.slice(0, 3).map((n) => dns.promises.resolve4(n).catch(() => [] as string[])))).flat();
  } catch { /* no name servers: cannot check */ }
  if (!servers.length) return false;
  const r = new dns.promises.Resolver({ timeout: 2500, tries: 1 });
  r.setServers(servers);
  while (Date.now() < end) {
    try { if ((await r.resolve4(host)).length) return true; } catch { /* not there yet */ }
    await sleep(1000);
  }
  return false;
}

export interface Tunnel { url: string; host: string; pid: number; stop: () => Promise<void> }
export interface TunnelOptions {
  /** Program and its first arguments (tests use a fake cloudflared written in Node). */
  command: string;
  args?: string[];
  timeoutMs?: number;
  onExit?: (code: number | null) => void;
}

const pidFile = (): string => path.join(home(), 'tunnel.json');
const children = new Set<ChildProcess>();
let hooked = false;

function killAll(): void {
  for (const c of children) { try { c.kill(); } catch { /* already gone */ } }
  children.clear();
  try { fs.rmSync(pidFile(), { force: true }); } catch { /* nothing to clean */ }
}

/** Kill the tunnel when this process ends, so no cloudflared keeps running in the background. */
function hookExit(): void {
  if (hooked) return;
  hooked = true;
  process.on('exit', killAll);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    const onSignal = (): void => {
      killAll();
      process.off(sig, onSignal);
      // Keep the normal behaviour of the signal when nobody else listens to it.
      if (process.listenerCount(sig) === 0) process.kill(process.pid, sig);
    };
    process.on(sig, onSignal);
  }
}

/** A cloudflared left by a crash of an older promptpaint: stop it (only if that pid is still a cloudflared). */
export function cleanStaleTunnel(): boolean {
  let pid = 0;
  try { pid = (JSON.parse(fs.readFileSync(pidFile(), 'utf8')) as { pid?: number }).pid ?? 0; } catch { return false; }
  fs.rmSync(pidFile(), { force: true });
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  const name = process.platform === 'win32'
    ? spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true }).stdout ?? ''
    : spawnSync('ps', ['-p', String(pid), '-o', 'comm='], { encoding: 'utf8' }).stdout ?? '';
  if (!/cloudflared/i.test(name)) return false;
  try { process.kill(pid); return true; } catch { return false; }
}

/** Start a Quick Tunnel to http://127.0.0.1:<port> and wait for its trycloudflare.com address. */
export function startTunnel(port: number, opts: TunnelOptions): Promise<Tunnel> {
  hookExit();
  const args = [...(opts.args ?? []), 'tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`];
  const child = spawn(opts.command, args, { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  children.add(child);
  // The MCP server and the editor must still exit when they are done: the tunnel never keeps them alive.
  child.unref();
  return new Promise<Tunnel>((resolve, reject) => {
    let done = false;
    let log = '';
    let registerTimer: NodeJS.Timeout | null = null;
    let firstUrlAt = 0;
    const urlSeenAt = (_url: string): number => (firstUrlAt ||= Date.now());
    const exited = new Promise<void>((r) => child.once('exit', () => r()));
    const stop = async (): Promise<void> => {
      children.delete(child);
      try { fs.rmSync(pidFile(), { force: true }); } catch { /* fine */ }
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill();
      const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } }, 3000);
      await exited;
      clearTimeout(timer);
    };
    const fail = (msg: string): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      void stop();
      reject(new Error(msg));
    };
    const timer = setTimeout(() => fail('The tunnel did not answer in time. Check the internet connection and try again.'), opts.timeoutMs ?? START_TIMEOUT_MS);
    const read = (chunk: Buffer): void => {
      if (done) return;
      log = (log + chunk.toString('utf8')).slice(-8000);
      const m = TUNNEL_URL.exec(log);
      if (!m) return;
      // The address comes first; it works once a connection to the edge is registered (soft wait: never blocks forever).
      if (!REGISTERED.test(log) && Date.now() - urlSeenAt(m[0]) < REGISTER_WAIT_MS) {
        if (!registerTimer) registerTimer = setTimeout(() => read(Buffer.alloc(0)), REGISTER_WAIT_MS + 50);
        return;
      }
      done = true;
      clearTimeout(timer);
      if (registerTimer) clearTimeout(registerTimer);
      const url = m[0];
      try { fs.mkdirSync(home(), { recursive: true }); fs.writeFileSync(pidFile(), JSON.stringify({ pid: child.pid, startedAt: new Date().toISOString() })); } catch { /* only a crash helper */ }
      resolve({ url, host: new URL(url).host, pid: child.pid ?? 0, stop });
    };
    for (const s of [child.stdout, child.stderr]) {
      s?.on('data', read);
      (s as unknown as { unref?: () => void } | null)?.unref?.();
    }
    child.once('error', (e) => fail(`Could not start the tunnel: ${e.message}`));
    child.once('exit', (code) => {
      children.delete(child);
      if (!done) fail(`The tunnel stopped at start (code ${code ?? 'none'}). ${/(error|failed)[^\n]*/i.exec(log)?.[0] ?? ''}`.trim());
      else opts.onExit?.(code);
    });
  });
}
