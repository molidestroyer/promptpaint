// Public API of the engine. The MCP server, the editor and the CLI use only this file.
import fs from 'node:fs';
import path from 'node:path';

export { FORMATS, formatSize, composeSlide } from './compose.js';
export { listComponents, getComponent, fillTemplate, BUILTIN_DIR } from './components.js';
export { renderSlide, inspectLayers } from './render.js';
export { closeBrowser, findBrowser } from './browser.js';

// A skin folder has skin.json (colors, fonts, logo) and BRAND.md (tone, rules).
// A relative logo path is relative to the skin folder.
export function loadSkin(dir) {
  const file = path.join(dir, 'skin.json');
  if (!fs.existsSync(file)) throw new Error(`No skin.json in ${dir}`);
  const skin = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (skin.logo && !/^(https:|data:)/i.test(skin.logo) && !path.isAbsolute(skin.logo)) {
    skin.logo = path.join(dir, skin.logo);
  }
  return skin;
}

// Props filled with the examples of the manifest: a sample image of the component.
export function exampleProps(component) {
  return Object.fromEntries(component.params.filter((p) => p.example).map((p) => [p.key, p.example]));
}
