// Languages of the editor: English is the main language and the fallback, Spanish a translation.
// No key may be missing in any language, and every key the editor uses must exist.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { LANGS, pickLang, TEXT, translate } from '../src/web/client/i18n.js';
import { contentSummary, designTag, fieldLabel, layerLabel } from '../src/web/client/labels.js';
import { PKG_ROOT } from '../src/paths.js';

const placeholders = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '').sort();

test('i18n: every language has the same keys, no empty text, the same {placeholders}', () => {
  const en = TEXT.en as Record<string, string>;
  for (const l of LANGS) {
    const words = TEXT[l] as Record<string, string>;
    assert.deepEqual(Object.keys(words).sort(), Object.keys(en).sort(), `${l}: same keys as English`);
    for (const [k, v] of Object.entries(words)) {
      assert.ok(v.trim(), `${l}.${k} is empty`);
      assert.deepEqual(placeholders(v), placeholders(en[k] ?? ''), `${l}.${k}: same placeholders`);
    }
  }
});

test('i18n: every key used by the editor page and code exists in English', () => {
  const html = fs.readFileSync(path.join(PKG_ROOT, 'src', 'web', 'editor.html'), 'utf8');
  const code = fs.readFileSync(path.join(PKG_ROOT, 'src', 'web', 'client', 'editor.ts'), 'utf8');
  const used = new Set([
    ...[...html.matchAll(/data-i18n(?:-title)?="(\w+)"/g)].map((m) => m[1] ?? ''),
    ...[...code.matchAll(/\bt\('(\w+)'\)/g)].map((m) => m[1] ?? ''),
  ]);
  const missing = [...used].filter((k) => !(k in TEXT.en));
  assert.deepEqual(missing, []);
  assert.ok(used.size > 100);
});

test('i18n: English by default; the saved choice, then the browser languages', () => {
  assert.equal(pickLang(null, []), 'en');
  assert.equal(pickLang(null, ['de-DE', 'fr']), 'en', 'a language we do not have: English');
  assert.equal(pickLang(null, ['es-ES', 'en']), 'es');
  assert.equal(pickLang(null, ['de', 'es-MX']), 'es');
  assert.equal(pickLang('en', ['es-ES']), 'en', 'the choice of the person wins');
  assert.equal(pickLang('xx', ['es']), 'es', 'an unknown saved value is ignored');
  assert.equal(translate('es', 'render'), 'Exportar PNG');
  assert.equal(translate('es', 'no-such-key'), 'no-such-key');
});

test('i18n: names of parts, fields and versions in English never use Spanish words', () => {
  assert.equal(layerLabel('hero_image', '', 'en'), 'Hero image');
  assert.equal(layerLabel('text-2', 'Text 2', 'en'), 'Extra text 2');
  assert.equal(fieldLabel('oldPrice', 'Old price (crossed out)', 'en'), 'Old price');
  assert.equal(designTag({ createdAt: '2026-12-02T14:05:00Z', origin: 'ai' }, '4:5', 'en'), 'AI');
  assert.equal(designTag({ createdAt: '2026-12-02T14:05:00Z', origin: 'gallery' }, '4:5', 'en'), 'Gallery');
  assert.equal(contentSummary([{ slides: 5 }, { slides: 5, copyOf: 'v1' }], 'en'), '1 carousel (5 slides) · 2 versions');
});
