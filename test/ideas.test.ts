// Ready prompts: the cookbook of the start guide and the Ideas of the editor (one source, English and Spanish).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGS } from '../src/web/client/i18n.js';
import { cookbook, editorIdeas, ideasTarget, type IdeaContext } from '../src/web/client/ideas.js';
import { welcomeHtml } from '../src/welcome.js';

const CTX: IdeaContext = { campaign: 'Summer sale', design: 'v2', slides: 1, problems: 0, hasLogo: true, manual: false, format: '4:5' };

test('cookbook: the same recipes in every language, each one names promptpaint and has a part to fill in', () => {
  const en = cookbook('en');
  assert.ok(en.length >= 6);
  for (const l of LANGS) {
    const list = cookbook(l);
    assert.equal(list.length, en.length, `${l}: as many recipes as English`);
    for (const r of list) {
      assert.ok(r.title.trim() && r.when.trim() && r.prompt.trim());
      assert.match(r.prompt, /promptpaint/, `${l}: "${r.title}" names promptpaint, so the AI uses the right tool`);
    }
    assert.ok(list.filter((r) => /\[[^\]]+\]/.test(r.prompt)).length >= 5, `${l}: most recipes have a [part to fill in]`);
  }
});

test('editor ideas: every prompt names the campaign and the design; problems first; carousel or not; no logo', () => {
  for (const l of LANGS) {
    const base = editorIdeas(CTX, l);
    assert.ok(base.every((r) => r.prompt.includes('"Summer sale"') && r.prompt.includes('v2')), `${l}: names campaign and design`);
    assert.equal(editorIdeas({ ...CTX, problems: 2 }, l)[0]?.prompt.includes('Summer sale'), true);
    assert.ok(editorIdeas({ ...CTX, problems: 2 }, l).length === base.length + 1);
    assert.ok(editorIdeas({ ...CTX, manual: true }, l).length === base.length + 1);
    assert.ok(editorIdeas({ ...CTX, hasLogo: false }, l).some((r) => !r.prompt.includes('Summer sale') && /logo/i.test(r.prompt)));
  }
  assert.ok(editorIdeas(CTX, 'en').some((r) => /into a 4-slide carousel/.test(r.prompt)));
  assert.ok(editorIdeas({ ...CTX, slides: 5 }, 'en').some((r) => /first slide hook/.test(r.prompt)));
  assert.match(editorIdeas({ ...CTX, problems: 3 }, 'en')[0]?.title ?? '', /review/);
  assert.equal(editorIdeas(CTX, 'es')[0]?.prompt.startsWith('En promptpaint, campaña "Summer sale", diseño v2: '), true);
});

test('editor ideas: about the chosen version, slide and part', () => {
  const ctx: IdeaContext = { ...CTX, slides: 4, slide: 2, label: 'Black version', part: { name: 'Title', text: 'Big summer sale' } };
  for (const l of LANGS) {
    const list = editorIdeas(ctx, l);
    assert.match(list[0]?.prompt ?? '', /"Title"/, `${l}: the chosen part comes first`);
    assert.match(list[0]?.prompt ?? '', /Big summer sale/);
    assert.match(list[0]?.prompt ?? '', /\[[^\]]+\]/, `${l}: a part to fill in`);
    assert.ok(list.every((r) => !r.prompt.includes('Summer sale') || r.prompt.includes('"Black version"')), `${l}: names the version`);
    assert.ok(list.some((r) => /icon/i.test(r.title)), `${l}: an icon idea`);
  }
  assert.match(editorIdeas(ctx, 'en')[0]?.prompt ?? '', /design v2 \("Black version"\), slide 2 of 4: /);
  assert.ok(editorIdeas(ctx, 'en').some((r) => /caption/.test(r.prompt) && !/slide 2 of 4/.test(r.prompt)), 'the caption is about the whole design');
  assert.equal(ideasTarget(ctx, 'en'), 'Campaign "Summer sale" · v2 ("Black version") · slide 2 of 4 · Title');
  assert.equal(ideasTarget(CTX, 'es'), 'Campaña "Summer sale" · v2');
});

test('start guide: the cookbook with a Copy button per recipe, texts escaped', () => {
  for (const l of LANGS) {
    const html = /<main lang="(\w+)"[\s\S]*?<\/main>/g;
    const mains = [...welcomeHtml({ lang: 'en', apps: [] }).matchAll(html)];
    const mine = mains.find((m) => m[1] === l)?.[0] ?? '';
    assert.equal((mine.match(/<li class="recipe">/g) ?? []).length, cookbook(l).length);
    assert.equal((mine.match(/<li class="step">/g) ?? []).length, 2, 'still two steps');
  }
  const en = welcomeHtml({ lang: 'en', apps: [] });
  assert.match(en, /Cookbook: ideas to ask for/);
  assert.match(en, /data-copy="Use the promptpaint gallery template \[OFR-009\] for \[your offer\]."/);
  assert.match(welcomeHtml({ lang: 'es', apps: [] }), /data-copy="Hazme con promptpaint un post como esta imagen/);
});

test('start guide: both languages in one page, opened in the installer language, with a switch', () => {
  for (const l of LANGS) {
    const html = welcomeHtml({ lang: l, apps: ['Claude'] });
    assert.match(html, new RegExp(`<html lang="${l}" data-lang="${l}">`));
    assert.match(html, /<main lang="en"[\s\S]*Cookbook: ideas to ask for[\s\S]*<main lang="es"[\s\S]*Recetario: ideas para pedir/);
    assert.match(html, /Connected to<\/span><span class="chip">Claude[\s\S]*Conectado a<\/span><span class="chip">Claude/);
    assert.match(html, new RegExp(`data-lang="${l}" aria-pressed="true"`));
    assert.match(html, /html\[data-lang="en"\] main\[lang="es"\]/, 'only one language shows');
    assert.match(html, /Create my logo[\s\S]*Crear mi logo/);
  }
});
