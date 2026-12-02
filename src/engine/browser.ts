// One shared headless browser for every render. Opening a new browser for each
// image (as the old engine did) cost 1-2 s per image.
// We use the Chrome or Edge that is already on the computer, so the install does
// not download a 150 MB browser. Set PROMPTPAINT_CHROME to use another one.
import fs from 'node:fs';
import path from 'node:path';
import puppeteer, { type Browser, type Page } from 'puppeteer-core';

const CANDIDATES: Record<string, (string | undefined)[]> = {
  win32: [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
  ],
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ],
  linux: ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'],
};

export function findBrowser(): string {
  // An unset installer option can arrive as the text "${user_config.x}": ignore it.
  const custom = process.env.PROMPTPAINT_CHROME?.includes('${') ? undefined : process.env.PROMPTPAINT_CHROME;
  const list = [custom, ...(CANDIDATES[process.platform] ?? CANDIDATES.linux ?? [])];
  const hit = list.find((p): p is string => !!p && fs.existsSync(p));
  if (!hit) {
    throw new Error('Chrome or Edge not found. Install Google Chrome, or set PROMPTPAINT_CHROME to the browser file.');
  }
  return hit;
}

let browserPromise: Promise<Browser> | null = null;   // callers at the same time share one launch

export async function getBrowser(): Promise<Browser> {
  if (browserPromise) {
    const b = await browserPromise.catch(() => null);
    if (b && b.connected) return b;
  }
  browserPromise = puppeteer.launch({
    executablePath: findBrowser(),
    headless: true,
    // The Chromium sandbox stays ON: components come from other people.
    // Only a Linux container that runs as root (or CI) needs PROMPTPAINT_NO_SANDBOX=1.
    args: [
      '--disable-gpu', '--disable-dev-shm-usage', '--hide-scrollbars', '--mute-audio',
      ...(process.env.PROMPTPAINT_NO_SANDBOX === '1' ? ['--no-sandbox'] : []),
    ],
  });
  return browserPromise;
}

export async function closeBrowser(): Promise<void> {
  const p = browserPromise;
  browserPromise = null;
  const b = p && (await p.catch(() => null));
  if (b) await b.close().catch(() => {});
}

// Chromium sometimes dies when the computer is very busy ("Target closed").
// It is temporary: try one more time with a new browser.
export function isBrowserCrash(e: unknown): boolean {
  return /Target closed|Session closed|Connection closed|detached|timed out/i.test(String(e instanceof Error ? e.message : e));
}

// One page at a time. Headless Chromium can wait forever on a screenshot of a page that is
// not in front, and the editor and the AI can ask for renders at the same moment.
let queue: Promise<unknown> = Promise.resolve();

export function withPage<T>(fn: (page: Page) => Promise<T>): Promise<T> {
  const run = queue.then(() => onePage(fn), () => onePage(fn));
  queue = run.catch(() => undefined);
  return run;
}

async function onePage<T>(fn: (page: Page) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const page = await (await getBrowser()).newPage();
    try {
      return await fn(page);
    } catch (e) {
      if (attempt > 0 || !isBrowserCrash(e)) throw e;
      await closeBrowser();
    } finally {
      await page.close().catch(() => {});
    }
  }
}
