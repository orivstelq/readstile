import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';

test('renders the sample, edits a caption, and reopens the downloaded order', async ({ page }, info) => {
  await page.goto('/');
  await page.getByRole('button', { name:'Open sample' }).click();
  await expect(page.locator('#surface')).toBeVisible();
  const bitmap = await page.locator('canvas').evaluate(canvas => {
    const x = Math.round(canvas.width * .9);
    return [...canvas.getContext('2d').getImageData(x, 30, 1, 1).data];
  });
  expect(bitmap[0]).toBeLessThan(60);
  const list = page.locator('#regions');
  await list.getByRole('button', { name:/Figure 1/ }).click();
  await page.getByLabel('Role', { exact:true }).selectOption('caption');
  await page.getByLabel('Text', { exact:true }).fill('Shelter distances from the walking survey.');
  const positionBefore = await list.getByRole('button').allTextContents();
  await page.getByRole('button', { name:'Move later' }).click();
  const positionAfter = await list.getByRole('button').allTextContents();
  expect(positionAfter).not.toEqual(positionBefore);
  expect(positionAfter.some(text => text.includes('Shelter distances from the walking survey.'))).toBe(true);
  await page.screenshot({ path: info.outputPath('desktop.png'), fullPage: true });

  await page.getByLabel('Text', { exact:true }).fill('Shelter distances from the walking survey. Reviewed.');
  const report = page.waitForEvent('download');
  await page.getByRole('button', { name:'Export order' }).click();
  const saved = await report;
  const payload = await readFile(await saved.path());
  const doc = JSON.parse(payload);
  expect(doc.pages).toHaveLength(2);
  expect(doc.pages[0].regions.some(region => region.role === 'caption' && region.text.endsWith('Reviewed.'))).toBe(true);

  await page.getByRole('button', { name:'Open sample' }).click();
  await expect(page.locator('#surface')).toBeVisible();
  await expect(list.getByText(/Shelter distances/)).toHaveCount(0);
  await page.locator('#review-file').setInputFiles({ name:'review.json', mimeType:'application/json', buffer:payload });
  await expect(page.getByRole('status')).toHaveText('Review opened.');
  expect(await list.getByRole('button').allTextContents()).toEqual(positionAfter.map(text => text.replace('walking survey.','walking survey. Reviewed.')));
  await page.getByRole('button', { name:'Next page' }).click();
  await expect(list.getByRole('button', { name:/second shift/ })).toBeVisible();
});

test('imports a PDF at 390 pixels, adds a manual sidebar, and has no scanned accessibility violations', async ({ page }, info) => {
  await page.setViewportSize({ width:390, height:844 });
  await page.goto('/');
  await page.locator('#pdf-file').setInputFiles('examples/pier-watch.pdf');
  await expect(page.getByRole('heading', { level:1 })).toHaveText('pier-watch.pdf');
  await expect(page.locator('#surface')).toBeVisible();
  await page.getByRole('button', { name:'Add region' }).click();
  await page.getByLabel('Role', { exact:true }).selectOption('sidebar');
  await page.getByLabel('Text', { exact:true }).fill('Manual sidebar text.');
  await page.getByRole('button', { name:'Apply edits' }).click();
  await expect(page.locator('#regions').getByText('Manual sidebar text.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  const results = await new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
  expect(results.violations).toEqual([]);
  await page.screenshot({ path: info.outputPath('narrow.png'), fullPage: true });
});

test('draws a missing region on the rendered page and records its normalized bounds', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name:'Open sample' }).click();
  const surface = page.locator('#surface');
  await expect(surface).toBeVisible();
  await page.getByRole('button', { name:'Draw region' }).click();
  const box = await surface.boundingBox();
  await page.mouse.move(box.x + box.width * .53, box.y + box.height * .33);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * .9, box.y + box.height * .46, { steps:4 });
  await page.mouse.up();
  await expect(page.getByLabel('Text', { exact:true })).toBeFocused();
  expect(Number(await page.locator('#left').inputValue())).toBeCloseTo(53, 0);
  await page.getByLabel('Text', { exact:true }).fill('Corrected scan annotation.');
  await page.getByRole('button', { name:'Apply edits' }).click();
  await expect(page.locator('#regions').getByText('Corrected scan annotation.')).toBeVisible();
  const drawn = await exportOrder(page);
  const id = drawn.pages[0].regions.at(-1).id;
  await page.locator('#undo').click();
  await expect(page.locator('#text')).toHaveValue('');
  await page.locator('#undo').click();
  await expect(page.locator('#boxes [data-id="' + id + '"]')).toHaveCount(0);
  await page.locator('#redo').click();
  await expect(activeRegion(page)).toHaveAttribute('data-id', id);
  await page.locator('#redo').click();
  expect(await exportOrder(page)).toEqual(drawn);
});

async function openSample(page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open sample' }).click();
  await expect(page.locator('#surface')).toBeVisible();
}

async function exportOrder(page) {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export order' }).click();
  return JSON.parse(await readFile(await (await download).path(), 'utf8'));
}

const activeRegion = page => page.locator('#regions [aria-pressed="true"]');

test('navigation and export commit edits that undo and redo across rendered pages', async ({ page }) => {
  await openSample(page);
  const banner = () => page.locator('canvas').evaluate(canvas =>
    canvas.getContext('2d').getImageData(Math.round(canvas.width * .9), 30, 1, 1).data[0]);
  const original = await exportOrder(page);
  await page.locator('#regions').getByRole('button', { name: /Figure 1/ }).click();
  const figure = await activeRegion(page).getAttribute('data-id');
  await page.locator('#role').selectOption('caption');
  await page.locator('#text').fill('Walking survey.');
  await page.locator('#left').fill('15');
  // Dispatch in the same task as navigation so the PDF render is still pending.
  const locked = await page.evaluate(() => {
    document.querySelector('#next').click();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    return document.querySelector('#undo').disabled && document.querySelector('#surface').hidden;
  });
  expect(locked).toBe(true);
  await expect(activeRegion(page)).toContainText('second shift');
  expect(await banner()).toBeGreaterThan(240);
  await page.locator('#text').fill('Second shift handoff');
  const edited = await exportOrder(page);
  expect(edited.pages[0].regions.find(r => r.id === figure)).toMatchObject({
    text: 'Walking survey.', origin: 'manual', role: 'caption', box: { x: .15 },
  });
  expect(edited.pages[1].regions[0].text).toBe('Second shift handoff');

  await page.locator('#undo').click();
  await expect(activeRegion(page)).toContainText('second shift');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(activeRegion(page)).toHaveAttribute('data-id', figure);
  await expect(activeRegion(page)).toBeFocused();
  await expect(page.locator('#pages')).toHaveValue('0');
  await expect(page.locator('#surface')).toBeVisible();
  expect(await banner()).toBeLessThan(60);
  await expect(page.locator('#boxes [aria-pressed="true"]')).toHaveAttribute('data-id', figure);
  await expect(page.locator('#undo')).toBeDisabled();
  expect(await exportOrder(page)).toEqual(original);

  await page.locator('#redo').click();
  await expect(page.locator('#left')).toHaveValue('15.0000');
  await expect(page.locator('#role')).toHaveValue('caption');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(activeRegion(page)).toHaveText(/Second shift handoff/);
  await expect(activeRegion(page)).toBeFocused();
  await expect(page.locator('#pages')).toHaveValue('1');
  expect(await banner()).toBeGreaterThan(240);
  await expect(page.locator('#redo')).toBeDisabled();
  expect(await exportOrder(page)).toEqual(edited);
});

for (const width of [1440, 390]) {
  test('keyboard history restores moves and deletions and leaves field undo native at ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openSample(page);
    const undo = page.getByRole('button', { name: 'Undo', exact: true });
    const redo = page.getByRole('button', { name: 'Redo', exact: true });
    await expect(undo).toBeDisabled();
    await expect(redo).toBeDisabled();
    const items = page.locator('#regions button');
    const order = () => items.evaluateAll(nodes => nodes.map(node => node.dataset.id));
    const ids = await order();
    await items.nth(1).click();
    await page.locator('#earlier').click();
    const moved = [ids[1], ids[0], ...ids.slice(2)];
    expect(await order()).toEqual(moved);
    await page.locator('#later').click();
    expect(await order()).toEqual(ids);

    const text = page.locator('#text');
    const before = await text.inputValue();
    await text.focus();
    await text.press('End');
    await page.keyboard.type('!');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(text).toHaveValue(before);
    await expect(text).toBeFocused();
    await expect(redo).toBeDisabled();
    expect(await order()).toEqual(ids);
    for (const field of ['#role', '#width']) {
      await page.locator(field).press('ControlOrMeta+z');
      await expect(page.locator(field)).toBeFocused();
      expect(await order()).toEqual(ids);
    }
    await undo.focus();
    await page.keyboard.press('Enter');
    expect(await order()).toEqual(moved);
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('Meta+z');
    expect(await order()).toEqual(ids);
    await expect(items.nth(1)).toBeFocused();
    await expect(undo).toBeDisabled();
    await page.keyboard.press('Control+y');
    expect(await order()).toEqual(moved);
    await redo.press('Space');
    expect(await order()).toEqual(ids);

    await page.locator('#remove').click();
    const remaining = ids.filter(id => id !== ids[1]);
    expect(await order()).toEqual(remaining);
    await page.keyboard.press('Control+z');
    await expect(activeRegion(page)).toBeFocused();
    await expect(activeRegion(page)).toHaveAttribute('data-id', ids[1]);
    expect(await order()).toEqual(ids);
    await page.keyboard.press('Meta+Shift+z');
    expect(await order()).toEqual(remaining);
    await expect(activeRegion(page)).toHaveAttribute('data-id', ids[2]);
    await expect(activeRegion(page)).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}

test('invalid and unchanged drafts preserve history, a new commit clears redo', async ({ page }) => {
  await openSample(page);
  const original = await exportOrder(page);
  const width = page.locator('#width');
  const before = await width.inputValue();
  await page.locator('#later').click();
  await page.locator('#add').click();
  await page.locator('#undo').click();
  await width.fill('100');
  for (const action of ['undo', 'redo', 'next', 'remove']) {
    await page.locator('#' + action).click();
    await expect(page.getByRole('status')).toContainText('inside the page');
    await expect(width).toHaveValue('100');
    await expect(page.locator('#pages')).toHaveValue('0');
  }
  await width.fill(before);
  await page.locator('#apply').click();
  await expect(page.locator('#redo')).toBeEnabled();
  await page.locator('#undo').click();
  await expect(page.locator('#undo')).toBeDisabled();
  expect(await exportOrder(page)).toEqual(original);
  await page.locator('#text').fill('Changed after undo');
  await page.locator('#apply').click();
  await expect(page.locator('#redo')).toBeDisabled();
  await page.locator('#undo').click();
  expect(await exportOrder(page)).toEqual(original);
  await page.locator('#text').fill('Another correction');
  await page.locator('#redo').click();
  await expect(page.locator('#redo')).toBeDisabled();
  await expect(activeRegion(page)).toContainText('Another correction');
  await page.locator('#undo').click();
  expect(await exportOrder(page)).toEqual(original);
});

test('failed replacements keep both directions and successful replacements reset them', async ({ page }) => {
  await openSample(page);
  const undo = page.locator('#undo'), redo = page.locator('#redo');
  const review = page.locator('#review-file');
  const saved = await exportOrder(page);
  await page.locator('#add').click();
  const id = await activeRegion(page).getAttribute('data-id');
  await page.locator('#text').fill('Manual note');
  await page.locator('#apply').click();
  await undo.click();
  page.on('dialog', dialog => dialog.accept());
  await page.locator('#pdf-file').setInputFiles({ name: 'bad.pdf', mimeType: 'application/pdf', buffer: Buffer.from('bad') });
  await expect(page.getByRole('status')).toContainText('Choose a PDF');
  await review.setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await expect(page.getByRole('status')).toContainText('matching PDF');
  await undo.click();
  expect(await exportOrder(page)).toEqual(saved);
  await redo.click();
  await expect(activeRegion(page)).toHaveAttribute('data-id', id);
  await redo.click();
  await expect(page.locator('#text')).toHaveValue('Manual note');
  await undo.click();

  saved.pages[0].regions = [];
  await review.setInputFiles({ name: 'empty.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(saved)) });
  await expect(page.getByRole('status')).toHaveText('Review opened.');
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
  await page.locator('#add').click();
  await page.locator('#remove').click();
  await expect(page.locator('#details')).toBeHidden();
  await undo.click();
  await expect(activeRegion(page)).toBeFocused();
  await redo.click();
  await expect(page.locator('#add')).toBeFocused();
  await undo.click();
  await page.locator('#pdf-file').setInputFiles('examples/pier-watch.pdf');
  await expect(page.locator('#title')).toHaveText('pier-watch.pdf');
  await expect(activeRegion(page)).toContainText('Pier Watch');
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
});
