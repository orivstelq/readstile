import assert from 'node:assert/strict';
import test from 'node:test';
import { maxHistory, moveRegions, readReview, rectangle, reviewHistory, saveReview, suggestRegions } from '../public/model.js';

test('groups a simple two-column draft and round-trips corrected order', () => {
  const fragments = [
    { ...rectangle(.07,.12,.25,.14), text:'Left one' },
    { ...rectangle(.53,.12,.84,.14), text:'Right one' },
    { ...rectangle(.07,.22,.24,.24), text:'Left two' },
  ];
  let regions = suggestRegions(fragments);
  assert.deepEqual(regions.map(r => r.text), ['Left one','Left two','Right one']);
  regions = moveRegions(regions, regions[2].id, -1);
  regions[1].role = 'sidebar';
  regions[1].text = 'Reviewed right column';
  const pdfSha256 = '0'.repeat(64);
  const json = saveReview({ title:'Fixture', pdfSha256, pages: [{ regions }, { regions: [] }] });
  assert.deepEqual(readReview(JSON.parse(json), pdfSha256, 2), [{ regions }, { regions: [] }]);
  assert.throws(() => readReview(JSON.parse(json), '1'.repeat(64), 2), /matching PDF/);
});

test('rejects out-of-page bounds and duplicate regions in saved reviews', () => {
  const region = { id:'r1', role:'caption', origin:'manual', text:'Caption',
    box:{ x:.9, y:.2, width:.2, height:.1 } };
  const pdfSha256 = '1'.repeat(64);
  const review = { version:1, pdfSha256, pages:[{page:1, regions:[region]}] };
  assert.throws(() => readReview(review,pdfSha256,1), /outside/);
  region.box.x = .3;
  review.pages[0].regions.push(region);
  assert.throws(() => readReview(review,pdfSha256,1), /Invalid review region/);
});

test('history keeps the latest changes and stops at either end', () => {
  const history = reviewHistory();
  const states = Array.from({ length: maxHistory + 3 }, (_, i) => ({
    page: 0, selected: 'r1', regions: [{ id: 'r1', text: String(i) }],
  }));
  for (let i = 1; i < states.length; i++) history.record(states[i - 1], states[i]);
  for (let i = states.length - 2; i >= 2; i--) assert.deepEqual(history.undo(), states[i]);
  assert.equal(history.canUndo, false);
  assert.equal(history.undo(), undefined);
  assert.equal(history.dirty, true);
  for (const state of states.slice(3)) assert.deepEqual(history.redo(), state);
  assert.equal(history.canRedo, false);
  assert.equal(history.redo(), undefined);
  assert.deepEqual(history.undo(), states.at(-2));
});

test('a new change replaces redo and invalidates an exported state on the old branch', () => {
  const history = reviewHistory();
  const empty = { page: 1, regions: [], selected: null };
  const added = { page: 1, regions: [{ id: 'a' }], selected: 'a' };
  history.record(empty, added);
  history.markSaved();
  assert.deepEqual(history.undo(), empty);
  history.record(empty, empty);
  assert.equal(history.canRedo, true);
  assert.deepEqual(history.redo(), added);
  assert.equal(history.dirty, false);
  history.undo();
  history.record(empty, { page: 1, regions: [{ id: 'b' }], selected: 'b' });
  assert.equal(history.canRedo, false);
  assert.equal(history.dirty, true);
});
