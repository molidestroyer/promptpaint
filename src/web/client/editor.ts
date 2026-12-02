// Browser code of the visual editor. Compiled by tsc to dist/src/web/client/editor.js.
// Only type imports: the browser loads this one file and nothing else.
import type { Campaign, LayerAdjust, LayerInfo } from '../../types.js';

interface CampaignRow { slug: string; title: string; archived: boolean; designs: number; renders: number }
interface State {
  campaigns: CampaignRow[]; skin: string | null; support: { url: string } | null;
  update: { current: string; latest: string; url: string } | null; cloud: boolean;
}
interface LayerReport { width: number; height: number; layers: LayerInfo[] }

const TEXT: Record<string, Record<string, string>> = {
  en: {
    campaigns: 'Campaigns', archived: 'Archived', reset: 'Reset slide', render: 'Make PNG', download: 'Download PNG',
    empty: 'Ask the AI for a design. It shows here.', layers: 'Layers', close: 'Close', share: 'Share', caption: 'Post text',
    help: 'Drag a box to move it. Mouse wheel on a box to scale it. Arrow keys move the selected layer (Shift = 10 px). Drag the slides below to change the order. The AI sees your changes.',
    supportText: 'promptpaint is free. Your coffee keeps it alive.', skin: 'Brand', none: 'none yet', hidden: 'hidden',
    rendered: 'PNG ready', noLayers: 'This slide has no movable layers.', copyImg: 'Copy image', phone: 'To my phone', cloud: 'To my cloud',
    swipe: 'Swipe preview', save: 'Save', copyText: 'Copy text', copied: 'Copied ✓', saved: 'Saved ✓', duplicate: 'Duplicate',
    phoneTitle: 'Scan with your phone camera', phoneHelp: 'Same Wi-Fi as this computer. The link stops in 15 minutes. If Windows asks about the firewall, allow it on private networks.',
    update: 'promptpaint {latest} is available (you have {current}).', how: 'How to update', cloudDone: 'Copied to', exporting: 'Working…',
    notRendered: 'Make the PNG first.',
  },
  es: {
    campaigns: 'Campañas', archived: 'Archivadas', reset: 'Restablecer', render: 'Hacer PNG', download: 'Descargar PNG',
    empty: 'Pide un diseño a la IA. Aparece aquí.', layers: 'Capas', close: 'Cerrar', share: 'Compartir', caption: 'Texto del post',
    help: 'Arrastra una caja para moverla. Rueda del ratón sobre una caja para escalarla. Las flechas mueven la capa elegida (Mayús = 10 px). Arrastra las diapositivas de abajo para cambiar el orden. La IA ve tus cambios.',
    supportText: 'promptpaint es gratis. Tu café lo mantiene vivo.', skin: 'Marca', none: 'todavía ninguna', hidden: 'oculta',
    rendered: 'PNG listo', noLayers: 'Esta diapositiva no tiene capas movibles.', copyImg: 'Copiar imagen', phone: 'Al móvil', cloud: 'A mi nube',
    swipe: 'Vista deslizable', save: 'Guardar', copyText: 'Copiar texto', copied: 'Copiado ✓', saved: 'Guardado ✓', duplicate: 'Duplicar',
    phoneTitle: 'Escanéalo con la cámara del móvil', phoneHelp: 'Mismo Wi-Fi que este ordenador. El enlace caduca en 15 minutos. Si Windows pregunta por el firewall, permítelo en redes privadas.',
    update: 'Hay una versión nueva: promptpaint {latest} (tienes la {current}).', how: 'Cómo actualizar', cloudDone: 'Copiado en', exporting: 'Trabajando…',
    notRendered: 'Primero haz el PNG.',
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
let dragFrom = 0;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, children: (Node | string)[] = []): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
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

const design = () => (campaign && designId ? campaign.designs[designId] : undefined);
const currentSlide = () => design()?.slides[slideNo - 1];
const adjustOf = (id: string): LayerAdjust => currentSlide()?.adjust?.[id] ?? {};
const base = (): string => `${enc(campaign?.slug ?? '')}/${enc(designId ?? '')}`;
const imgUrl = (n: number, extra = ''): string => `/api/image/${base()}/${n}?t=${enc(token)}${extra}`;

async function loadState(): Promise<void> {
  const s = await api<State>('/api/campaigns');
  $('skin').textContent = `${t('skin')}: ${s.skin ?? t('none')}`;
  for (const [box, archived] of [['campaigns', false], ['archived', true]] as const) {
    $(box).replaceChildren(...s.campaigns.filter((c) => c.archived === archived).map((c) => {
      const b = el('button', { className: `item${campaign?.slug === c.slug ? ' active' : ''}` }, [c.title, el('small', { textContent: `${c.designs} · ${c.renders} PNG` })]);
      b.onclick = () => void openCampaign(c.slug);
      return b;
    }));
  }
  if (s.support) {
    $<HTMLAnchorElement>('supportLink').href = s.support.url;
    $('support').classList.add('show');
  }
  if (s.update) {
    const u = $('update');
    u.replaceChildren(t('update').replace('{latest}', s.update.latest).replace('{current}', s.update.current), ' ',
      el('a', { href: s.update.url, target: '_blank', rel: 'noopener', textContent: t('how') }));
    u.classList.add('show');
  }
  $('cloud').hidden = !s.cloud;
}

async function openCampaign(slug: string, keepPosition = false): Promise<void> {
  campaign = await api<Campaign>(`/api/campaigns/${enc(slug)}`);
  lastUpdated = campaign.updatedAt ?? '';
  location.hash = `c=${enc(slug)}`;
  const ids = Object.keys(campaign.designs);
  if (!keepPosition || !designId || !campaign.designs[designId]) designId = ids[ids.length - 1] ?? null;
  if (!keepPosition || slideNo > (design()?.slides.length ?? 1)) slideNo = 1;
  await loadState();
  drawTabs();
  drawFilm();
  drawCaption();
  await drawSlide();
}

function drawTabs(): void {
  const ids = campaign ? Object.keys(campaign.designs) : [];
  $('designs').replaceChildren(...ids.map((id) => {
    const b = el('button', { textContent: id, className: id === designId ? 'primary' : '' });
    b.onclick = () => { designId = id; slideNo = 1; drawTabs(); drawFilm(); drawCaption(); void drawSlide(); };
    return b;
  }));
  $('swipeBtn').hidden = (design()?.slides.length ?? 0) < 2;
}

// Filmstrip: the slides of the design. Drag one onto another to change the order.
function drawFilm(): void {
  const d = design();
  if (!d || d.slides.length < 2) { $('film').replaceChildren(); return; }
  const v = Date.now();
  $('film').replaceChildren(...d.slides.map((_, i) => {
    const n = i + 1;
    const dup = el('button', { className: 'dup', textContent: '⧉', title: t('duplicate') });
    dup.onclick = (e) => { e.stopPropagation(); void busy(dup, async () => { await api(`/api/duplicate/${base()}/${n}`, { method: 'POST' }); await openCampaign(campaign?.slug ?? '', true); }); };
    const th = el('div', { className: `thumb${n === slideNo ? ' on' : ''}`, draggable: true }, [el('img', { src: imgUrl(n, `&v=${v}`), alt: '' }), el('b', { textContent: String(n) }), dup]);
    th.onclick = () => { slideNo = n; drawFilm(); void drawSlide(); };
    th.ondragstart = () => { dragFrom = n; };
    th.ondragover = (e) => { e.preventDefault(); th.classList.add('drag-over'); };
    th.ondragleave = () => th.classList.remove('drag-over');
    th.ondrop = (e) => {
      e.preventDefault();
      th.classList.remove('drag-over');
      if (!dragFrom || dragFrom === n) return;
      const order = d.slides.map((__, k) => k + 1).filter((k) => k !== dragFrom);
      order.splice(order.indexOf(n) + (dragFrom < n ? 1 : 0), 0, dragFrom);
      slideNo = order.indexOf(dragFrom) + 1;
      void api(`/api/order/${base()}`, { method: 'POST', body: JSON.stringify({ order }) }).then(() => openCampaign(campaign?.slug ?? '', true)).catch((err: Error) => toast(err.message));
    };
    return th;
  }));
}

function drawCaption(): void {
  $<HTMLTextAreaElement>('caption').value = design()?.caption ?? '';
}

async function drawSlide(): Promise<void> {
  const stage = $('stage');
  if (!campaign || !designId) { stage.replaceChildren($('empty')); $('layers').replaceChildren(); return; }
  report = await api<LayerReport>(`/api/layers/${base()}/${slideNo}`);
  const room = stage.getBoundingClientRect();
  scale = Math.min((room.width - 36) / report.width, (room.height - 36) / report.height, 1);
  const canvas = el('div', { className: 'canvas' });
  canvas.style.width = `${report.width * scale}px`;
  canvas.style.height = `${report.height * scale}px`;
  const frame = el('iframe', { src: `/api/preview/${base()}/${slideNo}?t=${enc(token)}&v=${Date.now()}` });
  frame.setAttribute('sandbox', '');
  frame.style.width = `${report.width}px`;
  frame.style.height = `${report.height}px`;
  frame.style.transform = `scale(${scale})`;
  canvas.append(frame, ...report.layers.filter((l) => l.visible).map(layerBox));
  stage.replaceChildren(canvas);
  $<HTMLAnchorElement>('dlPng').href = imgUrl(slideNo, '&download=1');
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
  await api(`/api/adjust/${base()}/${slideNo}`, { method: 'POST', body: JSON.stringify({ adjust }) });
  await openCampaign(campaign.slug, true);
}

function modal(children: Node[]): void {
  const close = el('button', { textContent: t('close') });
  close.onclick = () => $('modal').classList.remove('show');
  $('dialog').replaceChildren(...children, el('div', { className: 'row' }, [close]));
  $('modal').classList.add('show');
}

$('reset').onclick = () => {
  const s = currentSlide();
  if (s?.adjust) void save(Object.fromEntries(Object.keys(s.adjust).map((k) => [k, null])));
};
$<HTMLButtonElement>('render').onclick = function () {
  const btn = this as HTMLButtonElement;
  void busy(btn, async () => {
    await api(`/api/render/${base()}`, { method: 'POST' });
    toast(t('rendered'));
    drawFilm();
  });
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
      const r = await api<{ download: string }>(`/api/export/${base()}`, { method: 'POST', body: JSON.stringify({ format }) });
      location.href = `${r.download}?t=${enc(token)}`;
    });
  };
}
$<HTMLButtonElement>('cloud').onclick = function () {
  void busy(this as HTMLButtonElement, async () => {
    const r = await api<{ folder: string }>(`/api/export/${base()}`, { method: 'POST', body: JSON.stringify({ format: 'cloud' }) });
    toast(`${t('cloudDone')} ${r.folder}`);
  });
};
$<HTMLButtonElement>('phone').onclick = function () {
  void busy(this as HTMLButtonElement, async () => {
    const r = await api<{ url: string; qrSvg: string }>(`/api/share/${base()}`, { method: 'POST' });
    const qr = el('div', { className: 'qr' });
    // The SVG comes from our own server (qrcode library), not from a component.
    qr.innerHTML = r.qrSvg;
    modal([el('h2', { textContent: t('phoneTitle') }), qr, el('p', { className: 'muted', textContent: r.url }), el('p', { className: 'help', textContent: t('phoneHelp') })]);
  });
};
$('swipeBtn').onclick = () => {
  const d = design();
  if (!d) return;
  const v = Date.now();
  modal([el('div', { className: 'swipe' }, d.slides.map((_, i) => el('img', { src: imgUrl(i + 1, `&v=${v}`), alt: '' })))]);
};
$<HTMLButtonElement>('saveCap').onclick = function () {
  void busy(this as HTMLButtonElement, async () => {
    await api(`/api/caption/${base()}`, { method: 'POST', body: JSON.stringify({ caption: $<HTMLTextAreaElement>('caption').value }) });
    toast(t('saved'));
  });
};
$('copyCap').onclick = () => void navigator.clipboard.writeText($<HTMLTextAreaElement>('caption').value).then(() => toast(t('copied')));
$('supportClose').onclick = () => { $('support').classList.remove('show'); void api('/api/support-shown', { method: 'POST' }); };
$('modal').onclick = (e) => { if (e.target === $('modal')) $('modal').classList.remove('show'); };

document.addEventListener('keydown', (e) => {
  if (!selected || !e.key.startsWith('Arrow') || (e.target as HTMLElement).tagName === 'TEXTAREA') return;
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
