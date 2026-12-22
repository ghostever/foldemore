import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/client/store.js';
import { createState } from '../../src/core/model.js';
import { inferAssemblyHinge } from '../../src/core/assemble.js';

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};

const BASE_MATRIX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function squarePart(id, x, y, size, prefix) {
  const points = [[x, y], [x + size, y], [x + size, y + size], [x, y + size]];
  const rings = [points.map((point) => [point[0], point[1]])];
  return { id, name: id, rings, edgeIds: [], hingeEdgeId: null, parentId: null, childrenIds: [], baseMatrix: BASE_MATRIX, foldStep: 0, visible: true, opacity: 1, freeMatrix: null, prefix };
}

function addSquareToState(state, id, x, y, size) {
  const points = [[x, y], [x + size, y], [x + size, y + size], [x, y + size]];
  const ring = [];
  for (let i = 0; i < 4; i += 1) {
    const vid = `v_${id}_${i}`;
    state.vertices[vid] = { id: vid, pos: [points[i][0], points[i][1]] };
    ring.push(vid);
  }
  const part = squarePart(id, x, y, size, id);
  part.rings = [points.map((point) => [point[0], point[1]])];
  part.edgeIds = [];
  for (let i = 0; i < 4; i += 1) {
    const segId = `s_${id}_${i}`;
    state.lineSegs[segId] = { id: segId, a: ring[i], b: ring[(i + 1) % 4], guide: false };
    part.edgeIds.push(segId);
  }
  state.parts[id] = part;
  state.partOrder.push(id);
}

function makeState({ gap = 0 } = {}) {
  const state = createState();
  state.parts = {};
  state.partOrder = [];
  state.vertices = {};
  state.lineSegs = {};
  addSquareToState(state, 'A', 0, 0, 10);
  addSquareToState(state, 'B', 10 + gap, 0, 10);
  return state;
}

const storeFrom = (state) => createStore({ initialState: state });

test('推定铰链：共边时选共用边，模式 shared', () => {
  const state = makeState();
  const result = inferAssemblyHinge(state.parts.A, state.parts.B, state.vertices, state.lineSegs);
  assert.equal(result.ok, true);
  assert.equal(result.mode, 'shared');
  // A 的右边（x=10）与 B 的左边（x=10）共用
  assert.equal(result.edgeId, 's_A_1');
});

test('推定铰链：无共边但足够近时用最近边，模式 nearest', () => {
  const state = makeState({ gap: 0.1 });
  const result = inferAssemblyHinge(state.parts.A, state.parts.B, state.vertices, state.lineSegs);
  assert.equal(result.ok, true);
  assert.equal(result.mode, 'nearest');
  assert.equal(result.edgeId, 's_A_1');
});

test('推定铰链：相距过远时失败，不自动绑定', () => {
  const state = makeState({ gap: 5 });
  const result = inferAssemblyHinge(state.parts.A, state.parts.B, state.vertices, state.lineSegs);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'not-adjacent');
});

test('推定铰链：没有轮廓边时失败', () => {
  const state = makeState();
  state.parts.A.edgeIds = [];
  const result = inferAssemblyHinge(state.parts.A, state.parts.B, state.vertices, state.lineSegs);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'child-no-edges');
});

test('装配：A 作为子件绑定到父件 B，写入推定铰链，可一步撤销', () => {
  const store = storeFrom(makeState());
  const result = store.actions.assembleTo('A', 'B');
  assert.equal(result.ok, true);
  assert.equal(result.hingeEdgeId, 's_A_1');
  const after = store.get();
  assert.equal(after.parts.A.parentId, 'B');
  assert.equal(after.parts.A.hingeEdgeId, 's_A_1');
  assert.deepEqual(after.parts.B.childrenIds, ['A']);
  assert.equal(after.mode, 'assemble', '绑定后保持装配模式，便于连续操作');
  assert.equal(after.selectedPartId, 'B', '父零件保持选中');
  assert.deepEqual(after.selectedPartIds, ['B']);
  store.actions.undo();
  const undone = store.get();
  assert.equal(undone.parts.A.parentId, null);
  assert.equal(undone.parts.A.hingeEdgeId, null);
  assert.deepEqual(undone.parts.B.childrenIds, []);
});

test('装配：推定失败时保持装配模式和父件选中，不改父子/铰链', () => {
  const store = storeFrom(makeState({ gap: 5 }));
  store.actions.setMode('assemble');
  store.actions.assembleClick('A');
  store.actions.assembleClick('B');
  const after = store.get();
  assert.equal(after.parts.B.parentId, null);
  assert.equal(after.parts.B.hingeEdgeId, null);
  assert.equal(after.mode, 'assemble', '失败不结束装配');
  assert.equal(after.selectedPartId, 'A', '父件保持选中');
  assert.match(after.status, /装配失败/);
});

test('装配：拒绝环绑定并保持装配模式', () => {
  const state = makeState();
  state.parts.A.parentId = 'B';
  state.parts.B.childrenIds = ['A'];
  const store = storeFrom(state);
  store.actions.setMode('assemble');
  store.actions.assembleClick('A');
  const result = store.actions.assembleClick('B');
  assert.equal(result.ok, false);
  assert.equal(store.get().parts.A.parentId, 'B');
});

test('装配交互：先点父件再连续点子件；重复子件跳过；空白结束并保留父件选中', () => {
  const store = storeFrom(makeState());
  store.actions.setMode('assemble');
  store.actions.assembleClick('B');
  assert.equal(store.get().selectedPartId, 'B');
  assert.equal(store.get().mode, 'assemble');
  store.actions.assembleClick('A');
  assert.equal(store.get().parts.A.parentId, 'B');
  assert.equal(store.get().parts.A.hingeEdgeId, 's_A_1');
  assert.equal(store.get().mode, 'assemble');
  assert.equal(store.get().selectedPartId, 'B', '父件始终选中');

  store.actions.setFoldStep('A', 2);
  const before = store.get().parts.A.foldStep;
  const skipped = store.actions.assembleClick('A');
  assert.equal(skipped.skipped, true);
  assert.equal(store.get().parts.A.foldStep, before, '已属于该父件时跳过，不重置折叠');

  store.actions.assembleClick(null);
  assert.equal(store.get().mode, 'select', '空白结束装配');
  assert.equal(store.get().selectedPartId, 'B', '结束后保留父件选中');
});

test('装配模式可取消：再次点击装配/Esc 回到选择并保留父件', () => {
  const store = storeFrom(makeState());
  store.actions.setMode('assemble');
  store.actions.assembleClick('A');
  assert.equal(store.get().mode, 'assemble');
  store.actions.cancelAssemble();
  assert.equal(store.get().mode, 'select');
  assert.equal(store.get().selectedPartId, 'A', '取消后保留父件选中');
  assert.equal(store.get().assembleRebindPrompt, null);
  assert.match(store.get().status, /已退出装配/);
});

test('装配：已有其它父件的子件先弹确认，取消/确认分支正确', () => {
  const state = makeState();
  addSquareToState(state, 'C', 20, 0, 10);
  // B 已是 C 的子件；把 A 选为父件后点 B，应提示改绑
  state.parts.B.parentId = 'C';
  state.parts.C.childrenIds = ['B'];
  const store = storeFrom(state);
  store.actions.setMode('assemble');
  store.actions.assembleClick('A');
  const prompted = store.actions.assembleClick('B');
  assert.equal(prompted.prompt, 'rebind');
  assert.ok(store.get().assembleRebindPrompt);
  store.actions.resolveAssembleRebind('cancel');
  assert.equal(store.get().parts.B.parentId, 'C', '取消后不改绑');
  assert.equal(store.get().assembleRebindPrompt, null);
  assert.equal(store.get().selectedPartId, 'A', '取消后仍选中父件');

  const promptedAgain = store.actions.assembleClick('B');
  assert.equal(promptedAgain.prompt, 'rebind');
  store.actions.resolveAssembleRebind('confirm');
  assert.equal(store.get().parts.B.parentId, 'A', '确认后改绑到新父件');
  assert.deepEqual(store.get().parts.A.childrenIds, ['B']);
  assert.deepEqual(store.get().parts.C.childrenIds, []);
  assert.equal(store.get().mode, 'assemble');
  assert.equal(store.get().selectedPartId, 'A');
});

test('装配：多选时不可用，点击后回到选择并提示', () => {
  const store = storeFrom(makeState());
  store.actions.setMode('assemble');
  store.actions.selectPart('A');
  store.actions.toggleMultiSelect?.();
  // 直接构造多选状态（避免依赖 UI toggle 行为）
  const state = store.get();
  state.selectedPartIds = ['A', 'B'];
  state.selectedPartId = 'A';
  const result = store.actions.assembleClick('C');
  assert.equal(result.ok, false);
  assert.equal(store.get().mode, 'select');
});
