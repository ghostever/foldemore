import test from 'node:test';
import assert from 'node:assert/strict';
import { createState, serializeState, deserializeState } from '../../src/core/model.js';
import { matrixFromTranslation } from '../../src/core/geom.js';
import { createStore } from '../../src/client/store.js';

function stateWithTree() {
  const state = createState();
  state.workspace = 'free';
  state.view = '3d';
  state.globalThickness = 2;
  state.parts = {
    p1: {
      id: 'p1', rings: [[[0, 0], [100, 0], [100, 100], [0, 100]]],
      parentId: null, childrenIds: ['p2'], foldStep: 0, freeMatrix: matrixFromTranslation(10, 20, 30),
    },
    p2: {
      id: 'p2', rings: [[[100, 0], [180, 0], [180, 80], [100, 80]]],
      parentId: 'p1', childrenIds: ['p3'], foldStep: 20, freeMatrix: null,
    },
    p3: {
      id: 'p3', rings: [[[180, 0], [240, 0], [240, 60], [180, 60]]],
      parentId: 'p2', childrenIds: [], foldStep: 45, freeMatrix: null,
    },
  };
  state.partOrder = ['p1', 'p2', 'p3'];
  state.selectedPartIds = [];
  state.selectedPartId = null;
  return state;
}

test('snapshot scope: none = A_ all, child = N_ subtree without freeMatrix', () => {
  const state = stateWithTree();
  const store = createStore({ initialState: state });
  const all = store.actions.saveSnapshot();
  assert.equal(all.ok, true);
  assert.equal(all.snapshot.name, 'A_1');
  assert.equal(all.snapshot.scope, 'all');
  assert.deepEqual(Object.keys(all.snapshot.poses).sort(), ['p1', 'p2', 'p3']);
  assert.equal(all.snapshot.poses.p1.freeMatrix[12], 10);

  store.actions.selectPartExclusive('p2');
  const node = store.actions.saveSnapshot();
  assert.equal(node.snapshot.name, 'N_P2');
  assert.equal(node.snapshot.scope, 'node');
  assert.equal(node.snapshot.partId, 'p2');
  assert.deepEqual(Object.keys(node.snapshot.poses).sort(), ['p2', 'p3']);
  assert.equal(node.snapshot.poses.p2.freeMatrix, null);
  assert.equal(node.snapshot.poses.p3.freeMatrix, null);
  assert.equal(node.snapshot.poses.p2.foldStep, 20);
});

test('snapshot scope: root = R_ whole group including root freeMatrix', () => {
  const state = stateWithTree();
  state.selectedPartIds = ['p1'];
  state.selectedPartId = 'p1';
  const store = createStore({ initialState: state });
  const snap = store.actions.saveSnapshot();
  assert.equal(snap.snapshot.name, 'R_P1');
  assert.equal(snap.snapshot.scope, 'root');
  assert.deepEqual(Object.keys(snap.snapshot.poses).sort(), ['p1', 'p2', 'p3']);
  assert.equal(snap.snapshot.poses.p1.freeMatrix[12], 10);
});

test('node snapshot apply changes subtree folds but preserves root transform', () => {
  const state = stateWithTree();
  state.selectedPartIds = ['p2'];
  state.selectedPartId = 'p2';
  const store = createStore({ initialState: state });
  const node = store.actions.saveSnapshot().snapshot;
  store.actions.setFoldStep('p2', 80);
  store.actions.setFoldStep('p3', 90);
  store.actions.setPartFreeMatrix('p1', matrixFromTranslation(1, 2, 3));
  const result = store.actions.applySnapshotPose(node.id);
  assert.equal(result.ok, true);
  assert.equal(store.get().parts.p2.foldStep, 20);
  assert.equal(store.get().parts.p3.foldStep, 45);
  assert.equal(store.get().parts.p1.freeMatrix[12], 1);
  assert.equal(store.get().parts.p1.freeMatrix[13], 2);
});

test('snapshot scope metadata round-trips', () => {
  const state = stateWithTree();
  state.selectedPartIds = ['p2'];
  state.selectedPartId = 'p2';
  const store = createStore({ initialState: state });
  store.actions.saveSnapshot();
  const restored = deserializeState(serializeState(store.get()));
  assert.ok(restored);
  assert.equal(restored.snapshots[0].scope, 'node');
  assert.equal(restored.snapshots[0].partId, 'p2');
  assert.equal(restored.snapshots[0].name, 'N_P2');
});
