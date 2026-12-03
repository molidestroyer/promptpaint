// The one-click installers: `promptpaint setup` (close Claude Desktop, configure, reopen), the
// uninstall, the update of an installer copy, and the pure parts of the installer build.
// Nothing here touches the real system: a fake `Sys` plays the processes.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claudeDesktopPids, isClaudeDesktopProcess, parseWinProcesses, pickLang, runSetup, runUninstall, setupActions, showDialog, type Sys } from '../src/setup.js';
import { welcomeHtml } from '../src/welcome.js';
import { installedByInstaller, installerUrl, installKind, INSTALLER_ASSETS, whatsNew } from '../src/update.js';
import { nodeArchives, sha256, shaFor } from '../scripts/build-installer.js';

process.env.PROMPTPAINT_NO_UPDATE_CHECK = '1';

/** A fake computer: Claude Desktop runs until something quits it. */
function fakeSys(platform: NodeJS.Platform, running: boolean, ps = ''): Sys & { calls: string[]; started: string[] } {
  let open = running;
  const calls: string[] = [];
  const started: string[] = [];
  return {
    platform, calls, started,
    run(cmd, args) {
      calls.push([cmd, ...args].join(' '));
      if (cmd === 'pgrep') return open ? { code: 0, stdout: '501\n502\n' } : { code: 1, stdout: '' };
      if (cmd === 'osascript' && args.join(' ').includes('quit')) { open = false; return { code: 0, stdout: '' }; }
      if (cmd === 'taskkill.exe') { open = false; return { code: 0, stdout: '' }; }
      if (cmd === 'powershell.exe' && args.join(' ').includes('Get-Process')) return { code: 0, stdout: open ? ps : '' };
      if (cmd === 'powershell.exe' && args.join(' ').includes('Get-StartApps')) return { code: 0, stdout: 'Claude_abc123!Claude\r\n' };
      return { code: 0, stdout: '' };
    },
    start(cmd, args) { started.push([cmd, ...args].join(' ')); },
    sleep: async () => {},
  };
}

function tempHome(): string {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-setup-'));
  process.env.PROMPTPAINT_TEST_HOME = h;
  process.env.PROMPTPAINT_CLAUDE_CONFIG = path.join(h, 'Claude', 'claude_desktop_config.json');
  process.env.PROMPTPAINT_HOME = path.join(h, 'promptpaint');
  return h;
}
afterEach(() => {
  delete process.env.PROMPTPAINT_TEST_HOME;
  delete process.env.PROMPTPAINT_CLAUDE_CONFIG;
  delete process.env.PROMPTPAINT_HOME;
});

// Paths built from parts: no personal folder in the repository.
const win = (...parts: string[]): string => ['C:', 'Users', 'someone', ...parts].join('\\');

test('Windows: only the desktop app counts as Claude Desktop, never Claude Code', () => {
  assert.equal(isClaudeDesktopProcess({ Id: 1, Path: win('AppData', 'Local', 'AnthropicClaude', 'app-1.0.0', 'claude.exe'), MainWindowHandle: 0 }), true);
  assert.equal(isClaudeDesktopProcess({ Id: 2, Path: ['C:', 'Program Files', 'WindowsApps', 'Claude_1.0_x64__abc', 'app', 'claude.exe'].join('\\'), MainWindowHandle: 0 }), true);
  assert.equal(isClaudeDesktopProcess({ Id: 3, Path: win('.local', 'bin', 'claude.exe'), MainWindowHandle: 99 }), false);
  assert.equal(isClaudeDesktopProcess({ Id: 4, Path: win('AppData', 'Roaming', 'npm', 'node_modules', 'x', 'claude.exe'), MainWindowHandle: 0 }), false);
  assert.equal(isClaudeDesktopProcess({ Id: 5, Path: null, MainWindowHandle: 1234 }), true, 'Store app without a readable path, with a window');
  assert.equal(isClaudeDesktopProcess({ Id: 6, Path: null, MainWindowHandle: 0 }), false);
});

test('Windows: Get-Process JSON can be one object, a list or nothing', () => {
  assert.deepEqual(parseWinProcesses(''), []);
  assert.deepEqual(parseWinProcesses('not json'), []);
  assert.equal(parseWinProcesses('{"Id":7,"Path":null,"MainWindowHandle":0}').length, 1);
  const two = JSON.stringify([{ Id: 8, Path: win('AppData', 'Local', 'AnthropicClaude', 'claude.exe'), MainWindowHandle: 5 }, { Id: 9, Path: win('.local', 'bin', 'claude.exe'), MainWindowHandle: 0 }]);
  assert.deepEqual(claudeDesktopPids(fakeSys('win32', true, two)), [8]);
});

test('setup on macOS: closes Claude Desktop, configures the apps found, opens it again', async () => {
  const h = tempHome();
  fs.mkdirSync(path.join(h, 'Claude'), { recursive: true });
  fs.mkdirSync(path.join(h, '.cursor'));
  fs.writeFileSync(path.join(h, '.claude.json'), '{"numStartups":3}');
  const sys = fakeSys('darwin', true);
  const r = await runSetup({ closeApps: true, lang: 'es', sys, hasBrowser: () => true });
  assert.equal(r.ok, true);
  assert.deepEqual(r.results.map((x) => x.client).sort(), ['claude', 'claude-code', 'cursor']);
  assert.ok(sys.calls.some((c) => c.startsWith('osascript') && c.includes('quit')), 'asked Claude to quit');
  assert.deepEqual(sys.started, ['open -a Claude']);
  const text = r.lines.join('\n');
  assert.match(text, /promptpaint está instalado/);
  assert.match(text, /se ha vuelto a abrir/);
  assert.match(text, /Claude Code, Cursor/);
  assert.doesNotMatch(text, /Chrome/);
  const cc = JSON.parse(fs.readFileSync(path.join(h, '.claude.json'), 'utf8')) as { numStartups: number; mcpServers: Record<string, { args: string[] }> };
  assert.equal(cc.numStartups, 3, 'Claude Code settings kept');
  assert.ok(fs.existsSync(path.join(h, '.claude', 'skills', 'promptpaint', 'SKILL.md')), 'skill installed in Claude Code');
  assert.match(text, /skill de promptpaint .* instalada en Claude Code/);
  assert.match(text, /Hazme un post con promptpaint/);
  assert.ok(fs.existsSync(path.join(h, 'promptpaint', 'promptpaint-skill.zip')), 'skill ZIP for Claude Desktop');
  assert.equal(r.guide, path.join(h, 'promptpaint', 'promptpaint-start.html'));
  assert.match(text, /Guía de inicio/);
  const guide = fs.readFileSync(r.guide ?? '', 'utf8');
  assert.match(guide, /data-copy="Hazme un post con promptpaint"/);
  assert.doesNotMatch(guide, /skill/i, 'the skill is optional: not a step of the guide');
  assert.equal((guide.match(/<li class="step">/g) ?? []).length, 4, 'two steps in each language');
  assert.match(guide, /<html lang="es" data-lang="es">/, 'opens in the language of the installer');

  // macOS window at the end: the default (last) button opens the guide.
  const mac = fakeSys('darwin', false);
  mac.run = (cmd, args) => { mac.calls.push([cmd, ...args].join(' ')); return { code: 0, stdout: cmd === 'osascript' ? 'Abrir la guía de inicio\n' : '' }; };
  const actions = setupActions(r, 'es');
  assert.deepEqual(actions.map((a) => a.label), ['Listo', 'Abrir la guía de inicio']);
  showDialog(r.lines.join('\n'), mac, actions);
  assert.equal(mac.calls.at(-1), `open ${r.guide}`);
  assert.ok(mac.calls[0]?.includes('Listo Abrir la guía de inicio'), 'labels go as arguments');
  assert.equal(cc.mcpServers.promptpaint?.args[1], 'mcp');
});

test('setup on Windows with no AI app and no browser: prepares Claude Desktop and says what is missing', async () => {
  const h = tempHome();
  const sys = fakeSys('win32', false);
  const r = await runSetup({ closeApps: true, lang: 'en', sys, hasBrowser: () => false });
  assert.equal(r.ok, true);
  assert.deepEqual(r.results.map((x) => x.client), ['claude']);
  assert.ok(fs.existsSync(path.join(h, 'Claude', 'claude_desktop_config.json')));
  assert.deepEqual(sys.started, [], 'Claude was not open, so it is not opened');
  assert.ok(!sys.calls.some((c) => c.startsWith('taskkill')));
  const text = r.lines.join('\n');
  assert.match(text, /No AI app was found/);
  assert.match(text, /Open Claude Desktop/);
  assert.match(text, /Chrome or Microsoft Edge was not found/);
});

test('setup on Windows: ends only the Claude Desktop processes and reopens it from the Start menu', async () => {
  const h = tempHome();
  fs.mkdirSync(path.join(h, 'Claude'), { recursive: true });
  const ps = JSON.stringify([{ Id: 11, Path: win('AppData', 'Local', 'AnthropicClaude', 'claude.exe'), MainWindowHandle: 5 }, { Id: 12, Path: win('.local', 'bin', 'claude.exe'), MainWindowHandle: 0 }]);
  const sys = fakeSys('win32', true, ps);
  const r = await runSetup({ closeApps: true, lang: 'es', sys, hasBrowser: () => true });
  assert.equal(r.ok, true);
  const kill = sys.calls.find((c) => c.startsWith('taskkill'));
  assert.equal(kill, 'taskkill.exe /F /PID 11', 'Claude Code (12) keeps running; no tree kill (the installer can be a child)');
  assert.deepEqual(sys.started, ['explorer.exe shell:AppsFolder\\Claude_abc123!Claude']);
});

test('setup reports a broken config file without changing it', async () => {
  const h = tempHome();
  fs.mkdirSync(path.join(h, 'Claude'), { recursive: true });
  fs.writeFileSync(path.join(h, 'Claude', 'claude_desktop_config.json'), '{ broken');
  const r = await runSetup({ closeApps: false, lang: 'es', sys: fakeSys('darwin', false), hasBrowser: () => true });
  assert.equal(r.ok, false);
  assert.match(r.lines.join('\n'), /No se ha podido configurar/);
  assert.equal(fs.readFileSync(path.join(h, 'Claude', 'claude_desktop_config.json'), 'utf8'), '{ broken');
});

test('uninstall removes promptpaint from every app and keeps the data', async () => {
  const h = tempHome();
  fs.mkdirSync(path.join(h, 'Claude'), { recursive: true });
  fs.writeFileSync(path.join(h, '.claude.json'), '{}');
  await runSetup({ closeApps: false, lang: 'en', sys: fakeSys('darwin', false), hasBrowser: () => true });
  assert.ok(fs.existsSync(path.join(h, '.claude', 'skills', 'promptpaint')));
  const sys = fakeSys('darwin', true);
  const r = await runUninstall({ closeApps: true, lang: 'en', sys });
  assert.match(r.lines.join('\n'), /removed from: Claude Desktop/);
  assert.match(r.lines.join('\n'), /stay in the promptpaint folder/);
  assert.deepEqual(sys.started, ['open -a Claude']);
  const cfg = JSON.parse(fs.readFileSync(path.join(h, 'Claude', 'claude_desktop_config.json'), 'utf8')) as { mcpServers: object };
  assert.equal('promptpaint' in cfg.mcpServers, false);
  assert.ok(!fs.existsSync(path.join(h, '.claude', 'skills', 'promptpaint')), 'skill removed from Claude Code');
});

test('language: Spanish for es-* locales, English otherwise; the installer can force it', () => {
  assert.equal(pickLang(undefined, 'es-ES'), 'es');
  assert.equal(pickLang(undefined, 'es-419'), 'es');
  assert.equal(pickLang(undefined, 'fr-FR'), 'en');
  assert.equal(pickLang('en', 'es-ES'), 'en');
});

test('update: installer copies are known by installer.json; asset URLs never change name', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-kind-'));
  assert.equal(installedByInstaller(dir), false);
  fs.writeFileSync(path.join(dir, 'installer.json'), '{}');
  assert.equal(installedByInstaller(dir), true);
  assert.equal(installerUrl('win32'), 'https://github.com/molidestroyer/promptpaint/releases/latest/download/promptpaint-windows.exe');
  assert.equal(INSTALLER_ASSETS.darwin, 'promptpaint-mac.pkg');
  // The landing page links the same names.
  const landing = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'docs', 'index.html'), 'utf8');
  for (const name of Object.values(INSTALLER_ASSETS)) assert.ok(landing.includes(`releases/latest/download/${name}`), name);
});

test('update: how this copy updates, and the What is new line of the release notes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'promptpaint-kind-'));
  assert.equal(installKind(dir), 'mcpb', 'no installer.json and no git: the Claude Desktop extension');
  fs.mkdirSync(path.join(dir, '.git'));
  assert.equal(installKind(dir), 'git');
  fs.writeFileSync(path.join(dir, 'installer.json'), '{}');
  assert.equal(installKind(dir), 'installer');

  const notes = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'installer', 'RELEASE_NOTES.md'), 'utf8');
  const en = whatsNew(notes, 'en');
  const es = whatsNew(notes, 'es');
  assert.ok(en && en.length <= 240 && !/[*#[\]]/.test(en), `English line: ${en}`);
  assert.ok(es && es !== en, `Spanish line: ${es}`);
  assert.equal(en.split('; ').length, 3, 'the first three points');
  assert.equal(whatsNew('## Install\n- download it'), '', 'no "What\'s new" section: nothing');
  assert.equal(whatsNew("## What's new\n- one\n## Install\n- two", 'es'), 'one', 'no Spanish section: the English one');
  assert.equal(whatsNew("## What's new\n- see [the docs](https://x.y) and **this**"), 'see the docs and this');
});

test('Windows installer: an update over a running copy closes it first, and the guide always opens', () => {
  const iss = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'installer', 'windows', 'promptpaint.iss'), 'utf8');
  const code = iss.slice(iss.indexOf('[Code]'));
  assert.match(code, /function PrepareToInstall\(var NeedsRestart: Boolean\): String;/);
  assert.match(code, /Get-Process -Name node .*StartsWith\(''' \+ App \+ '\\''/, 'only node.exe of this folder');
  assert.match(code, /RenameFile\(Node, Old\)/, 'a locked node.exe is moved aside');
  assert.match(code, /procedure DeinitializeSetup;[\s\S]*RenameFile\(MovedNode, Node\)/, 'a cancel puts it back');
  assert.match(code, /function InitializeUninstall\(\): Boolean;[\s\S]*StopRunningCopies/);
  for (const lang of ['en', 'es']) for (const key of ['StillOpen', 'StillOpenStop']) assert.match(iss, new RegExp(`^${lang}\\.${key}=`, 'm'), `${lang}.${key}`);
  const run = iss.slice(iss.indexOf('[Run]'), iss.indexOf('[UninstallRun]'));
  assert.match(run, /Check: DataFileExists\('promptpaint-start\.html'\)/);
  assert.match(run, /\{code:WebGuide\}.*Check: not DataFileExists\('promptpaint-start\.html'\)/, 'no local guide: the web one');
});

test('installer build: Node.js archives and their SHA-256 check', () => {
  assert.deepEqual(nodeArchives('win', '24.1.0'), [{ file: 'node-v24.1.0-win-x64.zip', inner: 'node-v24.1.0-win-x64/node.exe' }]);
  assert.deepEqual(nodeArchives('mac', '24.1.0').map((a) => a.inner), ['node-v24.1.0-darwin-arm64/bin/node', 'node-v24.1.0-darwin-x64/bin/node']);
  const sum = sha256(Buffer.from('abc'));
  const list = `${'0'.repeat(64)}  node-v24.1.0-linux-x64.tar.gz\n${sum}  node-v24.1.0-win-x64.zip\n`;
  assert.equal(shaFor(list, 'node-v24.1.0-win-x64.zip'), sum);
  assert.throws(() => shaFor(list, 'node-v24.1.0-darwin-x64.tar.gz'), /not in SHASUMS256/);
});

test('start guide: two steps, texts are escaped', () => {
  const html = welcomeHtml({ lang: 'en', apps: ['Cursor <x>', "o'brien"] });
  assert.match(html, /data-copy="Make me a post with promptpaint"/);
  assert.match(html, /Cursor &#60;x&#62;/);
  assert.match(html, /o&#39;brien/);
  assert.equal((html.match(/<li class="step">/g) ?? []).length, 4, 'two steps in each language');
  assert.match(welcomeHtml({ lang: 'es', apps: [] }), /<html lang="es" data-lang="es">/);
});

test('start guide: only the steps of the apps that are installed', () => {
  const ag = welcomeHtml({ lang: 'en', apps: ['Antigravity'], clients: ['antigravity'] });
  assert.match(ag, /In <b>Antigravity<\/b> open the agent panel/);
  assert.match(ag, /Open your AI app and start a new chat/);
  assert.match(ag, /chatting with your AI/);
  assert.doesNotMatch(ag, /Claude Desktop|New project|class="tips"/, 'no Claude Desktop project or + menu without Claude Desktop');
  const both = welcomeHtml({ lang: 'es', apps: ['Claude Desktop', 'Antigravity'], clients: ['claude', 'antigravity', 'antigravity'] });
  assert.equal((both.match(/<ul class="apps-how">/g) ?? []).length, 2, 'a list of apps in each language');
  assert.match(both, /En <b>Claude Desktop<\/b> pulsa <b>Nuevo chat<\/b>/);
  assert.match(both, /En <b>Antigravity<\/b> abre el panel/);
  assert.match(both, /Nuevo proyecto/);
  const plain = welcomeHtml({ lang: 'en', apps: [] });
  assert.match(plain, /Open Claude and start a new chat/);
  assert.match(plain, /class="tips"/, 'no app known = Claude Desktop, as the installer prepares');
});
