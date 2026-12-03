// `promptpaint install`: add promptpaint to the MCP servers of the AI apps on this computer.
// Each client is a small adapter: where its config file is, and how to write it (JSON or TOML).
// Every write makes a backup first, keeps all the other settings and servers, and uses absolute
// paths (an app does not always have node in its PATH).
//
// Claude Desktop on Windows has several config places, one for each kind of install:
//   %LOCALAPPDATA%\Claude-Data\claude_<id>\        Microsoft Store app (new versions)
//   %LOCALAPPDATA%\Packages\Claude_<id>\LocalCache\Roaming\Claude\   Store app (old versions)
//   %APPDATA%\Claude\                               classic installer
// We write to every one that exists, because the app reads only its own.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PKG_ROOT } from './paths.js';

export type ClientId = 'claude' | 'claude-code' | 'antigravity' | 'codex' | 'cursor';
const SERVER = 'promptpaint';

function subdirs(dir: string, re: RegExp): string[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && re.test(d.name)).map((d) => path.join(dir, d.name));
  } catch {
    return [];
  }
}
const home = (): string => process.env.PROMPTPAINT_TEST_HOME || os.homedir();

/** The command that starts the MCP server: this Node.js + this package. */
export function serverCommand(): { command: string; args: string[] } {
  return { command: process.execPath, args: [path.join(PKG_ROOT, 'bin', 'promptpaint.js'), 'mcp'] };
}

// ── config files ──────────────────────────────────────────────────────────
export function claudeConfigPaths(): string[] {
  if (process.env.PROMPTPAINT_CLAUDE_CONFIG) return [process.env.PROMPTPAINT_CLAUDE_CONFIG];
  const FILE = 'claude_desktop_config.json';
  const h = home();
  if (process.platform === 'darwin') return [path.join(h, 'Library', 'Application Support', 'Claude', FILE)];
  if (process.platform !== 'win32') return [path.join(h, '.config', 'Claude', FILE)];
  const local = process.env.LOCALAPPDATA ?? path.join(h, 'AppData', 'Local');
  const roaming = process.env.APPDATA ?? path.join(h, 'AppData', 'Roaming');
  const dirs = [
    ...subdirs(path.join(local, 'Claude-Data'), /^claude_/i),
    ...subdirs(path.join(local, 'Packages'), /^Claude_/i).map((p) => path.join(p, 'LocalCache', 'Roaming', 'Claude')),
    path.join(roaming, 'Claude'),
  ].filter((d) => fs.existsSync(d));
  return dirs.length ? dirs.map((d) => path.join(d, FILE)) : [path.join(roaming, 'Claude', FILE)];
}

interface Client {
  id: ClientId;
  name: string;
  /** Config files to write. Only the ones whose folder exists count as "installed". */
  files: () => string[];
  format: 'json' | 'toml';
  /** The app counts as installed only when the file itself exists (not just its folder). */
  needsFile?: boolean;
  /** Own test for "the app is on this computer" for one of its files (default: its folder exists). */
  present?: (file: string) => boolean;
}

// Antigravity (IDE, CLI and app) reads ~/.gemini/config/mcp_config.json. Builds before mid-2026
// read ~/.gemini/antigravity/mcp_config.json: that file is also written when its folder exists.
const geminiDir = (): string => path.join(home(), '.gemini');
export const antigravityConfig = (): string => path.join(geminiDir(), 'config', 'mcp_config.json');
const antigravityLegacy = (): string => path.join(geminiDir(), 'antigravity', 'mcp_config.json');
const antigravityFound = (): boolean =>
  ['config', 'antigravity', 'antigravity-ide', 'antigravity-cli'].some((d) => fs.existsSync(path.join(geminiDir(), d)));

export const CLIENTS: Client[] = [
  { id: 'claude', name: 'Claude Desktop', files: claudeConfigPaths, format: 'json' },
  // Claude Code keeps its user-scope MCP servers in ~/.claude.json (top-level mcpServers).
  { id: 'claude-code', name: 'Claude Code', files: () => [path.join(home(), '.claude.json')], format: 'json', needsFile: true },
  {
    id: 'antigravity',
    name: 'Antigravity',
    files: () => [antigravityConfig(), ...(fs.existsSync(path.dirname(antigravityLegacy())) ? [antigravityLegacy()] : [])],
    format: 'json',
    present: (file) => (file === antigravityConfig() ? antigravityFound() : fs.existsSync(path.dirname(file))),
  },
  { id: 'codex', name: 'Codex', files: () => [path.join(home(), '.codex', 'config.toml')], format: 'toml' },
  { id: 'cursor', name: 'Cursor', files: () => [path.join(home(), '.cursor', 'mcp.json')], format: 'json' },
];

// ── JSON (mcpServers) ─────────────────────────────────────────────────────
interface JsonConfig { mcpServers?: Record<string, unknown>; [k: string]: unknown }

function readJson(file: string): JsonConfig {
  if (!fs.existsSync(file)) return {};
  const text = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
  try {
    return text.trim() ? (JSON.parse(text) as JsonConfig) : {};
  } catch (e) {
    throw new Error(`${file} is not valid JSON, so it was not changed: ${(e as Error).message}`);
  }
}

function backup(file: string): string | null {
  if (!fs.existsSync(file)) return null;
  const b = `${file}.${new Date().toISOString().replace(/[:.]/g, '-')}.bak`;
  fs.copyFileSync(file, b);
  return b;
}

function writeText(file: string, text: string): string | null {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const b = backup(file);
  fs.writeFileSync(file, text);
  return b;
}

// ── TOML (Codex: [mcp_servers.promptpaint]) ───────────────────────────────
const tomlString = (s: string): string => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const TABLE = /^\s*\[mcp_servers\.promptpaint(\.[^\]]*)?\]\s*$/;

/** Remove the promptpaint tables (and their sub-tables); keep every other line, comment and table. */
export function tomlWithout(text: string): string {
  const out: string[] = [];
  let skipping = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) skipping = TABLE.test(line);
    if (!skipping) out.push(line);
  }
  return out.join('\n').replace(/\n{3,}$/g, '\n\n');
}

export function tomlWith(text: string): string {
  const { command, args } = serverCommand();
  const block = `[mcp_servers.promptpaint]\ncommand = ${tomlString(command)}\nargs = [${args.map(tomlString).join(', ')}]\n`;
  const base = tomlWithout(text).trimEnd();
  return `${base ? `${base}\n\n` : ''}${block}`;
}

// ── install / uninstall ───────────────────────────────────────────────────
export interface InstallResult { client: ClientId; name: string; file: string; backup: string | null; removed?: boolean }

const present = (c: Client, file: string): boolean => (c.present ? c.present(file) : fs.existsSync(c.needsFile ? file : path.dirname(file)));

/** Clients with at least one config folder (or file) on this computer. */
export function detectClients(): ClientId[] {
  return CLIENTS.filter((c) => c.files().some((f) => present(c, f))).map((c) => c.id);
}

function pick(clients: ClientId[] | 'all' | 'detected'): Client[] {
  if (clients === 'all') return CLIENTS;
  const ids = clients === 'detected' ? detectClients() : clients;
  for (const id of ids) if (!CLIENTS.some((c) => c.id === id)) throw new Error(`Unknown client "${id}". Use: ${CLIENTS.map((c) => c.id).join(', ')}`);
  return CLIENTS.filter((c) => ids.includes(c.id));
}

export function install(clients: ClientId[] | 'all' | 'detected' = 'detected'): InstallResult[] {
  const chosen = pick(clients);
  // Read every file first: a broken one stops the install before anything changes.
  const plan = chosen.flatMap((c) => {
    const files = c.files().filter((f) => present(c, f) || clients !== 'detected');
    return files.map((file) => ({ c, file, json: c.format === 'json' ? readJson(file) : null, text: c.format === 'toml' && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '' }));
  });
  return plan.map(({ c, file, json, text }) => {
    let b: string | null;
    if (json) {
      json.mcpServers = { ...(json.mcpServers ?? {}), [SERVER]: serverCommand() };
      b = writeText(file, JSON.stringify(json, null, 2) + '\n');
    } else {
      b = writeText(file, tomlWith(text));
    }
    return { client: c.id, name: c.name, file, backup: b };
  });
}

export function uninstall(clients: ClientId[] | 'all' | 'detected' = 'all'): InstallResult[] {
  return pick(clients).flatMap((c) => c.files().filter((f) => fs.existsSync(f)).map((file) => {
    if (c.format === 'json') {
      const cfg = readJson(file);
      if (!cfg.mcpServers || !(SERVER in cfg.mcpServers)) return { client: c.id, name: c.name, file, backup: null, removed: false };
      const { [SERVER]: _gone, ...rest } = cfg.mcpServers;
      cfg.mcpServers = rest;
      return { client: c.id, name: c.name, file, backup: writeText(file, JSON.stringify(cfg, null, 2) + '\n'), removed: true };
    }
    const text = fs.readFileSync(file, 'utf8');
    const next = tomlWithout(text);
    if (next === text) return { client: c.id, name: c.name, file, backup: null, removed: false };
    return { client: c.id, name: c.name, file, backup: writeText(file, next.trimEnd() + '\n'), removed: true };
  }));
}

// Old names, kept so that existing docs and scripts still work.
export const installClaude = (): InstallResult[] => install(['claude']);
export const uninstallClaude = (): InstallResult[] => uninstall(['claude']);
