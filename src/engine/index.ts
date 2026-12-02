// Public API of the engine. The MCP server, the editor and the CLI use only this file.
import fs from 'node:fs';
import path from 'node:path';
import type { Component, Skin } from '../types.js';

export { FORMATS, formatSize, isFormat, composeSlide, LAYER_ID } from './compose.js';
export { listComponents, getComponent, fillTemplate, escapeHtml, BUILTIN_DIR } from './components.js';
export { renderSlide, inspectLayers, type LayerReport } from './render.js';
export { closeBrowser, findBrowser } from './browser.js';
export { themeFromSkin, contrast, parseHex } from './theme.js';
export { cleanExtraText, cleanFieldStyle, cleanTheme, mergeTheme, fieldStyleCss, annotateFields, COLOR_TOKENS, FONT_CHOICES } from './style.js';
export type { ReviewIssue } from './review.js';
export { validateComponent, validateComponentDir, CATEGORIES, CATEGORY_CODES, CODE, COMPONENT_ID, findLeaks, type Category } from './validate.js';

// A skin folder has skin.json (colors, fonts, logo) and BRAND.md (tone, rules).
// A relative logo path is relative to the skin folder.
export function loadSkin(dir: string): Skin {
  const file = path.join(dir, 'skin.json');
  if (!fs.existsSync(file)) throw new Error(`No skin.json in ${dir}`);
  const skin = JSON.parse(fs.readFileSync(file, 'utf8')) as Skin;
  if (skin.logo && !/^(https:|data:)/i.test(skin.logo) && !path.isAbsolute(skin.logo)) {
    skin.logo = path.join(dir, skin.logo);
  }
  return skin;
}

/** Props filled with the examples of the manifest: a sample image of the component. */
export function exampleProps(component: Component): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of component.params) if (p.example) out[p.key] = p.example;
  return out;
}
