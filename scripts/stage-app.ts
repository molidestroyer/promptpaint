// Copy only what the program needs into a folder and install the runtime packages (no dev tools).
// Used by the .mcpb (pack-mcpb.ts) and by the one-click installers (build-installer.ts).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PKG_ROOT } from '../src/paths.js';

export interface PackageJson { version: string; scripts?: Record<string, string>; [k: string]: unknown }

export function readPackage(root: string = PKG_ROOT): PackageJson {
  return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as PackageJson;
}

/** The files of the program. dist/ must be built first (npm run build). */
export function stageApp(stage: string, root: string = PKG_ROOT): void {
  if (!fs.existsSync(path.join(root, 'dist', 'src', 'cli.js'))) throw new Error('Build first: npm run build');
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });
  const copy = (rel: string, filter?: (src: string) => boolean): void => {
    fs.cpSync(path.join(root, rel), path.join(stage, rel), { recursive: true, ...(filter ? { filter } : {}) });
  };
  for (const rel of ['bin', 'components', 'skins/_default', 'assets', 'skill', 'AGENTS.md', 'LICENSE', 'README.md', 'manifest.json', 'package-lock.json']) copy(rel);
  copy('dist/src', (src) => !src.endsWith('.map'));
  copy('src/web/editor.html');

  // The installed copy must not try to compile TypeScript.
  const pkg = readPackage(root);
  const { prepare: _prepare, ...scripts } = pkg.scripts ?? {};
  fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify({ ...pkg, scripts }, null, 2));

  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  execFileSync(npm, ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: stage, stdio: 'inherit', shell: process.platform === 'win32' });
}
