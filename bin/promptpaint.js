#!/usr/bin/env node
// promptpaint CLI. For people who want to render without an AI, and for tests.
//   promptpaint list                          components and their fields
//   promptpaint render <slide.json> <out.png> [--skin <skin folder>]
//   promptpaint samples <out folder> [--skin <skin folder>]   one image per component, with the example texts
import fs from 'node:fs';
import path from 'node:path';
import { listComponents, renderSlide, closeBrowser, loadSkin, exampleProps } from '../src/engine/index.js';

const [cmd, ...rest] = process.argv.slice(2);
const flag = (name) => {
  const i = rest.indexOf(name);
  return i >= 0 ? rest.splice(i, 2)[1] : null;
};

async function main() {
  const skinDir = flag('--skin');
  const skin = skinDir ? loadSkin(skinDir) : undefined;

  if (cmd === 'list') {
    for (const c of listComponents()) {
      console.log(`${c.id}\t${c.format}\t${c.category}\t${c.name}\n    fields: ${c.params.map((p) => p.key).join(', ')}`);
    }
  } else if (cmd === 'render' && rest.length >= 2) {
    const slide = JSON.parse(fs.readFileSync(rest[0], 'utf8'));
    const r = await renderSlide(slide, { skin, outFile: path.resolve(rest[1]) });
    console.log(`${r.file}  ${r.width}x${r.height}  ${Math.round(r.bytes / 1024)} KB`);
  } else if (cmd === 'samples' && rest.length >= 1) {
    for (const c of listComponents()) {
      const t0 = Date.now();
      const r = await renderSlide({ component: c.id, props: exampleProps(c) }, { skin, outFile: path.resolve(rest[0], `${c.id}.png`) });
      console.log(`${c.id}\t${r.width}x${r.height}\t${Date.now() - t0} ms\t${r.file}`);
    }
  } else {
    console.log('Usage:\n  promptpaint list\n  promptpaint render <slide.json> <out.png> [--skin <folder>]\n  promptpaint samples <out folder> [--skin <folder>]');
    process.exitCode = cmd ? 1 : 0;
  }
}

main().catch((e) => { console.error(`Error: ${e.message}`); process.exitCode = 1; }).finally(closeBrowser);
