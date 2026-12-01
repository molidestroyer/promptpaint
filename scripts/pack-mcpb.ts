// Build the one-click installer for Claude Desktop: release/promptpaint-<version>.mcpb
//   npm run pack:mcpb
// It copies only what the program needs, installs the runtime packages (no dev tools),
// and packs the folder with the official mcpb tool.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PKG_ROOT } from '../src/paths.js';

const root = PKG_ROOT;
const stage = path.join(root, '.mcpb-build');
const outDir = path.join(root, 'release');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string; scripts?: Record<string, string> };
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')) as { version: string };
if (pkg.version !== manifest.version) throw new Error(`Version in package.json (${pkg.version}) and manifest.json (${manifest.version}) must be the same`);

fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
const copy = (rel: string, filter?: (src: string) => boolean): void => {
  fs.cpSync(path.join(root, rel), path.join(stage, rel), { recursive: true, ...(filter ? { filter } : {}) });
};
for (const rel of ['bin', 'components', 'skins/_default', 'assets', 'AGENTS.md', 'LICENSE', 'README.md', 'manifest.json', 'package-lock.json']) copy(rel);
copy('dist/src', (src) => !src.endsWith('.map'));
copy('src/web/editor.html');

// The installed copy must not try to compile TypeScript.
const { prepare: _prepare, ...scripts } = pkg.scripts ?? {};
fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify({ ...pkg, scripts }, null, 2));

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
execFileSync(npm, ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: stage, stdio: 'inherit', shell: process.platform === 'win32' });

// The package does not export its package.json, so read it from node_modules.
const mcpbPkg = path.join(root, 'node_modules', '@anthropic-ai', 'mcpb', 'package.json');
const bin = (JSON.parse(fs.readFileSync(mcpbPkg, 'utf8')) as { bin: Record<string, string> | string }).bin;
const cli = path.join(path.dirname(mcpbPkg), typeof bin === 'string' ? bin : (bin.mcpb ?? Object.values(bin)[0] ?? ''));
fs.mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, `promptpaint-${pkg.version}.mcpb`);
execFileSync(process.execPath, [cli, 'validate', path.join(stage, 'manifest.json')], { stdio: 'inherit' });
execFileSync(process.execPath, [cli, 'pack', stage, out], { stdio: 'inherit' });
console.log(`\n→ ${out} (${Math.round(fs.statSync(out).size / 1024 / 1024)} MB)`);
