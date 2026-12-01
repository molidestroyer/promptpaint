// One shared headless browser for every render. Opening a new browser for each
// image (as the old engine did) cost 1-2 s per image.
// We use the Chrome or Edge that is already on the computer, so the install does
// not download a 150 MB browser. Set PROMPTPAINT_CHROME to use another one.
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const CANDIDATES = {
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

export function findBrowser() {
  const list = [process.env.PROMPTPAINT_CHROME, ...(CANDIDATES[process.platform] || CANDIDATES.linux)];
  const hit = list.find((p) => p && fs.existsSync(p));
  if (!hit) {
    throw new Error('Chrome or Edge not found. Install Google Chrome, or set PROMPTPAINT_CHROME to the browser file.');
  }
  return hit;
}

let _browser = null;   // a Promise<Browser>: callers at the same time share one launch

export async function getBrowser() {
  if (_browser) {
    const b = await _browser.catch(() => null);
    if (b && b.connected) return b;
  }
  _browser = puppeteer.launch({
    executablePath: findBrowser(),
    headless: true,
    // The Chromium sandbox stays ON: components come from other people.
    // Only a Linux container that runs as root needs PROMPTPAINT_NO_SANDBOX=1.
    args: [
      '--disable-gpu', '--disable-dev-shm-usage', '--hide-scrollbars', '--mute-audio',
      ...(process.env.PROMPTPAINT_NO_SANDBOX === '1' ? ['--no-sandbox'] : []),
    ],
  });
  return _browser;
}

export async function closeBrowser() {
  const p = _browser;
  _browser = null;
  const b = p && await p.catch(() => null);
  if (b) await b.close().catch(() => {});
}

// Chromium sometimes dies when the computer is very busy ("Target closed").
// It is temporary: try one more time with a new browser.
export function isBrowserCrash(e) {
  return /Target closed|Session closed|Connection closed|detached|timed out/i.test(String(e && e.message));
}

export async function withPage(fn) {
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
