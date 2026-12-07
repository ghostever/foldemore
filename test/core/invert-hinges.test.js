import test from 'node:test';
import assert from 'node:assert/strict';
import { createState } from '../../src/core/model.js';
import { createStore } from '../../src/client/store.js';

test('invertHinges negates every non-zero foldStep and leaves zero/other parts intact', () => {
  const state = createState();
  state.parts = {
    p1: { id: 'p1', foldStep: 3, hingeEdgeId: 'e1' },
    p2: { id: 'p2', foldStep: -5, hingeEdgeId: 'e2' },
    p3: { id: 'p3', foldStep: 0 },
  };
  state.timeline = { tracks: [] };
  const store = createStore({ initialState: state });
  const timelineBefore = JSON.stringify(store.get().timeline);
  const result = store.actions.invertHinges();
  assert.equal(result.ok, true);
  assert.equal(result.count, 2);
  assert.equal(store.get().parts.p1.foldStep, -3);
  assert.equal(store.get().parts.p2.foldStep, 5);
  assert.equal(store.get().parts.p3.foldStep, 0);
  assert.equal(JSON.stringify(store.get().timeline), timelineBefore);
});

test('invertHinges is reversible', () => {
  const state = createState();
  state.parts = { p1: { id: 'p1', foldStep: 7 } };
  const store = createStore({ initialState: state });
  store.actions.invertHinges();
  store.actions.invertHinges();
  assert.equal(store.get().parts.p1.foldStep, 7);
});
