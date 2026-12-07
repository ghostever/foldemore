import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/client/store.js';
import { createState, deserializeState, serializeState } from '../../src/core/model.js';

function freshStore() {
  const store = createStore({ initialState: createState() });
  store.actions.setView('2d');
  store.actions.setMode('draw');
  return store;
}

test('each draw point is its own undo step', () => {
  const store = freshStore();
  store.actions.addDrawPoint([0, 0]);
  store.actions.addDrawPoint([100, 0]);
  store.actions.addDrawPoint([100, 100]);
  assert.equal(store.get().drawPoints.length, 3);
  assert.equal(store.actions.undo().ok, true);
  assert.deepEqual(store.get().drawPoints, [[0, 0], [100, 0]]);
  assert.equal(store.actions.redo().ok, true);
  assert.equal(store.get().drawPoints.length, 3);
});

test('edit mode moves draft points and records one undo step', () => {
  const store = freshStore();
  store.actions.addDrawPoint([0, 0]);
  store.actions.addDrawPoint([100, 0]);
  store.actions.addDrawPoint([100, 100]);
  store.actions.finishContour();
  store.actions.setMode('edit');
  store.actions.setEditSelection({ kind: 'contour', contourIndex: 0, pointIndex: 1 });
  store.actions.moveEditPoint([120, 10], { point: { kind: 'contour', contourIndex: 0, pointIndex: 1 }, history: true });
  const state = store.get();
  assert.deepEqual(state.drawContours[0][1], [120, 10]);
  assert.equal(store.actions.undo().ok, true);
  assert.deepEqual(store.get().drawContours[0][1], [100, 0]);
});

test('edit mode moves generated part vertices and rings', () => {
  const store = freshStore();
  for (const p of [[0, 0], [100, 0], [100, 100], [0, 100]]) store.actions.addDrawPoint(p);
  store.actions.finishContour();
  assert.equal(store.actions.commitDrawParts().ok, true);
  const partId = store.get().partOrder[0];
  const part = store.get().parts[partId];
  const vertexId = store.get().lineSegs[part.edgeIds[0]].a;
  const vertex = store.get().vertices[vertexId];
  const old = [vertex.pos[0], vertex.pos[1]];
  store.actions.setMode('edit');
  store.actions.setEditSelection({ kind: 'vertex', vertexId, partId });
  store.actions.moveEditPoint([250, 250], { point: { kind: 'vertex', vertexId, partId }, history: true });
  assert.deepEqual(store.get().vertices[vertexId].pos, [250, 250]);
  const moved = Object.values(store.get().parts[partId].rings).some((ring) =>
    ring.some((point) => point[0] === 250 && point[1] === 250),
  );
  assert.equal(moved, true);
  assert.notDeepEqual(store.get().vertices[vertexId].pos, old);
});

test('reference image data persists through serialize/deserialize', () => {
  const state = createState();
  state.referenceMeta = { name: 'ref.png', width: 10, height: 10, kind: 'raster' };
  state.referenceImage = { dataUrl: 'data:image/png;base64,AAAA', width: 10, height: 10, name: 'ref.png' };
  const restored = deserializeState(serializeState(state));
  assert.ok(restored);
  assert.equal(restored.referenceImage.dataUrl, 'data:image/png;base64,AAAA');
  assert.equal(restored.referenceMeta.kind, 'raster');
});

test('clearDrawings removes completed contours and draft, keeps parts/guides', () => {
  const store = createStore({ initialState: createState() });
  const ok = store.actions.importSvgText('<svg xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="20" height="20"/></svg>', 'g.svg');
  assert.equal(ok.ok, true);
  const guideCount = Object.values(store.get().lineSegs).filter((s) => s.guide === true).length;
  store.actions.setMode('draw');
  store.actions.addDrawPoint([0, 0]);
  store.actions.addDrawPoint([10, 0]);
  store.actions.addDrawPoint([10, 10]);
  store.actions.finishContour();
  assert.ok(store.get().drawContours.length > 0);
  store.actions.clearDrawings();
  assert.equal(store.get().drawContours.length, 0);
  assert.equal(store.get().drawPoints.length, 0);
  assert.equal(Object.values(store.get().lineSegs).filter((s) => s.guide === true).length, guideCount);
});
