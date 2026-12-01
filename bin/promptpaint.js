#!/usr/bin/env node
// Small start file: the program is TypeScript, built to dist/ by `npm run build`.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const entry = new URL('../dist/src/cli.js', import.meta.url);
if (!existsSync(fileURLToPath(entry))) {
  console.error('promptpaint is not built yet. Run: npm install (it builds), or npm run build');
  process.exit(1);
}
const { run } = await import(entry.href);
await run(process.argv.slice(2));
