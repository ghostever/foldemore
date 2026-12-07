import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/client/store.js';
import { createState, serializeState, deserializeState } from '../../src/core/model.js';

function draftStore() {
  const store = createStore({ initialState: createState() });
  store.actions.setView('2d');
  store.actions.setMode('draw');
  return store;
}

test('draft geometry survives serialize / deserialize', () => {
  const store = draftStore();
  // 一条已固定开放链
  for (const p of [[0, 0], [10, 0], [10, 10]]) store.actions.addDrawPoint(p);
  store.actions.endDrawChain();
  // 一个草稿环
  for (const p of [[50, 50], [60, 50], [60, 60]]) store.actions.addDrawPoint(p);
  store.actions.finishContour();
  // 当前链
  store.actions.addDrawPoint([80, 80]);
  store.actions.addDrawPoint([90, 80]);

  const before = store.get();
  const saved = serializeState(before);
  const restored = deserializeState(JSON.parse(JSON.stringify(saved)));
  assert.ok(restored, '反序列化成功');
  assert.deepEqual(restored.drawContours, before.drawContours);
  assert.deepEqual(restored.draftOpenChains, before.draftOpenChains);
  assert.deepEqual(restored.drawPoints, before.drawPoints);
});

test('eraseDraftInBox removes only points inside the box', () => {
  const store = draftStore();
  for (const p of [[0, 0], [10, 0]]) store.actions.addDrawPoint(p);
  store.actions.endDrawChain();
  for (const p of [[100, 0], [110, 0]]) store.actions.addDrawPoint(p);
  store.actions.endDrawChain();
  assert.equal(store.get().draftOpenChains.length, 2);
  const result = store.actions.eraseDraftInBox({ a: [-5, -5], b: [50, 50] });
  assert.equal(result.removed, 2);
  assert.equal(store.get().draftOpenChains.length, 1);
  assert.deepEqual(store.get().draftOpenChains[0][0], [100, 0]);
});

test('erasing a middle point splits a chain and keeps both outside runs', () => {
  const store = draftStore();
  for (const p of [[0, 0], [10, 0], [20, 0], [30, 0], [40, 0]]) store.actions.addDrawPoint(p);
  store.actions.endDrawChain();
  const result = store.actions.eraseDraftInBox({ a: [15, -5], b: [25, 5] });
  assert.equal(result.removed, 1);
  assert.equal(store.get().draftOpenChains.length, 2);
  assert.deepEqual(store.get().draftOpenChains[0], [[0, 0], [10, 0]]);
  assert.deepEqual(store.get().draftOpenChains[1], [[30, 0], [40, 0]]);
});

test('erasing one vertex of a contour opens it into an open chain', () => {
  const store = draftStore();
  for (const p of [[0, 0], [40, 0], [40, 40], [0, 40]]) store.actions.addDrawPoint(p);
  store.actions.finishContour();
  assert.equal(store.get().drawContours.length, 1);
  const result = store.actions.eraseDraftInBox({ a: [-5, -5], b: [5, 5] });
  assert.equal(result.removed, 1);
  assert.equal(store.get().drawContours.length, 0);
  assert.equal(store.get().draftOpenChains.length, 1);
  assert.deepEqual(store.get().draftOpenChains[0][0], [40, 0]);
  assert.deepEqual(store.get().draftOpenChains[0][store.get().draftOpenChains[0].length - 1], [0, 40]);
});

test('generating parts clears the whole sketch', () => {
  const store = draftStore();
  for (const p of [[0, 0], [40, 0], [40, 40]]) store.actions.addDrawPoint(p);
  store.actions.finishContour();
  store.actions.addDrawPoint([100, 0]);
  store.actions.addDrawPoint([120, 0]);
  assert.equal(store.actions.commitDrawParts().ok, true);
  assert.equal(Object.keys(store.get().parts).length, 1);
  assert.equal(store.get().drawContours.length, 0);
  assert.equal(store.get().drawPoints.length, 0);
  assert.equal(store.get().draftOpenChains.length, 0);
  assert.equal(store.actions.undo().ok, true);
  assert.equal(store.get().drawContours.length, 1, '撤销恢复草图');
});

test('explodeParts deletes the part and copies its rings back to the sketch', () => {
  const store = draftStore();
  for (const p of [[0, 0], [40, 0], [40, 40]]) store.actions.addDrawPoint(p);
  store.actions.finishContour();
  assert.equal(store.actions.commitDrawParts().ok, true);
  const partIds = Object.keys(store.get().parts);
  assert.equal(partIds.length, 1);
  store.actions.selectPart(partIds[0]);
  const result = store.actions.explodeParts([partIds[0]]);
  assert.equal(result.ok, true);
  assert.equal(result.exploded, 1);
  assert.equal(Object.keys(store.get().parts).length, 0);
  assert.equal(store.get().drawContours.length, 1);
  assert.equal(store.get().selectedPartIds.length, 0);
  assert.equal(store.actions.undo().ok, true);
  assert.equal(Object.keys(store.get().parts).length, 1, '撤销恢复零件');
});

test('explodeParts replaces the previous sketch instead of merging', () => {
  const store = draftStore();
  for (const p of [[0, 0], [40, 0], [40, 40]]) store.actions.addDrawPoint(p);
  store.actions.finishContour();
  store.actions.commitDrawParts();
  const partId = Object.keys(store.get().parts)[0];
  // 留一份与零件无关的草图
  for (const p of [[100, 100], [120, 100], [120, 120]]) store.actions.addDrawPoint(p);
  store.actions.finishContour();
  assert.equal(store.get().drawContours.length, 1);
  store.actions.selectPart(partId);
  const result = store.actions.explodeParts([partId]);
  assert.equal(result.ok, true);
  assert.equal(store.get().drawContours.length, 1);
  const points = store.get().drawContours[0];
  assert.ok(points.every((p) => p[0] <= 40 && p[1] <= 40), '旧草图应被替换');
});
