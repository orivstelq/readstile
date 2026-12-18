export const maxPages = 32;
export const maxRegions = 180;
export const maxReviewBytes = 4_000_000;
export const maxRegionText = 3000;
export const maxHistory = 100;
export const roles = ['heading', 'paragraph', 'caption', 'sidebar', 'footnote'];
const clamp = value => Math.max(0, Math.min(1, value));

export function rectangle(left, top, right, bottom) {
  const x = clamp(Math.min(left, right)), y = clamp(Math.min(top, bottom));
  const width = clamp(Math.max(left, right)) - x, height = clamp(Math.max(top, bottom)) - y;
  if (![x, y, width, height].every(Number.isFinite) || width < .004 || height < .004) {
    throw new Error('Draw a region at least 0.4% of the page in each direction.');
  }
  return { x, y, width, height };
}

function right(item) { return item.x + item.width; }
function bottom(item) { return item.y + item.height; }
function combine(a, b, delimiter) {
  return {
    ...rectangle(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(right(a), right(b)), Math.max(bottom(a), bottom(b))),
    text: a.text + delimiter + b.text,
  };
}

export function suggestRegions(fragments) {
  const rows = [];
  for (const chunk of [...fragments].sort((a, b) => a.y - b.y || a.x - b.x)) {
    if (!chunk.text.trim()) continue;
    const line = rows.slice(-12).findIndex(row => Math.abs(row.y - chunk.y) < .006 &&
      chunk.x >= row.x && chunk.x - right(row) < .018 && chunk.x - right(row) > -.006);
    if (line < 0) rows.push(chunk);
    else {
      const at = Math.max(0, rows.length - 12) + line;
      if (rows[at].text.length + chunk.text.length + 1 <= maxRegionText) rows[at] = combine(rows[at], chunk, ' ');
      else rows.push(chunk);
    }
  }
  const blocks = [];
  for (const row of rows.sort((a, b) => a.y - b.y || a.x - b.x)) {
    const at = blocks.findLastIndex(block => Math.abs(block.x - row.x) < .028 &&
      row.y - bottom(block) >= -.004 && row.y - bottom(block) < .013 &&
      block.text.length + row.text.length + 1 <= maxRegionText);
    if (at >= 0) blocks[at] = combine(blocks[at], row, '\n');
    else blocks.push(row);
  }
  // A wide band can separate two groups of columns, such as a page heading.
  const sequence = [], section = [];
  const flush = () => {
    const paired = section.some(b => b.x < .43 && right(b) < .60) && section.some(b => b.x >= .45);
    const column = b => b.x >= .45 ? 1 : 0;
    if (paired) section.sort((a, b) => column(a) - column(b) || a.y - b.y);
    sequence.push(...section.splice(0));
  };
  for (const block of blocks.sort((a, b) => a.y - b.y || a.x - b.x)) {
    if (block.width >= .62) { flush(); sequence.push(block); }
    else section.push(block);
  }
  flush();
  if (sequence.length > maxRegions) throw new Error('Page exceeds the 180-region extraction limit.');
  return sequence.map(({ text, ...box }, i) => ({ id: 'r' + (i + 1), role: 'paragraph', text, box, origin: 'suggested' }));
}

export function moveRegions(regions, id, delta) {
  const before = regions.findIndex(region => region.id === id);
  const after = before + delta;
  if (before < 0 || after < 0 || after >= regions.length) return regions;
  const ordered = [...regions];
  const [moving] = ordered.splice(before, 1);
  ordered.splice(after, 0, moving);
  return ordered;
}

// Snapshots share unchanged regions. Edits must replace the array and any changed region.
export function reviewHistory() {
  const entries = [];
  let cursor = 0, saved = 0;
  return {
    get canUndo() { return cursor > 0; },
    get canRedo() { return cursor < entries.length; },
    get dirty() { return cursor !== saved; },
    markSaved() { saved = cursor; },
    record(before, after) {
      if (before.regions === after.regions) return;
      if (saved > cursor) saved = -1;
      entries.length = cursor;
      entries.push({ before, after });
      cursor++;
      if (entries.length > maxHistory) {
        entries.shift();
        cursor--;
        saved--;
      }
    },
    undo() { if (cursor > 0) return entries[--cursor].before; },
    redo() { if (cursor < entries.length) return entries[cursor++].after; },
  };
}

export function saveReview(document) {
  return JSON.stringify({ version: 1, pdfSha256: document.pdfSha256, title: document.title,
    pages: document.pages.map((page, index) => ({ page: index + 1, regions: page.regions })) }, null, 2) + '\n';
}

export function readReview(raw, pdfSha256, pageCount) {
  if (!raw || raw.version !== 1 || raw.pdfSha256 !== pdfSha256 || !Array.isArray(raw.pages) ||
      raw.pages.length !== pageCount || pageCount > maxPages) {
    throw new Error('This review requires the original matching PDF.');
  }
  return raw.pages.map((page, index) => {
    if (!page || page.page !== index + 1 || !Array.isArray(page.regions) || page.regions.length > maxRegions) {
      throw new Error('Invalid review page or region count.');
    }
    const ids = new Set();
    return { regions: page.regions.map(region => {
      if (!region || typeof region.id !== 'string' || !/^[a-zA-Z0-9-]{1,48}$/.test(region.id) ||
          ids.has(region.id) || !roles.includes(region.role) || typeof region.text !== 'string' ||
          region.text.length > maxRegionText || !['manual', 'suggested'].includes(region.origin)) {
        throw new Error('Invalid review region.');
      }
      ids.add(region.id);
      const box = region.box;
      if (!box || !['x', 'y', 'width', 'height'].every(key => typeof box[key] === 'number' &&
          Number.isFinite(box[key]) && box[key] >= 0 && box[key] <= 1) || box.width < .004 || box.height < .004 ||
          box.x + box.width > 1 + 1e-12 || box.y + box.height > 1 + 1e-12) throw new Error('Review region is outside its page.');
      return { id: region.id, role: region.role, text: region.text, origin: region.origin,
        box: { x: box.x, y: box.y, width: box.width, height: box.height } };
    }) };
  });
}
