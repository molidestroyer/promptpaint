// Build the one-click installer for Claude Desktop: release/promptpaint-<version>.mcpb
//   npm run pack:mcpb
// It copies only what the program needs, installs the runtime packages (no dev tools),
// and packs the folder with the official mcpb tool.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PKG_ROOT } from '../src/paths.js';
import { readPackage, stageApp } from './stage-app.js';

const root = PKG_ROOT;
const stage = path.join(root, '.mcpb-build');
const outDir = path.join(root, 'release');
const pkg = readPackage(root);
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')) as { version: string };
if (pkg.version !== manifest.version) throw new Error(`Version in package.json (${pkg.version}) and manifest.json (${manifest.version}) must be the same`);

stageApp(stage, root);

// The package does not export its package.json, so read it from node_modules.
const mcpbPkg = path.join(root, 'node_modules', '@anthropic-ai', 'mcpb', 'package.json');
const bin = (JSON.parse(fs.readFileSync(mcpbPkg, 'utf8')) as { bin: Record<string, string> | string }).bin;
const cli = path.join(path.dirname(mcpbPkg), typeof bin === 'string' ? bin : (bin.mcpb ?? Object.values(bin)[0] ?? ''));
fs.mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, `promptpaint-${pkg.version}.mcpb`);
execFileSync(process.execPath, [cli, 'validate', path.join(stage, 'manifest.json')], { stdio: 'inherit' });
execFileSync(process.execPath, [cli, 'pack', stage, out], { stdio: 'inherit' });
console.log(`\n→ ${out} (${Math.round(fs.statSync(out).size / 1024 / 1024)} MB)`);
