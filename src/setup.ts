// `promptpaint setup`: what the one-click installers (Windows .exe, macOS .pkg) run after they copy
// the files. It closes Claude Desktop if it is open (the app reads its config only when it starts, and a
// running app can write the file again), adds promptpaint to every AI app found, checks that Chrome or
// Edge is there, opens Claude Desktop again and returns a short text for the person.
//
// Everything that touches the system goes through `Sys`, so the tests can play every case.
import { execFileSync, spawn } from 'node:child_process';
import { findBrowser } from './engine/browser.js';
import { CLIENTS, detectClients, install, uninstall, type ClientId, type InstallResult } from './install.js';
import { installSkill, uninstallSkill, writeSkillZip } from './skill.js';

export interface Sys {
  platform: NodeJS.Platform;
  /** Run a program and wait. Never throws: a missing program is code 127. */
  run(cmd: string, args: string[], env?: Record<string, string>): { code: number; stdout: string };
  /** Start a program and do not wait for it. */
  start(cmd: string, args: string[]): void;
  sleep(ms: number): Promise<void>;
}

export const realSys: Sys = {
  platform: process.platform,
  run(cmd, args, env) {
    try {
      const stdout = execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 30_000, env: { ...process.env, ...env } });
      return { code: 0, stdout };
    } catch (e) {
      const err = e as { status?: number | null; stdout?: string };
      return { code: typeof err.status === 'number' ? err.status : 127, stdout: String(err.stdout ?? '') };
    }
  },
  start(cmd, args) {
    try {
      spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } catch {
      // Not important: the person can open the app by hand.
    }
  },
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

// ── Claude Desktop: is it running, close it, open it ─────────────────────────
// On Windows the desktop app and the Claude Code command line are both called claude.exe.
// Claude Code must never be closed, so we look at the file path of every process.
const PS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command'];

interface WinProcess { Id: number; Path: string | null; MainWindowHandle: number }

/** Is this claude.exe the desktop app? Classic install, Microsoft Store, or a window without a readable path. */
export function isClaudeDesktopProcess(p: WinProcess): boolean {
  const file = (p.Path ?? '').replace(/\//g, '\\');
  if (/\\\.local\\|\\npm\\|\\node_modules\\|\\\.claude\\/i.test(file)) return false;   // Claude Code
  if (/\\AnthropicClaude\\|\\WindowsApps\\|\\Claude-Data\\|\\Programs\\Claude\\/i.test(file)) return true;
  return !file && p.MainWindowHandle !== 0;
}

/** Parse the JSON of `Get-Process | ConvertTo-Json` (one object or a list). */
export function parseWinProcesses(json: string): WinProcess[] {
  if (!json.trim()) return [];
  try {
    const v = JSON.parse(json) as unknown;
    const list = Array.isArray(v) ? v : [v];
    return list.filter((x): x is WinProcess => !!x && typeof (x as WinProcess).Id === 'number')
      .map((x) => ({ Id: x.Id, Path: typeof x.Path === 'string' ? x.Path : null, MainWindowHandle: Number(x.MainWindowHandle) || 0 }));
  } catch {
    return [];
  }
}

export function claudeDesktopPids(sys: Sys): number[] {
  if (sys.platform === 'win32') {
    const r = sys.run('powershell.exe', [...PS, 'Get-Process -Name claude -ErrorAction SilentlyContinue | Select-Object Id,Path,MainWindowHandle | ConvertTo-Json -Compress']);
    return parseWinProcesses(r.stdout).filter(isClaudeDesktopProcess).map((p) => p.Id);
  }
  if (sys.platform === 'darwin') {
    // -x: the exact name "Claude" (the app). Claude Code is "claude", in lower case.
    const r = sys.run('pgrep', ['-x', 'Claude']);
    return r.code === 0 ? r.stdout.split(/\s+/).filter(Boolean).map(Number).filter(Number.isFinite) : [];
  }
  return [];
}

/** Close Claude Desktop. Returns true when it was open (so we open it again at the end). */
export async function closeClaudeDesktop(sys: Sys): Promise<boolean> {
  const pids = claudeDesktopPids(sys);
  if (!pids.length) return false;
  if (sys.platform === 'darwin') {
    sys.run('osascript', ['-e', 'tell application "Claude" to quit']);
  } else {
    // Closing the window only hides Claude in the tray, so end the processes (the chats live online).
    sys.run('taskkill.exe', ['/F', '/T', ...pids.flatMap((p) => ['/PID', String(p)])]);
  }
  for (let i = 0; i < 20; i++) {
    await sys.sleep(500);
    if (!claudeDesktopPids(sys).length) return true;
  }
  if (sys.platform === 'darwin') sys.run('pkill', ['-x', 'Claude']);
  await sys.sleep(1000);
  return true;
}

export function openClaudeDesktop(sys: Sys): void {
  if (sys.platform === 'darwin') {
    sys.start('open', ['-a', 'Claude']);
  } else if (sys.platform === 'win32') {
    // The Start menu id works for the classic install and for the Microsoft Store app.
    const r = sys.run('powershell.exe', [...PS, "(Get-StartApps | Where-Object { $_.Name -eq 'Claude' } | Select-Object -First 1).AppID"]);
    const id = r.stdout.trim();
    if (id && !/["&|<>^\s]/.test(id)) sys.start('explorer.exe', [`shell:AppsFolder\\${id}`]);
  }
}

// ── texts ──────────────────────────────────────────────────────────────────
export type Lang = 'es' | 'en';

export function pickLang(arg: string | undefined, locale: string = Intl.DateTimeFormat().resolvedOptions().locale): Lang {
  const l = (arg ?? locale).toLowerCase();
  return l.startsWith('es') || l === 'spanish' ? 'es' : 'en';
}

const T = {
  es: {
    done: '✔ promptpaint está instalado.',
    connected: (names: string) => `Conectado a: ${names}.`,
    noApp: 'No he encontrado ninguna app de IA, así que lo he dejado preparado para Claude Desktop. Si usas otra, instálala y vuelve a abrir este instalador.',
    reopened: 'Claude Desktop se ha cerrado y se ha vuelto a abrir para cargar promptpaint.',
    openClaude: 'Abre Claude Desktop.',
    restartOthers: (names: string) => `Reinicia ${names} para cargar promptpaint.`,
    next: 'Empieza un chat nuevo y escribe: «Hazme un post con promptpaint».',
    noBrowser: '⚠ No encuentro Google Chrome ni Microsoft Edge. promptpaint los usa para crear las imágenes: instala Chrome desde https://www.google.com/chrome/',
    removed: (names: string) => `✔ promptpaint se ha quitado de: ${names}.`,
    removedNone: 'promptpaint no estaba en ninguna app de IA.',
    data: 'Tus marcas, campañas e imágenes siguen en la carpeta promptpaint de tu usuario. Bórrala si ya no las quieres.',
    failed: (msg: string) => `✖ No se ha podido configurar: ${msg}`,
    skillCode: 'La skill de promptpaint (guía de diseño y flujos) está instalada en Claude Code.',
    skillZip: (file: string) => `Para Claude Desktop o claude.ai, sube la skill en Personalizar → Skills → + → Subir una skill: ${file}`,
  },
  en: {
    done: '✔ promptpaint is installed.',
    connected: (names: string) => `Connected to: ${names}.`,
    noApp: 'No AI app was found, so it is ready for Claude Desktop. If you use another one, install it and open this installer again.',
    reopened: 'Claude Desktop was closed and opened again to load promptpaint.',
    openClaude: 'Open Claude Desktop.',
    restartOthers: (names: string) => `Restart ${names} to load promptpaint.`,
    next: 'Start a new chat and write: "Make me a post with promptpaint".',
    noBrowser: '⚠ Google Chrome or Microsoft Edge was not found. promptpaint uses one to make the images: install Chrome from https://www.google.com/chrome/',
    removed: (names: string) => `✔ promptpaint was removed from: ${names}.`,
    removedNone: 'promptpaint was not in any AI app.',
    data: 'Your brands, campaigns and images stay in the promptpaint folder of your user folder. Delete it if you no longer want them.',
    failed: (msg: string) => `✖ The setup failed: ${msg}`,
    skillCode: 'The promptpaint skill (design guide and workflows) is installed in Claude Code.',
    skillZip: (file: string) => `For Claude Desktop or claude.ai, upload the skill in Customize → Skills → + → Upload a skill: ${file}`,
  },
} as const;

const names = (ids: Iterable<ClientId>): string => [...new Set(ids)].map((id) => CLIENTS.find((c) => c.id === id)?.name ?? id).join(', ');

export interface SetupOptions {
  closeApps: boolean;
  lang: Lang;
  sys?: Sys;
  hasBrowser?: () => boolean;
}
export interface SetupReport { ok: boolean; lines: string[]; results: InstallResult[] }

const browserFound = (): boolean => {
  try { findBrowser(); return true; } catch { return false; }
};

/** The skill: copied to Claude Code when it is there, and a ZIP to upload for Claude Desktop / claude.ai.
 *  A problem here never fails the setup: the MCP server works without the skill. */
function skillLines(t: (typeof T)[Lang], results: InstallResult[]): string[] {
  const out: string[] = [];
  try {
    if (results.some((r) => r.client === 'claude-code')) { installSkill(); out.push(t.skillCode); }
  } catch { /* another skill with the same name: leave it */ }
  try {
    if (results.some((r) => r.client === 'claude')) out.push(t.skillZip(writeSkillZip()));
  } catch { /* no data folder: the ZIP can be made later with `promptpaint skill` */ }
  return out;
}

export async function runSetup({ closeApps, lang, sys = realSys, hasBrowser = browserFound }: SetupOptions): Promise<SetupReport> {
  const t = T[lang];
  const wasOpen = closeApps ? await closeClaudeDesktop(sys) : false;
  let results: InstallResult[] = [];
  const lines: string[] = [];
  let ok = true;
  try {
    const found = detectClients();
    results = install(found.length ? 'detected' : ['claude']);
    lines.push(t.done, t.connected(names(results.map((r) => r.client))));
    if (!found.length) lines.push(t.noApp);
  } catch (e) {
    ok = false;
    lines.push(t.failed((e as Error).message));
  }
  if (wasOpen) {
    openClaudeDesktop(sys);
    if (ok) lines.push(t.reopened);
  } else if (ok && results.some((r) => r.client === 'claude')) {
    lines.push(t.openClaude);
  }
  const others = results.map((r) => r.client).filter((c) => c !== 'claude');
  if (ok && others.length) lines.push(t.restartOthers(names(others)));
  if (ok) lines.push(...skillLines(t, results));
  if (ok) lines.push(t.next);
  if (!hasBrowser()) lines.push(t.noBrowser);
  return { ok, lines, results };
}

export async function runUninstall({ closeApps, lang, sys = realSys }: Omit<SetupOptions, 'hasBrowser'>): Promise<SetupReport> {
  const t = T[lang];
  const wasOpen = closeApps ? await closeClaudeDesktop(sys) : false;
  const results = uninstall('all');
  try { uninstallSkill(); } catch { /* a skill folder that is not ours stays */ }
  const removed = results.filter((r) => r.removed).map((r) => r.client);
  if (wasOpen) openClaudeDesktop(sys);
  return { ok: true, results, lines: [removed.length ? t.removed(names(removed)) : t.removedNone, t.data] };
}

/** Show a message in a window (the installers have no console). */
export function showDialog(text: string, sys: Sys = realSys): void {
  if (sys.platform === 'darwin') {
    // The text goes as an argument, never inside the script.
    sys.run('osascript', ['-e', 'on run argv', '-e', 'display dialog (item 1 of argv) with title "promptpaint" buttons {"OK"} default button 1', '-e', 'end run', text]);
  } else if (sys.platform === 'win32') {
    sys.run('powershell.exe', [...PS, "Add-Type -AssemblyName PresentationFramework; [void][System.Windows.MessageBox]::Show($env:PROMPTPAINT_MSG, 'promptpaint')"], { PROMPTPAINT_MSG: text });
  }
}
