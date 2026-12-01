// Stops a commit or a pull request that contains a secret or personal data.
// It reads every file that git tracks (or will track) and fails on a match.
//   node scripts/scan-secrets.js
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const RULES = [
  ['API key or token', /\b(sk-[A-Za-z0-9_-]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AIza[0-9A-Za-z_-]{35}|xox[abpr]-[A-Za-z0-9-]{10,})\b/],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['Telegram bot token', /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/],
  ['secret in an assignment', /\b(api[_-]?key|secret|password|token)\b\s*[:=]\s*["'][^"'\s]{12,}["']/i],
  ['email address', /\b[A-Za-z0-9._%+-]+@(?!example\.)[A-Za-z0-9.-]+\.[a-z]{2,}\b/i],
  ['path of a personal folder', /\b[A-Z]:[\\/]+Users[\\/]+(?!Public\b)[^\\/\s"']+|\/home\/(?!runner\b)[a-z][^/\s"']*|\/Users\/(?!Shared\b)[A-Za-z][^/\s"']*/],
];
// Files where a match is expected (this file holds the patterns).
const SKIP = new Set(['scripts/scan-secrets.js', 'package-lock.json']);
const ALLOW_EMAIL = /noreply@(anthropic\.com|github\.com)|@users\.noreply\.github\.com/;

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
  .split('\n').filter((f) => f && !SKIP.has(f) && fs.existsSync(f));

let hits = 0;
for (const file of files) {
  const buf = fs.readFileSync(file);
  if (buf.includes(0)) continue;   // binary file
  buf.toString('utf8').split('\n').forEach((line, i) => {
    for (const [what, re] of RULES) {
      const m = line.match(re);
      if (!m || (what === 'email address' && ALLOW_EMAIL.test(m[0]))) continue;
      hits++;
      console.log(`${file}:${i + 1}  ${what}: ${m[0].slice(0, 12)}…`);
    }
  });
}
console.log(hits ? `\n${hits} finding(s). Remove them before you commit.` : `OK: ${files.length} files, no secrets or personal data.`);
process.exitCode = hits ? 1 : 0;
