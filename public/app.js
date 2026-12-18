import { maxRegionText, maxRegions, maxReviewBytes, moveRegions, readReview, rectangle, reviewHistory, roles, saveReview } from './model.js';
import { maxPdfBytes, openPdf } from './pdf.js';

const $ = id => document.getElementById(id);
const state = {
  pdf: null, page: 0, selected: null, busy: false, drawing: false, point: null,
  history: reviewHistory(), pending: false, title: '',
};
const list = () => state.pdf?.pages[state.page].regions ?? [];
const selected = () => list().find(region => region.id === state.selected);
const bounds = { left: 'x', top: 'y', width: 'width', height: 'height' };
const percent = value => (value * 100).toFixed(4);

function element(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.append(...children);
  return node;
}
function message(text, issue = false) {
  $('notice').hidden = !text;
  $('notice').textContent = text;
  $('notice').classList.toggle('issue', issue);
}
function busy(flag) {
  state.busy = flag;
  for (const id of ['sample', 'import']) $(id).disabled = flag;
  for (const id of ['restore', 'export', 'pages', 'draw', 'add']) $(id).disabled = flag || !state.pdf;
  $('prev').disabled = flag || !state.pdf || state.page === 0;
  $('next').disabled = flag || !state.pdf || state.page === state.pdf.pages.length - 1;
  $('undo').disabled = flag || !state.history.canUndo;
  $('redo').disabled = flag || !state.history.canRedo;
  $('details').inert = flag;
  $('regions').inert = flag;
}
function position(node, box) {
  for (const field of ['x', 'y', 'width', 'height']) {
    node.style[{ x: 'left', y: 'top' }[field] ?? field] = (box[field] * 100) + '%';
  }
}
function redraw() {
  const items = list(), buttons = [], marks = [];
  for (const [index, region] of items.entries()) {
    const concise = region.text.replace(/\s+/g, ' ').slice(0, 70) || 'Untitled region';
    const active = region.id === state.selected;
    buttons.push(element('li', {}, element('button', {
      type: 'button', 'data-id': region.id, 'aria-pressed': String(active),
    }, element('span', { class: 'index' }, String(index + 1)),
    element('span', {}, concise, element('small', {}, region.role + (region.origin === 'suggested' ? ' · suggested' : ''))))));
    const mark = element('button', {
      type: 'button', class: 'mark', 'data-id': region.id, 'aria-pressed': String(active),
      'aria-label': 'Select region ' + (index + 1) + ' on PDF',
      tabindex: '-1',
    }, element('span', { 'aria-hidden': 'true' }, String(index + 1)));
    position(mark, region.box);
    marks.push(mark);
  }
  $('regions').replaceChildren(...buttons);
  $('boxes').replaceChildren(...marks);
  const region = selected();
  $('details').hidden = !region;
  if (region) {
    $('detail-heading').textContent = 'Region ' + (items.indexOf(region) + 1);
    $('role').value = region.role;
    $('text').value = region.text;
    for (const [name, field] of Object.entries(bounds)) {
      $(name).value = percent(region.box[field]);
    }
    $('earlier').disabled = items[0] === region;
    $('later').disabled = items.at(-1) === region;
  }
  busy(state.busy);
}

function drawMode(on) {
  state.drawing = on;
  state.point = null;
  $('draw').setAttribute('aria-pressed', String(on));
  $('surface').classList.toggle('drawing', on);
  $('marquee').hidden = true;
}

function selectPage(index, selection = state.pdf.pages[index].regions[0]?.id ?? null) {
  state.page = index;
  state.selected = selection;
  $('pages').value = String(index);
  drawMode(false);
}

async function showPage(index, selection) {
  selectPage(index, selection);
  busy(true);
  $('surface').hidden = true;
  try {
    await state.pdf.render(index, $('page-image'));
    $('surface').hidden = false;
    $('empty').hidden = true;
    message(state.pdf.pages[index].warning ?? '');
  } catch (error) {
    $('empty').textContent = 'This PDF page could not be rendered.';
    $('empty').hidden = false;
    message(error.message, true);
  } finally {
    busy(false);
    redraw();
  }
}

function navigate(index) {
  if (state.busy || !state.pdf || index < 0 || index >= state.pdf.pages.length) return;
  if (!applyDraft()) { $('pages').value = String(state.page); return; }
  return showPage(index);
}

async function loadPdf(name, bytesPromise) {
  if (state.busy || ((state.history.dirty || state.pending) && !confirm('Replace the open review? Export it first to keep your edits.'))) return;
  busy(true);
  message('Preparing PDF pages…');
  try {
    const pdf = await openPdf(await bytesPromise());
    // Keep the current review and canvas intact until the replacement can paint.
    const canvas = $('page-image').cloneNode(false);
    try { await pdf.render(0, canvas); }
    catch (error) { pdf.close(); throw error; }
    state.pdf?.close();
    Object.assign(state, { pdf, title: name, history: reviewHistory(), pending: false });
    $('page-image').replaceWith(canvas);
    $('title').textContent = name;
    $('pages').replaceChildren(...pdf.pages.map((_, i) => element('option', { value: i }, 'Page ' + (i + 1))));
    selectPage(0);
    $('surface').hidden = false;
    $('empty').hidden = true;
    message(pdf.pages[0].warning ?? '');
    redraw();
  } catch (error) { message(error.message, true); }
  finally { busy(false); }
}

$('import').onclick = () => $('pdf-file').click();
$('restore').onclick = () => $('review-file').click();
$('sample').onclick = () => loadPdf('Pier Watch', async () => {
  const response = await fetch('/sample.pdf');
  if (!response.ok) throw new Error('The sample PDF could not be loaded.');
  return response.arrayBuffer();
});
$('pdf-file').onchange = event => {
  const [file] = event.target.files;
  event.target.value = '';
  if (file && file.size <= maxPdfBytes) loadPdf(file.name, () => file.arrayBuffer());
  else if (file) message('Choose a PDF of up to 10 MB.', true);
};
$('review-file').onchange = async event => {
  const [file] = event.target.files;
  event.target.value = '';
  if (!file || !state.pdf || state.busy || (state.history.dirty || state.pending) && !confirm('Replace the edits in this review?')) return;
  busy(true);
  try {
    if (file.size > maxReviewBytes) throw new Error('Reviews can contain up to 4 MB.');
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    state.pdf.pages = readReview(JSON.parse(text), state.pdf.pdfSha256, state.pdf.pages.length);
    selectPage(state.page);
    state.history = reviewHistory();
    state.pending = false;
    message('Review opened.');
    redraw();
  } catch (error) { message(error.message, true); }
  finally { busy(false); }
};
$('export').onclick = () => {
  if (!applyDraft()) return;
  redraw();
  const json = saveReview({ title: state.title, pages: state.pdf.pages, pdfSha256: state.pdf.pdfSha256 });
  if (new TextEncoder().encode(json).length > maxReviewBytes) { message('The review exceeds 4 MB. Shorten region text before exporting.', true); return; }
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const a = element('a', { href: url, download: 'reading-order.json' });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  state.history.markSaved();
  message('Reading order exported.');
};
$('pages').onchange = () => navigate(Number($('pages').value));
$('prev').onclick = () => navigate(state.page - 1);
$('next').onclick = () => navigate(state.page + 1);

function commit(regions, selection = state.selected) {
  const page = state.page;
  state.history.record({ page, regions: list(), selected: state.selected }, { page, regions, selected: selection });
  state.pdf.pages[page].regions = regions;
  state.selected = selection;
}

async function restoreChange(action) {
  if (state.busy || $(action).disabled || !applyDraft()) return;
  const snapshot = state.history[action]();
  // A draft just committed by Redo starts a new branch.
  if (!snapshot) { redraw(); message('Region saved. No changes to redo.'); return; }
  const { page, regions, selected } = snapshot;
  state.pdf.pages[page].regions = regions;
  if (page !== state.page) await showPage(page, selected);
  else {
    selectPage(page, selected);
    redraw();
  }
  if (!$('surface').hidden) message((action === 'undo' ? 'Undid' : 'Redid') + ' change on page ' + (page + 1) + '.');
  ($('regions').querySelector('[aria-pressed="true"]') ?? $('add')).focus();
}
$('undo').onclick = () => restoreChange('undo');
$('redo').onclick = () => restoreChange('redo');
document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey) ||
      event.target.isContentEditable || event.target.closest('input, textarea, select')) return;
  const key = event.key.toLowerCase();
  if (key !== 'z' && !(key === 'y' && event.ctrlKey && !event.shiftKey)) return;
  event.preventDefault();
  restoreChange(key === 'y' || event.shiftKey ? 'redo' : 'undo');
});

for (const id of ['regions', 'boxes']) $(id).onclick = event => {
  const button = event.target.closest('[data-id]');
  if (!button || state.busy || !applyDraft()) return;
  state.selected = button.dataset.id;
  redraw();
  (id === 'regions' ? $('regions').querySelector('[data-id="' + state.selected + '"]') : $('text'))?.focus({ preventScroll: true });
};
for (const [id, delta] of [['earlier', -1], ['later', 1]]) $(id).onclick = () => {
  if (!applyDraft()) return;
  commit(moveRegions(list(), state.selected, delta));
  redraw();
  if ($(id).disabled) $('regions').querySelector('[data-id="' + state.selected + '"]')?.focus({ preventScroll: true });
};
$('role').append(...roles.map(role => element('option', { value: role }, role)));
for (const id of ['role', 'text', 'left', 'top', 'width', 'height']) {
  $(id).addEventListener('input', () => { state.pending = true; });
}
function applyDraft(showNotice = false) {
  if (state.busy) return false;
  if (!state.pending) return true;
  const region = selected();
  if (!region) return true;
  // Keep the full PDF coordinates when a displayed percentage hasn't changed.
  const [x, y, width, height] = Object.entries(bounds).map(([id, field]) => {
    const value = $(id).valueAsNumber;
    return value === Number(percent(region.box[field])) ? region.box[field] : value / 100;
  });
  try {
    if (![x, y, width, height].every(n => Number.isFinite(n) && n >= 0) || x + width > 1 + 1e-12 || y + height > 1 + 1e-12) {
      throw new Error('Region bounds must stay inside the page.');
    }
    const sameBox = x === region.box.x && y === region.box.y && width === region.box.width && height === region.box.height;
    const box = sameBox ? region.box : rectangle(x, y, x + width, y + height);
    const input = $('text').value.slice(0, maxRegionText);
    // Textareas normalize line endings, including those from imported reviews.
    const text = input === region.text.replace(/\r\n?/g, '\n') ? region.text : input;
    const role = $('role').value;
    if (!sameBox || text !== region.text || role !== region.role) {
      const updated = { ...region, box, text, role, origin: 'manual' };
      commit(list().with(list().indexOf(region), updated));
    }
    state.pending = false;
    if (showNotice) message('Region saved.');
    return true;
  } catch (error) { message(error.message, true); return false; }
}
$('apply').onclick = () => { if (applyDraft(true)) redraw(); };
$('remove').onclick = () => {
  if (!applyDraft()) return;
  const index = list().findIndex(region => region.id === state.selected);
  if (index < 0) return;
  const remaining = list().toSpliced(index, 1);
  commit(remaining, remaining[Math.min(index, remaining.length - 1)]?.id ?? null);
  redraw();
  $('add').focus();
};
function add(box) {
  if (!applyDraft()) return;
  if (list().length >= maxRegions) { redraw(); message('This page already has 180 regions.', true); return; }
  const region = { id: crypto.randomUUID(), role: 'paragraph', text: '', box, origin: 'manual' };
  commit([...list(), region], region.id);
  redraw(); $('text').focus();
  message('Region added. Enter its text and role.');
}
$('add').onclick = () => add({ x: .12, y: .15, width: .35, height: .1 });
$('draw').onclick = () => {
  if (!applyDraft()) return;
  redraw();
  drawMode(!state.drawing);
  message(state.drawing ? 'Drag across the PDF to mark a region.' : '');
};
function point(event) {
  const rect = $('surface').getBoundingClientRect();
  return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
}
$('surface').onpointerdown = event => {
  if (!state.drawing || state.busy) return;
  event.preventDefault();
  state.point = point(event);
  $('surface').setPointerCapture(event.pointerId);
};
$('surface').onpointermove = event => {
  if (!state.point) return;
  const now = point(event);
  try {
    position($('marquee'), rectangle(state.point.x, state.point.y, now.x, now.y));
    $('marquee').hidden = false;
  } catch { $('marquee').hidden = true; }
};
$('surface').onpointerup = event => {
  if (!state.point || state.busy) return;
  const start = state.point, end = point(event);
  drawMode(false);
  try { add(rectangle(start.x, start.y, end.x, end.y)); }
  catch (error) { message(error.message, true); }
};
$('surface').onpointercancel = () => drawMode(false);
window.addEventListener('pagehide', () => state.pdf?.close());
