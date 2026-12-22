// Browser code of the visual editor. Compiled by tsc to dist/src/web/client/editor.js and loaded as a module,
// with the small pure modules next to it and the CSS builders of the engine (style.ts, theme.ts).
//
// How it stays fast: the slide preview is an <iframe> that can run no code (sandbox without scripts).
// The editor reaches into it (same origin) to measure the parts, to draw moves, styles and brand colors
// live with the same CSS functions as the PNG, and to edit a text in place. The server only saves:
// there is no headless-browser round trip while you edit. "Export PNG" renders the real images.
import type { Campaign, Design, ExtraText, FieldStyle, LayerAdjust, Skin, Slide, ThemeOverride } from '../../types.js';
import { adjustCss, fieldStyleCss, fontImportCss, mergeTheme, usedFonts, COLOR_TOKENS } from '../../engine/style.js';
import { contrast, luminance, parseHex, themeFromSkin } from '../../engine/theme.js';
import { History } from './history.js';
import { snapAngle, snapMove, snapTargets, type Rect } from './snap.js';
import { charsLeft, htmlToValue } from './rich.js';
import { contentSummary, day, designTag, fieldLabel, formatName, layerLabel, clock } from './labels.js';
import { LANG_NAMES, LANGS, pickLang, translate, type Lang } from './i18n.js';
import { describeChanges } from './diff.js';
import * as Crop from './crop.js';
import { editorIdeas, ideasTarget, type IdeaContext } from './ideas.js';
import type { DesignRow, LibraryRow as CampaignRow } from '../../library.js';

/** A campaign as the editor server sends it: plus the slides whose PNG is out of date, per design. */
type CampaignView = Campaign & { stale?: Record<string, number[]> };
interface Brand { name: string; colors: NonNullable<Skin['colors']>; fonts: NonNullable<Skin['fonts']>; logo?: string }
interface State {
  campaigns: CampaignRow[]; skin: string | null; brand: Brand; fonts: string[]; support: { url: string } | null;
  update: { current: string; latest: string; url: string; notes: { en: string; es: string }; kind: 'installer' | 'git' | 'mcpb' } | null; cloud: boolean;
  /** Every saved brand (a designer can keep one per client) and the version of promptpaint. */
  brands: { slug: string; name: string }[]; version: string;
  /** "Share online" is on (a public link through the tunnel). */
  online: boolean;
}
interface Param { key: string; label: string; type?: 'text' | 'image'; max?: number }
interface CompInfo { name: string; format: string; params: Param[] }
interface Layer { id: string; name: string; el: HTMLElement; rect: Rect; visible: boolean; fields: HTMLElement[] }
interface Snapshot { slides: Slide[]; theme: ThemeOverride | null }
type Tab = 'edit' | 'brand' | 'layers' | 'share';
type Scope = 'slide' | 'design' | 'brand';

const LANG_KEY = 'pp-lang';
const savedLang = ((): string | null => { try { return localStorage.getItem(LANG_KEY); } catch { return null; } })();
const lang: Lang = pickLang(savedLang, navigator.languages?.length ? navigator.languages : [navigator.language]);
const t = (k: string): string => translate(lang, k);

const SIZES: Record<string, [number, number]> = { '9:16': [1080, 1920], '4:5': [1080, 1350], '1:1': [1080, 1080], '16:9': [1920, 1080] };
const token = document.querySelector<HTMLMetaElement>('meta[name="pp-token"]')?.content ?? '';
const $ = <T extends HTMLElement>(id: string): T => {
  const e = document.getElementById(id);
  if (!e) throw new Error(`#${id} missing`);
  return e as T;
};
const enc = encodeURIComponent;

async function api<T>(url: string, init: RequestInit = {}): Promise<T> {
  // The last AI change this view knows: the server refuses a change made on an older view (409).
  const base = design()?.aiEditAt ?? '';
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', 'X-PP-Token': token, ...(designId ? { 'X-PP-Base': base } : {}), ...(init.headers ?? {}) } });
  const data = (await res.json()) as T & { error?: string; conflict?: boolean };
  if (res.status === 409 && data.conflict) {
    showConflict(() => api<T>(url, init));
    throw new Error(t('conflictShort'));
  }
  if (!res.ok) throw new Error(data.error ?? res.statusText);
  return data;
}

// ---------- state ----------
let state: State | null = null;
let comps: Record<string, CompInfo> = {};
let campaign: CampaignView | null = null;
let designId: string | null = null;
let slideNo = 1;
let lastUpdated = '';
let dragFrom = 0;
let tab: Tab = 'edit';
let scope: Scope = 'design';
let snapOn = true;

let canvas: HTMLDivElement | null = null;
let frame: HTMLIFrameElement | null = null;
let overlay: HTMLDivElement | null = null;
let doc: Document | null = null;
let scale = 1;
let size: [number, number] = [1080, 1080];
let layers: Layer[] = [];
let selected: string | null = null;
let editing: { el: HTMLElement; field: string; rich: boolean; before: string } | null = null;
let cropField: string | null = null;
let pending = 0;
let base: Snapshot | null = null;
const history = new History<Snapshot>();
let queue: Promise<unknown> = Promise.resolve();
/** After the next preview load: select this part and write on it (a text just added). */
let editAfterLoad: string | null = null;

const design = (): Design | undefined => (campaign && designId ? campaign.designs[designId] : undefined);
const slide = (): Slide | undefined => design()?.slides[slideNo - 1];
const comp = (): CompInfo | undefined => comps[slide()?.component ?? ''];
const adjustOf = (id: string): LayerAdjust => slide()?.adjust?.[id] ?? {};
const styleOf = (f: string): FieldStyle => slide()?.style?.[f] ?? {};
const basePath = (): string => `${enc(campaign?.slug ?? '')}/${enc(designId ?? '')}`;
const imgUrl = (n: number, extra = ''): string => `/api/image/${basePath()}/${n}?t=${enc(token)}${extra}`;
const snap = (): Snapshot => structuredClone({ slides: design()?.slides ?? [], theme: design()?.theme ?? null });
const brandSkin = (): Skin => ({ name: state?.brand.name ?? '', colors: state?.brand.colors ?? {}, fonts: state?.brand.fonts ?? {} });
const mergedSkin = (): Skin => mergeTheme(brandSkin(), design()?.theme, slide()?.theme);
const isImageField = (e: Element): boolean => e.getAttribute('data-pp-kind') === 'image';
const extraIndex = (e: Element): number | null => (e.hasAttribute('data-pp-extra') ? Number(e.getAttribute('data-pp-extra')) : null);
const issuesOf = (): { layer: string; kind: string; message: string }[] => design()?.review?.[String(slideNo)] ?? [];
/** Manifest labels carry hints for the AI in brackets: the person sees only the name. */
const shortLabel = (p: Param | undefined, fallback: string): string => fieldLabel(p?.key ?? fallback, p?.label, lang);
const rowOf = (slug: string | undefined): CampaignRow | undefined => state?.campaigns.find((c) => c.slug === slug);
const designRow = (id: string | null): DesignRow | undefined => rowOf(campaign?.slug)?.items.find((d) => d.id === id);
const visibleDesigns = (c: Campaign): string[] => Object.keys(c.designs).filter((id) => !c.designs[id]?.trashedAt && (!c.designs[id]?.archived || id === designId));
/** "v2 · Manual 15:20" */
function versionName(id: string, c: Campaign | null = campaign): string {
  const d = c?.designs[id];
  if (!d) return id;
  const fmt = (c?.slug === campaign?.slug ? designRow(id)?.format : undefined) ?? d.slides[0]?.format ?? comps[d.slides[0]?.component ?? '']?.format ?? '';
  return `${id} · ${designTag(d, fmt, lang)}`;
}

// ---------- small DOM helpers ----------
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, children: (Node | string)[] = []): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}
function button(label: string, onclick: () => void, extra: Partial<HTMLButtonElement> = {}): HTMLButtonElement {
  const b = el('button', { textContent: label, ...extra });
  b.onclick = (e) => { e.preventDefault(); onclick(); };
  return b;
}
function toast(msg: string): void {
  const x = $('toast');
  x.textContent = msg;
  x.classList.add('show');
  setTimeout(() => x.classList.remove('show'), 2600);
}
async function busy(btn: HTMLButtonElement, fn: () => Promise<void>): Promise<void> {
  btn.disabled = true;
  try { await fn(); } catch (e) { toast((e as Error).message); } finally { btn.disabled = false; }
}
const label = (text: string, ...children: Node[]): HTMLElement => el('div', {}, [el('label', { className: 'f', textContent: text }), ...children]);
function numberInput(value: number | undefined, placeholder: string, onLive: (v: number | null) => void, onCommit: (v: number | null) => void, step = 1): HTMLInputElement {
  const i = el('input', { type: 'number', step: String(step), placeholder, value: value == null ? '' : String(value) });
  const read = (): number | null => (i.value === '' || !Number.isFinite(Number(i.value)) ? null : Number(i.value));
  i.oninput = () => onLive(read());
  i.onchange = () => onCommit(read());
  return i;
}
function range(value: number, min: number, max: number, step: number, onLive: (v: number) => void, onCommit: (v: number) => void): HTMLInputElement {
  const r = el('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value) });
  r.oninput = () => onLive(Number(r.value));
  r.onchange = () => onCommit(Number(r.value));
  return r;
}

// ---------- the AI and the editor at the same time ----------
/** A bar over the slide: what the AI changed, with a way back. Stays until closed or the next change. */
function aiBar(text: string, details: string[], actions: [string, () => void, boolean?][]): void {
  const bar = $('aiBar');
  const close = button('✕', () => { bar.hidden = true; }, { className: 'icon', title: t('close') });
  bar.replaceChildren(
    el('span', { className: 'robot', textContent: '🤖' }),
    el('div', { className: 'msg' }, [el('b', { textContent: text }), ...(details.length ? [el('small', { textContent: details.join(' · ') })] : [])]),
    ...actions.map(([label, fn, primary]) => button(label, () => { bar.hidden = true; fn(); }, { className: primary ? 'primary' : '' })),
    close,
  );
  bar.hidden = false;
}

/** The AI changed the open design: say what, and offer to go back (one undo step). */
function showAiChange(before: Snapshot): void {
  const after = snap();
  const lines = describeChanges(before, after, lang, (component, key) => fieldLabel(key, comps[component]?.params.find((p) => p.key === key)?.label, lang));
  aiBar(t('aiChangedTitle').replace('{d}', designId ?? ''), lines, [[`↶ ${t('aiBack')}`, () => undo()], [t('aiKeep'), () => {}, true]]);
}

/** A change made while the AI changed the design was refused: show the AI version, offer to apply the change on top. */
let conflictShown = false;
function showConflict(retry: () => Promise<unknown>): void {
  if (conflictShown) return;
  conflictShown = true;
  void reopen().finally(() => {
    conflictShown = false;
    aiBar(t('conflictTitle'), [t('conflictHelp')], [
      [t('conflictApply'), () => void send(retry).then(reopen).then(() => toast(t('saved'))).catch((e: Error) => toast(e.message)), true],
      [t('aiKeep'), () => {}],
    ]);
  });
}

// ---------- saving ----------
function setSaving(on: boolean): void {
  pending += on ? 1 : -1;
  $('saving').textContent = pending > 0 ? t('saving') : `✓ ${t('savedLong')}`;
}

/** Send a change after the ones before it (they must reach the server in order). */
function send<T>(fn: () => Promise<T>): Promise<T> {
  setSaving(true);
  const p = queue.then(fn);
  queue = p.catch(() => undefined).finally(() => setSaving(false));
  return p;
}

async function sendPatch(patch: Record<string, unknown>, reload: boolean): Promise<void> {
  const n = slideNo;
  try {
    const c = await send(() => api<Campaign>(`/api/patch/${basePath()}/${n}`, { method: 'POST', body: JSON.stringify(patch) }));
    takeCampaign(c);
  } catch (e) {
    toast((e as Error).message);
    await reopen();
    return;
  }
  if (reload) loadFrame(); else applyLive();
  drawPanels();
}

function takeCampaign(c: CampaignView): void {
  campaign = c;
  lastUpdated = c.updatedAt ?? '';
  drawExport();
}

/** "Export PNG" shows a dot when the PNG is older than what you see. */
function drawExport(): void {
  const stale = !!designId && (campaign?.stale?.[designId]?.length ?? 0) > 0;
  const b = $('render');
  b.classList.toggle('stale', stale);
  b.title = stale ? `${t('renderHelp')}. ${t('staleHelp')}` : t('renderHelp');
}

/** Draw a change before it is saved (sliders, drags). The first one keeps the state for undo. */
function live(mutate: (s: Slide, d: Design) => void): void {
  const s = slide();
  const d = design();
  if (!s || !d) return;
  if (!base) base = snap();
  mutate(s, d);
  applyLive(false);
}

/** A finished change: one undo step, draw it, save it. */
function commit(patch: Record<string, unknown>, opts: { key?: string; reload?: boolean; mutate?: (s: Slide, d: Design) => void } = {}): void {
  const s = slide();
  const d = design();
  if (!s || !d) return;
  history.push(base ?? snap(), opts.key ?? '');
  base = null;
  opts.mutate?.(s, d);
  applyLive();
  drawUndo();
  void sendPatch(patch, !!opts.reload);
}

function setAdjust(id: string, a: LayerAdjust | null, s: Slide): void {
  s.adjust = { ...(s.adjust ?? {}) };
  if (a) s.adjust[id] = { ...(s.adjust[id] ?? {}), ...a };
  else delete s.adjust[id];
}
function setStyle(field: string, st: Partial<Record<keyof FieldStyle, unknown>> | null, s: Slide): void {
  s.style = { ...(s.style ?? {}) };
  if (!st) { delete s.style[field]; return; }
  const next: Record<string, unknown> = { ...(s.style[field] ?? {}) };
  for (const [k, v] of Object.entries(st)) { if (v === null || v === undefined || v === '') delete next[k]; else next[k] = v; }
  s.style[field] = next as FieldStyle;
}
const styleChange = (field: string, st: Partial<Record<keyof FieldStyle, unknown>>, key: string): void =>
  commit({ style: { [field]: st } }, { key, mutate: (s) => setStyle(field, st, s) });
const styleLive = (field: string, st: Partial<Record<keyof FieldStyle, unknown>>): void => live((s) => setStyle(field, st, s));
const adjustChange = (id: string, a: LayerAdjust, key: string): void => commit({ adjust: { [id]: a } }, { key, mutate: (s) => setAdjust(id, a, s) });

async function restore(to: Snapshot, msg: string): Promise<void> {
  try {
    const c = await send(() => api<Campaign>(`/api/restore/${basePath()}`, { method: 'POST', body: JSON.stringify(to) }));
    takeCampaign(c);
    if (slideNo > (design()?.slides.length ?? 1)) slideNo = 1;
    toast(msg);
    drawFilm();
    loadFrame();
    drawPanels();
  } catch (e) { toast((e as Error).message); }
  drawUndo();
}
function undo(): void {
  if (editing) return;
  const to = history.undo(snap());
  if (to) void restore(to, t('undone'));
}
function redo(): void {
  if (editing) return;
  const to = history.redo(snap());
  if (to) void restore(to, t('redone'));
}
function drawUndo(): void {
  $<HTMLButtonElement>('undo').disabled = !history.canUndo;
  $<HTMLButtonElement>('redo').disabled = !history.canRedo;
}

// ---------- updates ----------
/** The update bar: the new version, what is new, and "Update now" (no terminal, no GitHub page). */
function drawUpdate(u: NonNullable<State['update']>): void {
  const bar = $('update');
  const now = el('button', { className: 'primary', textContent: u.kind === 'mcpb' ? t('updateDownload') : t('updateNow') });
  now.onclick = () => {
    if (u.kind === 'mcpb') { window.open(u.url, '_blank', 'noopener'); return; }
    void busy(now, async () => {
      now.textContent = t('updating');
      const r = await api<{ started: boolean; kind: string; lines: string[] }>('/api/update', { method: 'POST' });
      bar.replaceChildren(el('span', { textContent: r.started ? t(r.kind === 'git' ? 'updateGitDone' : 'updateStarted') : r.lines.join(' ') }));
    });
  };
  const close = button('✕', () => bar.classList.remove('show'), { className: 'icon', title: t('close') });
  bar.replaceChildren(
    el('span', { className: 'grow' }, [
      el('b', { textContent: t('update').replace('{latest}', u.latest).replace('{current}', u.current) }),
      ...(u.notes[lang] ? [el('span', { className: 'notes', textContent: ` ${t('updateNew')} ${u.notes[lang]}` })] : []),
    ]),
    now,
    el('a', { href: u.url, target: '_blank', rel: 'noopener', textContent: t('updateMore') }),
    close,
  );
  bar.classList.add('show');
}

// ---------- campaigns ----------
async function loadState(): Promise<void> {
  state = await api<State>('/api/campaigns');
  drawLibrary();
  if (state.support) {
    $<HTMLAnchorElement>('supportLink').href = state.support.url;
    $('support').classList.add('show');
  }
  if (state.update) drawUpdate(state.update);
  $('cloud').hidden = !state.cloud;
  $('appVersion').textContent = t('versionLabel').replace('{v}', state.version);
  drawOnlinePill(state.online);
}

/** The campaigns of the brand you work for now; old campaigns without a brand show with every brand. */
const ofBrand = (c: CampaignRow): boolean => !c.skin || !state?.skin || c.skin === state.skin;

/** Make another brand (client) the active one: for the editor and for the AI. */
async function switchBrand(slug: string): Promise<void> {
  if (!state || slug === state.skin) return;
  await send(() => api('/api/use-skin', { method: 'POST', body: JSON.stringify({ slug }) }));
  toast(t('brandSwitched').replace('{n}', state.brands.find((b) => b.slug === slug)?.name ?? slug));
  if (campaign?.skin && campaign.skin !== slug) closeCampaignView();
  await loadState();
  if (campaign) await openCampaign(campaign.slug, true);
}

// ---------- library: campaigns → designs, archive, bin ----------
/** A small menu next to a "…" button. */
function popMenu(anchor: HTMLElement, items: [string, () => void, boolean?][]): void {
  document.querySelector('.menu')?.remove();
  const m = el('div', { className: 'menu' }, items.map(([text, fn, danger]) => {
    const b = button(text, () => { m.remove(); fn(); }, { className: danger ? 'danger' : '' });
    return b;
  }));
  const r = anchor.getBoundingClientRect();
  m.style.left = `${Math.min(r.left, innerWidth - 200)}px`;
  m.style.top = `${Math.min(r.bottom + 4, innerHeight - 40 * items.length - 10)}px`;
  document.body.append(m);
  setTimeout(() => document.addEventListener('pointerdown', function off(e) {
    if (!m.contains(e.target as Node)) { m.remove(); document.removeEventListener('pointerdown', off); }
  }), 0);
}
const dots = (fn: (b: HTMLElement) => void): HTMLButtonElement => {
  const b = el('button', { className: 'dots', textContent: '⋯', title: t('menu') });
  b.onclick = (e) => { e.stopPropagation(); fn(b); };
  return b;
};

/** A question in the page (never a browser dialog): resolves true on OK. */
function ask(text: string, okText: string, danger = false): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (v: boolean): void => { $('modal').classList.remove('show'); resolve(v); };
    $('dialog').replaceChildren(el('p', { textContent: text, className: 'ask' }),
      el('div', { className: 'row' }, [button(t('cancel'), () => done(false)), button(okText, () => done(true), { className: `primary${danger ? ' danger' : ''}` })]));
    $('modal').classList.add('show');
  });
}

/** Name (and description) form. Resolves null on cancel. */
function askName(title: string, name: string, desc?: string): Promise<{ name: string; desc: string } | null> {
  return new Promise((resolve) => {
    const n = el('input', { type: 'text', value: name, maxLength: 80 });
    const d = desc === undefined ? null : el('textarea', { value: desc, maxLength: 280 });
    const done = (ok: boolean): void => { $('modal').classList.remove('show'); resolve(ok ? { name: n.value, desc: d?.value ?? '' } : null); };
    n.onkeydown = (e) => { if (e.key === 'Enter') done(true); };
    $('dialog').replaceChildren(el('h2', { textContent: title }), label(t('nameLabel'), n), ...(d ? [label(t('descLabel'), d)] : []),
      el('div', { className: 'row' }, [button(t('cancel'), () => done(false)), button(t('ok'), () => done(true), { className: 'primary' })]));
    $('modal').classList.add('show');
    n.focus();
    n.select();
  });
}

async function campaignAction(slug: string, action: string, extra: Record<string, string> = {}, msg = ''): Promise<void> {
  try {
    const r = await send(() => api<{ campaigns: CampaignRow[]; open: string | null }>(`/api/campaign/${enc(slug)}`, { method: 'POST', body: JSON.stringify({ action, ...extra }) }));
    if (state) state.campaigns = r.campaigns;
    if (msg) toast(msg);
    if (r.open && (r.open !== slug || campaign?.slug === slug)) await openCampaign(r.open, r.open === slug);
    else if (!r.open && campaign?.slug === slug) closeCampaignView();
    else drawLibrary();
  } catch (e) { toast((e as Error).message); }
}

async function designAction(id: string, action: string, extra: Record<string, string> = {}, msg = ''): Promise<void> {
  if (!campaign) return;
  try {
    const r = await send(() => api<{ campaigns: CampaignRow[]; campaign: CampaignView; open: string | null }>(`/api/design/${enc(campaign?.slug ?? '')}/${enc(id)}`, { method: 'POST', body: JSON.stringify({ action, ...extra }) }));
    if (state) state.campaigns = r.campaigns;
    takeCampaign(r.campaign);
    if (msg) toast(msg);
    if (r.open && r.open !== designId) openDesign(r.open);
    else if (!r.open && id === designId) openDesign(visibleDesigns(r.campaign).pop() ?? null);
    else { drawTabs(); drawLibrary(); }
  } catch (e) { toast((e as Error).message); }
}

function closeCampaignView(): void {
  campaign = null;
  designId = null;
  history.clear();
  location.hash = '';
  drawLibrary(); drawTabs(); drawFilm(); loadFrame(); drawPanels(); drawUndo();
}

function campaignMenu(c: CampaignRow, b: HTMLElement): void {
  const items: [string, () => void, boolean?][] = [
    [`✎ ${t('renameDesc')}`, () => void askName(t('renameDesc'), c.title, c.description).then((v) => { if (v) void campaignAction(c.slug, 'info', { title: v.name, description: v.desc }); })],
    [`⧉ ${t('duplicateCampaign')}`, () => void campaignAction(c.slug, 'duplicate', {}, t('copyDone'))],
    c.archived
      ? [`↩ ${t('unarchive')}`, () => void campaignAction(c.slug, 'unarchive', {}, t('restoredDone'))]
      : [`🗄 ${t('archive')}`, () => void ask(t('archiveHelp').replace('{n}', c.title), t('archive')).then((ok) => { if (ok) void campaignAction(c.slug, 'archive', {}, t('archivedDone')); })],
    [`🗑 ${t('toBin')}`, () => void ask(t('confirmBin').replace('{n}', c.title), t('toBin'), true).then((ok) => { if (ok) void campaignAction(c.slug, 'trash', {}, t('binDone')); }), true],
  ];
  popMenu(b, items);
}

function designMenu(d: DesignRow, b: HTMLElement): void {
  const name = versionName(d.id);
  popMenu(b, [
    [`✎ ${t('rename')}`, () => void askName(t('versionName'), d.label ?? '').then((v) => { if (v) void designAction(d.id, 'rename', { label: v.name }); })],
    [`⧉ ${t('duplicateCampaign')}`, () => void designAction(d.id, 'copy', {}, t('copyDone'))],
    d.archived ? [`↩ ${t('unarchive')}`, () => void designAction(d.id, 'unarchive', {}, t('restoredDone'))] : [`🗄 ${t('archive')}`, () => void designAction(d.id, 'archive', {}, t('archivedDone'))],
    [`🗑 ${t('toBin')}`, () => void ask(t('confirmBin').replace('{n}', name), t('toBin'), true).then((ok) => { if (ok) void designAction(d.id, 'trash', {}, t('binDone')); }), true],
  ]);
}

/** Side bar: the brand, the campaigns (the open one shows its designs), archived ones and the bin. */
function drawLibrary(): void {
  if (!state) return;
  const skinBox = $('skin');
  skinBox.onclick = () => void showBrandHub();
  skinBox.title = t('openBrand');
  skinBox.replaceChildren(el('span', { textContent: '🎨' }), el('b', { textContent: state.skin ? state.brand.name || state.skin : t('none') }), el('small', { className: 'muted', textContent: t('skin') }));
  // A designer with several clients: one brand each, and the side bar shows the campaigns of the chosen one.
  const clients = $<HTMLSelectElement>('clientSel');
  $('clientBox').hidden = state.brands.length < 2;
  $('clientBox').title = t('clientBrandHelp');
  clients.replaceChildren(...state.brands.map((b) => el('option', { value: b.slug, textContent: b.name, selected: b.slug === state?.skin })));
  clients.onchange = () => void switchBrand(clients.value).catch((e: Error) => toast(e.message));
  const live = state.campaigns.filter((c) => !c.trashedAt && ofBrand(c));
  const card = (c: CampaignRow): HTMLElement => {
    const open = campaign?.slug === c.slug;
    const items = c.items.filter((d) => !d.trashedAt);
    const head = el('div', { className: 'head' }, [
      el('div', {}, [
        el('b', { textContent: c.title }),
        el('div', { className: 'meta', textContent: `${day(c.updatedAt, lang)} · ${contentSummary(items.filter((d) => !d.archived), lang)}` }),
        c.description ? el('div', { className: 'desc', textContent: c.description }) : '',
      ]),
      dots((b) => campaignMenu(c, b)),
    ]);
    head.onclick = () => void openCampaign(c.slug, open);
    const box = el('div', { className: `camp${open ? ' open' : ''}` }, [head]);
    if (c.archived) box.append(el('div', { className: 'acts' }, [button(`↩ ${t('restore')}`, () => void campaignAction(c.slug, 'unarchive', {}, t('restoredDone')))]));
    if (open && items.length) {
      const v = Date.now();
      box.append(el('div', { className: 'dlist' }, items.map((d) => {
        let mini: HTMLElement = el('div', { className: 'mini' });
        if (d.hasPng) {
          const img = el('img', { className: 'mini', alt: '', src: `/api/image/${enc(c.slug)}/${enc(d.id)}/1?t=${enc(token)}&v=${v}` });
          img.onerror = () => img.replaceWith(el('div', { className: 'mini' }));
          mini = img;
        }
        const size = d.slides > 1 ? t('slidesShort').replace('{n}', String(d.slides)) : t('slide1');
        const row = el('div', { className: `drow${d.id === designId ? ' on' : ''}${d.archived ? ' off' : ''}`, title: d.title }, [
          mini,
          el('div', {}, [el('b', { textContent: versionName(d.id) }), el('small', { textContent: `${formatName(d.format, lang)} ${d.format} · ${size}${d.archived ? ` · ${t('archivedTag')}` : ''}` })]),
          dots((b) => designMenu(d, b)),
        ]);
        row.onclick = () => openDesign(d.id);
        return row;
      })));
    }
    return box;
  };
  $('campaigns').replaceChildren(...live.filter((c) => !c.archived).map(card));
  const archived = live.filter((c) => c.archived);
  $('archivedTitle').textContent = `${t('archived')} (${archived.length})`;
  $('archived').replaceChildren(...archived.map(card));
  $('archivedBox').hidden = !archived.length;
  // Bin: whole campaigns and single designs.
  const binRows: HTMLElement[] = [];
  for (const c of state.campaigns.filter(ofBrand)) {
    if (c.trashedAt) {
      binRows.push(el('div', { className: 'bin' }, [el('span', { textContent: c.title, title: day(c.trashedAt, lang) }),
        button(t('restore'), () => void campaignAction(c.slug, 'untrash', {}, t('restoredDone'))),
        button('✕', () => void ask(t('confirmForever').replace('{n}', c.title), t('deleteForever'), true).then((ok) => { if (ok) void campaignAction(c.slug, 'delete', {}, t('deletedDone')); }), { className: 'danger', title: t('deleteForever') })]));
      continue;
    }
    for (const d of c.items.filter((x) => x.trashedAt)) {
      const name = `${c.title} › ${d.id}${d.label ? ` · ${d.label}` : ''}`;
      const act = async (action: string, msg: string): Promise<void> => {
        if (campaign?.slug !== c.slug) await openCampaign(c.slug);
        await designAction(d.id, action, {}, msg);
      };
      binRows.push(el('div', { className: 'bin' }, [el('span', { textContent: name, title: day(d.trashedAt ?? '', lang) }),
        button(t('restore'), () => void act('untrash', t('restoredDone'))),
        button('✕', () => void ask(t('confirmForever').replace('{n}', name), t('deleteForever'), true).then((ok) => { if (ok) void act('delete', t('deletedDone')); }), { className: 'danger', title: t('deleteForever') })]));
    }
  }
  $('binTitle').textContent = `🗑 ${t('bin')} (${binRows.length})`;
  $('bin').replaceChildren(...binRows);
  $('binBox').hidden = !binRows.length;
}

async function openCampaign(slug: string, keepPosition = false): Promise<void> {
  const changedCampaign = campaign?.slug !== slug;
  const view = await api<CampaignView>(`/api/campaigns/${enc(slug)}`);
  // A link to a campaign of another client: work for that client (the colors the editor draws are the brand's).
  if (view.skin && state && view.skin !== state.skin && state.brands.some((b) => b.slug === view.skin)) {
    await send(() => api('/api/use-skin', { method: 'POST', body: JSON.stringify({ slug: view.skin }) }));
    toast(t('brandSwitched').replace('{n}', state.brands.find((b) => b.slug === view.skin)?.name ?? view.skin ?? ''));
  }
  takeCampaign(view);
  location.hash = `c=${enc(slug)}`;
  const ids = campaign ? visibleDesigns(campaign) : [];
  if (!keepPosition || !designId || !campaign?.designs[designId] || campaign.designs[designId]?.trashedAt) designId = ids[ids.length - 1] ?? null;
  if (!keepPosition || slideNo > (design()?.slides.length ?? 1)) slideNo = 1;
  if (changedCampaign) { history.clear(); selected = null; }
  await loadState();
  drawTabs();
  drawFilm();
  drawCaption();
  loadFrame();
  drawPanels();
  drawUndo();
}
const reopen = (): Promise<void> => (campaign ? openCampaign(campaign.slug, true) : Promise.resolve());

function openDesign(id: string | null): void {
  finishEdit(true);
  designId = id;
  slideNo = 1;
  selected = null;
  cropField = null;
  history.clear();
  drawUndo(); drawTabs(); drawFilm(); drawCaption(); loadFrame(); drawPanels(); drawLibrary(); drawExport();
}

/** Version tabs: "v1 · IA", "v2 · Manual 15:20"; the tooltip says when and how it was made. */
function drawTabs(): void {
  const ids = campaign ? visibleDesigns(campaign) : [];
  $('designs').replaceChildren(...ids.map((id) => {
    const d = campaign?.designs[id];
    const [vid, ...rest] = versionName(id).split(' · ');
    const b = el('button', { className: id === designId ? 'primary' : '' }, [vid ?? id, el('small', { textContent: rest.length ? ` · ${rest.join(' · ')}` : '' })]);
    if (d) {
      const from = d.copyOf ? t('copyOf').replace('{d}', d.copyOf) : d.variantOf ? `${d.variantOf} →` : '';
      b.title = [`${day(d.createdAt, lang)} ${clock(d.createdAt)}`, from, d.note ?? ''].filter(Boolean).join(' · ');
    }
    b.onclick = () => { if (id !== designId) openDesign(id); };
    return b;
  }));
  $('vbar').hidden = !design();
  $('swipeBtn').hidden = (design()?.slides.length ?? 0) < 2;
}

function goSlide(n: number): void {
  const total = design()?.slides.length ?? 1;
  if (n < 1 || n > total || n === slideNo) return;
  finishEdit(true);
  slideNo = n;
  selected = null;
  cropField = null;
  drawFilm();
  loadFrame();
  drawPanels();
}

// Filmstrip: the slides of the design, and "+" for a new one. Drag one onto another to change the order.
function drawFilm(): void {
  const d = design();
  if (!d) { $('film').replaceChildren(); return; }
  const v = Date.now();
  const many = d.slides.length > 1;
  const thumbs = d.slides.map((_, i) => {
    const n = i + 1;
    const dup = el('button', { className: 'dup', textContent: '⧉', title: t('duplicate') });
    dup.onclick = (e) => { e.stopPropagation(); void duplicate(n, dup); };
    const del = el('button', { className: 'del', textContent: '🗑', title: t('removeSlide') });
    del.onclick = (e) => { e.stopPropagation(); void removeSlideNo(n, del); };
    const th = el('div', { className: `thumb${n === slideNo ? ' on' : ''}`, draggable: many }, [thumbImg(n, v), el('b', { textContent: String(n) }), dup, ...(many ? [del] : [])]);
    th.onclick = () => goSlide(n);
    th.ondragstart = () => { dragFrom = n; };
    th.ondragover = (e) => { if (!dragFrom) return; e.preventDefault(); th.classList.add('drag-over'); };
    th.ondragleave = () => th.classList.remove('drag-over');
    th.ondrop = (e) => {
      e.preventDefault();
      th.classList.remove('drag-over');
      const from = dragFrom;
      dragFrom = 0;
      if (!from || from === n) return;
      const order = d.slides.map((__, k) => k + 1).filter((k) => k !== from);
      order.splice(order.indexOf(n) + (from < n ? 1 : 0), 0, from);
      slideNo = order.indexOf(from) + 1;
      history.push(snap());
      void send(() => api(`/api/order/${basePath()}`, { method: 'POST', body: JSON.stringify({ order }) })).then(reopen).catch((err: Error) => toast(err.message));
    };
    return th;
  });
  const full = d.slides.length >= 10;
  const add = el('button', { className: 'addslide', textContent: `＋ ${t('addSlide')}`, title: full ? t('maxSlides') : t('addSlideHelp'), disabled: full });
  add.onclick = () => popMenu(add, [
    [`▦ ${t('slideLayout')}`, () => void addSlideAfter({ from: 'layout' })],
    [`⧉ ${t('slideCopy')}`, () => void addSlideAfter({ from: 'copy' })],
    [`🧩 ${t('slideGallery')}`, () => void showGallery({ addSlide: true })],
  ]);
  $('film').replaceChildren(...thumbs, add, ...(many ? [] : [el('span', { className: 'muted filmhelp', textContent: t('carouselHint') })]));
}

/** A new slide after the one you see: it opens on it. One undo step. */
async function addSlideAfter(body: { from: 'copy' | 'layout' } | { from: 'template'; ref: string; id: string }): Promise<void> {
  if (!campaign || !designId) return;
  finishEdit(true);
  try {
    await queue;
    const before = snap();
    const r = await send(() => api<{ slide: number; campaign: CampaignView }>(`/api/slide-add/${basePath()}/${slideNo}`, { method: 'POST', body: JSON.stringify(body) }));
    history.push(before);
    takeCampaign(r.campaign);
    slideNo = r.slide;
    selected = null;
    await reopen();
    toast(t('slideAdded').replace('{n}', String(r.slide)));
  } catch (e) { toast((e as Error).message); }
}

/** Remove a slide (Ctrl+Z puts it back). */
async function removeSlideNo(n: number, btn?: HTMLButtonElement): Promise<void> {
  const run = async (): Promise<void> => {
    finishEdit(true);
    await queue;
    const before = snap();
    const r = await send(() => api<{ campaign: CampaignView }>(`/api/slide-remove/${basePath()}/${n}`, { method: 'POST' }));
    history.push(before);
    takeCampaign(r.campaign);
    if (slideNo >= n && slideNo > 1) slideNo -= 1;
    selected = null;
    await reopen();
    toast(t('slideRemoved'));
  };
  if (btn) await busy(btn, run); else await run().catch((e: Error) => toast(e.message));
}

/** Thumbnail of a slide; before the first PNG there is none, the number stays. */
function thumbImg(n: number, v: number): HTMLElement {
  const img = el('img', { src: imgUrl(n, `&v=${v}`), alt: '' });
  img.onerror = () => { img.replaceWith(el('div', { className: 'nothumb' })); };
  return img;
}

async function duplicate(n: number, btn?: HTMLButtonElement): Promise<void> {
  const run = async (): Promise<void> => {
    history.push(snap());
    await send(() => api(`/api/duplicate/${basePath()}/${n}`, { method: 'POST' }));
    slideNo = n + 1;
    await reopen();
  };
  if (btn) await busy(btn, run); else await run().catch((e: Error) => toast(e.message));
}

function drawCaption(): void {
  $<HTMLTextAreaElement>('caption').value = design()?.caption ?? '';
}

// ---------- the slide preview ----------
function loadFrame(): void {
  const stage = $('stage');
  const s = slide();
  editing = null;
  $('rail').hidden = !s;
  if (!campaign || !designId || !s) { stage.replaceChildren($('empty')); layers = []; canvas = null; frame = null; doc = null; return; }
  const fmt = s.format ?? comp()?.format ?? '1:1';
  size = SIZES[fmt] ?? [1080, 1080];
  const room = stage.getBoundingClientRect();
  const pad = getComputedStyle(stage);
  const padX = parseFloat(pad.paddingLeft) + parseFloat(pad.paddingRight);
  scale = Math.min((room.width - padX - 4) / size[0], (room.height - 40) / size[1], 1);
  if (!canvas || !canvas.isConnected) {
    canvas = el('div', { className: 'canvas' });
    overlay = el('div', { className: 'overlay' });
    canvas.append(overlay);
    stage.replaceChildren(canvas);
  }
  canvas.classList.remove('editing');
  canvas.style.width = `${size[0] * scale}px`;
  canvas.style.height = `${size[1] * scale}px`;
  // Double buffer: the new preview loads hidden, then replaces the old one (no white flash).
  const next = el('iframe', { className: 'next', src: `/api/preview/${basePath()}/${slideNo}?t=${enc(token)}&live=1&v=${Date.now()}` });
  next.setAttribute('sandbox', 'allow-same-origin');
  next.style.width = `${size[0]}px`;
  next.style.height = `${size[1]}px`;
  next.style.transform = `scale(${scale})`;
  next.onload = () => {
    if (!canvas || !next.isConnected) return;
    for (const old of canvas.querySelectorAll('iframe')) if (old !== next) old.remove();
    next.classList.remove('next');
    frame = next;
    doc = next.contentDocument;
    applyLive();
    void doc?.fonts.ready.then(() => {
      measure(); drawOverlay();
      if (tab === 'layers') drawLayers();
      if (tab === 'edit' && selected && selected !== partShown && layers.some((x) => x.id === selected)) drawPanels();
    });
    if (editAfterLoad) {
      const id = editAfterLoad;
      editAfterLoad = null;
      setTimeout(() => {
        const l = layers.find((x) => x.id === id);
        const f = l?.fields[0];
        if (l) { selected = l.id; drawOverlay(); drawPanels(); }
        if (f) startEdit(f);
      }, 150);
    }
    setTimeout(() => { measure(); drawOverlay(); }, 400);
  };
  canvas.insertBefore(next, overlay);
  $<HTMLAnchorElement>('dlPng').href = imgUrl(slideNo, '&download=1');
}

/** Moves, field styles and brand colors, drawn into the preview with the same CSS as the PNG. */
function applyLive(redraw = true): void {
  const s = slide();
  if (!doc || !s) return;
  const skin = mergedSkin();
  const theme = themeFromSkin(skin);
  const vars = `:root { ${Object.entries(theme.vars).map(([k, v]) => `${k}: ${v};`).join(' ')} }`;
  const fonts = fontImportCss(usedFonts(s.style, skin));
  let fontTag = doc.getElementById('pp-fonts');
  if (!fontTag) { fontTag = doc.createElement('style'); fontTag.id = 'pp-fonts'; doc.head.prepend(fontTag); }
  if (fontTag.textContent !== fonts) fontTag.textContent = fonts;   // a new import only when the fonts change
  let tag = doc.getElementById('pp-live');
  if (!tag) { tag = doc.createElement('style'); tag.id = 'pp-live'; doc.head.append(tag); }
  // A text being edited stays visible when it is empty for a moment (components hide empty fields).
  tag.textContent = `${vars}\n${adjustCss(s.adjust)}\n${fieldStyleCss(s.style)}\n[data-pp-editing]:empty { display: block !important; min-width: 1ch; min-height: 1em; }`;
  measure();
  // While a drag runs, the boxes only move: a new box element would lose the pointer.
  if (redraw) drawOverlay(); else syncBoxes();
}

function syncBoxes(): void {
  for (const box of overlay?.querySelectorAll<HTMLElement>('.box') ?? []) {
    const l = layers.find((x) => x.id === box.dataset.id);
    if (!l) continue;
    Object.assign(box.style, { left: `${l.rect.x * scale}px`, top: `${l.rect.y * scale}px`, width: `${l.rect.w * scale}px`, height: `${l.rect.h * scale}px` });
  }
}

function measure(): void {
  if (!doc) { layers = []; return; }
  layers = [...doc.querySelectorAll<HTMLElement>('[data-layer-id]')].map((e) => {
    const r = e.getBoundingClientRect();
    const cs = doc?.defaultView?.getComputedStyle(e);
    const fields = [...(e.matches('[data-pp-field],[data-pp-extra]') ? [e] : []), ...e.querySelectorAll<HTMLElement>('[data-pp-field]')];
    return {
      id: e.dataset.layerId ?? '', name: layerLabel(e.dataset.layerId ?? '', e.dataset.layerName ?? '', lang), el: e,
      rect: { x: r.x, y: r.y, w: r.width, h: r.height },
      visible: !!cs && cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0,
      fields,
    };
  });
}

function drawOverlay(): void {
  if (!overlay) return;
  const boxes = layers.filter((l) => l.visible).map(layerBox);
  overlay.replaceChildren(...boxes);
}

function layerBox(l: Layer): HTMLElement {
  const sel = l.id === selected;
  const photo = l.fields.find(isImageField);
  const locked = !!adjustOf(l.id).locked;
  const issues = issuesOf().filter((i) => i.layer.split('+').includes(l.id));
  const cls = ['box', sel ? 'sel' : '', editing && l.el.contains(editing.el) ? 'edit' : '', cropField && photo?.dataset.ppField === cropField ? 'crop' : '',
    locked ? 'locked' : '', issues.length ? 'issue' : ''];
  const box = el('div', { className: cls.filter(Boolean).join(' ') }, [el('span', { className: 'tag', textContent: `${locked ? '🔒 ' : ''}${issues.length ? '⚠ ' : ''}${l.name}` })]);
  if (issues.length) box.title = issues.map((i) => i.message).join('\n');
  box.dataset.id = l.id;
  Object.assign(box.style, { left: `${l.rect.x * scale}px`, top: `${l.rect.y * scale}px`, width: `${l.rect.w * scale}px`, height: `${l.rect.h * scale}px` });
  if (sel && !cropField && !locked) {
    const sh = el('div', { className: 'h scale' });
    const rh = el('div', { className: 'h rot' });
    sh.onpointerdown = (ev) => scaleDrag(ev, l, box);
    rh.onpointerdown = (ev) => rotateDrag(ev, l, box);
    box.append(sh, rh);
  }
  box.onpointerdown = (ev) => {
    if (ev.button !== 0) return;
    if (cropField && photo?.dataset.ppField === cropField) return cropDrag(ev, photo);
    if (selected !== l.id) {
      // Do not draw the boxes again here: the drag needs this element.
      selected = l.id;
      cropField = null;
      overlay?.querySelectorAll('.box').forEach((b) => b.classList.toggle('sel', b === box));
      drawPanels();
    }
    if (!locked) moveDrag(ev, l, box);
  };
  box.ondblclick = (ev) => {
    const target = fieldAt(l, ev.clientX, ev.clientY);
    if (!target) return;
    if (isImageField(target)) { cropField = target.dataset.ppField ?? null; drawOverlay(); drawPanels(); return; }
    startEdit(target);
  };
  box.onwheel = (w) => wheel(w, l, box, photo);
  box.onpointerenter = () => setHover(l.id);
  box.onpointerleave = () => setHover(null);
  if (l.id === hovered) box.classList.add('hover');
  return box;
}

/** The part under the mouse (canvas or Layers list): a cyan frame with its name on the canvas, and its row in the list. */
let hovered: string | null = null;
function setHover(id: string | null): void {
  hovered = id;
  overlay?.querySelectorAll<HTMLElement>('.box').forEach((b) => b.classList.toggle('hover', b.dataset.id === id && !b.classList.contains('sel')));
  document.querySelectorAll<HTMLElement>('.layer[data-layer]').forEach((r) => r.classList.toggle('hover', r.dataset.layer === id));
}

/** The field element under the mouse inside a part (or its first field). */
function fieldAt(l: Layer, clientX: number, clientY: number): HTMLElement | null {
  if (!doc || !frame) return null;
  const r = frame.getBoundingClientRect();
  const x = (clientX - r.left) / scale;
  const y = (clientY - r.top) / scale;
  const hits = l.fields.filter((f) => {
    const b = f.getBoundingClientRect();
    return b.width > 0 && x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
  });
  // The smallest one wins (a price inside a prices row).
  hits.sort((a, b) => a.getBoundingClientRect().width * a.getBoundingClientRect().height - b.getBoundingClientRect().width * b.getBoundingClientRect().height);
  return hits.find((f) => !isImageField(f)) ?? hits[0] ?? l.fields.find((f) => !isImageField(f) && f.getBoundingClientRect().width > 0) ?? l.fields[0] ?? null;
}

function guides(x: number | null, y: number | null): void {
  overlay?.querySelectorAll('.guide').forEach((g) => g.remove());
  if (x != null) { const g = el('div', { className: 'guide x' }); g.style.left = `${x * scale}px`; overlay?.append(g); }
  if (y != null) { const g = el('div', { className: 'guide y' }); g.style.top = `${y * scale}px`; overlay?.append(g); }
}

/** An adapted template is laid out bigger and scaled down: a move of 1 canvas px is k px in the page. */
const pageScale = (): number => Number(doc?.documentElement.dataset.ppScale) || 1;

function moveDrag(ev: PointerEvent, l: Layer, box: HTMLElement): void {
  ev.preventDefault();
  box.setPointerCapture(ev.pointerId);
  const sx = ev.clientX, sy = ev.clientY;
  const a0 = adjustOf(l.id);
  const start = { ...l.rect };
  const targets = snapTargets({ w: size[0], h: size[1] }, layers.filter((o) => o.visible && o.id !== l.id && !o.el.contains(l.el) && !l.el.contains(o.el)).map((o) => o.rect));
  let moved = { dx: 0, dy: 0 };
  box.onpointermove = (m) => {
    const raw = { dx: (m.clientX - sx) / scale, dy: (m.clientY - sy) / scale };
    if (!moved.dx && !moved.dy && Math.hypot(raw.dx, raw.dy) * scale < 3) return;
    const r = snapOn && !m.altKey ? snapMove(start, raw.dx, raw.dy, targets, 6 / scale) : { dx: Math.round(raw.dx), dy: Math.round(raw.dy), guideX: null, guideY: null };
    moved = { dx: r.dx, dy: r.dy };
    box.style.left = `${(start.x + r.dx) * scale}px`;
    box.style.top = `${(start.y + r.dy) * scale}px`;
    guides(r.guideX, r.guideY);
    const k = pageScale();
    live((s) => setAdjust(l.id, { x: Math.round((a0.x ?? 0) + r.dx * k), y: Math.round((a0.y ?? 0) + r.dy * k) }, s));
  };
  box.onpointerup = () => {
    box.onpointermove = null;
    box.onpointerup = null;
    guides(null, null);
    const k = pageScale();
    if (moved.dx || moved.dy) { adjustChange(l.id, { x: Math.round((a0.x ?? 0) + moved.dx * k), y: Math.round((a0.y ?? 0) + moved.dy * k) }, ''); drawPanels(); }
    else if (!box.querySelector('.h')) drawOverlay();   // show the scale and turn handles
  };
}

const center = (l: Layer): { cx: number; cy: number } => {
  const r = frame?.getBoundingClientRect();
  return { cx: (r?.left ?? 0) + (l.rect.x + l.rect.w / 2) * scale, cy: (r?.top ?? 0) + (l.rect.y + l.rect.h / 2) * scale };
};

function scaleDrag(ev: PointerEvent, l: Layer, box: HTMLElement): void {
  ev.preventDefault();
  ev.stopPropagation();
  const h = ev.currentTarget as HTMLElement;
  h.setPointerCapture(ev.pointerId);
  const { cx, cy } = center(l);
  const d0 = Math.max(4, Math.hypot(ev.clientX - cx, ev.clientY - cy));
  const s0 = adjustOf(l.id).scale ?? 1;
  let value = s0;
  h.onpointermove = (m) => {
    value = Math.round(Math.max(0.1, Math.min(8, s0 * (Math.hypot(m.clientX - cx, m.clientY - cy) / d0))) * 1000) / 1000;
    live((s) => setAdjust(l.id, { scale: value }, s));
    box.classList.add('sel');
  };
  h.onpointerup = () => { h.onpointermove = null; h.onpointerup = null; if (value !== s0) adjustChange(l.id, { scale: value }, ''); };
}

function rotateDrag(ev: PointerEvent, l: Layer, box: HTMLElement): void {
  ev.preventDefault();
  ev.stopPropagation();
  const h = ev.currentTarget as HTMLElement;
  h.setPointerCapture(ev.pointerId);
  const { cx, cy } = center(l);
  const angle = (x: number, y: number): number => (Math.atan2(y - cy, x - cx) * 180) / Math.PI;
  const a0 = angle(ev.clientX, ev.clientY);
  const r0 = adjustOf(l.id).rotate ?? 0;
  let value = r0;
  h.onpointermove = (m) => {
    value = snapAngle(r0 + angle(m.clientX, m.clientY) - a0, m.shiftKey ? 15 : 45, m.shiftKey);
    live((s) => setAdjust(l.id, { rotate: value }, s));
    box.classList.add('sel');
  };
  h.onpointerup = () => { h.onpointermove = null; h.onpointerup = null; if (value !== r0) adjustChange(l.id, { rotate: value }, ''); };
}

let wheelTimer: ReturnType<typeof setTimeout> | undefined;
function wheel(w: WheelEvent, l: Layer, _box: HTMLElement, photo: HTMLElement | undefined): void {
  w.preventDefault();
  const factor = w.deltaY < 0 ? 1.05 : 1 / 1.05;
  if (cropField && photo?.dataset.ppField === cropField) {
    const f = cropField;
    const z = Math.round(Math.max(1, Math.min(5, (styleOf(f).zoom ?? 1) * factor)) * 100) / 100;
    styleLive(f, { zoom: z });
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => { styleChange(f, { zoom: styleOf(f).zoom ?? z }, `zoom-${f}`); drawPanels(); }, 350);
    return;
  }
  const value = Math.round(Math.max(0.1, Math.min(8, (adjustOf(l.id).scale ?? 1) * factor)) * 1000) / 1000;
  if (selected !== l.id) { selected = l.id; drawPanels(); }
  live((s) => setAdjust(l.id, { scale: value }, s));
  clearTimeout(wheelTimer);
  wheelTimer = setTimeout(() => { adjustChange(l.id, { scale: adjustOf(l.id).scale ?? value }, `wheel-${l.id}`); drawPanels(); }, 350);
}

function cropDrag(ev: PointerEvent, photo: HTMLElement): void {
  ev.preventDefault();
  const box = ev.currentTarget as HTMLElement;
  box.setPointerCapture(ev.pointerId);
  const f = photo.dataset.ppField ?? '';
  const st = styleOf(f);
  const fx0 = st.focusX ?? 50, fy0 = st.focusY ?? 50, z = st.zoom ?? 1;
  const r = photo.getBoundingClientRect();
  const sx = ev.clientX, sy = ev.clientY;
  let moved = false;
  box.onpointermove = (m) => {
    moved = true;
    const fx = Math.round(Math.max(0, Math.min(100, fx0 - ((m.clientX - sx) / scale / r.width) * 100 * (2 / (z + 1)))));
    const fy = Math.round(Math.max(0, Math.min(100, fy0 - ((m.clientY - sy) / scale / r.height) * 100 * (2 / (z + 1)))));
    styleLive(f, { focusX: fx, focusY: fy });
  };
  box.onpointerup = () => {
    box.onpointermove = null;
    box.onpointerup = null;
    if (moved) { const s = styleOf(f); styleChange(f, { focusX: s.focusX ?? 50, focusY: s.focusY ?? 50 }, ''); drawPanels(); }
  };
}

// ---------- text in place ----------
function startEdit(target: HTMLElement): void {
  if (!doc || !canvas) return;
  finishEdit(true);
  const extra = extraIndex(target);
  const field = extra != null ? `extra:${extra}` : target.dataset.ppField ?? '';
  const rich = extra != null || target.hasAttribute('data-pp-rich');
  editing = { el: target, field, rich, before: target.innerHTML };
  const layer = layers.find((l) => l.el.contains(target));
  if (layer) selected = layer.id;
  cropField = null;
  canvas.classList.add('editing');
  target.setAttribute('data-pp-editing', '');
  target.contentEditable = rich ? 'true' : 'plaintext-only';
  target.spellcheck = true;
  target.style.outline = 'none';
  target.style.cursor = 'text';
  frame?.contentWindow?.focus();
  target.focus();
  const sel = doc.getSelection();
  sel?.selectAllChildren(target);
  target.onkeydown = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); finishEdit(false); }
    else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finishEdit(true); }
    else if (e.key === 'Enter' && e.shiftKey && !rich) e.preventDefault();
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i' && rich) { e.preventDefault(); doc?.execCommand('italic'); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') e.preventDefault();
  };
  target.oninput = () => syncFieldInput(field, htmlToValue(target.innerHTML, rich));
  target.onblur = () => setTimeout(() => { if (editing?.el === target && doc?.activeElement !== target) finishEdit(true); }, 120);
  drawOverlay();
  drawPanels();
}

function finishEdit(save: boolean): void {
  const e = editing;
  if (!e) return;
  editing = null;
  canvas?.classList.remove('editing');
  e.el.contentEditable = 'false';
  e.el.removeAttribute('data-pp-editing');
  e.el.onkeydown = null;
  e.el.oninput = null;
  e.el.onblur = null;
  const value = htmlToValue(e.el.innerHTML, e.rich);
  const xi = e.field.startsWith('extra:') ? Number(e.field.slice(6)) : null;
  const old = xi != null ? slide()?.texts?.[xi]?.text ?? '' : slide()?.props?.[e.field] ?? '';
  if (!save || value === old) {
    e.el.innerHTML = e.before;   // our own HTML from before the edit
    drawOverlay();
    drawPanels();
    return;
  }
  if (xi != null) setExtraText(xi, { text: value }, '');
  else setText(e.field, value);
}

// ---------- extra texts and pictures ----------
function setExtraText(i: number, patch: Partial<ExtraText>, key: string): void {
  const s = slide();
  if (!s?.texts?.[i]) return;
  const texts = structuredClone(s.texts);
  const cur: Record<string, unknown> = { ...texts[i] };
  for (const [k, v] of Object.entries(patch)) { if (v === null || v === undefined || v === '') delete cur[k]; else cur[k] = v; }
  texts[i] = cur as unknown as ExtraText;
  commit({ texts }, { key, reload: true, mutate: (x) => { x.texts = texts; } });
}

function addText(): void {
  const s = slide();
  if (!s) return;
  const k = pageScale();
  const texts = [...(s.texts ?? []), { text: t('newText'), x: Math.round(size[0] * k / 2 - 250), y: Math.round(size[1] * k / 2 - 40), w: 500, size: 72, align: 'center' as const }];
  editAfterLoad = `text-${texts.length}`;
  commit({ texts }, { reload: true, mutate: (x) => { x.texts = texts; } });
}

/** A new picture: a logo goes to the top left corner, another picture to `at` (a drop point, in slide pixels) or to the middle (a bit lower each time). */
function addPicture(src: string, at?: { x: number; y: number }): void {
  const s = slide();
  if (!s) return;
  const k = pageScale();
  const n = s.images?.length ?? 0;
  const logo = src.startsWith('brand:logo');
  const icon = src.startsWith('icon:');
  const images = [...(s.images ?? []), logo
    ? { src, x: Math.round(64 * k), y: Math.round(64 * k), w: Math.round(260 * k), fit: 'contain' as const }
    : icon ? { src, x: Math.round((at ? at.x * k : size[0] * k / 2) - 90 + (at ? 0 : n * 40)), y: Math.round((at ? at.y * k : size[1] * k / 2) - 90 + (at ? 0 : n * 40)), w: 180, fit: 'contain' as const }
    : at ? { src, x: Math.round(at.x * k - 150), y: Math.round(at.y * k - 150), w: 300, fit: 'contain' as const }
    : { src, x: Math.round(size[0] * k / 2 - 150 + n * 40), y: Math.round(size[1] * k / 2 - 150 + n * 40), w: 300, fit: 'contain' as const }];
  editAfterLoad = null;
  selected = `image-${images.length}`;
  commit({ images }, { reload: true, mutate: (x) => { x.images = images; } });
}

/** Delete extra text or picture number i: the parts after it change number, so their moves follow them. */
function removeExtra(kind: 'text' | 'image', i: number): void {
  const s = slide();
  if (!s) return;
  const list = kind === 'text' ? [...(s.texts ?? [])] : [...(s.images ?? [])];
  if (!list[i]) return;
  list.splice(i, 1);
  const adjust: Record<string, LayerAdjust | null> = {};
  const n = list.length + 1;
  for (let k = i + 1; k <= n; k++) adjust[`${kind}-${k}`] = null;
  for (let k = i + 2; k <= n; k++) { const a = s.adjust?.[`${kind}-${k}`]; if (a) adjust[`${kind}-${k - 1}`] = a; }
  selected = null;
  commit({ [kind === 'text' ? 'texts' : 'images']: list, adjust }, {
    reload: true,
    mutate: (x) => {
      if (kind === 'text') x.texts = list as ExtraText[]; else x.images = list as Slide['images'];
      for (const [id, a] of Object.entries(adjust)) {
        setAdjust(id, null, x);
        if (a) setAdjust(id, a, x);
      }
    },
  });
}

/** Front / back: one step above all the other parts, or below them. */
function restack(id: string, front: boolean): void {
  const zs = layers.map((l) => adjustOf(l.id).z ?? 0);
  const z = front ? Math.max(0, ...zs) + 1 : Math.min(0, ...zs) - 1;
  adjustChange(id, { z }, '');
}

function setText(field: string, value: string): void {
  commit({ props: { [field]: value } }, { reload: true, mutate: (s) => { s.props = { ...(s.props ?? {}), [field]: value }; } });
}

function syncFieldInput(field: string, value: string): void {
  const i = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-field-input="${CSS.escape(field)}"]`);
  if (i && document.activeElement !== i) i.value = value;
  const c = document.querySelector<HTMLElement>(`[data-field-count="${CSS.escape(field)}"]`);
  const max = comp()?.params.find((p) => p.key === field)?.max;
  const left = charsLeft(value, max);
  if (c && left != null) { c.textContent = String(left); c.classList.toggle('over', left < 0); }
}

// ---------- photos ----------
type PhotoTarget = { kind: 'field'; field: string } | { kind: 'background' } | { kind: 'extra'; at?: { x: number; y: number } } | { kind: 'logo'; which: 'main' | 'light' } | { kind: 'asset' };
let photoTarget: PhotoTarget | null = null;

async function uploadPhoto(file: Blob, target: PhotoTarget): Promise<void> {
  if (target.kind === 'logo') { await uploadBrand(`/api/brand-logo/${target.which}`, file); void showBrandHub(); return; }
  if (target.kind === 'asset') {
    const guess = (file instanceof File ? file.name.replace(/\.[a-z0-9]+$/i, '') : '').replace(/[-_]+/g, ' ').slice(0, 40);
    const v = await askName(t('pictureName'), guess);
    if (v?.name.trim()) await uploadBrand(`/api/brand-asset?name=${enc(v.name)}`, file);
    void showBrandHub();
    return;
  }
  if (!campaign) return;
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) { toast('PNG, JPEG, WebP, GIF'); return; }
  try {
    const r = await send(() => api<{ path: string }>(`/api/upload/${enc(campaign?.slug ?? '')}`, { method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' } }));
    if (target.kind === 'extra') { addPicture(r.path, target.at); toast(t('pictureAdded')); return; }
    else if (target.kind === 'field') {
      const f = target.field;
      commit({ props: { [f]: r.path } }, { reload: true, mutate: (s) => { s.props = { ...(s.props ?? {}), [f]: r.path }; } });
    } else {
      commit({ background: r.path }, { reload: true, mutate: (s) => { s.background = r.path; } });
    }
    toast(t('uploaded'));
  } catch (e) { toast((e as Error).message); }
}

/**
 * Where a dropped or pasted photo goes. On a photo of the slide (under the mouse, or the chosen part): it replaces
 * that photo. Anywhere else: it is added as a new picture there (pasted: in the middle).
 */
function photoTargetAt(clientX?: number, clientY?: number): PhotoTarget {
  if (clientX != null && clientY != null && frame) {
    const r = frame.getBoundingClientRect();
    const x = (clientX - r.left) / scale, y = (clientY - r.top) / scale;
    const hit = doc ? [...doc.querySelectorAll<HTMLElement>('[data-pp-kind="image"]')].find((f) => {
      const b = f.parentElement?.getBoundingClientRect() ?? f.getBoundingClientRect();
      return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
    }) : undefined;
    if (hit?.dataset.ppField && hit.dataset.ppField !== 'brandLogo') return { kind: 'field', field: hit.dataset.ppField };
    const inside = x >= 0 && y >= 0 && x <= size[0] && y <= size[1];
    return { kind: 'extra', ...(inside ? { at: { x, y } } : {}) };
  }
  const selPhoto = layers.find((l) => l.id === selected)?.fields.find(isImageField)?.dataset.ppField;
  if (selPhoto && selPhoto !== 'brandLogo') return { kind: 'field', field: selPhoto };
  return { kind: 'extra' };
}

function pickPhoto(target: PhotoTarget): void {
  photoTarget = target;
  const i = $<HTMLInputElement>('file');
  i.value = '';
  i.click();
}

// ---------- crop ----------
/** "Crop": cut a picture to a box (free or a shape). A photo of the slide becomes a cropped copy for this design
 * (Ctrl+Z brings the whole one back); a brand picture is replaced in My brand. */
type CropTarget = { kind: 'field'; field: string } | { kind: 'background' } | { kind: 'extra'; index: number } | { kind: 'brand'; id: string; name: string };

/** Width / height of the box the picture fills on the slide, when it has one. */
function frameRatioOf(target: CropTarget): number | null {
  if (target.kind === 'background') return size[0] / size[1];
  if (target.kind === 'extra') {
    const x = slide()?.images?.[target.index];
    return x && Number(x.h) > 0 && Number(x.w) > 0 ? Number(x.w) / Number(x.h) : null;
  }
  if (target.kind === 'field') {
    const f = doc?.querySelector<HTMLElement>(`[data-pp-field="${CSS.escape(target.field)}"]`);
    const b = f?.getBoundingClientRect();
    return b && b.width > 4 && b.height > 4 ? b.width / b.height : null;
  }
  return null;
}

async function cropPicture(target: CropTarget): Promise<void> {
  const part = target.kind === 'field' ? `field:${target.field}` : target.kind === 'background' ? 'background' : target.kind === 'extra' ? `image:${target.index + 1}` : '';
  const url = target.kind === 'brand' ? brandFileUrl(target.id) : `/api/picture/${basePath()}/${slideNo}?part=${enc(part)}`;
  let blob: Blob;
  try {
    const res = await fetch(url, { headers: { 'X-PP-Token': token } });
    if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? res.statusText);
    blob = await res.blob();
  } catch (e) { toast((e as Error).message); return; }
  const src = URL.createObjectURL(blob);
  const img = new Image();
  img.src = src;
  try { await img.decode(); } catch { URL.revokeObjectURL(src); toast(t('cropCantOpen')); return; }
  const vector = blob.type === 'image/svg+xml';
  const W = img.naturalWidth || 1000, H = img.naturalHeight || 1000;
  const frame = frameRatioOf(target);
  let ratioId: Crop.RatioId = 'free';
  let rect = Crop.wholeRect(W, H);

  const pic = el('img', { src, alt: '', draggable: false });
  const box = el('div', { className: 'crop-box' });
  for (const h of Crop.HANDLES) { const d = el('div', { className: `ch ch-${h}` }); d.dataset.h = h; box.append(d); }
  const area = el('div', { className: 'crop-area' }, [pic, box]);
  const stage = el('div', { className: 'crop-stage' }, [area]);
  const info = el('span', { className: 'muted' });
  const ratios = el('div', { className: 'seg crop-ratios' });
  const k = (): number => (pic.clientWidth || 1) / W;
  const apply = button(`✂ ${t('cropApply')}`, () => void done(), { className: 'primary' });
  const draw = (): void => {
    const z = k();
    Object.assign(box.style, { left: `${rect.x * z}px`, top: `${rect.y * z}px`, width: `${rect.w * z}px`, height: `${rect.h * z}px` });
    const o = Crop.outputSize(Crop.roundRect(rect, W, H), vector);
    info.textContent = `${o.w} × ${o.h} px`;
    apply.disabled = Crop.isWhole(rect, W, H);
  };
  const ratioName = (id: Crop.RatioId): string => (id === 'free' ? t('cropFree') : id === 'original' ? t('cropOriginal') : id === 'frame' ? t('cropFrame') : id);
  const drawRatios = (): void => {
    ratios.replaceChildren(...Crop.RATIO_IDS.filter((id) => id !== 'frame' || frame).map((id) => button(ratioName(id), () => {
      ratioId = id;
      rect = Crop.fitRatio(rect, Crop.ratioValue(id, W, H, frame), W, H);
      drawRatios();
      draw();
    }, { className: ratioId === id ? 'on' : '', ...(id === 'frame' ? { title: t('cropFrameHelp') } : {}) })));
  };
  stage.onpointerdown = (ev) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    const z = k();
    const at = area.getBoundingClientRect();
    const held = (ev.target as HTMLElement).dataset.h as Crop.Handle | undefined;
    let handle: Crop.Handle = held ?? 'move';
    let start = rect;
    if (!held && ev.target !== box) {
      // Outside the box: draw a new one from here.
      start = Crop.clampRect({ x: (ev.clientX - at.left) / z, y: (ev.clientY - at.top) / z, w: 0, h: 0 }, W, H);
      handle = 'se';
    }
    const x0 = ev.clientX, y0 = ev.clientY;
    const ratio = Crop.ratioValue(ratioId, W, H, frame);
    stage.setPointerCapture(ev.pointerId);
    stage.onpointermove = (e) => { rect = Crop.dragRect(start, handle, (e.clientX - x0) / z, (e.clientY - y0) / z, W, H, ratio); draw(); };
    stage.onpointerup = () => { stage.onpointermove = null; stage.onpointerup = null; };
  };
  const done = async (): Promise<void> => {
    const r = Crop.roundRect(rect, W, H);
    const o = Crop.outputSize(r, vector);
    const canvas = el('canvas', { width: o.w, height: o.h });
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, -r.x * o.scale, -r.y * o.scale, W * o.scale, H * o.scale);
    const type = Crop.outputType(blob.type);
    const encode = (as: string, q?: number): Promise<Blob | null> => new Promise((res) => canvas.toBlob(res, as, q));
    let file = await encode(type, 0.92);
    if (file && file.size > 19 * 1024 * 1024) file = await encode('image/jpeg', 0.85);   // the upload limit is 20 MB
    if (!file) { toast(t('cropCantOpen')); return; }
    URL.revokeObjectURL(src);
    $('modal').classList.remove('show');
    await saveCrop(target, file, r);
  };
  modal([
    el('h2', { textContent: `✂ ${t('cropTitle')}${target.kind === 'brand' ? ` · ${target.name}` : ''}` }),
    el('p', { className: 'help', textContent: t(target.kind === 'brand' ? 'cropHelpBrand' : 'cropHelp') }),
    el('div', {}, [ratios]),
    el('div', {}, [stage]),
    el('div', { className: 'row' }, [apply, button(`↺ ${t('cropWhole')}`, () => { rect = Crop.fitRatio(Crop.wholeRect(W, H), Crop.ratioValue(ratioId, W, H, frame), W, H); draw(); }), info]),
  ]);
  drawRatios();
  requestAnimationFrame(draw);
}

async function saveCrop(target: CropTarget, file: Blob, r: Crop.Rect): Promise<void> {
  try {
    if (target.kind === 'brand') {
      takeKit(await send(() => api<Kit>(`/api/brand-crop/${enc(target.id)}`, { method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' } })));
      toast(t('cropped'));
      loadFrame();
      void showBrandHub();
      return;
    }
    if (!campaign) return;
    const p = (await send(() => api<{ path: string }>(`/api/upload/${enc(campaign?.slug ?? '')}`, { method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' } }))).path;
    if (target.kind === 'field') {
      const f = target.field;
      // The crop decides what shows: a zoom or focus of the old picture would cut it again.
      const reset = { zoom: null, focusX: null, focusY: null };
      const hadStyle = !!slide()?.style?.[f];
      commit({ props: { [f]: p }, ...(hadStyle ? { style: { [f]: reset } } : {}) }, {
        reload: true,
        mutate: (s) => { s.props = { ...(s.props ?? {}), [f]: p }; if (hadStyle) setStyle(f, reset, s); },
      });
    } else if (target.kind === 'background') {
      commit({ background: p }, { reload: true, mutate: (s) => { s.background = p; } });
    } else {
      const s = slide();
      if (!s?.images?.[target.index]) return;
      const images = s.images.map((x, i) => (i === target.index ? { ...x, src: p, ...(Number(x.h) > 0 ? { h: Crop.heightFor(Number(x.w ?? 300), Number(x.h), r.w, r.h) } : {}) } : x));
      commit({ images }, { reload: true, mutate: (x) => { x.images = images; } });
    }
    toast(t('cropped'));
  } catch (e) { toast((e as Error).message); }
}

// ---------- panels ----------
function drawPanels(): void {
  for (const id of ['edit', 'brand', 'layers', 'share'] as const) {
    $(`pane-${id}`).hidden = id !== tab;
    document.querySelector(`.tabs [data-tab="${id}"]`)?.classList.toggle('on', id === tab);
  }
  if (tab === 'edit') drawEdit();
  if (tab === 'brand') drawBrand();
  if (tab === 'layers') drawLayers();
}

const themeVar = (name: string): string => {
  const v = themeFromSkin(mergedSkin()).vars[name];
  return v ?? '#000000';
};
const tokenHex = (c: string | undefined): string | null => {
  if (!c) return null;
  if (c.startsWith('#')) return c;
  const v = COLOR_TOKENS[c];
  return v ? themeVar(v) : null;
};

/** Brand swatches + any color. `value` = hex or token; null clears. */
function colorPicker(value: string | undefined, onLive: (v: string | null) => void, onCommit: (v: string | null) => void, against?: string,
  tokens = ['primary', 'accent', 'text', 'muted', 'bg', 'surface']): HTMLElement {
  const wrap = el('div', {});
  const row = el('div', { className: 'swatches' });
  const warn = el('div', { className: 'warn' });
  const check = (v: string | null): void => {
    const hex = tokenHex(v ?? undefined);
    const bg = against ? parseHex(tokenHex(against) ?? '') : parseHex(themeVar('--pp-bg'));
    const fg = parseHex(hex ?? '');
    const r = fg && bg ? contrast(fg, bg) : 99;
    warn.textContent = r < 3 ? t('lowContrast').replace('{r}', r.toFixed(1)) : '';
  };
  for (const tok of tokens) {
    const hex = tokenHex(tok) ?? '#000';
    const b = el('button', { className: `sw${value === tok ? ' on' : ''}`, title: tok });
    b.style.background = hex;
    b.onclick = () => { onCommit(tok); check(tok); };
    row.append(b);
  }
  const custom = el('input', { type: 'color', title: t('custom'), value: (value?.startsWith('#') ? value : tokenHex(value) ?? '#ffffff').slice(0, 7) });
  custom.oninput = () => { onLive(custom.value); check(custom.value); };
  custom.onchange = () => onCommit(custom.value);
  const clear = el('button', { className: 'icon', textContent: '∅', title: t('clear') });
  clear.onclick = () => { onCommit(null); warn.textContent = ''; };
  row.append(custom, clear);
  wrap.append(row, warn);
  if (value) check(value);
  return wrap;
}

function fontSelect(value: string | undefined, onChange: (v: string | null) => void, current = ''): HTMLSelectElement {
  const s = el('select');
  const b = mergedSkin().fonts ?? {};
  const opts: [string, string][] = [['', current ? `— (${current})` : '—']];
  if (b.heading) opts.push([b.heading, `${b.heading} (${t('brandFont')})`]);
  if (b.body && b.body !== b.heading) opts.push([b.body, `${b.body} (${t('brandFont')})`]);
  for (const f of state?.fonts ?? []) if (f !== b.heading && f !== b.body) opts.push([f, f]);
  if (value && !opts.some(([v]) => v === value)) opts.push([value, value]);
  s.append(...opts.map(([v, txt]) => el('option', { value: v, textContent: txt, selected: v === (value ?? '') })));
  s.onchange = () => onChange(s.value || null);
  return s;
}

/** The part the Edit panel shows now (a part added before the preview loads shows once it is measured). */
let partShown: string | null = null;
function drawEdit(): void {
  const pane = $('pane-edit');
  const s = slide();
  const c = comp();
  if (!s || !c) { pane.replaceChildren(el('p', { className: 'help', textContent: t('empty') })); return; }
  const out: Node[] = [];
  const review = design()?.review?.[String(slideNo)];
  if (review) out.push(reviewCard(review));
  const l = layers.find((x) => x.id === selected);
  partShown = l?.id ?? null;
  if (l) out.push(...partPanel(l));
  else out.push(el('p', { className: 'help', textContent: t('pickHint') }), ...slidePanel(s, c));
  pane.replaceChildren(...out);
}

function partPanel(l: Layer): Node[] {
  const a = adjustOf(l.id);
  const out: Node[] = [el('h3', { textContent: l.name })];
  const setA = (patch: LayerAdjust, key: string): void => adjustChange(l.id, patch, key);
  const liveA = (patch: LayerAdjust): void => live((s) => setAdjust(l.id, patch, s));
  out.push(el('div', { className: 'grid4' }, [
    label('X', numberInput(a.x ?? 0, '0', (v) => liveA({ x: v ?? 0 }), (v) => setA({ x: v ?? 0 }, `x-${l.id}`))),
    label('Y', numberInput(a.y ?? 0, '0', (v) => liveA({ y: v ?? 0 }), (v) => setA({ y: v ?? 0 }, `y-${l.id}`))),
    label(`${t('size')} %`, numberInput(Math.round((a.scale ?? 1) * 100), '100', (v) => liveA({ scale: (v ?? 100) / 100 }), (v) => setA({ scale: Math.max(10, v ?? 100) / 100 }, `s-${l.id}`))),
    label(`${t('rotate')} °`, numberInput(a.rotate ?? 0, '0', (v) => liveA({ rotate: v ?? 0 }), (v) => setA({ rotate: v ?? 0 }, `r-${l.id}`))),
  ]));
  out.push(label(`${t('opacity')} ${Math.round((a.opacity ?? 1) * 100)} %`, range(a.opacity ?? 1, 0, 1, 0.05, (v) => liveA({ opacity: v }), (v) => setA({ opacity: v }, `o-${l.id}`))));
  const extra = /^(text|image)-(\d+)$/.exec(l.id);
  const isExtra = !!extra && (extra[1] === 'text' ? !!slide()?.texts?.[Number(extra[2]) - 1] : !!slide()?.images?.[Number(extra[2]) - 1]);
  out.push(el('div', { className: 'row' }, [
    button(a.hidden ? `👁 ${t('show')}` : `🙈 ${t('hide')}`, () => { setA({ hidden: !a.hidden }, ''); if (!a.hidden) selected = null; drawPanels(); }),
    button('⬆', () => restack(l.id, true), { title: t('front'), className: 'icon' }),
    button('⬇', () => restack(l.id, false), { title: t('back'), className: 'icon' }),
    button(a.locked ? '🔒' : '🔓', () => { setA({ locked: !a.locked }, ''); drawPanels(); }, { title: t('lock'), className: `icon${a.locked ? ' on' : ''}` }),
    button(`↺ ${t('resetPart')}`, () => commit({ adjust: { [l.id]: null } }, { mutate: (s) => setAdjust(l.id, null, s) })),
    isExtra && extra ? button(`🗑 ${t('remove')}`, () => removeExtra(extra[1] as 'text' | 'image', Number(extra[2]) - 1)) : '',
  ]));
  const img = extra?.[1] === 'image' ? slide()?.images?.[Number(extra[2]) - 1] : undefined;
  if (img?.src.startsWith('icon:') && extra) out.push(iconCard(Number(extra[2]) - 1, img.src));
  else if (img && extra) out.push(el('div', { className: 'row' }, [button(`✂ ${t('cropCut')}`, () => void cropPicture({ kind: 'extra', index: Number(extra[2]) - 1 }), { title: t('cropCutHelp') })]));
  for (const f of l.fields) {
    const xi = extraIndex(f);
    if (xi != null) { out.push(extraTextCard(xi, f)); continue; }
    const key = f.dataset.ppField ?? '';
    if (!key) continue;
    out.push(isImageField(f) ? photoCard(key) : textCard(key, f));
  }
  return out;
}

// ---------- icons (Lucide) ----------
/** "icon:star:accent" → name and color. */
const iconRef = (src: string): { name: string; color: string } => {
  const [, name = '', color = 'accent'] = src.split(':');
  return { name, color };
};

/** Change the src of extra picture i (an icon in another color, another icon). */
function setImageSrc(i: number, src: string): void {
  const s = slide();
  if (!s?.images?.[i]) return;
  const images = s.images.map((x, k) => (k === i ? { ...x, src } : x));
  commit({ images }, { reload: true, mutate: (x) => { x.images = images; } });
}

/** The panel of a chosen icon: its color (brand colors follow the brand) and another icon. */
function iconCard(i: number, src: string): HTMLElement {
  const r = iconRef(src);
  return el('div', { className: 'card' }, [
    el('h3', {}, [el('span', { textContent: `${t('iconTitle')}: ${r.name}` })]),
    el('label', { className: 'f', textContent: t('iconColor') }),
    colorPicker(r.color, () => {}, (v) => { setImageSrc(i, `icon:${r.name}:${v ?? 'accent'}`); setTimeout(drawPanels, 50); }, undefined, ['accent', 'primary', 'text', 'muted', 'bg', 'on-accent']),
    el('div', { className: 'row' }, [button(`★ ${t('iconChange')}`, () => void showIcons((name) => setImageSrc(i, `icon:${name}:${r.color}`), r.color))]),
  ]);
}

/** Icon picker: search in English or Spanish, pick a color, click an icon. */
async function showIcons(onPick: (name: string, color: string) => void = (name, color) => addPicture(`icon:${name}:${color}`), color0 = 'accent'): Promise<void> {
  let color = color0;
  const q = el('input', { type: 'search', placeholder: t('iconSearch') });
  const grid = el('div', { className: 'igrid' }, [el('p', { className: 'help', textContent: t('loading') })]);
  const colors = el('div', { className: 'seg' });
  const drawColors = (): void => {
    colors.replaceChildren(...['accent', 'primary', 'text', 'muted'].map((tok) => {
      const b = el('button', { className: `sw${tok === color ? ' on' : ''}`, title: tok });
      b.style.background = tokenHex(tok) ?? '#888';
      b.onclick = () => { color = tok; drawColors(); void load(); };
      return b;
    }));
  };
  const load = async (): Promise<void> => {
    const r = await api<{ icons: { name: string; src: string }[] }>(`/api/icons?q=${enc(q.value)}&color=${enc(color)}`).catch((e: Error) => { grid.replaceChildren(el('p', { className: 'warn', textContent: e.message })); return null; });
    if (!r) return;
    if (!r.icons.length) { grid.replaceChildren(el('p', { className: 'help', textContent: t('iconNone') })); return; }
    grid.replaceChildren(...r.icons.map((ic) => {
      const b = el('button', { className: 'ic', title: ic.name }, [el('img', { src: ic.src, alt: ic.name })]);
      b.onclick = () => { $('modal').classList.remove('show'); onPick(ic.name, color); };
      return b;
    }));
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  q.oninput = () => { clearTimeout(timer); timer = setTimeout(() => void load(), 200); };
  drawColors();
  modal([
    el('h2', { textContent: `★ ${t('iconsTitle')}` }),
    el('p', { className: 'help', textContent: t('iconsHelp') }),
    el('div', { className: 'row' }, [q, colors]),
    grid,
    el('p', { className: 'help', textContent: t('iconsCredit') }),
  ]);
  q.focus();
  await load();
}

function textCard(field: string, fieldEl: HTMLElement): HTMLElement {
  const st = styleOf(field);
  const p = comp()?.params.find((x) => x.key === field);
  const cs = doc?.defaultView?.getComputedStyle(fieldEl);
  const card = el('div', { className: 'card' });
  const rich = fieldEl.hasAttribute('data-pp-rich');
  const set = (patch: Partial<Record<keyof FieldStyle, unknown>>, key = ''): void => { styleChange(field, patch, key); drawPanels(); };
  const head = el('h3', {}, [el('span', { textContent: shortLabel(p, field) })]);
  const editBtn = button(`✎ ${t('text')}`, () => startEdit(fieldEl));
  editBtn.style.marginLeft = 'auto';
  head.append(editBtn);
  if (editing?.field === field && rich) {
    const acc = el('button', { textContent: `✦ ${t('accent')}` });
    acc.onmousedown = (e) => { e.preventDefault(); doc?.execCommand('italic'); };
    head.append(acc);
  }
  card.append(head);
  if (editing?.field === field) card.append(el('p', { className: 'help', textContent: rich ? t('accentHint') : '' }));
  card.append(fieldInput(field, p));
  const weight = el('select');
  weight.append(...['', '300', '400', '500', '600', '700', '800', '900'].map((w) => el('option', { value: w, textContent: w || `— (${cs?.fontWeight ?? ''})`, selected: String(st.weight ?? '') === w })));
  weight.onchange = () => set({ weight: weight.value ? Number(weight.value) : null });
  const alignSeg = el('div', { className: 'seg' }, (['left', 'center', 'right'] as const).map((al) =>
    button(al === 'left' ? '⇤' : al === 'center' ? '↔' : '⇥', () => set({ align: st.align === al ? null : al }), { className: st.align === al ? 'on' : '' })));
  card.append(
    el('div', { className: 'grid2' }, [
      label(t('font'), fontSelect(st.font, (v) => set({ font: v }), cs?.fontFamily.split(',')[0]?.replace(/['"]/g, '').trim() ?? '')),
      label(t('fontSize'), numberInput(st.size, cs ? String(Math.round(parseFloat(cs.fontSize))) : '', (v) => styleLive(field, { size: v }), (v) => set({ size: v }, `size-${field}`))),
      label(t('weight'), weight),
      label(t('align'), alignSeg),
      label(t('lineHeight'), numberInput(st.lineHeight, cs && cs.lineHeight !== 'normal' ? (parseFloat(cs.lineHeight) / parseFloat(cs.fontSize)).toFixed(2) : '', (v) => styleLive(field, { lineHeight: v }), (v) => set({ lineHeight: v }, `lh-${field}`), 0.05)),
      label(t('spacing'), numberInput(st.letterSpacing, cs ? String(parseFloat(cs.letterSpacing) || 0) : '', (v) => styleLive(field, { letterSpacing: v }), (v) => set({ letterSpacing: v }, `ls-${field}`), 0.5)),
    ]),
    el('div', { className: 'row' }, [
      button(t('upper'), () => set({ uppercase: st.uppercase ? null : true }), { className: st.uppercase ? 'on' : '' }),
      button(t('italic'), () => set({ italic: st.italic ? null : true }), { className: st.italic ? 'on' : '' }),
    ]),
    // For text, the accent swatch is the readable accent (darker or lighter when needed).
    label(t('color'), colorPicker(st.color, (v) => styleLive(field, { color: v }), (v) => set({ color: v }, `color-${field}`), st.fill,
      ['primary', 'accent-text', 'text', 'muted', 'bg', 'surface'])),
    label(t('fill'), colorPicker(st.fill, (v) => styleLive(field, { fill: v }), (v) => set({ fill: v }, `fill-${field}`))),
    el('div', { className: 'row' }, [button(`↺ ${t('resetStyle')}`, () => { commit({ style: { [field]: null } }, { mutate: (s) => setStyle(field, null, s) }); drawPanels(); })]),
  );
  return card;
}

function extraTextCard(i: number, fieldEl: HTMLElement): HTMLElement {
  const x = slide()?.texts?.[i];
  const card = el('div', { className: 'card' });
  if (!x) return card;
  const set = (patch: Partial<Record<keyof ExtraText, unknown>>, key = ''): void => setExtraText(i, patch as Partial<ExtraText>, key);
  const head = el('h3', {}, [el('span', { textContent: `${t('extraText')} ${i + 1}` })]);
  const editBtn = button(`✎ ${t('text')}`, () => startEdit(fieldEl));
  editBtn.style.marginLeft = 'auto';
  head.append(editBtn);
  const area = el('textarea', { value: x.text });
  area.onchange = () => set({ text: area.value });
  const weight = el('select');
  weight.append(...['300', '400', '500', '600', '700', '800', '900'].map((w) => el('option', { value: w, textContent: w, selected: String(x.weight ?? 800) === w })));
  weight.onchange = () => set({ weight: Number(weight.value) });
  const alignSeg = el('div', { className: 'seg' }, (['left', 'center', 'right'] as const).map((al) =>
    button(al === 'left' ? '⇤' : al === 'center' ? '↔' : '⇥', () => set({ align: al }), { className: (x.align ?? 'left') === al ? 'on' : '' })));
  card.append(head, area,
    el('div', { className: 'grid2' }, [
      label(t('font'), fontSelect(x.font, (v) => set({ font: v }), mergedSkin().fonts?.heading ?? 'Outfit')),
      label(t('fontSize'), numberInput(x.size, '56', () => {}, (v) => set({ size: v }, `xsize-${i}`))),
      label(t('weight'), weight),
      label(t('align'), alignSeg),
      label(`${t('size')} (px)`, numberInput(x.w, '', () => {}, (v) => set({ w: v }, `xw-${i}`))),
    ]),
    label(t('color'), colorPicker(x.color, () => {}, (v) => set({ color: v }), x.fill, ['primary', 'accent-text', 'text', 'muted', 'bg', 'surface'])),
    label(t('fill'), colorPicker(x.fill, () => {}, (v) => set({ fill: v }))),
  );
  return card;
}

function fieldInput(field: string, p: Param | undefined): HTMLElement {
  const value = slide()?.props?.[field] ?? '';
  const long = (p?.max ?? 0) > 40 || value.length > 40;
  const i = long ? el('textarea', { value }) : el('input', { type: 'text', value });
  i.dataset.fieldInput = field;
  const count = el('span', { className: 'count' });
  count.dataset.fieldCount = field;
  const left = charsLeft(value, p?.max);
  if (left != null) { count.textContent = String(left); count.classList.toggle('over', left < 0); }
  i.oninput = () => { const l = charsLeft(i.value, p?.max); if (l != null) { count.textContent = String(l); count.classList.toggle('over', l < 0); } };
  i.onchange = () => { if (i.value !== (slide()?.props?.[field] ?? '')) setText(field, i.value); };
  return el('div', {}, [count, i]);
}

function photoCard(field: string): HTMLElement {
  const st = styleOf(field);
  const p = comp()?.params.find((x) => x.key === field);
  const set = (patch: Partial<Record<keyof FieldStyle, unknown>>, key = ''): void => { styleChange(field, patch, key); };
  const card = el('div', { className: 'card' }, [el('h3', { textContent: `🖼 ${shortLabel(p, field)}` })]);
  card.append(
    el('div', { className: 'row' }, [
      button(t('changePhoto'), () => pickPhoto({ kind: 'field', field })),
      button(t('fromBrand'), () => void pickBrandPicture((ref) => commit({ props: { [field]: ref } }, { reload: true, mutate: (s) => { s.props = { ...(s.props ?? {}), [field]: ref }; } }), () => pickPhoto({ kind: 'field', field }))),
      button(`✂ ${t('cropCut')}`, () => void cropPicture({ kind: 'field', field }), { title: t('cropCutHelp') }),
      button(`✥ ${t('crop')}`, () => { cropField = cropField === field ? null : field; drawOverlay(); drawPanels(); }, { className: cropField === field ? 'on' : '' }),
    ]),
    cropField === field ? el('p', { className: 'help', textContent: t('cropHint') }) : '',
    label(`${t('zoom')} ${Math.round((st.zoom ?? 1) * 100)} %`, range(st.zoom ?? 1, 1, 5, 0.05, (v) => styleLive(field, { zoom: v }), (v) => set({ zoom: v }, `zoom-${field}`))),
    el('div', { className: 'grid2' }, [
      label(t('focusX'), range(st.focusX ?? 50, 0, 100, 1, (v) => styleLive(field, { focusX: v }), (v) => set({ focusX: v }, `fx-${field}`))),
      label(t('focusY'), range(st.focusY ?? 50, 0, 100, 1, (v) => styleLive(field, { focusY: v }), (v) => set({ focusY: v }, `fy-${field}`))),
    ]),
    label(t('fit'), el('div', { className: 'seg' }, (['cover', 'contain'] as const).map((f) =>
      button(t(f), () => { set({ fit: f }); drawPanels(); }, { className: (st.fit ?? 'cover') === f ? 'on' : '' })))),
    el('div', { className: 'row' }, [button(`↺ ${t('resetStyle')}`, () => { commit({ style: { [field]: null } }, { mutate: (s) => setStyle(field, null, s) }); drawPanels(); })]),
  );
  return card;
}

function reviewCard(issues: { layer: string; kind: string; message: string }[]): HTMLElement {
  const card = el('div', { className: `card ${issues.length ? 'bad' : 'good'}` }, [el('h3', { textContent: `${issues.length ? '⚠' : '✓'} ${t('review')}` })]);
  if (!issues.length) { card.append(el('p', { className: 'help', textContent: t('reviewOk') })); return card; }
  for (const i of issues) {
    const ids = i.layer.split('+');
    const name = ids.map((id) => layers.find((x) => x.id === id)?.name ?? id).join(' + ');
    const b = el('button', { className: 'item', textContent: i.layer === '-' || !i.layer ? i.message : `${name}: ${i.message}` });   // '-' = the whole slide
    b.onclick = () => { selected = layers.find((x) => ids.includes(x.id))?.id ?? null; drawOverlay(); drawPanels(); };
    card.append(b);
  }
  card.append(el('p', { className: 'help', textContent: t('reviewOld') }));
  return card;
}

function slidePanel(s: Slide, c: CompInfo): Node[] {
  const out: Node[] = [];
  // index / total are filled automatically, *Fit fields are options for the AI.
  const texts = c.params.filter((p) => p.type !== 'image' && !/^(index|total)$|Fit$/.test(p.key));
  if (texts.length) {
    out.push(el('h2', { textContent: t('texts') }));
    for (const p of texts) out.push(label(shortLabel(p, p.key), fieldInput(p.key, p)));
  }
  const photos = c.params.filter((p) => p.type === 'image');
  if (photos.length) {
    out.push(el('h2', { textContent: t('photos') }));
    out.push(el('div', { className: 'row' }, photos.map((p) => button(`🖼 ${shortLabel(p, p.key)}`, () => pickPhoto({ kind: 'field', field: p.key })))));
  }
  out.push(el('h2', { textContent: t('background') }));
  const bgIsPhoto = !!s.background && !/^(#|rgb|hsl|linear|radial)/i.test(s.background);
  const color = el('input', { type: 'color', value: s.background?.startsWith('#') ? s.background.slice(0, 7) : '#000000' });
  color.onchange = () => commit({ background: color.value }, { reload: true, mutate: (x) => { x.background = color.value; } });
  out.push(el('div', { className: 'row' }, [
    color,
    button(`🖼 ${t('bgPhoto')}`, () => pickPhoto({ kind: 'background' })),
    button('🎨', () => void pickBrandPicture((ref) => commit({ background: ref }, { reload: true, mutate: (x) => { x.background = ref; } }), () => pickPhoto({ kind: 'background' })), { title: t('fromBrand') }),
    bgIsPhoto ? button('✂', () => void cropPicture({ kind: 'background' }), { title: t('cropCut') }) : '',
    button('∅', () => commit({ background: '', backgroundTint: '' }, { reload: true, mutate: (x) => { delete x.background; delete x.backgroundTint; } }), { title: t('clear') }),
  ]));
  if (bgIsPhoto) {
    const tint = Number(/rgba\(0,\s*0,\s*0,\s*([\d.]+)\)/.exec(s.backgroundTint ?? '')?.[1] ?? 0);
    out.push(label(`${t('tint')} ${Math.round(tint * 100)} %`, range(tint, 0, 0.8, 0.05, () => {}, (v) => {
      const val = v ? `rgba(0,0,0,${v})` : '';
      commit({ backgroundTint: val }, { reload: true, mutate: (x) => { x.backgroundTint = val; } });
    })));
  }
  return out;
}

// Brand panel: the 4 colors + 2 fonts, for this slide, this design or the brand itself.
function drawBrand(): void {
  const pane = $('pane-brand');
  const d = design();
  const s = slide();
  if (!d || !s || !state) { pane.replaceChildren(el('p', { className: 'help', textContent: t('empty') })); return; }
  const current = (): ThemeOverride => (scope === 'slide' ? s.theme ?? {} : scope === 'design' ? d.theme ?? {} : { colors: state?.brand.colors ?? {}, fonts: state?.brand.fonts ?? {} });
  const shown = mergedSkin();
  const setLocal = (o: ThemeOverride | null): void => {
    if (scope === 'slide') { if (o) s.theme = o; else delete s.theme; }
    else if (scope === 'design') { if (o) d.theme = o; else delete d.theme; }
    else if (state && o) state.brand = { ...state.brand, colors: { ...(o.colors ?? {}) }, fonts: { ...(o.fonts ?? {}) } };
  };
  const withChange = (part: 'colors' | 'fonts', key: string, v: string | null): ThemeOverride => {
    const cur = current();
    const next: ThemeOverride = { colors: { ...(cur.colors ?? {}) }, fonts: { ...(cur.fonts ?? {}) } };
    const bag = next[part] as Record<string, string>;
    if (v) bag[key] = v; else delete bag[key];
    return next;
  };
  const save = async (o: ThemeOverride | null): Promise<void> => {
    if (scope === 'slide') { commit({ theme: o }, { key: 'theme-slide', mutate: () => setLocal(o) }); return; }
    if (scope === 'design') {
      history.push(base ?? snap(), 'theme-design');
      base = null;
      setLocal(o);
      applyLive();
      drawUndo();
      try { takeCampaign(await send(() => api<Campaign>(`/api/design-theme/${basePath()}`, { method: 'POST', body: JSON.stringify({ theme: o }) }))); }
      catch (e) { toast((e as Error).message); }
      return;
    }
    try {
      const b = await send(() => api<Brand>('/api/brand', { method: 'POST', body: JSON.stringify(o ?? {}) }));
      if (state) state.brand = b;
      applyLive();
      toast(t('brandSaved'));
    } catch (e) { toast((e as Error).message); }
  };
  const seg = el('div', { className: 'seg' }, (['slide', 'design', 'brand'] as const).map((sc) =>
    button(t(sc === 'slide' ? 'scopeSlide' : sc === 'design' ? 'scopeDesign' : 'scopeBrand'), () => { scope = sc; drawBrand(); }, { className: scope === sc ? 'on' : '', disabled: sc === 'brand' && !state?.skin })));
  const colorRow = (key: 'primary' | 'accent' | 'background' | 'text', name: string): HTMLElement => {
    const val = current().colors?.[key];
    const eff = shown.colors?.[key] ?? themeVar(key === 'background' ? '--pp-bg' : `--pp-${key}`);
    const i = el('input', { type: 'color', value: (val ?? eff ?? '#000000').slice(0, 7) });
    i.oninput = () => { if (!base) base = snap(); setLocal(withChange('colors', key, i.value)); applyLive(); drawContrast(); };
    i.onchange = () => { void save(withChange('colors', key, i.value)).then(drawBrand); };
    const clear = el('button', { className: 'icon', textContent: '↺', title: t('clear'), disabled: !val || scope === 'brand' });
    clear.onclick = () => { void save(withChange('colors', key, null)).then(drawBrand); };
    return el('div', { className: 'row' }, [i, el('span', { textContent: name, className: 'grow' }), el('code', { className: 'muted', textContent: val ?? eff ?? '' }), clear]);
  };
  const note = el('div', {});
  const drawContrast = (): void => {
    const m = mergedSkin();
    const asked = parseHex(m.colors?.text ?? '');
    const got = themeVar('--pp-text');
    note.replaceChildren(asked && m.colors?.text?.toLowerCase() !== got ? el('div', { className: 'warn', textContent: t('textFixed').replace('{c}', got) }) : '');
  };
  drawContrast();
  const fontRow = (key: 'heading' | 'body', name: string): HTMLElement => label(name, fontSelect(current().fonts?.[key], (v) => {
    const o = withChange('fonts', key, v);
    setLocal(o);
    applyLive();
    void save(o).then(drawBrand);
  }, shown.fonts?.[key] ?? shown.fonts?.heading ?? 'Outfit'));
  pane.replaceChildren(
    el('h2', { textContent: t('brandTitle') }),
    el('div', { className: 'row' }, [button(`🎨 ${t('openBrand')}`, () => void showBrandHub())]),
    label(t('scope'), seg),
    el('h3', { textContent: '🎨' }),
    colorRow('primary', t('primary')),
    colorRow('accent', t('accentColor')),
    colorRow('background', t('bgc')),
    colorRow('text', t('textc')),
    note,
    el('p', { className: 'help', textContent: t('brandNote') }),
    el('h3', { textContent: t('fonts') }),
    el('div', { className: 'grid2' }, [fontRow('heading', t('heading')), fontRow('body', t('body'))]),
    scope === 'brand' ? '' : el('div', { className: 'row' }, [button(`↺ ${t('clearScope')}`, () => { void save(null).then(drawBrand); })]),
  );
}

function drawLayers(): void {
  const pane = $('pane-layers');
  if (!layers.length) { pane.replaceChildren(el('p', { className: 'muted', textContent: t('noLayers') })); return; }
  const adds = el('div', { className: 'row' }, [
    button(t('addText'), addText),
    button(t('addLogo'), () => void loadKit().then(() => { const l = bestLogo(); if (l) addPicture(l); else { toast(t('noLogo')); void showBrandHub(); } })),
    button(t('addImage'), () => void pickBrandPicture((ref) => addPicture(ref), () => pickPhoto({ kind: 'extra' }))),
  ]);
  pane.replaceChildren(adds, el('p', { className: 'help', textContent: t('layersHelp') }), ...[...layers].reverse().map((l) => {
    const a = adjustOf(l.id);
    const text = (l.el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
    const pick = el('button', { textContent: `${l.name}${l.visible ? '' : ` (${t('hidden')})`}`, title: text || l.id });
    pick.onclick = () => { selected = l.id; cropField = null; tab = 'edit'; drawOverlay(); drawPanels(); };
    const eye = el('button', { className: 'icon', textContent: a.hidden ? '🙈' : '👁', title: `${t('show')} / ${t('hide')}` });
    eye.onclick = () => { adjustChange(l.id, { hidden: !a.hidden }, ''); setTimeout(drawLayers, 30); };
    const undoB = el('button', { className: 'icon', textContent: '↺', title: t('resetPart') });
    undoB.onclick = () => { commit({ adjust: { [l.id]: null } }, { mutate: (s) => setAdjust(l.id, null, s) }); setTimeout(drawLayers, 30); };
    const up = button('⬆', () => { restack(l.id, true); setTimeout(drawLayers, 30); }, { className: 'icon', title: t('front') });
    const lock = button(a.locked ? '🔒' : '🔓', () => { adjustChange(l.id, { locked: !a.locked }, ''); setTimeout(drawLayers, 30); }, { className: `icon${a.locked ? ' on' : ''}`, title: t('lock') });
    const row = el('div', { className: `layer${l.id === selected ? ' sel' : ''}${l.visible ? '' : ' off'}${l.id === hovered ? ' hover' : ''}` }, [pick, up, lock, eye, undoB]);
    row.dataset.layer = l.id;
    row.onmouseenter = () => setHover(l.id);
    row.onmouseleave = () => setHover(null);
    return row;
  }));
}

function modal(children: Node[]): void {
  const close = el('button', { textContent: t('close') });
  close.onclick = () => $('modal').classList.remove('show');
  $('dialog').replaceChildren(...children, el('div', { className: 'row' }, [close]));
  $('modal').classList.add('show');
}

/** The same design in another format: with a template of the same kind, or the same template adapted, or a prompt for the AI. */
async function showFormats(): Promise<void> {
  if (!campaign || !designId) return;
  const r = await api<{ formats: Record<string, 'template' | 'adapt'>; sizes: Record<string, { w: number; h: number }> }>(`/api/variants/${basePath()}`)
    .catch(() => ({ formats: {} as Record<string, 'template' | 'adapt'>, sizes: {} as Record<string, { w: number; h: number }> }));
  const cur = slide()?.format ?? comp()?.format;
  const names: Record<string, string> = { '9:16': t('f916'), '4:5': t('f45'), '1:1': t('f11'), '16:9': t('f169') };
  const make = async (f: string, mode: 'template' | 'adapt', btn: HTMLButtonElement): Promise<void> => busy(btn, async () => {
    const v = await send(() => api<{ design: string; adapted: number[]; campaign: CampaignView }>(`/api/variant/${basePath()}`, { method: 'POST', body: JSON.stringify({ format: f, mode }) }));
    takeCampaign(v.campaign);
    $('modal').classList.remove('show');
    await loadState();
    openDesign(v.design);
    toast(t(v.adapted.length ? 'adaptedDone' : 'variantDone').replace('{d}', v.design));
  });
  const rows = Object.keys(SIZES).map((f) => {
    const [w, h] = SIZES[f] ?? [0, 0];
    const head = el('div', { className: 'row' }, [el('b', { className: 'grow', textContent: `${f} · ${names[f] ?? ''}` }), el('small', { className: 'muted', textContent: `${w}×${h}` })]);
    const box = el('div', { className: 'card fmt' }, [head]);
    if (f === cur) { head.append(el('span', { className: 'muted', textContent: `✓ ${t('current')}` })); return box; }
    if (r.formats[f] === 'template') {
      const b = button(t('makeWithTemplate'), () => void make(f, 'template', b), { className: 'primary' });
      head.append(b);
      return box;
    }
    const prompt = t('promptText').replace('{t}', designRow(designId)?.title || designId || '').replace('{d}', designId ?? '').replace('{c}', campaign?.title ?? '')
      .replace('{n}', names[f] ?? '').replace('{f}', f).replace('{w}', String(w)).replace('{h}', String(h));
    const copy = button(`📋 ${t('copyPrompt')}`, () => void navigator.clipboard.writeText(prompt).then(() => toast(t('promptCopied'))), { className: 'primary' });
    const adapt = button(`⤢ ${t('adapt')}`, () => void make(f, 'adapt', adapt), { title: t('adaptHelp') });
    box.append(el('p', { className: 'help', textContent: t('noTemplateShort') }), el('div', { className: 'prompt', textContent: prompt }), el('div', { className: 'row' }, [copy, adapt]));
    return box;
  });
  modal([el('h2', { textContent: t('formatsTitle') }), el('p', { className: 'help', textContent: t('formatsHelp') }), el('div', { className: 'fmts' }, rows)]);
}

// ---------- my brand: colors, fonts, logos, picture library ----------
interface Kit { name: string; colors: NonNullable<Skin['colors']>; fonts: NonNullable<Skin['fonts']>; logo: boolean; logoLight: boolean; assets: { id: string; name: string }[] }
let kit: Kit | null = null;
const brandFileUrl = (id: string): string => `/api/brand-file/${enc(id)}?t=${enc(token)}&v=${kitVersion}`;
let kitVersion = Date.now();
async function loadKit(): Promise<Kit> {
  kit = await api<Kit>('/api/brand-kit');
  return kit;
}
function takeKit(k: Kit): void {
  kit = k;
  kitVersion = Date.now();
  if (state) state.brand = { ...state.brand, name: k.name, colors: k.colors, fonts: k.fonts };
}
async function uploadBrand(url: string, file: Blob): Promise<void> {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) { toast('PNG, JPEG, WebP, GIF'); return; }
  try {
    takeKit(await send(() => api<Kit>(url, { method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' } })));
    toast(t('brandUpdated'));
    loadFrame();   // the logo of the slide follows the brand
  } catch (e) { toast((e as Error).message); }
}

/** "+ Logo": the white logo on a dark background, the main one elsewhere. */
function bestLogo(): string | null {
  if (!kit?.logo && !kit?.logoLight) return null;
  const bg = parseHex(themeVar('--pp-bg'));
  const dark = !!bg && luminance(bg) < 0.25;
  return dark && kit.logoLight ? 'brand:logo-light' : kit.logo ? 'brand:logo' : 'brand:logo-light';
}

/** What the Ideas are about besides the design: the version name, the slide, the chosen part and its text. */
function ideaFocus(): Pick<IdeaContext, 'label' | 'slide' | 'part'> {
  const label = design()?.label;
  const l = layers.find((x) => x.id === selected);
  const text = l ? (l.el.textContent ?? '').trim().replace(/\s+/g, ' ') : '';
  return {
    ...(label ? { label } : {}),
    slide: slideNo,
    ...(l ? { part: { name: l.name, ...(text ? { text } : {}) } } : {}),
  };
}

/** "Ideas": ready prompts about the open design, for the AI chat (the editor itself calls no AI). */
async function showIdeas(): Promise<void> {
  if (!campaign || !designId) return;
  const d = design();
  const k = kit ?? (state?.skin ? await loadKit().catch(() => null) : null);
  const ctx: IdeaContext = {
    campaign: campaign.title || campaign.slug,
    design: designId,
    slides: d?.slides.length ?? 1,
    problems: Object.values(d?.review ?? {}).reduce((n, list) => n + list.length, 0),
    hasLogo: !!(k?.logo || k?.logoLight),
    manual: Object.keys(d?.pendingManual ?? {}).length > 0,
    format: slide()?.format ?? comp()?.format,
    ...ideaFocus(),
  };
  const ideas = editorIdeas(ctx, lang);
  const cards = ideas.map((r) => el('div', { className: 'card idea' }, [
    el('b', { textContent: r.title }),
    el('small', { className: 'muted', textContent: r.when }),
    el('div', { className: 'prompt', textContent: r.prompt }),
    el('div', { className: 'row' }, [button(`📋 ${t('copyIdea')}`, () => void navigator.clipboard.writeText(r.prompt).then(() => toast(t('promptCopied'))))]),
  ]));
  modal([
    el('h2', { textContent: `💡 ${t('ideasTitle')}` }),
    el('p', { className: 'target' }, [el('span', { className: 'muted', textContent: `${t('ideasFor')} ` }), el('b', { textContent: ideasTarget(ctx, lang) })]),
    el('p', { className: 'help', textContent: t(ctx.part ? 'ideasHelpPart' : 'ideasHelp') }),
    el('div', { className: 'ideas' }, cards),
  ]);
}

async function showBrandHub(): Promise<void> {
  if (!state?.skin) { toast(t('noLogo')); return; }
  const k = await loadKit().catch((e: Error) => { toast(e.message); return null; });
  if (!k) return;
  const colorRow = (key: 'primary' | 'accent' | 'background' | 'text', name: string): HTMLElement => {
    const i = el('input', { type: 'color', value: (k.colors[key] ?? '#000000').slice(0, 7) });
    i.onchange = () => void send(() => api<Brand>('/api/brand', { method: 'POST', body: JSON.stringify({ colors: { [key]: i.value } }) }))
      .then((b) => { if (state) state.brand = { ...state.brand, ...b }; applyLive(); toast(t('brandSaved')); }).catch((e: Error) => toast(e.message));
    return el('label', { className: 'swrow' }, [i, el('span', { textContent: name })]);
  };
  const fontRow = (key: 'heading' | 'body', name: string): HTMLElement => {
    const sel = fontSelect(k.fonts[key], (v) => void send(() => api<Brand>('/api/brand', { method: 'POST', body: JSON.stringify({ fonts: { [key]: v ?? '' } }) }))
      .then((b) => { if (state) state.brand = { ...state.brand, ...b }; applyLive(); toast(t('brandSaved')); }).catch((e: Error) => toast(e.message)));
    return label(name, sel);
  };
  const logoSlot = (which: 'main' | 'light', has: boolean, name: string): HTMLElement => {
    const id = which === 'main' ? 'logo' : 'logo-light';
    const pic = has ? el('img', { src: brandFileUrl(id), alt: '' }) : el('div', { className: 'ph', textContent: '—' });
    return el('div', { className: `logo-slot${which === 'light' ? ' dark' : ''}` }, [pic, el('b', { textContent: name }), el('div', { className: 'row' }, [
      button(t('upload'), () => pickPhoto({ kind: 'logo', which })),
      has ? button(`✨ ${t('cutoutButton')}`, () => void showCutout(id, name), { title: t('cutoutHelp') }) : '',
      has ? button(`✂ ${t('cropCut')}`, () => void cropPicture({ kind: 'brand', id, name })) : '',
      which === 'light' && k.logo ? button(`⚪ ${has ? t('lightRemake') : t('lightMake')}`, () => void makeLight(), { title: t('lightMakeHelp') }) : '',
      has ? button(t('removeIt'), () => void send(() => api<Kit>(`/api/brand-logo/${which}`, { method: 'POST', body: '' })).then((x) => { takeKit(x); void showBrandHub(); })) : '',
    ])]);
  };
  const tiles = k.assets.map((a) => {
    const name = el('button', { className: 'aname', textContent: a.name, title: `brand:${a.id} · ${t('rename')}` });
    name.onclick = () => void askName(t('pictureName'), a.name).then((v) => {
      if (v) void send(() => api<Kit>(`/api/brand-asset/${enc(a.id)}`, { method: 'POST', body: JSON.stringify({ action: 'rename', name: v.name }) })).then(takeKit).catch((e: Error) => toast(e.message));
      void showBrandHub();
    });
    const del = button('✕', () => void ask(t('confirmForever').replace('{n}', a.name), t('removeIt'), true).then((ok) => {
      if (ok) void send(() => api<Kit>(`/api/brand-asset/${enc(a.id)}`, { method: 'POST', body: JSON.stringify({ action: 'remove' }) })).then(takeKit).catch((e: Error) => toast(e.message));
      void showBrandHub();
    }), { className: 'icon del', title: t('removeIt') });
    const cut = button('✨', () => void showCutout(a.id, a.name), { className: 'icon cut', title: t('cutoutButton') });
    const crop = button('✂', () => void cropPicture({ kind: 'brand', id: a.id, name: a.name }), { className: 'icon crop', title: t('cropCut') });
    return el('div', { className: 'asset' }, [el('img', { src: brandFileUrl(a.id), alt: '' }), name, del, cut, crop]);
  });
  modal([
    el('h2', { textContent: `🎨 ${t('myBrand')} · ${k.name}` }),
    el('div', { className: 'hub' }, [
      el('section', {}, [
        el('h3', { textContent: t('brandTitle') }),
        el('div', { className: 'grid2' }, [colorRow('primary', t('primary')), colorRow('accent', t('accentColor')), colorRow('background', t('bgc')), colorRow('text', t('textc'))]),
        el('div', { className: 'grid2' }, [fontRow('heading', t('heading')), fontRow('body', t('body'))]),
        el('p', { className: 'help', textContent: t('brandNote') }),
        el('h3', { textContent: t('logos') }),
        el('div', { className: 'grid2' }, [logoSlot('main', k.logo, t('logoMain')), logoSlot('light', k.logoLight, t('logoLight'))]),
      ]),
      el('section', {}, [
        el('h3', { textContent: t('library') }),
        el('div', { className: 'assets' }, [...tiles, button(t('addPicture'), () => pickPhoto({ kind: 'asset' }), { className: 'add' })]),
        el('p', { className: 'help', textContent: t('myBrandHelp') }),
      ]),
    ]),
  ]);
}

/** The white logo for dark backgrounds, made from the main logo. */
async function makeLight(): Promise<void> {
  toast(t('cutoutWorking'));
  try {
    takeKit(await send(() => api<Kit>('/api/brand-light-logo', { method: 'POST', body: JSON.stringify({ holes: true }) })));
    toast(t('lightMade'));
    loadFrame();
  } catch (e) { toast((e as Error).message); }
  void showBrandHub();
}

/** "Remove background": a preview on light and dark, then save (the picture is replaced) or go back. */
async function showCutout(id: string, name: string): Promise<void> {
  const holes = el('input', { type: 'checkbox', checked: true });
  const area = el('div', { className: 'cutout' }, [el('p', { className: 'help', textContent: t('cutoutWorking') })]);
  const save = button(`✓ ${t('cutoutSave')}`, () => void send(() => api<Kit>(`/api/brand-cutout/${enc(id)}`, { method: 'POST', body: JSON.stringify({ holes: holes.checked, save: true }) }))
    .then((x) => { takeKit(x); toast(t('cutoutSaved')); loadFrame(); void showBrandHub(); }).catch((e: Error) => toast(e.message)), { className: 'primary' });
  save.disabled = true;
  const run = async (): Promise<void> => {
    save.disabled = true;
    try {
      const r = await api<{ preview: string; background: string | null }>(`/api/brand-cutout/${enc(id)}`, { method: 'POST', body: JSON.stringify({ holes: holes.checked }) });
      area.replaceChildren(
        el('div', { className: 'cut-light' }, [el('img', { src: r.preview, alt: '' })]),
        el('div', { className: 'cut-dark' }, [el('img', { src: r.preview, alt: '' })]),
        el('div', { className: 'cut-check' }, [el('img', { src: r.preview, alt: '' })]),
      );
      if (!r.background) area.append(el('p', { className: 'help', textContent: t('cutoutAlready') }));
      save.disabled = false;
    } catch (e) {
      area.replaceChildren(el('p', { className: 'help warn', textContent: (e as Error).message }));
    }
  };
  holes.onchange = () => void run();
  modal([
    el('h2', { textContent: `✨ ${t('cutoutTitle')} · ${name}` }),
    el('p', { className: 'help', textContent: t('cutoutHelp') }),
    area,
    el('label', { className: 'swrow' }, [holes, el('span', { textContent: t('cutoutHoles') })]),
    el('div', { className: 'row' }, [save, button(t('cutoutBack'), () => void showBrandHub())]),
  ]);
  await run();
}

/** Choose a brand picture (logos + library) or upload a new file. */
async function pickBrandPicture(onPick: (ref: string) => void, onUpload: () => void): Promise<void> {
  const k = kit ?? await loadKit().catch(() => null);
  const choices: [string, string][] = [
    ...(k?.logo ? [['logo', t('logoMain')] as [string, string]] : []),
    ...(k?.logoLight ? [['logo-light', t('logoLight')] as [string, string]] : []),
    ...(k?.assets ?? []).map((a): [string, string] => [a.id, a.name]),
  ];
  const tiles = choices.map(([id, name]) => {
    const b = el('button', { className: `asset pick${id === 'logo-light' ? ' dark' : ''}` }, [el('img', { src: brandFileUrl(id), alt: '' }), el('span', { textContent: name })]);
    b.onclick = () => { $('modal').classList.remove('show'); onPick(`brand:${id}`); };
    return b;
  });
  modal([
    el('h2', { textContent: t('pickPicture') }),
    tiles.length ? el('div', { className: 'assets' }, tiles) : el('p', { className: 'help', textContent: t('emptyLibrary') }),
    el('div', { className: 'row' }, [
      button(`⬆ ${t('uploadNew')}`, () => { $('modal').classList.remove('show'); onUpload(); }, { className: 'primary' }),
      button(t('manageBrand'), () => void showBrandHub()),
    ]),
  ]);
}

// ---------- community gallery ----------
interface GalleryCard { code: string; id: string; name: string; description: string; format: string; category: string; tags: string[]; sectors: string[]; thumbnail: string; installed: boolean }
interface GalleryAnswer { entries: GalleryCard[]; categories: string[]; sectors: string[] }
const categoryName = (c: string): string => t(`category_${c.replace(/-/g, '_')}`);

/** Search the gallery and apply a template: a new version with the texts and photos of this design. */
async function showGallery(opts: { addSlide?: boolean } = {}): Promise<void> {
  const curFormat = slide()?.format ?? comp()?.format ?? '';
  const q = el('input', { type: 'text', placeholder: t('search') });
  const cat = el('select');
  const fmt = el('select', {}, [el('option', { value: '', textContent: t('allFormats') }), ...Object.keys(SIZES).map((f) => el('option', { value: f, textContent: f }))]);
  const sec = el('select');
  if (opts.addSlide && curFormat) { fmt.value = curFormat; fmt.disabled = true; }
  const grid = el('div', { className: 'ggrid' }, [el('p', { className: 'help', textContent: t('loading') })]);
  let first = true;
  const load = async (): Promise<void> => {
    const params = new URLSearchParams({ q: q.value, category: cat.value, format: fmt.value, sector: sec.value });
    let r: GalleryAnswer;
    try { r = await api<GalleryAnswer>(`/api/gallery?${params}`); } catch (e) { grid.replaceChildren(el('p', { className: 'warn', textContent: (e as Error).message })); return; }
    if (first) {
      first = false;
      cat.replaceChildren(el('option', { value: '', textContent: t('allCategories') }), ...r.categories.map((c) => el('option', { value: c, textContent: categoryName(c) })));
      sec.replaceChildren(el('option', { value: '', textContent: t('allSectors') }), ...r.sectors.map((c) => el('option', { value: c, textContent: c })));
    }
    if (!r.entries.length) { grid.replaceChildren(el('p', { className: 'help', textContent: t('galleryEmpty') })); return; }
    grid.replaceChildren(...r.entries.map((g) => {
      const img = el('img', { src: g.thumbnail, alt: '', loading: 'lazy' });
      img.onerror = () => img.replaceWith(el('div', { className: 'noimg' }));
      const many = (design()?.slides.length ?? 1) > 1;
      const apply = (all: boolean, b: HTMLButtonElement): void => void busy(b, async () => {
        if (!campaign || !designId) return;
        await queue;
        const v = await send(() => api<{ design: string; campaign: CampaignView }>(`/api/gallery-apply/${basePath()}`, { method: 'POST', body: JSON.stringify({ ref: g.code || g.id, id: g.id, ...(all ? {} : { slide: slideNo }) }) }));
        takeCampaign(v.campaign);
        $('modal').classList.remove('show');
        await loadState();
        openDesign(v.design);
        toast(t('appliedDone').replace('{d}', v.design).replace('{c}', g.code || g.name));
      });
      const b1: HTMLButtonElement = button(many ? t('applyHere') : t('apply'), () => apply(!many, b1), { className: 'primary', disabled: !design() });
      const b2: HTMLButtonElement = button(t('applyAll'), () => apply(true, b2), { disabled: !design() });
      const b3: HTMLButtonElement = button(`＋ ${t('addAsSlide').replace('{n}', String(slideNo + 1))}`, () => void busy(b3, async () => {
        $('modal').classList.remove('show');
        await addSlideAfter({ from: 'template', ref: g.code || g.id, id: g.id });
      }), { className: 'primary', disabled: !design() });
      return el('div', { className: 'gcard', title: g.description }, [img, el('div', { className: 'gb' }, [
        el('code', { textContent: `${g.code} · ${g.format}${g.installed ? ` · ${t('installed')}` : ''}` }),
        el('b', { textContent: g.name }),
        el('small', { textContent: `${categoryName(g.category)}${g.sectors.length ? ` · ${g.sectors.join(', ')}` : ''}` }),
        el('div', { className: 'row' }, opts.addSlide ? [b3] : many ? [b1, b2] : [b1]),
      ])]);
    }));
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  q.oninput = () => { clearTimeout(timer); timer = setTimeout(() => void load(), 300); };
  for (const s of [cat, fmt, sec]) s.onchange = () => void load();
  modal([el('h2', { textContent: `🧩 ${opts.addSlide ? t('slideGallery') : t('galleryTitle')}` }), el('p', { className: 'help', textContent: opts.addSlide ? t('slideGalleryHelp').replace('{f}', curFormat) : t('galleryHelp') }),
    ...(opts.addSlide || !design() ? [] : [el('div', { className: 'row' }, [button(`🧩 ${t('publishBtn')}`, () => void showPublish())])]),
    el('div', { className: 'gfilters' }, [q, cat, fmt, sec]), grid]);
  q.focus();
  await load();
}

/** Publish the current slide as a gallery template: side by side, your design and what goes out (no texts, photos or brand colors). */
async function showPublish(): Promise<void> {
  const s = slide();
  const c = comp();
  if (!s || !c || !campaign || !designId) return;
  const [w, h] = SIZES[c.format] ?? [1080, 1080];
  const k = 200 / w;
  const mine = el('div', { className: 'shot' });
  mine.style.height = `${h * k}px`;
  const shot = el('img', { src: imgUrl(slideNo, `&v=${Date.now()}`), alt: '' });
  shot.onerror = () => shot.remove();
  mine.append(shot);
  const out = el('div', { className: 'shot' });
  out.style.height = `${h * k}px`;
  const fr = el('iframe', { src: `/api/template-preview/${basePath()}/${slideNo}?t=${enc(token)}` });
  fr.setAttribute('sandbox', 'allow-same-origin');
  Object.assign(fr.style, { width: `${w}px`, height: `${h}px`, transform: `scale(${k})` });
  out.append(fr);
  const r = await api<GalleryAnswer>('/api/gallery?q=zz-none').catch(() => ({ entries: [], categories: ['offer', 'cover', 'carousel', 'announcement', 'event', 'quote', 'real-estate', 'food', 'education', 'other'], sectors: ['general'] } as GalleryAnswer));
  const name = el('input', { type: 'text', value: designRow(designId)?.title.slice(0, 40) ?? '' });
  const desc = el('input', { type: 'text' });
  const cat = el('select', {}, r.categories.map((x) => el('option', { value: x, textContent: categoryName(x) })));
  const sectors = el('div', { className: 'swatches' }, (r.sectors.length ? r.sectors : ['general']).map((x) => el('label', { className: 'swrow' }, [el('input', { type: 'checkbox', value: x, checked: x === 'general' }), x])));
  const tags = el('input', { type: 'text', placeholder: 'sale, product' });
  const read = (share: boolean): Record<string, unknown> => ({
    name: name.value, description: desc.value, category: cat.value, share,
    sectors: [...sectors.querySelectorAll<HTMLInputElement>('input:checked')].map((i) => i.value), tags: tags.value.split(',').map((x) => x.trim()).filter(Boolean),
  });
  // 1. Save the template on this computer (the AI and the gallery steps need its id).
  const saveTemplate = async (extra: Record<string, unknown> = {}): Promise<{ id: string; url?: string | null; code?: string; folder?: string; uploadUrl?: string; dropped?: string[] }> =>
    api(`/api/publish/${basePath()}/${slideNo}`, { method: 'POST', body: JSON.stringify({ ...read(false), ...extra }) });
  const USER_KEY = 'pp-github-user';
  const user = el('input', { type: 'text', placeholder: 'octocat', autocomplete: 'username', spellcheck: false });
  try { user.value = localStorage.getItem(USER_KEY) ?? ''; } catch { /* private window */ }
  const login = (): string => user.value.trim().replace(/^@/, '');
  const result = el('div', {});
  const fail = (e: unknown): void => { result.replaceChildren(el('p', { className: 'warn', textContent: (e as Error).message })); };

  // The browser path: no tools to install. Each step unlocks the next one.
  const prepared = el('div', {});
  const upload = el('a', { className: 'btn', target: '_blank', rel: 'noopener', textContent: `↗ ${t('pubOpenUpload')}` });
  upload.classList.add('off');
  const step4 = el('p', { textContent: t('pubStep4').replace('{i}', '…') });
  const prep: HTMLButtonElement = button(`📁 ${t('pubPrepare')}`, () => {
    if (!login()) { toast(t('pubNeedUser')); user.focus(); return; }
    try { localStorage.setItem(USER_KEY, login()); } catch { /* private window */ }
    void busy(prep, async () => {
      try {
        const x = await saveTemplate({ upload: true, open: true, author: login() });
        upload.href = x.uploadUrl ?? '#';
        upload.classList.remove('off');
        step4.textContent = t('pubStep4').replace('{i}', x.id);
        prepared.replaceChildren(
          el('p', { className: 'ok', textContent: `✓ ${t('pubPrepared').replace('{c}', x.code ?? '').replace('{i}', x.id)}` }),
          el('code', { className: 'path', textContent: x.folder ?? '' }),
          ...(x.dropped?.length ? [el('p', { className: 'help', textContent: t('pubDropped').replace('{t}', x.dropped.join(', ')) })] : []),
          button(t('pubOpenFolder'), () => void api('/api/upload-folder', { method: 'POST' }).catch(fail)),
        );
        result.replaceChildren();
      } catch (e) { fail(e); }
    });
  }, { className: 'primary' });
  const stepBox = (n: number, children: (Node | string)[]): HTMLElement => el('li', { className: 'pstep' }, [el('span', { className: 'pnum', textContent: String(n) }), el('div', {}, children)]);
  const steps = el('ol', { className: 'psteps' }, [
    stepBox(1, [el('p', { textContent: t('pubStep1') }), el('a', { className: 'btn', href: 'https://github.com/signup', target: '_blank', rel: 'noopener', textContent: `↗ ${t('pubSignup')}` })]),
    stepBox(2, [el('p', { textContent: t('pubStep2') }), label(t('pubUser'), user), prep, prepared]),
    stepBox(3, [el('p', { textContent: t('pubStep3') }), upload]),
    stepBox(4, [step4]),
    stepBox(5, [el('p', { textContent: t('pubStep5') })]),
  ]);

  // Claude path: the same template, then a ready message for the chat (share_component).
  const copy: HTMLButtonElement = button(`📋 ${t('pubCopyPrompt')}`, () => void busy(copy, async () => {
    try {
      const x = await saveTemplate();
      const p = t('publishPrompt').replace('{n}', name.value).replace('{i}', x.id).replace('{s}', (read(true).sectors as string[]).join(', ') || 'general')
        + (login() ? t('publishPromptUser').replace('{u}', login()) : '');
      await navigator.clipboard.writeText(p);
      toast(t('promptCopied'));
      result.replaceChildren(el('div', { className: 'prompt', textContent: p }));
    } catch (e) { fail(e); }
  }));
  const ghBox = el('div', { hidden: true }, []);
  const gh: HTMLButtonElement = button(`🧩 ${t('pubGhBtn')}`, () => void (async () => {
    if (!(await askInside(t('publishConfirm')))) return;
    await busy(gh, async () => {
      try {
        const x = await saveTemplate({ share: true });
        if (x.url) result.replaceChildren(el('p', {}, [`✓ ${t('published')} `, el('a', { href: x.url, target: '_blank', rel: 'noopener', textContent: x.url })]));
      } catch (e) { fail(e); }
    });
  })());
  ghBox.append(el('h3', { textContent: t('pubGhTitle') }), gh);
  void api<{ gh: boolean }>('/api/publish-status').then((x) => { ghBox.hidden = !x.gh; }).catch(() => undefined);
  const save: HTMLButtonElement = button(t('publishSaveOnly'), () => void busy(save, async () => {
    try { await saveTemplate(); result.replaceChildren(el('p', { textContent: `✓ ${t('savedTemplate').replace('{n}', name.value)}` })); } catch (e) { fail(e); }
  }));
  modal([
    el('h2', { textContent: `🧩 ${t('publishTitle')}` }),
    el('p', { className: 'help' }, [t('publishHelp'), ' ', el('a', { href: `https://molidestroyer.github.io/promptpaint/${lang === 'es' ? '?lang=es' : ''}#share-template`, target: '_blank', rel: 'noopener', textContent: `${t('pubGuide')} ↗` })]),
    el('div', { className: 'pubgrid' }, [
      el('div', {}, [el('h3', { textContent: t('yourDesign') }), mine]),
      el('div', {}, [el('h3', { textContent: t('whatGoesOut') }), out]),
      el('div', {}, [label(t('tplName'), name), label(t('tplDesc'), desc), label(t('category'), cat), label(t('sectors'), sectors), label(t('tags'), tags)]),
    ]),
    el('div', { className: 'pubways' }, [
      el('div', {}, [el('h3', { textContent: t('pubStepsTitle') }), steps]),
      el('div', {}, [
        el('h3', { textContent: t('pubClaudeTitle') }), el('p', { className: 'help', textContent: t('pubClaudeHelp') }), copy,
        ghBox, el('div', { className: 'row' }, [save]), result,
      ]),
    ]),
  ]);
}

/** A yes / no question shown on top of an open dialog (the dialog stays). */
function askInside(text: string): Promise<boolean> {
  return new Promise((resolve) => {
    const box = el('div', { className: 'card bad' });
    const done = (v: boolean): void => { box.remove(); resolve(v); };
    box.append(el('p', { textContent: text, className: 'ask' }), el('div', { className: 'row' }, [button(t('cancel'), () => done(false)), button(t('ok'), () => done(true), { className: 'primary' })]));
    $('dialog').prepend(box);
  });
}

function showKeys(): void {
  const rows: [string, string][] = [
    ['Ctrl+Z · Ctrl+Y', t('kUndo')], ['← ↑ → ↓', t('kMove')], ['Enter · F2', t('kEdit')], ['Supr / Del', t('kHide')],
    ['Esc', t('kEsc')], ['Tab', t('kTab')], ['Ctrl+D', t('kDup')], ['Ctrl+S', t('kPng')], ['PgUp · PgDn', t('kSlides')],
    ['Alt', t('kAlt')], ['Shift', t('kShift')], [t('wheelKey'), t('kWheel')], ['Ctrl+V', t('kPaste')],
  ];
  modal([el('h2', { textContent: t('keysTitle') }), el('table', { className: 'keys' }, rows.map(([k, v]) => el('tr', {}, [el('td', {}, [el('kbd', { textContent: k })]), el('td', { textContent: v })])))]);
}

// ---------- buttons ----------
$('reset').onclick = () => {
  const s = slide();
  if (!s?.adjust && !s?.style && !s?.theme) return;
  const ids = Object.keys(s.adjust ?? {});
  const fields = Object.keys(s.style ?? {});
  commit({ adjust: Object.fromEntries(ids.map((k) => [k, null])), style: Object.fromEntries(fields.map((k) => [k, null])), theme: null }, {
    mutate: (x) => { delete x.adjust; delete x.style; delete x.theme; },
  });
  drawPanels();
};
// Export: render the real PNG(s), then download them (one PNG, or a ZIP for a carousel).
$<HTMLButtonElement>('render').onclick = function () {
  const btn = this as HTMLButtonElement;
  void busy(btn, async () => {
    await queue;
    await api(`/api/render/${basePath()}`, { method: 'POST' });
    const total = design()?.slides.length ?? 1;
    if (total > 1) {
      const r = await api<{ download: string }>(`/api/export/${basePath()}`, { method: 'POST', body: JSON.stringify({ format: 'zip' }) });
      location.href = `${r.download}?t=${enc(token)}`;
    } else location.href = imgUrl(1, '&download=1');
    toast(t('rendered'));
    await reopen();   // brings the automatic review of each slide
  });
};
$<HTMLButtonElement>('saveVersion').onclick = function () {
  if (!designId) return;
  const from = designId;
  void busy(this as HTMLButtonElement, async () => {
    await queue;
    await designAction(from, 'copy');
    toast(t('versionSaved').replace('{d}', designId ?? ''));
  });
};
$('undo').onclick = undo;
$('redo').onclick = redo;
$('snapBtn').onclick = () => { snapOn = !snapOn; $('snapBtn').classList.toggle('on', snapOn); };
$('keysBtn').onclick = showKeys;
$('formatsBtn').onclick = () => void showFormats();
$('galleryBtn').onclick = () => void showGallery();
// The "add" rail next to the slide: always in sight (it was only in the Layers tab before).
$('addTextBtn').onclick = () => addText();
$('addImageBtn').onclick = () => void pickBrandPicture((ref) => addPicture(ref), () => pickPhoto({ kind: 'extra' }));
$('addIconBtn').onclick = () => void showIcons();
$('addLogoBtn').onclick = () => void loadKit().then(() => { const l = bestLogo(); if (l) addPicture(l); else { toast(t('noLogo')); void showBrandHub(); } });
$('ideasBtn').onclick = () => void showIdeas();
$('publishBtn').onclick = () => void showPublish();
document.querySelectorAll<HTMLButtonElement>('.tabs button').forEach((b) => {
  b.onclick = () => { tab = (b.dataset.tab as Tab) ?? 'edit'; drawPanels(); };
});
$<HTMLInputElement>('file').onchange = () => {
  const f = $<HTMLInputElement>('file').files?.[0];
  if (f && photoTarget) void uploadPhoto(f, photoTarget);
};
$<HTMLButtonElement>('copyImg').onclick = function () {
  void busy(this as HTMLButtonElement, async () => {
    const res = await fetch(imgUrl(slideNo));
    if (!res.ok) throw new Error(t('notRendered'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': await res.blob() })]);
    toast(t('copied'));
  });
};
for (const format of ['zip', 'pdf'] as const) {
  $<HTMLButtonElement>(format).onclick = function () {
    void busy(this as HTMLButtonElement, async () => {
      const r = await api<{ download: string }>(`/api/export/${basePath()}`, { method: 'POST', body: JSON.stringify({ format }) });
      location.href = `${r.download}?t=${enc(token)}`;
    });
  };
}
$<HTMLButtonElement>('cloud').onclick = function () {
  void busy(this as HTMLButtonElement, async () => {
    const r = await api<{ folder: string }>(`/api/export/${basePath()}`, { method: 'POST', body: JSON.stringify({ format: 'cloud' }) });
    toast(`${t('cloudDone')} ${r.folder}`);
  });
};
$<HTMLButtonElement>('phone').onclick = function () {
  void busy(this as HTMLButtonElement, async () => {
    const r = await api<{ url: string; qrSvg: string }>(`/api/share/${basePath()}`, { method: 'POST' });
    const qr = el('div', { className: 'qr' });
    // The SVG comes from our own server (qrcode library), not from a component.
    qr.innerHTML = r.qrSvg;
    modal([el('h2', { textContent: t('phoneTitle') }), qr, el('p', { className: 'muted', textContent: r.url }), el('p', { className: 'help', textContent: t('phoneHelp') })]);
  });
};
// ---------- share online (a public link through the tunnel; read-only for who opens it) ----------
interface OnlineView {
  online: boolean; campaign?: string; design?: string | null; link?: string; devices?: number; maxDevices?: number;
  expiresAt?: string; qrSvg?: string; lastError?: string | null; disabled?: boolean; dnsReady?: boolean;
}
let onlinePoll: number | null = null;
function drawOnlinePill(on: boolean): void {
  $('onlinePill').hidden = !on;
  // While online, check now and then: the share stops by itself at the end of its time.
  if (on && onlinePoll === null) {
    onlinePoll = window.setInterval(() => void api<OnlineView>('/api/online').then((s) => { if (!s.online) drawOnlinePill(false); }).catch(() => {}), 15000);
  } else if (!on && onlinePoll !== null) { window.clearInterval(onlinePoll); onlinePoll = null; }
}
const onlineCall = (body: Record<string, unknown>): Promise<OnlineView> => api<OnlineView>('/api/online', { method: 'POST', body: JSON.stringify(body) });

async function showOnline(): Promise<void> {
  const s = await api<OnlineView>('/api/online');
  drawOnlinePill(s.online);
  if (s.online) return onlineLive(s);
  if (s.disabled) return modal([el('h2', { textContent: t('onlineTitle') }), el('p', { className: 'help', textContent: t('onlineDisabled') })]);
  const pick = (opts: [string, string][], value: string): HTMLSelectElement => el('select', {}, opts.map(([v, txt]) => el('option', { value: v, textContent: txt, selected: v === value })));
  const what = pick([...(designId ? [['design', `${t('onlineThisDesign')} (${design()?.label || designId})`] as [string, string]] : []), ['campaign', t('onlineCampaign')]], designId ? 'design' : 'campaign');
  const hours = pick(['1', '2', '8', '24'].map((h) => [h, t('onlineHoursN').replace('{n}', h)]), '2');
  const devices = pick(['1', '3', '10', '25', '50'].map((n) => [n, n]), '10');
  const start = el('button', { className: 'primary big', textContent: t('onlineStart') });
  const status = el('p', { className: 'muted' });
  start.onclick = () => void busy(start, async () => {
    if (!campaign) throw new Error(t('onlineNoDesign'));
    status.textContent = t('onlineStarting');
    try {
      const r = await onlineCall({ action: 'start', campaign: campaign.slug, design: what.value === 'design' ? designId : null, hours: Number(hours.value), maxDevices: Number(devices.value) });
      drawOnlinePill(true);
      onlineLive(r);
    } finally { status.textContent = ''; }
  });
  modal([
    el('h2', { textContent: `🌐 ${t('onlineTitle')}` }),
    el('p', { className: 'help', textContent: t('onlineIntro') }),
    ...(s.lastError ? [el('p', { className: 'muted', textContent: `${t('onlineLost')} ${s.lastError}` })] : []),
    el('div', { className: 'online-form' }, [label(t('onlineWhat'), what), label(t('onlineHours'), hours), label(t('onlineDevices'), devices)]),
    el('p', { className: 'muted', textContent: t('onlineFirst') }),
    start, status,
  ]);
}

function onlineLive(s: OnlineView): void {
  const qr = el('div', { className: 'qr' });
  qr.innerHTML = s.qrSvg ?? '';   // our own server makes it (qrcode library)
  const until = s.expiresAt ? new Date(s.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  const copy = el('button', { textContent: t('onlineCopy') });
  copy.onclick = () => void navigator.clipboard.writeText(s.link ?? '').then(() => toast(t('copied')));
  const again = el('button', { textContent: t('onlineNew') });
  again.onclick = () => void busy(again, async () => { onlineLive(await onlineCall({ action: 'new-link' })); toast(t('onlineNewDone')); });
  const off = el('button', { className: 'danger primary', textContent: t('onlineStop') });
  off.onclick = () => void busy(off, async () => { await onlineCall({ action: 'stop' }); drawOnlinePill(false); $('modal').classList.remove('show'); toast(t('onlineStopped')); });
  modal([
    el('h2', { className: 'online-live', textContent: `● ${t('onlineLive')}` }),
    el('p', { textContent: `${s.campaign ?? ''}${s.design ? ` · ${s.design}` : ''}` }),
    qr,
    el('p', { className: 'online-link', textContent: s.link ?? '' }),
    el('p', { className: 'muted', textContent: `${t('onlineUntil').replace('{t}', until)} ${t('onlineCount').replace('{n}', String(s.devices ?? 0)).replace('{max}', String(s.maxDevices ?? 0))}` }),
    ...(s.dnsReady === false ? [el('p', { className: 'help', textContent: t('onlineWait') })] : []),
    el('p', { className: 'help', textContent: `${t('onlineCopyHint')} ${t('onlineSafe')}` }),
    el('div', { className: 'row' }, [copy, again, off]),
  ]);
}
$<HTMLButtonElement>('online').onclick = function () { void busy(this as HTMLButtonElement, showOnline); };
$('onlinePill').onclick = () => void showOnline().catch((e: Error) => toast(e.message));
$('swipeBtn').onclick = () => {
  const d = design();
  if (!d) return;
  const v = Date.now();
  modal([el('div', { className: 'swipe' }, d.slides.map((_, i) => el('img', { src: imgUrl(i + 1, `&v=${v}`), alt: '' })))]);
};
$<HTMLButtonElement>('saveCap').onclick = function () {
  void busy(this as HTMLButtonElement, async () => {
    await api(`/api/caption/${basePath()}`, { method: 'POST', body: JSON.stringify({ caption: $<HTMLTextAreaElement>('caption').value }) });
    toast(t('saved'));
  });
};
$('copyCap').onclick = () => void navigator.clipboard.writeText($<HTMLTextAreaElement>('caption').value).then(() => toast(t('copied')));
$('supportClose').onclick = () => { $('support').classList.remove('show'); void api('/api/support-shown', { method: 'POST' }); };
$('modal').onclick = (e) => { if (e.target === $('modal')) $('modal').classList.remove('show'); };
$('stage').onpointerdown = (e) => {
  if (e.target !== $('stage')) return;
  finishEdit(true);
  if (selected || cropField) { selected = null; cropField = null; drawOverlay(); drawPanels(); }
};

// Drop a photo on the slide.
const stage = $('stage');
stage.ondragover = (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); stage.classList.add('drop'); } };
stage.ondragleave = () => stage.classList.remove('drop');
stage.ondrop = (e) => {
  stage.classList.remove('drop');
  const f = e.dataTransfer?.files[0];
  if (!f) return;
  e.preventDefault();
  void uploadPhoto(f, photoTargetAt(e.clientX, e.clientY));
};
document.addEventListener('paste', (e) => {
  if (editing || isTyping(e.target)) return;
  const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'));
  const f = item?.getAsFile();
  if (!f || !slide()) return;
  e.preventDefault();
  void uploadPhoto(f, photoTargetAt());
});

const isTyping = (target: EventTarget | null): boolean => {
  const e = target as HTMLElement | null;
  return !!e && (e.tagName === 'INPUT' || e.tagName === 'TEXTAREA' || e.tagName === 'SELECT' || e.isContentEditable);
};

// ---------- keyboard ----------
document.addEventListener('keydown', (e) => {
  if (editing) return;   // the edited text has its own keys (in the preview document)
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key;
  if (mod && k.toLowerCase() === 'z') { if (isTyping(e.target)) return; e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
  if (mod && k.toLowerCase() === 'y') { if (isTyping(e.target)) return; e.preventDefault(); redo(); return; }
  if (mod && k.toLowerCase() === 's') { e.preventDefault(); $<HTMLButtonElement>('render').click(); return; }
  if (isTyping(e.target)) return;
  if (mod && k.toLowerCase() === 'd') { e.preventDefault(); void duplicate(slideNo); return; }
  if (k === '?') { showKeys(); return; }
  if (k === 'PageDown') { e.preventDefault(); goSlide(slideNo + 1); return; }
  if (k === 'PageUp') { e.preventDefault(); goSlide(slideNo - 1); return; }
  if (k === 'Escape') { selected = null; cropField = null; drawOverlay(); drawPanels(); $('modal').classList.remove('show'); return; }
  if (k === 'Tab' && layers.length) {
    e.preventDefault();
    const vis = layers.filter((l) => l.visible);
    const i = vis.findIndex((l) => l.id === selected);
    selected = vis[(i + (e.shiftKey ? vis.length - 1 : 1)) % vis.length]?.id ?? null;
    cropField = null;
    drawOverlay();
    drawPanels();
    return;
  }
  const l = layers.find((x) => x.id === selected);
  if (!l) return;
  if (k === 'Enter' || k === 'F2') {
    const f = l.fields.find((x) => !isImageField(x) && x.getBoundingClientRect().width > 0);
    if (f) { e.preventDefault(); startEdit(f); }
    return;
  }
  if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); adjustChange(l.id, { hidden: true }, ''); selected = null; drawPanels(); return; }
  if (k.startsWith('Arrow')) {
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    const a = adjustOf(l.id);
    const dx = k === 'ArrowLeft' ? -step : k === 'ArrowRight' ? step : 0;
    const dy = k === 'ArrowUp' ? -step : k === 'ArrowDown' ? step : 0;
    adjustChange(l.id, { x: (a.x ?? 0) + dx, y: (a.y ?? 0) + dy }, `arrow-${l.id}`);
    drawPanels();
  }
});

// The AI can change the campaign while the editor is open: check every 2 s.
// Its change becomes one undo step, so the user can go back to their version.
async function pollChanges(): Promise<void> {
  if (!campaign) return void loadState().catch(() => {});
  if (pending > 0 || editing || base) return;
  const c = await api<Campaign>(`/api/campaigns/${enc(campaign.slug)}`).catch(() => null);
  if (!c || (c.updatedAt ?? '') === lastUpdated || pending > 0 || editing) return;
  const before = snap();
  const newest = Object.keys(c.designs).pop() ?? null;
  const newDesign = newest !== designId && !!newest && !campaign.designs[newest];
  const prev = designId;
  if (newDesign) { designId = newest; history.clear(); }
  const now = c.designs[designId ?? ''];
  const changed = !newDesign && JSON.stringify({ s: now?.slides, t: now?.theme ?? null }) !== JSON.stringify({ s: before.slides, t: before.theme });
  if (changed) history.push(before);
  const from = designId;
  await openCampaign(c.slug, true);
  if (newDesign) aiBar(t('aiNewVersion').replace('{d}', designId ?? ''), [], prev && campaign?.designs[prev] ? [[`← ${t('aiBackTo').replace('{d}', prev)}`, () => openDesign(prev)]] : []);
  else if (changed && designId === from) { showAiChange(before); drawUndo(); }
}
setInterval(() => void pollChanges().catch(() => {}), 2000);
window.addEventListener('resize', () => loadFrame());

document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((n) => { n.textContent = t(n.dataset.i18n ?? ''); });
document.querySelectorAll<HTMLElement>('[data-i18n-title]').forEach((n) => { n.title = t(n.dataset.i18nTitle ?? ''); });
document.documentElement.lang = lang;
$('saving').textContent = `✓ ${t('savedLong')}`;
// Language: English by default; the choice is kept in this browser.
const langSel = $<HTMLSelectElement>('langSel');
langSel.replaceChildren(...LANGS.map((l) => el('option', { value: l, textContent: LANG_NAMES[l], selected: l === lang })));
langSel.onchange = () => { try { localStorage.setItem(LANG_KEY, langSel.value); } catch { /* private window: this page only */ } location.reload(); };
const fromHash = new URLSearchParams(location.hash.slice(1)).get('c');
void api<Record<string, CompInfo>>('/api/components').then((c) => { comps = c; })
  .then(loadState)
  .then(() => (fromHash ? openCampaign(fromHash) : undefined))
  .catch((e: Error) => { $('empty').textContent = e.message; });
drawUndo();
