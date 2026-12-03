// Icons (Lucide, ISC): icon:<name>[:<color>] in any image value, search in English and Spanish, safe SVG only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { composeSlide } from '../src/engine/index.js';
import { iconColor, iconCount, iconSvg, parseIconRef, resolveIconRef, searchIcons } from '../src/engine/icons.js';
import { ASSETS_DIR } from '../src/paths.js';

const SKIN = { name: 'Shop', colors: { accent: '#0ea5e9', primary: '#123456', background: '#ffffff' } };

test('icons: the Lucide set ships with its license; only drawing elements', () => {
  assert.ok(iconCount() > 1000);
  assert.match(fs.readFileSync(path.join(ASSETS_DIR, 'icons', 'LICENSE-lucide.txt'), 'utf8'), /ISC License/);
  const all = JSON.parse(fs.readFileSync(path.join(ASSETS_DIR, 'icons', 'lucide.json'), 'utf8')) as { icons: Record<string, string> };
  for (const [name, inner] of Object.entries(all.icons)) {
    assert.doesNotMatch(inner, /<(script|style|a|image|use|foreign)|\bon[a-z]+=|href|url\(/i, name);
  }
});

test('icons: references, colors from the brand, bad values give nothing', () => {
  assert.deepEqual(parseIconRef('icon:truck'), { name: 'truck', color: 'accent' });
  assert.deepEqual(parseIconRef('icon:truck:primary'), { name: 'truck', color: 'primary' });
  assert.deepEqual(parseIconRef('icon:truck:#ff0000'), { name: 'truck', color: '#ff0000' });
  assert.equal(parseIconRef('icon:../x'), null);
  assert.equal(parseIconRef('icon:truck:red;}</style>'), null);
  assert.equal(iconColor('primary', SKIN), '#123456');
  assert.equal(iconColor('nothing', SKIN), iconColor('accent', SKIN));
  assert.match(iconSvg('star', '#0ea5e9'), /^<svg [^>]*stroke="#0ea5e9"[^>]*><path /);
  assert.equal(iconSvg('star', 'red"/><script>'), '', 'only hex colors');
  assert.equal(iconSvg('no-such-icon', '#000000'), '');
  const uri = resolveIconRef('icon:star:primary', SKIN);
  assert.match(Buffer.from(uri.replace('data:image/svg+xml;base64,', ''), 'base64').toString(), /stroke="#123456"/);
  assert.equal(resolveIconRef('icon:nope', SKIN), '');
  assert.equal(resolveIconRef('/photo.jpg', SKIN), '/photo.jpg');
});

test('icons: search in English and Spanish; an empty search gives a start set', () => {
  assert.equal(searchIcons('star')[0], 'star');
  assert.ok(searchIcons('envío').includes('truck'));
  assert.ok(searchIcons('corazon').includes('heart'));
  assert.ok(searchIcons('').length >= 40);
  assert.deepEqual(searchIcons('zzqqxx'), []);
});

test('icons: in an extra picture and an image field, in the design colors', () => {
  const doc = composeSlide({
    component: 'offer-9x16', props: { name: 'Deal', image: 'icon:gift:primary' }, images: [{ src: 'icon:truck', x: 10, y: 10, w: 160 }],
    theme: { colors: { accent: '#16a34a' } },
  }, { skin: SKIN });
  const svgs = [...doc.html.matchAll(/data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/g)].map((m) => Buffer.from(m[1] ?? '', 'base64').toString());
  assert.ok(svgs.some((s) => s.includes('stroke="#123456"')), 'the photo field shows the icon in the primary color');
  assert.ok(svgs.some((s) => s.includes('stroke="#16a34a"')), 'the extra icon follows the design theme accent');
});
