// Exports of a design, with no extra package:
// - ZIP: the PNG files numbered in order (01.png, 02.png…) + caption.txt. For Instagram and any network.
// - PDF: one full-bleed page per slide, made by Chromium. LinkedIn shows a PDF as a native carousel.
// - Cloud folder: the same files copied to a folder that Drive / OneDrive / iCloud sync to the phone.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { withPage } from './engine/browser.js';
import { campaignDir, getConfig, getDesign, renderFile } from './store.js';

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
export function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of buf) c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Minimal ZIP writer (deflate). Entry names are plain ASCII file names. */
export function makeZip(files: { name: string; data: Buffer }[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const packed = zlib.deflateRawSync(f.data);
    const crc = crc32(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(0, 10); local.writeUInt32LE(crc, 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(20, 6); head.writeUInt16LE(0x0800, 8); head.writeUInt16LE(8, 10);
    head.writeUInt32LE(0, 12); head.writeUInt32LE(crc, 16); head.writeUInt32LE(packed.length, 20); head.writeUInt32LE(f.data.length, 24);
    head.writeUInt16LE(name.length, 28); head.writeUInt32LE(offset, 42);
    parts.push(local, name, packed);
    central.push(head, name);
    offset += local.length + name.length + packed.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

export interface ExportFiles { pngs: { name: string; file: string }[]; caption: string }

/** The rendered PNGs of a design in order, and its caption. Fails if a slide is not rendered yet. */
export function designFiles(campaign: string, design: string): ExportFiles {
  const { design: d } = getDesign(campaign, design);
  const pngs = d.slides.map((_, i) => {
    const file = renderFile(campaign, design, i + 1);
    if (!fs.existsSync(file)) throw new Error(`Slide ${i + 1} is not rendered yet: render the design first`);
    return { name: `${String(i + 1).padStart(2, '0')}.png`, file };
  });
  return { pngs, caption: d.caption ?? '' };
}

const exportsDir = (campaign: string): string => {
  const dir = path.join(campaignDir(campaign), 'exports');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

export function exportZip(campaign: string, design: string): string {
  const { pngs, caption } = designFiles(campaign, design);
  const files = pngs.map((p) => ({ name: p.name, data: fs.readFileSync(p.file) }));
  if (caption.trim()) files.push({ name: 'caption.txt', data: Buffer.from(caption, 'utf8') });
  const out = path.join(exportsDir(campaign), `${campaign}-${design}.zip`);
  fs.writeFileSync(out, makeZip(files));
  return out;
}

export async function exportPdf(campaign: string, design: string): Promise<string> {
  const { pngs } = designFiles(campaign, design);
  const first = fs.readFileSync(pngs[0]?.file ?? '');
  const w = first.readUInt32BE(16), h = first.readUInt32BE(20);
  const imgs = pngs.map((p) => `<img src="data:image/png;base64,${fs.readFileSync(p.file).toString('base64')}">`).join('');
  const html = `<!DOCTYPE html><html><head><style>@page { size: ${w}px ${h}px; margin: 0 } html, body { margin: 0 } img { display: block; width: ${w}px; height: ${h}px; break-after: page }</style></head><body>${imgs}</body></html>`;
  const out = path.join(exportsDir(campaign), `${campaign}-${design}.pdf`);
  await withPage(async (page) => {
    await page.setJavaScriptEnabled(false);
    await page.setContent(html, { waitUntil: 'load' });
    await page.pdf({ path: out, width: `${w}px`, height: `${h}px`, printBackground: true, pageRanges: `1-${pngs.length}` });
  });
  return out;
}

/** Copy the PNGs and caption.txt to the cloud folder of the config (synced to the phone by Drive / OneDrive / iCloud). */
export function exportToCloud(campaign: string, design: string): string {
  const folder = getConfig().exportFolder;
  if (!folder) throw new Error('No cloud folder yet. Set it with set_export_folder (for example a OneDrive or Google Drive folder).');
  if (!fs.existsSync(folder)) throw new Error(`The cloud folder does not exist: ${folder}`);
  const { pngs, caption } = designFiles(campaign, design);
  const dest = path.join(folder, `${new Date().toISOString().slice(0, 10)}-${campaign}-${design}`);
  fs.mkdirSync(dest, { recursive: true });
  for (const p of pngs) fs.copyFileSync(p.file, path.join(dest, p.name));
  if (caption.trim()) fs.writeFileSync(path.join(dest, 'caption.txt'), caption);
  return dest;
}
