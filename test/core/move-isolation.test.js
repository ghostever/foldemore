import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/client/store.js';
import { createState } from '../../src/core/model.js';

function draftStore() {
  const store = createStore({ initialState: createState() });
  store.actions.setView('2d');
  store.actions.setMode('draw');
  return store;
}

test('dragging a draft point does not move another chain at the same coordinate', () => {
  const store = draftStore();
  for (const p of [[0, 0], [10, 0]]) store.actions.addDrawPoint(p);
  store.actions.endDrawChain();
  for (const p of [[0, 0], [0, 10]]) store.actions.addDrawPoint(p);
  store.actions.endDrawChain();
  assert.equal(store.get().draftOpenChains.length, 2);
  store.actions.moveEditPoint([5, 5], {
    point: { kind: 'open', chainIndex: 0, pointIndex: 0 },
    history: true,
  });
  assert.deepEqual(store.get().draftOpenChains[0][0], [5, 5]);
  assert.deepEqual(store.get().draftOpenChains[1][0], [0, 0]);
});

test('closed contour keeps its duplicated first/last point together', () => {
  const store = draftStore();
  for (const p of [[0, 0], [10, 0], [10, 10]]) store.actions.addDrawPoint(p);
  store.actions.finishContour();
  const ring = store.get().drawContours[0];
  assert.deepEqual(ring[0], ring[ring.length - 1]);
  store.actions.moveEditPoint([5, 5], {
    point: { kind: 'contour', contourIndex: 0, pointIndex: 0 },
    history: true,
  });
  const moved = store.get().drawContours[0];
  assert.deepEqual(moved[0], [5, 5]);
  assert.deepEqual(moved[moved.length - 1], [5, 5]);
});

test('moving a part vertex does not move a draft point at the same coordinate', () => {
  const store = draftStore();
  for (const p of [[0, 0], [10, 0], [10, 10], [0, 10]]) store.actions.addDrawPoint(p);
  store.actions.finishContour();
  store.actions.commitDrawParts();
  const part = Object.values(store.get().parts)[0];
  const seg = store.get().lineSegs[part.edgeIds[0]];
  const vertexId = seg.a;
  // 草稿里放一个坐标相同的独立点
  store.actions.addDrawPoint([0, 0]);
  store.actions.addDrawPoint([-10, 0]);
  store.actions.endDrawChain();
  const before = store.get().draftOpenChains[0][0];
  store.actions.moveEditPoint([5, 5], {
    point: { kind: 'vertex', vertexId, partId: part.id },
    history: true,
  });
  assert.deepEqual(store.get().draftOpenChains[0][0], before);
});

test('moveEditPoints moves both segment endpoints in one undo step', () => {
  const store = draftStore();
  for (const p of [[0, 0], [10, 0], [10, 10]]) store.actions.addDrawPoint(p);
  const result = store.actions.moveEditPoints([
    { point: { kind: 'draw', index: 0 }, target: [5, 5] },
    { point: { kind: 'draw', index: 1 }, target: [15, 5] },
  ], { history: true, historyGroup: 'seg-test' });
  assert.equal(result.ok, true);
  assert.equal(result.moved, 2);
  assert.deepEqual(store.get().drawPoints.slice(0, 2), [[5, 5], [15, 5]]);
  assert.equal(store.actions.undo().ok, true);
  assert.deepEqual(store.get().drawPoints.slice(0, 2), [[0, 0], [10, 0]]);
});
