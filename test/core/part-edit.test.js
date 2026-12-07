import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/client/store.js';
import { createState } from '../../src/core/model.js';

function rectPartStore() {
  const store = createStore({ initialState: createState() });
  store.actions.setView('2d');
  store.actions.setMode('draw');
  for (const p of [[0, 0], [40, 0], [40, 40], [0, 40]]) store.actions.addDrawPoint(p);
  store.actions.finishContour();
  store.actions.commitDrawParts();
  const part = Object.values(store.get().parts)[0];
  return { store, partId: part.id, part };
}

test('inserting a point on a part edge splits the edge and the ring', () => {
  const { store, partId, part } = rectPartStore();
  const edgeId = part.edgeIds[0];
  const seg = store.get().lineSegs[edgeId];
  const a = store.get().vertices[seg.a].pos;
  const b = store.get().vertices[seg.b].pos;
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const before = store.get();
  const result = store.actions.insertPartVertexOnEdge(partId, edgeId, mid);
  assert.equal(result.ok, true);
  const next = store.get();
  assert.equal(next.parts[partId].rings[0].length, 5);
  assert.equal(next.parts[partId].edgeIds.length, 5);
  assert.equal(Object.keys(next.lineSegs).length, Object.keys(before.lineSegs).length + 1);
  assert.equal(Object.keys(next.vertices).length, Object.keys(before.vertices).length + 1);
  assert.ok(!next.lineSegs[edgeId]);
  assert.equal(store.actions.undo().ok, true);
  assert.equal(store.get().parts[partId].rings[0].length, 4);
});

test('deleting a part vertex merges its two edges', () => {
  const { store, partId, part } = rectPartStore();
  const seg = store.get().lineSegs[part.edgeIds[0]];
  const vertexId = seg.a;
  const result = store.actions.deletePartVertex(partId, vertexId);
  assert.equal(result.ok, true);
  const next = store.get();
  assert.equal(next.parts[partId].rings[0].length, 3);
  assert.equal(next.parts[partId].edgeIds.length, 3);
  assert.ok(!next.vertices[vertexId]);
  assert.equal(store.actions.undo().ok, true);
  assert.equal(store.get().parts[partId].rings[0].length, 4);
});

test('invalid self-intersecting part edit is reverted with a prompt', () => {
  const { store, partId, part } = rectPartStore();
  // 把矩形的一个顶点拖到对边之外，制造自交（蝴蝶结）
  const seg = store.get().lineSegs[part.edgeIds[1]]; // (40,0)-(40,40)
  const vertexId = seg.b; // (40,40)
  const move = store.actions.moveEditPoint([-10, 40], {
    point: { kind: 'vertex', vertexId, partId },
  });
  assert.equal(move.ok, true);
  const result = store.actions.validatePartEdit(partId);
  assert.equal(result.ok, false);
  assert.equal(result.reverted, true);
  assert.equal(store.get().parts[partId].rings[0].length, 4);
  assert.deepEqual(store.get().parts[partId].rings[0][2], [40, 40]);
  assert.ok(store.get().toast);
});
