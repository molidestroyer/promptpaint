// promptpaint command line.
//   promptpaint install [--client …]       add promptpaint to Claude Desktop, Antigravity, Codex, Cursor
//   promptpaint skill [--zip <file>]       the promptpaint skill: Claude Code + ZIP for Claude Desktop / claude.ai
//   promptpaint update | version           update a git install / show the version and the newest release
//   promptpaint mcp                         MCP server on stdio (what Claude Desktop / Claude Code start)
//   promptpaint editor                      open the visual editor in the browser
//   promptpaint list                        components and their fields
//   promptpaint render <slide.json> <out.png> [--skin <skin folder>]
//   promptpaint samples <out folder> [--skin <skin folder>]   one image per component, with the example texts
//   promptpaint validate <component folder>…                  the gallery rules (exit code 1 on a problem)
//   promptpaint check <component folder>…                     rules + real renders (elastic titles, light/dark brand)
//   promptpaint gallery lint|index|next-code …               gallery repository tools (CI)
import fs from 'node:fs';
import path from 'node:path';
import { closeBrowser, exampleProps, listComponents, loadSkin, renderSlide, validateComponentDir } from './engine/index.js';
import type { Slide } from './types.js';

const USAGE = `Usage:
  promptpaint setup [--close-apps] [--lang es|en] [--result-file <file>] [--dialog]   (what the installers run)
  promptpaint install [--client claude|claude-code|antigravity|codex|cursor|all]   (default: the AI apps found on this computer)
  promptpaint uninstall [--client …] [--close-apps]
  promptpaint skill [--zip <file>] [--zip-only]   (skill to Claude Code + ZIP to upload in Claude Desktop / claude.ai)
  promptpaint update [--dialog]       (git install: git pull + build; installer: download and open the newest installer)
  promptpaint version
  promptpaint mcp
  promptpaint editor
  promptpaint list
  promptpaint render <slide.json> <out.png> [--skin <folder>]
  promptpaint samples <out folder> [--skin <folder>]
  promptpaint validate <component folder>...
  promptpaint check <component folder>...     (validate + render with short and long titles, light and dark brand)
  promptpaint gallery lint [<root>] [--changed <dir,dir>]
  promptpaint gallery index <root> <raw base URL> <out index.json>
  promptpaint gallery next-code <root> <category>`;

export async function cli(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  const flag = (name: string): string | undefined => {
    const i = rest.indexOf(name);
    return i >= 0 ? rest.splice(i, 2)[1] : undefined;
  };
  const has = (name: string): boolean => {
    const i = rest.indexOf(name);
    if (i >= 0) rest.splice(i, 1);
    return i >= 0;
  };
  const closeApps = has('--close-apps');
  const dialog = has('--dialog');
  const resultFile = flag('--result-file');
  const lang = flag('--lang');
  /** Print, and for the installers also write a file (UTF-8 with BOM, for Inno Setup) or show a window. */
  const report = async (lines: string[], actions: import('./setup.js').DialogAction[] = []): Promise<void> => {
    const text = lines.join('\n');
    console.log(text);
    if (resultFile) fs.writeFileSync(resultFile, '\uFEFF' + text.replace(/\n/g, '\r\n'));
    if (dialog) (await import('./setup.js')).showDialog(text, undefined, actions);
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
    case 'setup': {
      const { runSetup, pickLang, setupActions } = await import('./setup.js');
      const l = pickLang(lang);
      const r = await runSetup({ closeApps, lang: l });
      await report(r.lines, setupActions(r, l));
      return r.ok ? 0 : 1;
    }
    case 'install':
    case 'install-claude': {
      const { install, detectClients, CLIENTS } = await import('./install.js');
      const client = flag('--client');
      const target = cmd === 'install-claude' ? ['claude' as const] : client === 'all' ? 'all' as const : client ? client.split(',') as never : 'detected' as const;
      if (target === 'detected' && !detectClients().length) {
        console.log(`No AI app found. Install one (${CLIENTS.map((c) => c.name).join(', ')}), or use --client <${CLIENTS.map((c) => c.id).join('|')}>.`);
        return 1;
      }
      const done = install(target);
      for (const r of done) console.log(`✔ ${r.name}: ${r.file}${r.backup ? `  (backup: ${path.basename(r.backup)})` : ''}`);
      if (done.some((r) => r.client === 'claude-code')) {
        const { installSkill } = await import('./skill.js');
        for (const r of installSkill()) console.log(`✔ skill → ${r.target}: ${r.dir}`);
      }
      console.log('Close the AI app completely (for Claude Desktop: the icon near the clock → Quit) and open it again.');
      return 0;
    }
    case 'uninstall':
    case 'uninstall-claude': {
      if (closeApps) {
        const { runUninstall, pickLang } = await import('./setup.js');
        await report((await runUninstall({ closeApps, lang: pickLang(lang) })).lines);
        return 0;
      }
      const { uninstall } = await import('./install.js');
      const client = flag('--client');
      const target = cmd === 'uninstall-claude' ? ['claude' as const] : client && client !== 'all' ? client.split(',') as never : 'all' as const;
      for (const r of uninstall(target)) console.log(r.removed ? `✔ removed from ${r.name}: ${r.file}` : `- not in ${r.name}: ${r.file}`);
      if (target === 'all' || (target as string[]).includes('claude-code')) {
        const { uninstallSkill } = await import('./skill.js');
        for (const r of uninstallSkill()) if (r.removed) console.log(`✔ skill removed from ${r.target}: ${r.dir}`);
      }
      return 0;
    }
    case 'skill': {
      // The promptpaint skill: copy it to Claude Code, and write the ZIP to upload in Claude Desktop / claude.ai.
      const { installSkill, writeSkillZip } = await import('./skill.js');
      const zip = flag('--zip');
      if (!has('--zip-only')) for (const r of installSkill()) console.log(`✔ skill → ${r.target}: ${r.dir}`);
      const file = zip ? writeSkillZip(path.resolve(zip)) : writeSkillZip();
      console.log(`✔ ${file}\n  Claude Desktop / claude.ai: Customize → Skills → + → Upload a skill, and choose this file.`);
      return 0;
    }
    case 'update': {
      const { updateInstall, updateWithInstaller, installedByInstaller } = await import('./update.js');
      try {
        await report(installedByInstaller() ? await updateWithInstaller() : updateInstall());
      } catch (e) {
        await report([`Error: ${(e as Error).message}`]);
        return 1;
      }
      return 0;
    }
    case 'version': {
      const { checkForUpdate } = await import('./update.js');
      const u = await checkForUpdate({ force: true });
      console.log(`promptpaint ${u.current}${u.available ? ` — version ${u.latest} is available: ${u.url}` : ' (newest)'}`);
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
    case 'check': {
      if (!rest.length) break;
      const { checkComponentDir } = await import('./check.js');
      let bad = 0;
      for (const dir of rest) {
        const errs = await checkComponentDir(dir);
        console.log(errs.length ? `✖ ${dir}\n  - ${errs.join('\n  - ')}` : `✔ ${dir}`);
        if (errs.length) bad++;
      }
      return bad ? 1 : 0;
    }
    case 'gallery': {
      // Gallery repository tools: lint [<root>] [--changed <dir,dir>] · index <root> <raw base URL> <out> · next-code <root> <category>
      const { lintGalleryRepo, buildGalleryIndex, listRepoComponents, nextCode } = await import('./gallery-repo.js');
      const [sub, root = '.', a, b] = rest;
      if (sub === 'lint') {
        const changed = flag('--changed')?.split(',').filter(Boolean);
        const errs = lintGalleryRepo(root, changed);
        console.log(errs.length ? `✖ ${errs.length} problem(s):\n  - ${errs.join('\n  - ')}` : `✔ gallery OK (${listRepoComponents(root).length} components)`);
        return errs.length ? 1 : 0;
      }
      if (sub === 'index' && a && b) {
        const index = buildGalleryIndex(root, a);
        fs.mkdirSync(path.dirname(path.resolve(b)), { recursive: true });
        fs.writeFileSync(b, JSON.stringify(index, null, 1));
        console.log(`${index.components.length} component(s), ${index.collections.length} collection(s) → ${b}`);
        return 0;
      }
      if (sub === 'next-code' && a) {
        const { loadTaxonomy } = await import('./gallery-repo.js');
        console.log(nextCode(a as never, [...listRepoComponents(root).map((c) => c.manifest.code ?? ''), ...(loadTaxonomy(root).retiredCodes ?? [])]));
        return 0;
      }
      break;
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
