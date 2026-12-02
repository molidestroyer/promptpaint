// Quality gate for a component (tests, and the checks of the gallery):
// the rules of validate.ts, then a real render with a 2-word and a 10-word title on a light
// and a dark brand. A layout problem (cut, outside, overlap, under the app buttons) fails.
// "Elastic" means: the design holds short and long texts without breaking.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { exampleProps, getComponent, renderSlide, validateComponentDir } from './engine/index.js';
import type { Skin } from './types.js';

const SKINS: Record<string, Skin> = {
  light: { name: 'Light', handle: '@brand', colors: { primary: '#005EB8', accent: '#00A3E0', background: '#FFFFFF' } },
  dark: { name: 'Dark', handle: '@brand', colors: { primary: '#7c3aed', accent: '#f43f5e', background: '#0b0d18' } },
};
const TITLES = { short: 'Big *sale*', long: 'The best *winter offers* for your home are here this week' };
const LAYOUT = new Set(['cut', 'outside', 'overlap', 'app-ui']);
const TITLE_KEYS = ['title', 'name', 'quote', 'sign'];

export async function checkComponentDir(dir: string): Promise<string[]> {
  const errs = validateComponentDir(dir);
  if (errs.length) return errs;
  const id = path.basename(dir);
  const comp = getComponent(id, [path.dirname(dir)]);
  const key = TITLE_KEYS.find((k) => comp.params.some((p) => p.key === k));
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-check-'));
  const problems: string[] = [];
  try {
    for (const [skinName, skin] of Object.entries(SKINS)) {
      for (const [kind, title] of Object.entries(TITLES)) {
        if (!key && kind === 'long') continue;
        const props = exampleProps(comp);
        if (key) props[key] = title;
        const r = await renderSlide({ component: id, props }, { skin, componentDirs: [path.dirname(dir)], outFile: path.join(out, `${skinName}-${kind}.png`), review: true });
        for (const i of r.review ?? []) if (LAYOUT.has(i.kind)) problems.push(`${skinName} brand, ${kind} title: ${i.message}`);
      }
    }
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
  return [...new Set(problems)];
}
