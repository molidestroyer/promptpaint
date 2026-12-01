// `promptpaint install-claude`: add promptpaint to the MCP servers of Claude Desktop.
// It is the plan B when the .mcpb double-click does not work. It makes a backup first,
// keeps every other setting, and uses the absolute path of this Node.js (Claude Desktop
// does not always have node in its PATH).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PKG_ROOT } from './paths.js';

export function claudeConfigPath(): string {
  if (process.env.PROMPTPAINT_CLAUDE_CONFIG) return process.env.PROMPTPAINT_CLAUDE_CONFIG;
  const base = process.platform === 'win32' ? (process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'))
    : process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support') : path.join(os.homedir(), '.config');
  return path.join(base, 'Claude', 'claude_desktop_config.json');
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

export function installClaude(): { file: string; backup: string | null } {
  const file = claudeConfigPath();
  const cfg = read(file);
  cfg.mcpServers = {
    ...(cfg.mcpServers ?? {}),
    promptpaint: { command: process.execPath, args: [path.join(PKG_ROOT, 'bin', 'promptpaint.js'), 'mcp'] },
  };
  return { file, backup: write(file, cfg) };
}

export function uninstallClaude(): { file: string; removed: boolean } {
  const file = claudeConfigPath();
  const cfg = read(file);
  if (!cfg.mcpServers || !('promptpaint' in cfg.mcpServers)) return { file, removed: false };
  const { promptpaint: _gone, ...rest } = cfg.mcpServers;
  cfg.mcpServers = rest;
  write(file, cfg);
  return { file, removed: true };
}
