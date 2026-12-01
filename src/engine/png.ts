// Minimal PNG decoder for the screenshots of Chromium (8-bit RGB or RGBA, not interlaced).
// The design review uses it to read the real pixels behind a text, also on gradients and photos.
import zlib from 'node:zlib';

export interface Pixels { width: number; height: number; channels: number; data: Uint8Array }

export function decodePng(buf: Buffer): Pixels {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('Not a PNG');
  let pos = 8, width = 0, height = 0, channels = 0;
  const idat: Buffer[] = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const depth = body[8], color = body[9], interlace = body[12];
      if (depth !== 8 || interlace !== 0 || (color !== 2 && color !== 6)) throw new Error('Unsupported PNG');
      channels = color === 6 ? 4 : 3;
    } else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)] ?? 0;
    const src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[dst + x - channels] ?? 0 : 0;
      const b = y > 0 ? out[dst - stride + x] ?? 0 : 0;
      const c = x >= channels && y > 0 ? out[dst - stride + x - channels] ?? 0 : 0;
      const v = raw[src + x] ?? 0;
      let p: number;
      if (filter === 0) p = v;
      else if (filter === 1) p = v + a;
      else if (filter === 2) p = v + b;
      else if (filter === 3) p = v + ((a + b) >> 1);
      else {
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
        p = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      out[dst + x] = p & 0xff;
    }
  }
  return { width, height, channels, data: out };
}

/** Mean color of the pixels. */
export function meanColor(px: Pixels): [number, number, number] {
  let r = 0, g = 0, b = 0;
  const n = px.width * px.height;
  for (let i = 0; i < n; i++) {
    const o = i * px.channels;
    r += px.data[o] ?? 0; g += px.data[o + 1] ?? 0; b += px.data[o + 2] ?? 0;
  }
  return n ? [r / n, g / n, b / n] : [0, 0, 0];
}
