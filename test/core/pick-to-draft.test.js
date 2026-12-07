import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/client/store.js';
import { createState } from '../../src/core/model.js';

function rectStore() {
  const store = createStore({ initialState: createState() });
  store.actions.importSvgText(
    '<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="40" height="40"/></svg>',
    'rect.svg',
  );
  return store;
}

function guideEdgeIds(store) {
  return Object.entries(store.get().lineSegs)
    .filter(([, seg]) => seg.guide === true)
    .map(([id]) => id);
}

test('picking an edge adds it to the draft and never duplicates it', () => {
  const store = rectStore();
  const [edgeId] = guideEdgeIds(store);
  assert.equal(store.actions.addGuideEdgeToDraft(edgeId).ok, true);
  assert.equal(store.get().draftOpenChains.length, 1);
  assert.equal(store.get().draftOpenChains[0].length, 2);
  assert.equal(store.get().selectedGuideEdgeIds.length, 0);
  // 左键只加不减：重复点击同一条边不会移除，也不会产生重复线段
  assert.equal(store.actions.addGuideEdgeToDraft(edgeId).ok, true);
  assert.equal(store.get().draftOpenChains.length, 1);
  assert.equal(store.get().draftOpenChains[0].length, 2);
});

test('picking all four edges closes a draft contour', () => {
  const store = rectStore();
  for (const edgeId of guideEdgeIds(store)) store.actions.addGuideEdgeToDraft(edgeId);
  assert.equal(store.get().drawContours.length, 1);
  assert.equal(store.get().drawPoints.length, 0);
  assert.equal(store.get().draftOpenChains.length, 0);
  assert.equal(store.get().draftInfo.rings.length, 1);
  assert.equal(store.actions.commitDrawParts().ok, true);
  assert.equal(Object.keys(store.get().parts).length, 1);
});

test('picking vertices appends to the current chain and closes on the first point', () => {
  const store = rectStore();
  const [edgeId] = guideEdgeIds(store);
  const seg = store.get().lineSegs[edgeId];
  store.actions.addGuideVertexToDraft(seg.a);
  store.actions.addGuideVertexToDraft(seg.b);
  assert.deepEqual(store.get().drawPoints, [
    store.get().vertices[seg.a].pos,
    store.get().vertices[seg.b].pos,
  ]);
  store.actions.addGuideVertexToDraft(seg.a);
  assert.equal(store.get().drawPoints.length, 2, '2 points cannot close; keep the chain');
  assert.equal(store.get().drawContours.length, 0);
});

test('marquee copies the induced guide edges into the draft', () => {
  const store = rectStore();
  const ids = Object.keys(store.get().vertices);
  assert.equal(store.actions.addGuideVerticesToDraft(ids).ok, true);
  assert.ok(store.get().draftOpenChains.length + store.get().drawContours.length >= 1);
  assert.equal(store.get().draftInfo.rings.length, 1);
});

test('double-clicking an edge copies its shortest cycle as a draft contour', () => {
  const store = rectStore();
  const [edgeId] = guideEdgeIds(store);
  assert.equal(store.actions.addGuideCycleToDraft(edgeId).ok, true);
  assert.equal(store.get().drawContours.length, 1);
  assert.equal(store.get().draftInfo.rings.length, 1);
});

test('picked geometry is editable through the same draft descriptors as hand-drawn', () => {
  const store = rectStore();
  const [edgeId] = guideEdgeIds(store);
  store.actions.addGuideEdgeToDraft(edgeId);
  const chain = store.get().draftOpenChains[0];
  const oldPoint = chain[1];
  const target = { kind: 'open', chainIndex: 0, pointIndex: 1 };
  assert.equal(store.actions.moveEditPoint([60, 70], { point: target, history: true }).ok, true);
  const moved = store.get().draftOpenChains[0][1];
  assert.deepEqual(moved, [60, 70]);
  assert.notDeepEqual(moved, oldPoint);
  // 生成零件时它和手画的一样参与推断
  const info = store.get().draftInfo;
  assert.ok(Array.isArray(info.rings));
});

test('small guide gaps still close because picked points snap into the draft', () => {
  const store = createStore({ initialState: createState() });
  store.actions.importSvgText(
    '<svg xmlns="http://www.w3.org/2000/svg">' +
      '<line x1="0" y1="0" x2="100" y2="0"/>' +
      '<line x1="100" y1="0.01" x2="100" y2="100"/>' +
      '<line x1="100" y1="100" x2="0" y2="100"/>' +
      '<line x1="0" y1="100" x2="0" y2="0"/>' +
      '</svg>',
    'gap.svg',
  );
  const ids = Object.keys(store.get().vertices);
  store.actions.addGuideVerticesToDraft(ids);
  assert.equal(store.get().draftInfo.ok, true, `error=${store.get().draftInfo.error}`);
  assert.equal(store.get().draftInfo.rings.length, 1);
});

test('double-click cycle merges with an already-picked edge and stays valid', () => {
  const store = rectStore();
  const [edgeId] = guideEdgeIds(store);
  assert.equal(store.actions.addGuideEdgeToDraft(edgeId).ok, true);
  assert.equal(store.get().draftOpenChains.length, 1);
  const preview = store.actions.previewGuideCycle(edgeId);
  assert.equal(preview.ok, true);
  assert.equal(store.actions.addGuideCycleToDraft(edgeId).ok, true);
  assert.equal(store.get().drawContours.length, 1);
  assert.equal(store.get().draftOpenChains.length, 0);
  assert.equal(store.get().draftInfo.rings.length, 1);
  assert.equal(store.get().draftInfo.branchPoints.length, 0);
});
