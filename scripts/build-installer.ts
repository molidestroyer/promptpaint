// Build the folder that the one-click installers ship: the program + its own Node.js runtime,
// so the person does not need Node, Git or a terminal.
//   node dist/scripts/build-installer.js --platform win   → release/installer/win/app/          (Inno Setup packs it)
//   node dist/scripts/build-installer.js --platform mac   → release/installer/mac/root/Applications/promptpaint/  (pkgbuild packs it)
// Node.js comes from nodejs.org and is checked against the SHA-256 list of that release.
// On macOS the arm64 and x64 binaries are joined into one universal binary with lipo
// (each half keeps its own Node.js signature).
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PKG_ROOT } from '../src/paths.js';
import { readPackage, stageApp } from './stage-app.js';

/** The Node.js that the installers ship. An LTS line; update it with the releases. */
export const NODE_VERSION = '24.23.0';
const DIST = `https://nodejs.org/dist/v${NODE_VERSION}`;

export type Target = 'win' | 'mac';

/** The archives to download and the path of the node binary inside each one. */
export function nodeArchives(target: Target, version: string = NODE_VERSION): { file: string; inner: string }[] {
  const archs = target === 'win' ? ['win-x64'] : ['darwin-arm64', 'darwin-x64'];
  return archs.map((a) => {
    const base = `node-v${version}-${a}`;
    return target === 'win' ? { file: `${base}.zip`, inner: `${base}/node.exe` } : { file: `${base}.tar.gz`, inner: `${base}/bin/node` };
  });
}

/** The SHA-256 of one file in a SHASUMS256.txt. Throws when it is not there. */
export function shaFor(shasums: string, file: string): string {
  for (const line of shasums.split(/\r?\n/)) {
    const m = /^([a-f0-9]{64})\s+\*?(\S+)$/.exec(line.trim());
    if (m && m[2] === file && m[1]) return m[1];
  }
  throw new Error(`${file} is not in SHASUMS256.txt`);
}

export const sha256 = (buf: Buffer): string => createHash('sha256').update(buf).digest('hex');

async function download(url: string): Promise<Buffer> {
  const res = await fetch(url, { headers: { 'User-Agent': 'promptpaint-build' } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** Download (or reuse from the cache) and check one Node.js archive. */
async function nodeArchive(cache: string, file: string, shasums: string): Promise<string> {
  const want = shaFor(shasums, file);
  const out = path.join(cache, file);
  if (fs.existsSync(out) && sha256(fs.readFileSync(out)) === want) return out;
  const buf = await download(`${DIST}/${file}`);
  const got = sha256(buf);
  if (got !== want) throw new Error(`${file}: SHA-256 is ${got}, expected ${want}`);
  fs.writeFileSync(out, buf);
  return out;
}

export async function buildInstallerFolder(target: Target, root: string = PKG_ROOT): Promise<string> {
  const work = path.join(root, 'release', 'installer', target);
  const cache = path.join(root, 'release', 'installer', 'cache');
  fs.mkdirSync(cache, { recursive: true });
  // Windows: {app} = the program. macOS: /Applications/promptpaint/ = the two .command files + app/.
  const top = target === 'win' ? path.join(work, 'app') : path.join(work, 'root', 'Applications', 'promptpaint');
  const app = target === 'win' ? top : path.join(top, 'app');
  fs.rmSync(work, { recursive: true, force: true });
  stageApp(app, root);

  const shasums = (await download(`${DIST}/SHASUMS256.txt`)).toString('utf8');
  const runtime = path.join(app, 'runtime');
  const tmp = path.join(work, 'extract');
  fs.mkdirSync(runtime, { recursive: true });
  fs.mkdirSync(tmp, { recursive: true });
  const bins: string[] = [];
  for (const { file, inner } of nodeArchives(target)) {
    const archive = await nodeArchive(cache, file, shasums);
    const license = `${inner.split('/')[0] ?? ''}/LICENSE`;
    // bsdtar (Windows 10+ and macOS) also reads .zip files.
    execFileSync('tar', ['-xf', archive, '-C', tmp, inner, license], { stdio: 'inherit' });
    bins.push(path.join(tmp, ...inner.split('/')));
    fs.copyFileSync(path.join(tmp, ...license.split('/')), path.join(runtime, 'LICENSE'));
  }
  if (target === 'win') {
    fs.copyFileSync(bins[0] ?? '', path.join(runtime, 'node.exe'));
  } else {
    execFileSync('lipo', ['-create', ...bins, '-output', path.join(runtime, 'node')], { stdio: 'inherit' });
    fs.chmodSync(path.join(runtime, 'node'), 0o755);
    for (const f of fs.readdirSync(path.join(root, 'installer', 'macos')).filter((f) => f.endsWith('.command'))) {
      fs.copyFileSync(path.join(root, 'installer', 'macos', f), path.join(top, f));
      fs.chmodSync(path.join(top, f), 0o755);
    }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  // Tells `promptpaint update` to download the newest installer instead of using git.
  fs.writeFileSync(path.join(app, 'installer.json'), JSON.stringify({ platform: target, node: NODE_VERSION, version: readPackage(root).version }, null, 2) + '\n');
  console.log(`→ ${top}`);
  return top;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const i = process.argv.indexOf('--platform');
  const target = (i >= 0 ? process.argv[i + 1] : process.platform === 'win32' ? 'win' : 'mac') as Target;
  if (target !== 'win' && target !== 'mac') throw new Error('--platform win|mac');
  await buildInstallerFolder(target);
}
