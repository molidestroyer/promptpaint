// `promptpaint install-claude`: add promptpaint to the MCP servers of Claude Desktop.
// It is the plan B when the .mcpb double-click does not work. It makes a backup first,
// keeps every other setting, and uses the absolute path of this Node.js (Claude Desktop
// does not always have node in its PATH).
//
// Windows has several places for the config file, one for each kind of install:
//   %LOCALAPPDATA%\Claude-Data\claude_<id>\        Microsoft Store app (new versions)
//   %LOCALAPPDATA%\Packages\Claude_<id>\LocalCache\Roaming\Claude\   Store app (old versions)
//   %APPDATA%\Claude\                               classic installer
// We write to every one that exists, because the app reads only its own.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PKG_ROOT } from './paths.js';

const FILE = 'claude_desktop_config.json';

function subdirs(dir: string, re: RegExp): string[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && re.test(d.name)).map((d) => path.join(dir, d.name));
  } catch {
    return [];
  }
}

export function claudeConfigPaths(): string[] {
  if (process.env.PROMPTPAINT_CLAUDE_CONFIG) return [process.env.PROMPTPAINT_CLAUDE_CONFIG];
  if (process.platform === 'darwin') return [path.join(os.homedir(), 'Library', 'Application Support', 'Claude', FILE)];
  if (process.platform !== 'win32') return [path.join(os.homedir(), '.config', 'Claude', FILE)];
  const local = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
  const roaming = process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming');
  const dirs = [
    ...subdirs(path.join(local, 'Claude-Data'), /^claude_/i),
    ...subdirs(path.join(local, 'Packages'), /^Claude_/i).map((p) => path.join(p, 'LocalCache', 'Roaming', 'Claude')),
    path.join(roaming, 'Claude'),
  ].filter((d) => fs.existsSync(d));
  return dirs.length ? dirs.map((d) => path.join(d, FILE)) : [path.join(roaming, 'Claude', FILE)];
}

interface ClaudeConfig { mcpServers?: Record<string, unknown>; [k: string]: unknown }

function read(file: string): ClaudeConfig {
  if (!fs.existsSync(file)) return {};
  const text = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
  try {
    return text.trim() ? (JSON.parse(text) as ClaudeConfig) : {};
  } catch (e) {
    throw new Error(`${file} is not valid JSON, so it was not changed: ${(e as Error).message}`);
  }
}

function write(file: string, cfg: ClaudeConfig): string | null {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const backup = fs.existsSync(file) ? `${file}.${new Date().toISOString().replace(/[:.]/g, '-')}.bak` : null;
  if (backup) fs.copyFileSync(file, backup);
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n');
  return backup;
}

export function installClaude(): { file: string; backup: string | null }[] {
  // Read every file first: a broken one stops the install before anything changes.
  const files = claudeConfigPaths().map((file) => ({ file, cfg: read(file) }));
  return files.map(({ file, cfg }) => {
    cfg.mcpServers = {
      ...(cfg.mcpServers ?? {}),
      promptpaint: { command: process.execPath, args: [path.join(PKG_ROOT, 'bin', 'promptpaint.js'), 'mcp'] },
    };
    return { file, backup: write(file, cfg) };
  });
}

export function uninstallClaude(): { file: string; removed: boolean }[] {
  return claudeConfigPaths().map((file) => {
    const cfg = read(file);
    if (!cfg.mcpServers || !('promptpaint' in cfg.mcpServers)) return { file, removed: false };
    const { promptpaint: _gone, ...rest } = cfg.mcpServers;
    cfg.mcpServers = rest;
    write(file, cfg);
    return { file, removed: true };
  });
}
