import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/client/store.js';
import { createState, serializeState, deserializeState } from '../../src/core/model.js';

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};

test('参考图置顶：默认置底、可切换并持久化', () => {
  const store = createStore({ initialState: createState() });
  assert.equal(store.get().referenceOnTop, false, '默认置底');

  const result = store.actions.setReferenceOnTop(true);
  assert.equal(result.ok, true);
  assert.equal(store.get().referenceOnTop, true);
  assert.match(store.get().status, /参考图已置顶/);

  const round = deserializeState(JSON.parse(JSON.stringify(serializeState(store.get()))));
  assert.equal(round.referenceOnTop, true, '置顶状态应随项目保存');

  assert.equal(store.actions.setReferenceOnTop(false).ok, true);
  assert.equal(store.get().referenceOnTop, false);
  assert.equal(deserializeState(JSON.parse(JSON.stringify(serializeState(store.get())))).referenceOnTop, false);
});

test('参考图置顶：重复设置返回 unchanged，不改零件可见性', () => {
  const state = createState();
  state.parts = {
    p1: {
      id: 'p1',
      rings: [[[0, 0], [10, 0], [10, 10], [0, 10]]],
      edgeIds: [],
      hingeEdgeId: null,
      parentId: null,
      childrenIds: [],
      baseMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      foldStep: 0,
      visible: true,
      opacity: 1,
      freeMatrix: null,
    },
  };
  state.partOrder = ['p1'];
  const store = createStore({ initialState: state });
  store.actions.setReferenceOnTop(true);
  const again = store.actions.setReferenceOnTop(true);
  assert.equal(again.ok, true);
  assert.equal(again.unchanged, true);
  assert.equal(store.get().parts.p1.visible, true, '置顶只是视图设置，不改零件自身可见性');
  assert.equal(store.get().parts.p1.opacity, 1, '置顶不改零件透明度');
});
