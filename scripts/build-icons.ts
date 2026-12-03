// Builds assets/icons/lucide.json from a lucide-static package folder: every icon as the inner SVG markup
// (paths only) plus a few search words. Lucide is ISC licensed: its LICENSE goes next to the file.
//
//   npm pack lucide-static@<version> && tar xzf lucide-static-<version>.tgz
//   node dist/scripts/build-icons.js package
import fs from 'node:fs';
import path from 'node:path';
import { ASSETS_DIR } from '../src/paths.js';

const src = process.argv[2];
if (!src || !fs.existsSync(path.join(src, 'icons'))) {
  console.error('Usage: node dist/scripts/build-icons.js <lucide-static package folder>');
  process.exit(1);
}
const pkg = JSON.parse(fs.readFileSync(path.join(src, 'package.json'), 'utf8')) as { version: string };
const tags = JSON.parse(fs.readFileSync(path.join(src, 'tags.json'), 'utf8')) as Record<string, string[]>;
// Only drawing elements with plain attributes get in: no script, style, link or event attribute.
const SAFE = /^(<(path|circle|rect|line|polyline|polygon|ellipse)( [a-z][a-z0-9-]*="[^"<>]*")* \/>)+$/;
const icons: Record<string, string> = {};
const words: Record<string, string> = {};
for (const file of fs.readdirSync(path.join(src, 'icons')).sort()) {
  if (!file.endsWith('.svg')) continue;
  const name = file.slice(0, -4);
  const svg = fs.readFileSync(path.join(src, 'icons', file), 'utf8');
  const inner = svg.replace(/<!--[\s\S]*?-->/g, '').replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')
    .replace(/\s*\n\s*/g, '').replace(/\s*\/>/g, ' />').trim();
  if (!/^[a-z0-9-]+$/.test(name) || !SAFE.test(inner)) { console.error(`skipped ${name}`); continue; }
  icons[name] = inner;
  const t = (tags[name] ?? []).slice(0, 8).join(' ');
  if (t) words[name] = t;
}
const out = path.join(ASSETS_DIR, 'icons');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'lucide.json'), JSON.stringify({ source: 'lucide-static', version: pkg.version, license: 'ISC', icons, words }));
fs.copyFileSync(path.join(src, 'LICENSE'), path.join(out, 'LICENSE-lucide.txt'));
console.log(`${Object.keys(icons).length} icons → ${path.join(out, 'lucide.json')}`);
