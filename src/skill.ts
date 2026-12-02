// The promptpaint skill (Agent Skills format: skill/promptpaint/SKILL.md + references/).
// It carries the know-how of promptpaint (workflow, design guide, best practices) so that a new chat
// starts with it, like a Claude Project. The MCP server serves the same files as prompts and resources.
//
// - Claude Code reads user skills from ~/.claude/skills/<name>/: `installSkill` copies the folder there.
// - Claude Desktop and claude.ai take a ZIP upload (Customize → Skills → + → Upload a skill): `writeSkillZip`
//   writes promptpaint-skill.zip into the promptpaint data folder. The ZIP holds the folder itself
//   (promptpaint/SKILL.md), because a SKILL.md at the root of the ZIP is not recognised.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeZip } from './exporter.js';
import { PKG_ROOT } from './paths.js';
import { home } from './store.js';

export const SKILL_NAME = 'promptpaint';
export const SKILL_DIR = path.join(PKG_ROOT, 'skill', SKILL_NAME);
export const SKILL_ZIP = 'promptpaint-skill.zip';

/** Files of the skill, relative to its folder, with forward slashes, sorted. */
export function skillFiles(dir: string = SKILL_DIR): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    for (const d of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) walk(r);
      else if (d.isFile()) out.push(r);
    }
  };
  walk('');
  return out.sort();
}

/** Text of one file of the skill (e.g. "references/guia-diseno.md"). */
export function readSkillFile(rel: string): string {
  if (!skillFiles().includes(rel)) throw new Error(`No skill file "${rel}"`);
  return fs.readFileSync(path.join(SKILL_DIR, ...rel.split('/')), 'utf8');
}

export interface SkillMeta { name: string; description: string; body: string }

/** Read the YAML front matter of SKILL.md (only the simple `key: value` lines that skills use). */
export function parseSkill(md: string): SkillMeta {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(md);
  if (!m) throw new Error('SKILL.md has no front matter');
  const fields: Record<string, string> = {};
  for (const line of (m[1] ?? '').split(/\r?\n/)) {
    const kv = /^([a-z][\w-]*):\s*(.*)$/.exec(line);
    if (kv?.[1]) fields[kv[1]] = (kv[2] ?? '').trim();
  }
  const name = fields.name ?? '';
  const description = fields.description ?? '';
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || name.length > 64) throw new Error(`Bad skill name "${name}"`);
  if (!description || description.length > 1024 || /[<>]/.test(description)) throw new Error('The skill description must have 1-1024 characters and no < >');
  return { name, description, body: m[2] ?? '' };
}

// ── Claude Code ───────────────────────────────────────────────────────────
const userHome = (): string => process.env.PROMPTPAINT_TEST_HOME || os.homedir();
export const claudeCodeSkillDir = (): string => path.join(userHome(), '.claude', 'skills', SKILL_NAME);

export interface SkillResult { target: string; dir: string; removed?: boolean }

/** A folder that is ours: missing, or its SKILL.md says name: promptpaint. Never touch another skill. */
function ours(dir: string): boolean {
  const file = path.join(dir, 'SKILL.md');
  if (!fs.existsSync(dir)) return true;
  if (!fs.existsSync(file)) return false;
  try { return parseSkill(fs.readFileSync(file, 'utf8')).name === SKILL_NAME; } catch { return false; }
}

/** Copy the skill to Claude Code (replaces an older copy of ours). */
export function installSkill(): SkillResult[] {
  const dir = claudeCodeSkillDir();
  if (!ours(dir)) throw new Error(`${dir} holds another skill, so it was not changed`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fs.cpSync(SKILL_DIR, dir, { recursive: true });
  return [{ target: 'Claude Code', dir }];
}

export function uninstallSkill(): SkillResult[] {
  const dir = claudeCodeSkillDir();
  if (!fs.existsSync(dir) || !ours(dir)) return [{ target: 'Claude Code', dir, removed: false }];
  fs.rmSync(dir, { recursive: true, force: true });
  return [{ target: 'Claude Code', dir, removed: true }];
}

// ── Claude Desktop / claude.ai (upload) ──────────────────────────────────
export function skillZip(): Buffer {
  return makeZip(skillFiles().map((rel) => ({ name: `${SKILL_NAME}/${rel}`, data: fs.readFileSync(path.join(SKILL_DIR, ...rel.split('/'))) })));
}

/** Write the ZIP to upload in Claude Desktop or claude.ai. Default: the promptpaint data folder. */
export function writeSkillZip(file: string = path.join(home(), SKILL_ZIP)): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, skillZip());
  return file;
}
