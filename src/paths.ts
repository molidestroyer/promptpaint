// The package folder, found from this file. The same code works from src/ (tests)
// and from dist/ (the built program).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function findRoot(start: string): string {
  let dir = start;
  while (!fs.existsSync(path.join(dir, 'package.json'))) {
    const up = path.dirname(dir);
    if (up === dir) throw new Error('promptpaint: package.json not found above ' + start);
    dir = up;
  }
  return dir;
}

export const PKG_ROOT = findRoot(path.dirname(fileURLToPath(import.meta.url)));
export const BUILTIN_COMPONENTS = path.join(PKG_ROOT, 'components');
export const DEFAULT_SKIN_DIR = path.join(PKG_ROOT, 'skins', '_default');
export const ASSETS_DIR = path.join(PKG_ROOT, 'assets');
