// promptpaint command line.
//   promptpaint mcp                         MCP server on stdio (what Claude Desktop / Claude Code start)
//   promptpaint editor                      open the visual editor in the browser
//   promptpaint list                        components and their fields
//   promptpaint render <slide.json> <out.png> [--skin <skin folder>]
//   promptpaint samples <out folder> [--skin <skin folder>]   one image per component, with the example texts
//   promptpaint validate <component folder>…                  the gallery checks (exit code 1 on a problem)
//   promptpaint index <components folder> <raw base URL> <out index.json>   gallery index (CI)
import fs from 'node:fs';
import path from 'node:path';
import { closeBrowser, exampleProps, listComponents, loadSkin, renderSlide, validateComponentDir } from './engine/index.js';
import type { ComponentManifest, GalleryEntry, Slide } from './types.js';

const USAGE = `Usage:
  promptpaint install-claude      (add promptpaint to Claude Desktop)
  promptpaint uninstall-claude
  promptpaint mcp
  promptpaint editor
  promptpaint list
  promptpaint render <slide.json> <out.png> [--skin <folder>]
  promptpaint samples <out folder> [--skin <folder>]
  promptpaint validate <component folder>...
  promptpaint index <components folder> <raw base URL> <out index.json>`;

export async function cli(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  const flag = (name: string): string | undefined => {
    const i = rest.indexOf(name);
    return i >= 0 ? rest.splice(i, 2)[1] : undefined;
  };
  const skinDir = flag('--skin');
  const skin = skinDir ? loadSkin(skinDir) : undefined;

  switch (cmd) {
    case 'mcp': {
      const { main } = await import('./mcp/server.js');
      await main();
      return -1;   // keep running
    }
    case 'editor': {
      const { startEditor, openInBrowser } = await import('./web/server.js');
      const e = await startEditor({ keepAlive: true });
      console.log(`promptpaint editor: ${e.url}  (Ctrl+C to stop)`);
      openInBrowser(e.url);
      return -1;
    }
    case 'install-claude': {
      const { installClaude } = await import('./install.js');
      for (const r of installClaude()) console.log(`promptpaint added to ${r.file}${r.backup ? `  (backup: ${path.basename(r.backup)})` : ''}`);
      console.log('Open Claude Desktop again. If it was open while you ran this, close it completely (also from the tray icon), run this again, and open it.');
      return 0;
    }
    case 'uninstall-claude': {
      const { uninstallClaude } = await import('./install.js');
      for (const r of uninstallClaude()) console.log(r.removed ? `promptpaint removed from ${r.file}` : `promptpaint was not in ${r.file}`);
      return 0;
    }
    case 'list':
      for (const c of listComponents()) {
        console.log(`${c.id}\t${c.format}\t${c.category}\t${c.name}\n    fields: ${c.params.map((p) => p.key).join(', ')}`);
      }
      return 0;
    case 'render': {
      const [input, output] = rest;
      if (!input || !output) break;
      const slide = JSON.parse(fs.readFileSync(input, 'utf8')) as Slide;
      const r = await renderSlide(slide, { skin, outFile: path.resolve(output) });
      console.log(`${r.file}  ${r.width}x${r.height}  ${Math.round(r.bytes / 1024)} KB`);
      return 0;
    }
    case 'samples': {
      const [out] = rest;
      if (!out) break;
      for (const c of listComponents()) {
        const t0 = Date.now();
        const r = await renderSlide({ component: c.id, props: exampleProps(c) }, { skin, outFile: path.resolve(out, `${c.id}.png`) });
        console.log(`${c.id}\t${r.width}x${r.height}\t${Date.now() - t0} ms\t${r.file}`);
      }
      return 0;
    }
    case 'validate': {
      if (!rest.length) break;
      let bad = 0;
      for (const dir of rest) {
        const errs = validateComponentDir(dir);
        console.log(errs.length ? `✖ ${dir}\n  - ${errs.join('\n  - ')}` : `✔ ${dir}`);
        if (errs.length) bad++;
      }
      return bad ? 1 : 0;
    }
    case 'index': {
      const [dir, base, out] = rest;
      if (!dir || !base || !out) break;
      const components: GalleryEntry[] = fs.readdirSync(dir).filter((id) => fs.existsSync(path.join(dir, id, 'manifest.json'))).sort().map((id) => {
        const m = JSON.parse(fs.readFileSync(path.join(dir, id, 'manifest.json'), 'utf8')) as ComponentManifest & { author?: string };
        const url = (f: string): string => `${base.replace(/\/$/, '')}/components/${id}/${f}`;
        return {
          id, name: m.name, description: m.description, format: m.format, category: m.category, tags: m.tags,
          author: m.author ?? 'unknown', thumbnail: url('thumb.jpg'), manifestUrl: url('manifest.json'), templateUrl: url('template.html'),
        };
      });
      fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
      fs.writeFileSync(out, JSON.stringify({ generatedAt: new Date().toISOString(), components }, null, 1));
      console.log(`${components.length} component(s) → ${out}`);
      return 0;
    }
    default:
      console.log(USAGE);
      return cmd ? 1 : 0;
  }
  console.log(USAGE);
  return 1;
}

export async function run(argv: string[]): Promise<void> {
  try {
    const code = await cli(argv);
    if (code >= 0) {
      await closeBrowser();
      process.exitCode = code;
    }
  } catch (e) {
    console.error(`Error: ${(e as Error).message}`);
    await closeBrowser();
    process.exitCode = 1;
  }
}
