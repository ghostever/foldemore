import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/client/store.js';
import { createState } from '../../src/core/model.js';
import { buildDraftInfo } from '../../src/client/draft.js';

function guideIds(store) {
  return Object.keys(store.get().vertices);
}

function rectStore() {
  const store = createStore({ initialState: createState() });
  store.actions.importSvgText(
    '<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="40" height="40"/></svg>',
    'rect.svg',
  );
  return store;
}

test('picked guide edges + a hand-drawn closing segment form one ring', () => {
  const store = rectStore();
  const ids = guideIds(store);
  // 选三个角：推导出 a-b、b-c 两条边；再用草图补 c→a
  store.actions.setMode('selectPoints');
  store.actions.toggleGuideVertexSelection(ids.slice(0, 3));
  const state = store.get();
  const positions = ids.slice(0, 3).map((id) => state.vertices[id].pos);
  store.actions.setMode('draw');
  store.actions.addDrawPoint(positions[2]);
  store.actions.addDrawPoint(positions[0]);
  const info = store.get().draftInfo;
  assert.equal(info.ok, true, `error=${info.error}`);
  assert.equal(info.rings.length, 1);
  assert.equal(store.actions.commitDrawParts().ok, true);
  assert.equal(Object.keys(store.get().parts).length, 1);
});

test('partial validity: a ring commits while a loose chain stays in the draft', () => {
  const store = rectStore();
  store.actions.setMode('selectPoints');
  store.actions.toggleGuideVertexSelection(guideIds(store));
  store.actions.setMode('draw');
  store.actions.addDrawPoint([100, 0]);
  store.actions.addDrawPoint([120, 0]);
  const info = store.get().draftInfo;
  assert.equal(info.rings.length, 1);
  assert.ok(info.openPoints.length >= 2);
  assert.equal(store.actions.commitDrawParts().ok, true);
  assert.equal(Object.keys(store.get().parts).length, 1);
  // 生成 = 本次绘制任务结束：草图整体清空（可用撤销恢复）
  assert.deepEqual(store.get().drawPoints, []);
  assert.equal(store.get().draftOpenChains.length, 0);
  assert.equal(store.get().drawContours.length, 0);
  assert.equal(store.get().selectedGuideVertexIds.length, 0);
});

test('guide edge classification: ring members are solid, dangling picks are loose', () => {
  const store = rectStore();
  const ids = guideIds(store);
  store.actions.setMode('selectPoints');
  store.actions.toggleGuideVertexSelection(ids.slice(0, 3));
  const info = store.actions.guideSelectionInfo();
  assert.equal(info.rings.length, 0);
  assert.ok(info.looseGuideIds.length >= 2);
  assert.equal(info.ringGuideIds.length, 0);
  store.actions.toggleGuideVertexSelection([ids[3]]);
  const closed = store.actions.guideSelectionInfo();
  assert.equal(closed.rings.length, 1);
  assert.equal(closed.ringGuideIds.length, 4);
  assert.equal(closed.looseGuideIds.length, 0);
});

test('deleting a contour segment opens it into a draft chain (no ring left)', () => {
  const store = createStore({ initialState: createState() });
  store.actions.setView('2d');
  store.actions.setMode('draw');
  for (const p of [[0, 0], [40, 0], [40, 40], [0, 40]]) store.actions.addDrawPoint(p);
  store.actions.finishContour();
  assert.equal(store.get().draftInfo.rings.length, 1);
  const result = store.actions.removeDraftSegment({ kind: 'contour', contourIndex: 0, pointIndex: 1 });
  assert.equal(result.ok, true);
  assert.equal(store.get().drawContours.length, 0);
  assert.equal(store.get().draftOpenChains.length, 1);
  const info = store.get().draftInfo;
  assert.equal(info.rings.length, 0);
  assert.ok(info.openPoints.length >= 2);
});

test('deleting an active-chain segment splits it and keeps both halves', () => {
  const store = createStore({ initialState: createState() });
  store.actions.setView('2d');
  store.actions.setMode('draw');
  for (const p of [[0, 0], [40, 0], [40, 40], [0, 40]]) store.actions.addDrawPoint(p);
  assert.equal(store.actions.removeDraftSegment({ kind: 'chain', index: 1 }).ok, true);
  assert.deepEqual(store.get().drawPoints, [[40, 40], [0, 40]]);
  assert.equal(store.get().draftOpenChains.length, 1);
  assert.deepEqual(store.get().draftOpenChains[0], [[0, 0], [40, 0]]);
});

test('pure inference ignores sketch geometry in guideOnly mode', () => {
  const state = createState();
  state.drawPoints = [[0, 0], [10, 0], [10, 10]];
  state.vertices = { a: { pos: [0, 0], guide: true }, b: { pos: [20, 0], guide: true } };
  state.lineSegs = { s: { a: 'a', b: 'b', guide: true } };
  state.selectedGuideEdgeIds = ['s'];
  const info = buildDraftInfo(state, { guideOnly: true });
  assert.equal(info.guideEdgeIds.length, 1);
  assert.equal(info.rings.length, 0);
});
