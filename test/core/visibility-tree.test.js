import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/client/store.js';
import { createState, isPartVisibleInTree } from '../../src/core/model.js';

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function makePart(id, parentId = null, childrenIds = []) {
  return {
    id,
    rings: [[[0, 0], [10, 0], [10, 10], [0, 10]]],
    edgeIds: [],
    hingeEdgeId: null,
    parentId,
    childrenIds,
    baseMatrix: IDENTITY.slice(),
    foldStep: 0,
    visible: true,
    opacity: 1,
    freeMatrix: null,
  };
}

/** p1 (root) → p2 (child) → p3 (grandchild)，另有独立根 p4。 */
function makeStore() {
  const state = createState();
  state.workspace = 'free';
  state.view = '3d';
  state.parts = {
    p1: makePart('p1', null, ['p2']),
    p2: makePart('p2', 'p1', ['p3']),
    p3: makePart('p3', 'p2', []),
    p4: makePart('p4', null, []),
  };
  state.partOrder = ['p1', 'p2', 'p3', 'p4'];
  return createStore({ initialState: state });
}

test('isPartVisibleInTree: 自身与所有祖先都可见才算可见', () => {
  const parts = {
    a: makePart('a'),
    b: makePart('b', 'a'),
    c: makePart('c', 'b'),
  };
  assert.equal(isPartVisibleInTree(parts, 'c'), true);
  parts.b.visible = false;
  assert.equal(isPartVisibleInTree(parts, 'b'), false);
  assert.equal(isPartVisibleInTree(parts, 'c'), false, '祖先隐藏，子孙继承不可见');
  assert.equal(parts.c.visible, true, '子件自己的开关不被改写');
  parts.b.visible = true;
  parts.c.visible = false;
  assert.equal(isPartVisibleInTree(parts, 'c'), false, '自己隐藏仍然生效');
});

test('isPartVisibleInTree: 脏数据（互为父子）不死循环', () => {
  const parts = {
    a: makePart('a', 'b'),
    b: makePart('b', 'a'),
  };
  assert.equal(isPartVisibleInTree(parts, 'a'), true);
  assert.equal(isPartVisibleInTree(parts, 'missing'), false);
});

test('setGroupVisible 只写根零件，子孙靠继承隐藏', () => {
  const store = makeStore();
  const result = store.actions.setGroupVisible('p1', false);
  assert.equal(result.ok, true);
  const state = store.get();
  assert.equal(state.parts.p1.visible, false);
  assert.equal(state.parts.p2.visible, true, '子件自己的开关保持不变');
  assert.equal(state.parts.p3.visible, true, '孙件自己的开关保持不变');
  assert.equal(isPartVisibleInTree(state.parts, 'p2'), false);
  assert.equal(isPartVisibleInTree(state.parts, 'p3'), false);
  assert.equal(isPartVisibleInTree(state.parts, 'p4'), true, '其它装配组不受影响');
});

test('恢复整组：自己关掉的子件仍然隐藏，其它子件回来', () => {
  const store = makeStore();
  store.actions.setPartVisible('p3', false);
  store.actions.setGroupVisible('p1', false);
  assert.equal(isPartVisibleInTree(store.get().parts, 'p2'), false);
  store.actions.setGroupVisible('p1', true);
  const parts = store.get().parts;
  assert.equal(isPartVisibleInTree(parts, 'p2'), true);
  assert.equal(isPartVisibleInTree(parts, 'p3'), false, '单独隐藏的孙件保持隐藏');
  assert.equal(parts.p3.visible, false);
});

test('隐藏装配组会清掉子树里的选中与孤立引用', () => {
  const store = makeStore();
  store.actions.selectParts(['p2', 'p3'], 'p2');
  store.actions.setIsolate(['p2']);
  store.actions.setGroupVisible('p1', false);
  const state = store.get();
  assert.deepEqual(state.selectedPartIds, []);
  assert.equal(state.selectedPartId, null);
  assert.deepEqual(state.isolatePartIds, []);
  assert.equal(state.isolatePartId, null);
});

test('祖先隐藏后，子树零件不可选也不进绑定候选', () => {
  const store = makeStore();
  store.actions.setPartVisible('p1', false);
  store.actions.selectPart('p2');
  assert.equal(store.get().selectedPartId, null, '隐藏子树里的零件不能被选中');
  store.actions.selectParts(['p2'], 'p2');
  assert.deepEqual(store.get().selectedPartIds, []);
});
