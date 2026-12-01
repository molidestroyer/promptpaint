// Stops a commit or a pull request that contains a secret or personal data.
// It reads every file that git tracks (or will track) and fails on a match.
//   npm run scan
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
// The rules live in the engine: the component checks use the same list.
import { findLeaks } from '../src/engine/validate.js';

// Files where a match is expected: they hold the patterns.
const SKIP = new Set(['src/engine/validate.ts', 'package-lock.json']);

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
  .split('\n').filter((f) => f && !SKIP.has(f) && fs.existsSync(f));

let hits = 0;
for (const file of files) {
  const buf = fs.readFileSync(file);
  if (buf.includes(0)) continue;   // binary file
  buf.toString('utf8').split('\n').forEach((line, i) => {
    for (const leak of findLeaks(line)) {
      hits++;
      console.log(`${file}:${i + 1}  ${leak}`);
    }
  });
}
console.log(hits ? `\n${hits} finding(s). Remove them before you commit.` : `OK: ${files.length} files, no secrets or personal data.`);
process.exitCode = hits ? 1 : 0;
