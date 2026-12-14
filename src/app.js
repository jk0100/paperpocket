// PaperPocket UI: capture, crop, clean up and export pages.
import {
  detectDocument, fullFrameCorners, outputSize, warpPerspective, applyFilter, rotate90, estimateAspect, insetCorners,
} from './imaging.js';
import { buildPdf } from './pdf.js';
import * as store from './store.js';

const MAX_SOURCE = 3200; // longest side kept from a photo
const MAX_OUTPUT = 2400; // longest side of a finished page
const PREVIEW = 480; // longest side used for page detection
const QUALITY = { standard: 0.82, high: 0.92 };

const $ = (id) => document.getElementById(id);
const els = {
  docName: $('docName'), renameBtn: $('renameBtn'), exportName: $('exportName'), pageCount: $('pageCount'), newDocBtn: $('newDocBtn'), empty: $('empty'), pages: $('pages'),
  cameraInput: $('cameraInput'), importInput: $('importInput'), exportBtn: $('exportBtn'),
  settingsBtn: $('settingsBtn'), settings: $('settings'), setPageSize: $('setPageSize'), setFilter: $('setFilter'),
  setQuality: $('setQuality'), editor: $('editor'), editTitle: $('editTitle'), editCancel: $('editCancel'),
  editNext: $('editNext'), cropView: $('cropView'), cropCanvas: $('cropCanvas'), loupe: $('loupe'),
  lookView: $('lookView'), lookImg: $('lookImg'), cropTools: $('cropTools'), lookTools: $('lookTools'),
  autoBtn: $('autoBtn'), fullBtn: $('fullBtn'), rotateBtn: $('rotateBtn'), saveBtn: $('saveBtn'),
  saveNextBtn: $('saveNextBtn'), exportSheet: $('exportSheet'), exportInfo: $('exportInfo'), shareBtn: $('shareBtn'),
  downloadBtn: $('downloadBtn'), busy: $('busy'), busyText: $('busyText'), toast: $('toast'),
};

let pages = [];
let editing = null;
let exportParts = null;
const thumbUrls = new Map();

// ---------- settings ----------

const SETTINGS_KEY = 'paperpocket.settings';
const settings = { pageSize: 'auto', filter: 'auto', quality: 'standard' };
try { Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')); } catch { /* defaults */ }
if (settings.pageSize === 'fit') settings.pageSize = 'auto';

function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

// ---------- small helpers ----------

function nextFrame() {
  return new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
}

async function busy(text, fn) {
  els.busyText.textContent = text;
  els.busy.hidden = false;
  await nextFrame();
  try {
    return await fn();
  } finally {
    els.busy.hidden = true;
  }
}

let toastTimer;
function toast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2600);
}

function defaultName() {
  return 'Scan';
}

function uid() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

async function decode(blob) {
  if ('createImageBitmap' in window) {
    try {
      return await createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch { /* fall back to <img> */ }
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that image.')); };
    img.src = url;
  });
}

function drawScaled(source, maxSide) {
  const sw = source.naturalWidth || source.width;
  const sh = source.naturalHeight || source.height;
  const s = Math.min(1, maxSide / Math.max(sw, sh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sw * s));
  canvas.height = Math.max(1, Math.round(sh * s));
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function pixels(canvas) {
  return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
}

function toCanvas(img) {
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d');
  const data = new ImageData(img.data, img.width, img.height);
  ctx.putImageData(data, 0, 0);
  return canvas;
}

function encode(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not save the page.'))), 'image/jpeg', QUALITY[settings.quality] || 0.82);
  });
}

// Load a photo: full-size canvas plus detected corners.
async function loadSource(blob) {
  const bitmap = await decode(blob);
  const srcCanvas = drawScaled(bitmap, MAX_SOURCE);
  const small = drawScaled(bitmap, PREVIEW);
  if (bitmap.close) bitmap.close();
  const found = detectCorners(small, srcCanvas);
  return { srcCanvas, corners: found || fullFrameCorners(srcCanvas.width, srcCanvas.height, 0.03), found: !!found };
}

function detectCorners(small, srcCanvas) {
  try {
    const quad = detectDocument(pixels(small));
    if (!quad) return null;
    const sx = srcCanvas.width / small.width;
    const sy = srcCanvas.height / small.height;
    return insetCorners(quad.map((p) => ({ x: (p.x + 0.5) * sx, y: (p.y + 0.5) * sy })), 0.006);
  } catch (err) {
    console.warn('detection failed', err);
    return null;
  }
}

function flatten(srcCanvas, corners) {
  const aspect = estimateAspect(corners, srcCanvas.width, srcCanvas.height);
  const { width, height } = outputSize(corners, MAX_OUTPUT, aspect);
  return warpPerspective(pixels(srcCanvas), corners, width, height);
}

async function finish(warped, filter, rotation) {
  const img = rotate90(applyFilter(warped, filter), rotation);
  const canvas = toCanvas(img);
  const blob = await encode(canvas);
  return { blob, width: img.width, height: img.height };
}

const normalize = (corners, c) => corners.map((p) => ({ x: p.x / c.width, y: p.y / c.height }));
const denormalize = (corners, c) => corners.map((p) => ({ x: p.x * c.width, y: p.y * c.height }));

// ---------- page list ----------

async function refresh() {
  pages = await store.listPages();
  render();
}

function thumbFor(page) {
  const cached = thumbUrls.get(page.id);
  if (cached && cached.blob === page.processed) return cached.url;
  if (cached) URL.revokeObjectURL(cached.url);
  const url = URL.createObjectURL(page.processed);
  thumbUrls.set(page.id, { blob: page.processed, url });
  return url;
}

function iconButton(label, path, cls = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.setAttribute('aria-label', label);
  b.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
  return b;
}

function render() {
  const n = pages.length;
  els.empty.hidden = n > 0;
  els.newDocBtn.hidden = n === 0;
  els.pageCount.textContent = n === 0 ? 'No pages yet' : `${n} page${n === 1 ? '' : 's'}`;
  els.exportBtn.disabled = n === 0;

  const live = new Set(pages.map((p) => p.id));
  for (const [id, { url }] of thumbUrls) {
    if (!live.has(id)) { URL.revokeObjectURL(url); thumbUrls.delete(id); }
  }

  els.pages.replaceChildren(...pages.map((page, i) => {
    const li = document.createElement('li');
    li.className = 'page';
    const thumb = document.createElement('button');
    thumb.type = 'button';
    thumb.className = 'thumb';
    thumb.setAttribute('aria-label', `Edit page ${i + 1}`);
    const img = document.createElement('img');
    img.src = thumbFor(page);
    img.alt = '';
    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = i + 1;
    thumb.append(img, num);
    thumb.addEventListener('click', () => editPage(page));

    const ops = document.createElement('div');
    ops.className = 'ops';
    const left = iconButton('Move earlier', '<path d="M15 5l-7 7 7 7"/>');
    const right = iconButton('Move later', '<path d="M9 5l7 7-7 7"/>');
    const del = iconButton('Delete page', '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>', 'del');
    left.disabled = i === 0;
    right.disabled = i === n - 1;
    left.addEventListener('click', () => movePage(i, -1));
    right.addEventListener('click', () => movePage(i, 1));
    del.addEventListener('click', () => removePage(page, i));
    ops.append(left, right, del);
    li.append(thumb, ops);
    return li;
  }));
}

async function movePage(i, delta) {
  const j = i + delta;
  if (j < 0 || j >= pages.length) return;
  [pages[i], pages[j]] = [pages[j], pages[i]];
  await Promise.all(pages.map((p, k) => (p.order === k ? null : store.putPage({ ...p, order: k }))));
  await refresh();
}

async function removePage(page, i) {
  if (!confirm(`Delete page ${i + 1}?`)) return;
  await store.deletePage(page.id);
  await refresh();
  toast('Page deleted');
}

// ---------- adding pages ----------

async function addFiles(files, fromCamera) {
  const list = [...files].filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|heic|heif|webp)$/i.test(f.name));
  if (!list.length) return;
  if (list.length === 1) {
    await openEditor(list[0], null, fromCamera);
    return;
  }
  let added = 0;
  for (let i = 0; i < list.length; i++) {
    try {
      await busy(`Adding page ${i + 1} of ${list.length}…`, async () => {
        const { srcCanvas, corners } = await loadSource(list[i]);
        const result = await finish(flatten(srcCanvas, corners), settings.filter, 0);
        await store.putPage({
          id: uid(), order: pages.length + added, original: list[i], corners: normalize(corners, srcCanvas),
          rotation: 0, filter: settings.filter, processed: result.blob, width: result.width, height: result.height,
        });
        srcCanvas.width = 0;
        added++;
      });
    } catch (err) {
      console.error(err);
      toast(`Skipped a photo that couldn't be read`);
    }
  }
  await refresh();
  if (added) toast(`Added ${added} page${added === 1 ? '' : 's'}. Tap one to fix its corners.`);
}

// ---------- editor ----------

async function openEditor(file, page, fromCamera) {
  try {
    await busy('Finding the page…', async () => {
      const loaded = await loadSource(file);
      editing = {
        page, file, fromCamera, srcCanvas: loaded.srcCanvas,
        corners: page ? denormalize(page.corners, loaded.srcCanvas) : loaded.corners,
        detected: loaded.found ? loaded.corners : null,
        rotation: page ? page.rotation : 0,
        filter: page ? page.filter : settings.filter,
        warped: null, result: null, previewUrl: null,
      };
    });
  } catch (err) {
    console.error(err);
    toast(err.message || 'Could not open that photo');
    return;
  }
  els.editor.hidden = false;
  els.saveNextBtn.hidden = !fromCamera;
  showCrop();
  if (!page && !editing.detected) toast("Couldn't find the page edges. Drag the dots to the corners.");
}

function editPage(page) {
  openEditor(page.original, page, false);
}

function closeEditor() {
  if (editing) {
    editing.srcCanvas.width = 0;
    if (editing.previewUrl) URL.revokeObjectURL(editing.previewUrl);
  }
  editing = null;
  els.editor.hidden = true;
  els.lookImg.removeAttribute('src');
}

function showCrop() {
  els.editTitle.textContent = 'Adjust corners';
  els.editNext.textContent = 'Next';
  els.cropView.hidden = false;
  els.cropTools.hidden = false;
  els.lookView.hidden = true;
  els.lookTools.hidden = true;
  editing.step = 'crop';
  requestAnimationFrame(drawCrop);
}

async function showLook() {
  editing.step = 'look';
  els.editTitle.textContent = 'Clean up';
  els.editNext.textContent = 'Corners';
  els.cropView.hidden = true;
  els.cropTools.hidden = true;
  els.lookView.hidden = false;
  els.lookTools.hidden = false;
  await busy('Straightening…', async () => {
    editing.warped = flatten(editing.srcCanvas, editing.corners);
  });
  await updateLook();
}

async function updateLook() {
  for (const b of els.lookTools.querySelectorAll('[data-filter]')) {
    b.setAttribute('aria-checked', String(b.dataset.filter === editing.filter));
  }
  await busy('Cleaning up…', async () => {
    editing.result = await finish(editing.warped, editing.filter, editing.rotation);
  });
  if (!editing) return;
  if (editing.previewUrl) URL.revokeObjectURL(editing.previewUrl);
  editing.previewUrl = URL.createObjectURL(editing.result.blob);
  els.lookImg.src = editing.previewUrl;
}

async function savePage() {
  const e = editing;
  if (!e || !e.result) return;
  const record = {
    id: e.page ? e.page.id : uid(),
    order: e.page ? e.page.order : pages.length,
    original: e.file,
    corners: normalize(e.corners, e.srcCanvas),
    rotation: e.rotation,
    filter: e.filter,
    processed: e.result.blob,
    width: e.result.width,
    height: e.result.height,
  };
  closeEditor();
  await store.putPage(record);
  await refresh();
  toast(e.page ? 'Page updated' : `Page ${pages.length} saved`);
}

// ---------- corner dragging ----------

const crop = { scale: 1, ox: 0, oy: 0, drag: -1 };
const HANDLE = 14;

function layoutCrop() {
  const c = els.cropCanvas;
  const dpr = window.devicePixelRatio || 1;
  const rect = c.getBoundingClientRect();
  c.width = Math.round(rect.width * dpr);
  c.height = Math.round(rect.height * dpr);
  const pad = 28;
  const src = editing.srcCanvas;
  crop.scale = Math.min((rect.width - pad * 2) / src.width, (rect.height - pad * 2) / src.height);
  crop.ox = (rect.width - src.width * crop.scale) / 2;
  crop.oy = (rect.height - src.height * crop.scale) / 2;
  crop.dpr = dpr;
}

const toScreen = (p) => ({ x: crop.ox + p.x * crop.scale, y: crop.oy + p.y * crop.scale });
const toImage = (x, y) => ({ x: (x - crop.ox) / crop.scale, y: (y - crop.oy) / crop.scale });

function drawCrop() {
  if (!editing || editing.step !== 'crop') return;
  layoutCrop();
  const c = els.cropCanvas;
  const ctx = c.getContext('2d');
  const src = editing.srcCanvas;
  ctx.setTransform(crop.dpr, 0, 0, crop.dpr, 0, 0);
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.drawImage(src, crop.ox, crop.oy, src.width * crop.scale, src.height * crop.scale);

  const pts = editing.corners.map(toScreen);
  ctx.beginPath();
  ctx.rect(crop.ox, crop.oy, src.width * crop.scale, src.height * crop.scale);
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 3; i >= 0; i--) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
  ctx.fillStyle = 'rgba(13, 21, 19, 0.55)';
  ctx.fill('evenodd');

  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#e8a33d';
  ctx.stroke();

  pts.forEach((p, i) => {
    ctx.beginPath();
    ctx.arc(p.x, p.y, HANDLE, 0, Math.PI * 2);
    ctx.fillStyle = i === crop.drag ? 'rgba(232, 163, 61, 0.9)' : 'rgba(255, 255, 255, 0.25)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#e8a33d';
    ctx.stroke();
  });
}

function drawLoupe(p) {
  const l = els.loupe;
  const ctx = l.getContext('2d');
  const src = editing.srcCanvas;
  const zoom = 6 * crop.scale; // about 3x on screen
  const size = l.width / zoom;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, l.width, l.height);
  ctx.drawImage(src, p.x - size / 2, p.y - size / 2, size, size, 0, 0, l.width, l.height);
  ctx.strokeStyle = '#e8a33d';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(l.width / 2, l.height / 2 - 24);
  ctx.lineTo(l.width / 2, l.height / 2 + 24);
  ctx.moveTo(l.width / 2 - 24, l.height / 2);
  ctx.lineTo(l.width / 2 + 24, l.height / 2);
  ctx.stroke();
  const s = toScreen(p);
  l.classList.toggle('right', s.x < 160 && s.y < 160);
  l.hidden = false;
}

function pointerPos(ev) {
  const r = els.cropCanvas.getBoundingClientRect();
  return { x: ev.clientX - r.left, y: ev.clientY - r.top };
}

els.cropCanvas.addEventListener('pointerdown', (ev) => {
  if (!editing) return;
  const m = pointerPos(ev);
  let best = -1;
  let bestD = 44;
  editing.corners.forEach((p, i) => {
    const s = toScreen(p);
    const d = Math.hypot(s.x - m.x, s.y - m.y);
    if (d < bestD) { bestD = d; best = i; }
  });
  if (best < 0) return;
  crop.drag = best;
  els.cropCanvas.setPointerCapture(ev.pointerId);
  drawCrop();
  drawLoupe(editing.corners[best]);
});

els.cropCanvas.addEventListener('pointermove', (ev) => {
  if (!editing || crop.drag < 0) return;
  const m = pointerPos(ev);
  const p = toImage(m.x, m.y);
  const src = editing.srcCanvas;
  p.x = Math.min(src.width - 1, Math.max(0, p.x));
  p.y = Math.min(src.height - 1, Math.max(0, p.y));
  editing.corners[crop.drag] = p;
  drawCrop();
  drawLoupe(p);
});

function endDrag() {
  crop.drag = -1;
  els.loupe.hidden = true;
  drawCrop();
}
els.cropCanvas.addEventListener('pointerup', endDrag);
els.cropCanvas.addEventListener('pointercancel', endDrag);
window.addEventListener('resize', () => requestAnimationFrame(drawCrop));

// ---------- export ----------

function currentName() {
  return els.docName.value.trim() || defaultName();
}

function setName(value) {
  const name = String(value).trim().replace(/\.pdf$/i, '') || defaultName();
  els.docName.value = name;
  store.setMeta('docName', name);
}

// Built on tap so Share keeps the tap's permission and the latest name.
function makeFile() {
  const name = currentName();
  const bytes = buildPdf(exportParts, { pageSize: settings.pageSize, title: name });
  const base = name.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80);
  return new File([bytes], `${base}.pdf`, { type: 'application/pdf' });
}

async function exportPdf() {
  if (!pages.length) { toast('Scan a page first'); return; }
  try {
    await busy('Making your PDF…', async () => {
      exportParts = await Promise.all(pages.map(async (p) => ({ jpeg: new Uint8Array(await p.processed.arrayBuffer()) })));
    });
  } catch (err) {
    console.error(err);
    toast('Could not make the PDF');
    return;
  }
  const file = makeFile();
  const mb = (file.size / (1024 * 1024)).toFixed(1);
  els.exportName.value = currentName();
  els.exportInfo.textContent = `${pages.length} page${pages.length === 1 ? '' : 's'} · ${mb} MB`;
  els.shareBtn.hidden = !(navigator.canShare && navigator.canShare({ files: [file] }));
  els.exportSheet.showModal();
}

function download(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

els.shareBtn.addEventListener('click', async () => {
  if (!exportParts) return;
  setName(els.exportName.value);
  const file = makeFile();
  try {
    await navigator.share({ files: [file], title: file.name });
    els.exportSheet.close();
  } catch (err) {
    if (err.name !== 'AbortError') toast('Sharing failed. Try Download instead.');
  }
});

els.downloadBtn.addEventListener('click', () => {
  if (!exportParts) return;
  setName(els.exportName.value);
  download(makeFile());
  els.exportSheet.close();
});

// ---------- wiring ----------

els.cameraInput.addEventListener('change', async () => {
  const files = [...els.cameraInput.files];
  els.cameraInput.value = '';
  await addFiles(files, true);
});

els.importInput.addEventListener('change', async () => {
  const files = [...els.importInput.files];
  els.importInput.value = '';
  await addFiles(files, false);
});

els.exportBtn.addEventListener('click', exportPdf);
els.editCancel.addEventListener('click', closeEditor);
els.editNext.addEventListener('click', () => {
  if (!editing) return;
  if (editing.step === 'crop') showLook();
  else showCrop();
});
els.autoBtn.addEventListener('click', () => {
  if (!editing) return;
  if (editing.detected) {
    editing.corners = editing.detected.map((p) => ({ ...p }));
    drawCrop();
  } else {
    toast("Couldn't find the page edges in this photo");
  }
});
els.fullBtn.addEventListener('click', () => {
  if (!editing) return;
  editing.corners = fullFrameCorners(editing.srcCanvas.width, editing.srcCanvas.height, 0);
  drawCrop();
});
els.rotateBtn.addEventListener('click', () => {
  if (!editing) return;
  editing.rotation = (editing.rotation + 1) % 4;
  updateLook();
});
for (const b of els.lookTools.querySelectorAll('[data-filter]')) {
  b.addEventListener('click', () => {
    if (!editing || editing.filter === b.dataset.filter) return;
    editing.filter = b.dataset.filter;
    updateLook();
  });
}
els.saveBtn.addEventListener('click', savePage);
els.saveNextBtn.addEventListener('click', () => {
  // Open the camera first, while the tap still counts as a user action.
  els.cameraInput.click();
  savePage();
});

// Tapping the name selects it, so typing replaces it; leaving it blank keeps the default.
function selectOnFocus(input) {
  input.addEventListener('focus', () => setTimeout(() => input.select(), 0));
  input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') input.blur(); });
}
selectOnFocus(els.docName);
selectOnFocus(els.exportName);
els.docName.addEventListener('change', () => setName(els.docName.value));
els.docName.addEventListener('blur', () => { if (!els.docName.value.trim()) els.docName.value = defaultName(); });
els.exportName.addEventListener('change', () => setName(els.exportName.value));
els.exportName.addEventListener('blur', () => { if (!els.exportName.value.trim()) els.exportName.value = defaultName(); });
els.renameBtn.addEventListener('click', () => els.docName.focus());

els.newDocBtn.addEventListener('click', async () => {
  if (!confirm(`Start a new document? This removes the ${pages.length} page(s) here. Save the PDF first if you need it.`)) return;
  await store.clearPages();
  els.docName.value = defaultName();
  await store.setMeta('docName', els.docName.value);
  await refresh();
});

els.settingsBtn.addEventListener('click', () => {
  els.setPageSize.value = settings.pageSize;
  els.setFilter.value = settings.filter;
  els.setQuality.value = settings.quality;
  els.settings.showModal();
});
for (const [el, key] of [[els.setPageSize, 'pageSize'], [els.setFilter, 'filter'], [els.setQuality, 'quality']]) {
  el.addEventListener('change', () => { settings[key] = el.value; saveSettings(); });
}

async function start() {
  let name = await store.getMeta('docName').catch(() => null);
  // Older versions put the date in the default name.
  if (!name || /^Scan \d{4}-\d{2}-\d{2}$/.test(name)) name = defaultName();
  els.docName.value = name;
  await refresh().catch((err) => {
    console.error(err);
    render();
    toast('Storage is unavailable, so pages will not be kept');
  });
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    // Reload once when a newer version takes over, so updates show up right away.
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded || editing) return;
      reloaded = true;
      location.reload();
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
      .then((reg) => reg.update())
      .catch((err) => console.warn('offline mode unavailable', err));
  }
}

start();
