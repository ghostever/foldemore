import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/client/store.js';
import { createState } from '../../src/core/model.js';

function freshStore() {
  const store = createStore({ initialState: createState() });
  store.actions.setView('2d');
  store.actions.setMode('draw');
  return store;
}

function square(store) {
  store.actions.addDrawPoint([0, 0]);
  store.actions.addDrawPoint([40, 0]);
  store.actions.addDrawPoint([40, 40]);
  store.actions.addDrawPoint([0, 40]);
  store.actions.finishContour();
}

test('insertDraftPoint inserts after the clicked segment of the current chain', () => {
  const store = freshStore();
  store.actions.addDrawPoint([0, 0]);
  store.actions.addDrawPoint([40, 0]);
  store.actions.addDrawPoint([40, 40]);
  const result = store.actions.insertDraftPoint({ kind: 'chain', index: 0 }, [20, 0]);
  assert.equal(result.ok, true);
  assert.deepEqual(store.get().drawPoints, [[0, 0], [20, 0], [40, 0], [40, 40]]);
});

test('removeDraftPoint removes a chain point and keeps the rest', () => {
  const store = freshStore();
  store.actions.addDrawPoint([0, 0]);
  store.actions.addDrawPoint([40, 0]);
  store.actions.addDrawPoint([40, 40]);
  const result = store.actions.removeDraftPoint({ kind: 'chain', index: 1 });
  assert.equal(result.ok, true);
  assert.deepEqual(store.get().drawPoints, [[0, 0], [40, 40]]);
});

test('undoLastDrawPoint removes only the last point in one step', () => {
  const store = freshStore();
  store.actions.addDrawPoint([0, 0]);
  store.actions.addDrawPoint([40, 0]);
  store.actions.addDrawPoint([40, 40]);
  assert.equal(store.actions.undoLastDrawPoint().ok, true);
  assert.deepEqual(store.get().drawPoints, [[0, 0], [40, 0]]);
  assert.equal(store.actions.undo().ok, true);
  assert.deepEqual(store.get().drawPoints, [[0, 0], [40, 0], [40, 40]]);
});

test('insert into a finished contour keeps it closed and ordered', () => {
  const store = freshStore();
  square(store);
  const ring = store.get().drawContours[0];
  assert.equal(ring.length, 5, 'closed ring carries the duplicated first point');
  const result = store.actions.insertDraftPoint(
    { kind: 'contour', contourIndex: 0, pointIndex: 1 },
    [40, 20],
  );
  assert.equal(result.ok, true);
  const next = store.get().drawContours[0];
  assert.equal(next.length, 6);
  assert.deepEqual(next[2], [40, 20]);
  assert.deepEqual(next[0], next[next.length - 1], 'still closed');
});

test('removing a contour point keeps it closed; below 3 vertices is rejected', () => {
  const store = freshStore();
  square(store);
  assert.equal(store.actions.removeDraftPoint({ kind: 'contour', contourIndex: 0, pointIndex: 1 }).ok, true);
  const next = store.get().drawContours[0];
  assert.equal(next.length, 4); // 3 unique + closing point
  assert.deepEqual(next[0], next[next.length - 1]);
  const result = store.actions.removeDraftPoint({ kind: 'contour', contourIndex: 0, pointIndex: 0 });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'too-few-points');
});

test('guide selection is undoable, one click per step', () => {
  const store = createStore({ initialState: createState() });
  store.actions.importSvgText('<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="10" height="10"/></svg>', 'r.svg');
  store.actions.setMode('selectPoints');
  const ids = Object.keys(store.get().vertices);
  store.actions.toggleGuideVertexSelection(ids);
  assert.ok(store.get().selectedGuideVertexIds.length > 0);
  assert.equal(store.actions.undo().ok, true);
  assert.equal(store.get().selectedGuideVertexIds.length, 0);
});

test('setDrawPreview records the snap type for the canvas marker', () => {
  const store = freshStore();
  store.actions.setDrawPreview([12, 8], null, 'edge');
  assert.equal(store.get().drawSnapType, 'edge');
  store.actions.setDrawPreview([12, 8], null, null);
  assert.equal(store.get().drawSnapType, null);
  store.actions.setDrawPreview([3, 4], 'v1', 'vertex');
  assert.equal(store.get().drawSnapType, 'vertex');
  assert.equal(store.get().snapVertexId, 'v1');
});

test('endDrawChain parks the current chain instead of deleting it', () => {
  const store = freshStore();
  store.actions.addDrawPoint([0, 0]);
  store.actions.addDrawPoint([40, 0]);
  store.actions.addDrawPoint([40, 40]);
  assert.equal(store.actions.endDrawChain().ok, true);
  assert.deepEqual(store.get().drawPoints, []);
  assert.equal(store.get().draftOpenChains.length, 1);
  assert.deepEqual(store.get().draftOpenChains[0], [[0, 0], [40, 0], [40, 40]]);
  assert.equal(store.get().draftInfo.openPoints.length, 2);
  assert.equal(store.actions.undo().ok, true);
  assert.deepEqual(store.get().drawPoints, [[0, 0], [40, 0], [40, 40]]);
  assert.equal(store.get().draftOpenChains.length, 0);
});
