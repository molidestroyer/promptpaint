// Browser code of the visual editor. Compiled by tsc to dist/src/web/client/editor.js.
// Only type imports: the browser loads this one file and nothing else.
import type { Campaign, LayerAdjust, LayerInfo } from '../../types.js';

interface CampaignRow { slug: string; title: string; archived: boolean; designs: number; renders: number }
interface State { campaigns: CampaignRow[]; skin: string | null; support: { url: string } | null }
interface LayerReport { width: number; height: number; layers: LayerInfo[] }

const TEXT: Record<string, Record<string, string>> = {
  en: {
    campaigns: 'Campaigns', archived: 'Archived', reset: 'Reset slide', render: 'Make PNG', download: 'Download',
    empty: 'Ask the AI for a design. It shows here.', layers: 'Layers', close: 'Close',
    help: 'Drag a box to move it. Mouse wheel on a box to scale it. Arrow keys move the selected layer (Shift = 10 px). The AI sees your changes.',
    supportText: 'promptpaint is free. Your coffee keeps it alive.', skin: 'Brand', none: 'none yet', slide: 'Slide', hidden: 'hidden',
    rendered: 'PNG ready', noLayers: 'This slide has no movable layers.',
  },
  es: {
    campaigns: 'Campañas', archived: 'Archivadas', reset: 'Restablecer', render: 'Hacer PNG', download: 'Descargar',
    empty: 'Pide un diseño a la IA. Aparece aquí.', layers: 'Capas', close: 'Cerrar',
    help: 'Arrastra una caja para moverla. Rueda del ratón sobre una caja para escalarla. Las flechas mueven la capa elegida (Mayús = 10 px). La IA ve tus cambios.',
    supportText: 'promptpaint es gratis. Tu café lo mantiene vivo.', skin: 'Marca', none: 'todavía ninguna', slide: 'Diapositiva', hidden: 'oculta',
    rendered: 'PNG listo', noLayers: 'Esta diapositiva no tiene capas movibles.',
  },
};
const lang = navigator.language.toLowerCase().startsWith('es') ? 'es' : 'en';
const t = (k: string): string => TEXT[lang]?.[k] ?? TEXT.en?.[k] ?? k;

const token = document.querySelector<HTMLMetaElement>('meta[name="pp-token"]')?.content ?? '';
const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing`);
  return el as T;
};
const enc = encodeURIComponent;

async function api<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', 'X-PP-Token': token, ...(init.headers ?? {}) } });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? res.statusText);
  return data;
}

let campaign: Campaign | null = null;
let designId: string | null = null;
let slideNo = 1;
let report: LayerReport | null = null;
let selected: string | null = null;
let scale = 1;
let lastUpdated = '';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, children: (Node | string)[] = []): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

const currentSlide = () => (campaign && designId ? campaign.designs[designId]?.slides[slideNo - 1] : undefined);
const adjustOf = (id: string): LayerAdjust => currentSlide()?.adjust?.[id] ?? {};

async function loadState(): Promise<void> {
  const s = await api<State>('/api/campaigns');
  $('skin').textContent = `${t('skin')}: ${s.skin ?? t('none')}`;
  for (const [box, archived] of [['campaigns', false], ['archived', true]] as const) {
    const list = $(box);
    list.replaceChildren(...s.campaigns.filter((c) => c.archived === archived).map((c) => {
      const b = el('button', { className: `item${campaign?.slug === c.slug ? ' active' : ''}` }, [c.title, el('small', { textContent: `${c.designs} · ${c.renders} PNG` })]);
      b.onclick = () => void openCampaign(c.slug);
      return b;
    }));
  }
  if (s.support) {
    $<HTMLAnchorElement>('supportLink').href = s.support.url;
    $('support').classList.add('show');
  }
}

async function openCampaign(slug: string, keepPosition = false): Promise<void> {
  campaign = await api<Campaign>(`/api/campaigns/${enc(slug)}`);
  lastUpdated = campaign.updatedAt ?? '';
  location.hash = `c=${enc(slug)}`;
  const ids = Object.keys(campaign.designs);
  if (!keepPosition || !designId || !campaign.designs[designId]) designId = ids[ids.length - 1] ?? null;
  if (!keepPosition) slideNo = 1;
  await loadState();
  drawTabs();
  await drawSlide();
}

function drawTabs(): void {
  const ids = campaign ? Object.keys(campaign.designs) : [];
  $('designs').replaceChildren(...ids.map((id) => {
    const b = el('button', { textContent: id, className: id === designId ? 'primary' : '' });
    b.onclick = () => { designId = id; slideNo = 1; drawTabs(); void drawSlide(); };
    return b;
  }));
  const count = designId && campaign ? campaign.designs[designId]?.slides.length ?? 0 : 0;
  $('slides').replaceChildren(...Array.from({ length: count > 1 ? count : 0 }, (_, i) => {
    const b = el('button', { textContent: `${t('slide')} ${i + 1}`, className: i + 1 === slideNo ? 'primary' : '' });
    b.onclick = () => { slideNo = i + 1; drawTabs(); void drawSlide(); };
    return b;
  }));
  $('download').hidden = true;
}

async function drawSlide(): Promise<void> {
  const stage = $('stage');
  if (!campaign || !designId) { stage.replaceChildren($('empty')); $('layers').replaceChildren(); return; }
  const base = `${enc(campaign.slug)}/${enc(designId)}/${slideNo}`;
  report = await api<LayerReport>(`/api/layers/${base}`);
  const room = stage.getBoundingClientRect();
  scale = Math.min((room.width - 40) / report.width, (room.height - 40) / report.height, 1);
  const canvas = el('div', { className: 'canvas' });
  canvas.style.width = `${report.width * scale}px`;
  canvas.style.height = `${report.height * scale}px`;
  const frame = el('iframe', { src: `/api/preview/${base}?t=${enc(token)}&v=${Date.now()}` });
  frame.setAttribute('sandbox', '');
  frame.style.width = `${report.width}px`;
  frame.style.height = `${report.height}px`;
  frame.style.transform = `scale(${scale})`;
  canvas.append(frame, ...report.layers.filter((l) => l.visible).map(layerBox));
  stage.replaceChildren(canvas);
  drawLayerList();
}

function layerBox(l: LayerInfo): HTMLElement {
  const box = el('div', { className: `box${l.id === selected ? ' sel' : ''}` }, [el('span', { className: 'tag', textContent: l.name })]);
  Object.assign(box.style, { left: `${l.x * scale}px`, top: `${l.y * scale}px`, width: `${l.w * scale}px`, height: `${l.h * scale}px` });
  box.onpointerdown = (ev) => {
    selected = l.id;
    box.setPointerCapture(ev.pointerId);
    const sx = ev.clientX, sy = ev.clientY, left = l.x * scale, top = l.y * scale;
    box.onpointermove = (m) => { box.style.left = `${left + m.clientX - sx}px`; box.style.top = `${top + m.clientY - sy}px`; };
    box.onpointerup = (u) => {
      box.onpointermove = null;
      const dx = Math.round((u.clientX - sx) / scale), dy = Math.round((u.clientY - sy) / scale);
      const a = adjustOf(l.id);
      if (dx || dy) void save({ [l.id]: { x: (a.x ?? 0) + dx, y: (a.y ?? 0) + dy } });
      else { drawLayerList(); document.querySelectorAll('.box').forEach((b) => b.classList.remove('sel')); box.classList.add('sel'); }
    };
  };
  // The wheel scales the box at once; the save waits until the wheel stops (each save re-measures the page).
  let pending = adjustOf(l.id).scale ?? 1;
  let timer: ReturnType<typeof setTimeout> | undefined;
  box.onwheel = (w) => {
    w.preventDefault();
    const prev = pending;
    pending = Math.max(0.2, Math.min(5, pending * (w.deltaY < 0 ? 1.05 : 1 / 1.05)));
    box.style.transform = `scale(${pending / (adjustOf(l.id).scale ?? 1)})`;
    selected = l.id;
    clearTimeout(timer);
    if (prev !== pending) timer = setTimeout(() => void save({ [l.id]: { scale: Math.round(pending * 1000) / 1000 } }), 350);
  };
  return box;
}

function drawLayerList(): void {
  if (!report) return;
  if (!report.layers.length) { $('layers').replaceChildren(el('p', { className: 'muted', textContent: t('noLayers') })); return; }
  $('layers').replaceChildren(...report.layers.map((l) => {
    const a = adjustOf(l.id);
    const pick = el('button', { textContent: `${l.name}${l.visible ? '' : ` (${t('hidden')})`}`, title: l.text ?? l.id });
    pick.onclick = () => { selected = l.id; void drawSlide(); };
    const eye = el('button', { textContent: a.hidden ? '🙈' : '👁', title: 'show / hide' });
    eye.onclick = () => void save({ [l.id]: { hidden: !a.hidden } });
    const undo = el('button', { textContent: '↺', title: 'reset' });
    undo.onclick = () => void save({ [l.id]: null });
    return el('div', { className: `layer${l.id === selected ? ' sel' : ''}` }, [pick, eye, undo]);
  }));
}

async function save(adjust: Record<string, LayerAdjust | null>): Promise<void> {
  if (!campaign || !designId) return;
  await api(`/api/adjust/${enc(campaign.slug)}/${enc(designId)}/${slideNo}`, { method: 'POST', body: JSON.stringify({ adjust }) });
  await openCampaign(campaign.slug, true);
}

$('reset').onclick = () => {
  const s = currentSlide();
  if (s?.adjust) void save(Object.fromEntries(Object.keys(s.adjust).map((k) => [k, null])));
};
$('render').onclick = async () => {
  if (!campaign || !designId) return;
  const btn = $<HTMLButtonElement>('render');
  btn.disabled = true;
  try {
    await api(`/api/render/${enc(campaign.slug)}/${enc(designId)}`, { method: 'POST' });
    const link = $<HTMLAnchorElement>('download');
    link.href = `/api/image/${enc(campaign.slug)}/${enc(designId)}/${slideNo}?t=${enc(token)}&download=1`;
    link.hidden = false;
    btn.textContent = t('rendered');
  } finally {
    btn.disabled = false;
    setTimeout(() => { btn.textContent = t('render'); }, 2500);
  }
};
$('supportClose').onclick = () => { $('support').classList.remove('show'); void api('/api/support-shown', { method: 'POST' }); };

document.addEventListener('keydown', (e) => {
  if (!selected || !e.key.startsWith('Arrow')) return;
  e.preventDefault();
  const step = e.shiftKey ? 10 : 1;
  const a = adjustOf(selected);
  const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
  const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
  void save({ [selected]: { x: (a.x ?? 0) + dx, y: (a.y ?? 0) + dy } });
});

// The AI can change the campaign while the editor is open: check every 2 s.
setInterval(async () => {
  if (!campaign) return void loadState().catch(() => {});
  const c = await api<Campaign>(`/api/campaigns/${enc(campaign.slug)}`).catch(() => null);
  if (c && (c.updatedAt ?? '') !== lastUpdated) {
    const newest = Object.keys(c.designs).pop() ?? null;
    if (newest !== designId && newest && !campaign.designs[newest]) designId = newest;
    await openCampaign(c.slug, true);
  }
}, 2000);
window.addEventListener('resize', () => void drawSlide());

document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((n) => { n.textContent = t(n.dataset.i18n ?? ''); });
document.documentElement.lang = lang;
const fromHash = new URLSearchParams(location.hash.slice(1)).get('c');
void loadState().then(() => (fromHash ? openCampaign(fromHash) : undefined)).catch((e: Error) => { $('empty').textContent = e.message; });
