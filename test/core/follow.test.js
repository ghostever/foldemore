import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/client/store.js';
import { createState } from '../../src/core/model.js';
import { computeMatrices } from '../../src/core/fold.js';
import { matrixFromTranslation } from '../../src/core/geom.js';

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};

const BASE_MATRIX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const IDENTITY = BASE_MATRIX.slice();

function addSquare(state, id, x, y, size) {
  const points = [[x, y], [x + size, y], [x + size, y + size], [x, y + size]];
  const ring = [];
  for (let i = 0; i < 4; i += 1) {
    const vid = `v_${id}_${i}`;
    state.vertices[vid] = { id: vid, pos: [points[i][0], points[i][1]] };
    ring.push(vid);
  }
  const part = {
    id,
    name: id,
    rings: [points.map((point) => [point[0], point[1]])],
    edgeIds: [],
    hingeEdgeId: null,
    parentId: null,
    linkKind: 'fold',
    childrenIds: [],
    baseMatrix: BASE_MATRIX,
    foldStep: 0,
    visible: true,
    opacity: 1,
    freeMatrix: null,
  };
  for (let i = 0; i < 4; i += 1) {
    const segId = `s_${id}_${i}`;
    state.lineSegs[segId] = { id: segId, a: ring[i], b: ring[(i + 1) % 4], guide: false };
    part.edgeIds.push(segId);
  }
  state.parts[id] = part;
  state.partOrder.push(id);
}

function makeState() {
  const state = createState();
  state.parts = {};
  state.partOrder = [];
  state.vertices = {};
  state.lineSegs = {};
  state.view = '2d';
  state.workspace = 'drawing';
  addSquare(state, 'A', 0, 0, 10);
  addSquare(state, 'B', 30, 0, 10);
  return state;
}

const storeFrom = (state) => createStore({ initialState: state });
const worldMatrix = (state, id) => computeMatrices(state, state.globalThickness).matrices[id];

test('跟随：图纸阶段建立，不写铰链，baseMatrix 保持单位阵', () => {
  const store = storeFrom(makeState());
  store.actions.selectPart('A');
  assert.equal(store.actions.startFollowTool().ok, true);
  const result = store.actions.followSelectionTo('B');
  assert.equal(result.ok, true);
  const after = store.get();
  assert.equal(after.parts.A.parentId, 'B');
  assert.equal(after.parts.A.linkKind, 'follow');
  assert.equal(after.parts.A.hingeEdgeId, null);
  assert.deepEqual(after.parts.A.baseMatrix, IDENTITY);
  assert.equal(after.mode, 'select');
  assert.equal(after.selectedPartId, 'B');
});

test('跟随机制：2D 绑定后，3D 目标移动时跟随件保持相对刚体关系', () => {
  const store = storeFrom(makeState());
  store.actions.selectPart('A');
  store.actions.startFollowTool();
  store.actions.followSelectionTo('B');
  store.actions.setView('3d');
  store.actions.setPartFreeMatrix('B', matrixFromTranslation(20, 5, 0));
  const state = store.get();
  const matrixA = worldMatrix(state, 'A');
  const matrixB = worldMatrix(state, 'B');
  assert.deepEqual(
    matrixA.map((v) => Number(v.toFixed(6))),
    matrixB.map((v) => Number(v.toFixed(6))),
    '单位 baseMatrix 下跟随件随父件矩阵移动',
  );
  assert.deepEqual(state.parts.A.baseMatrix, IDENTITY, '机制不依赖烘焙 3D 相对矩阵');
});

test('跟随：多选跟随件一次挂到同一目标', () => {
  const state = makeState();
  addSquare(state, 'C', 15, 0, 10);
  const store = storeFrom(state);
  store.actions.selectPart('A');
  store.get().selectedPartIds = ['A', 'C'];
  store.get().selectedPartId = 'A';
  store.actions.startFollowTool();
  const result = store.actions.followSelectionTo('B');
  assert.equal(result.ok, true);
  assert.equal(store.get().parts.A.parentId, 'B');
  assert.equal(store.get().parts.C.parentId, 'B');
  assert.equal(store.get().parts.A.linkKind, 'follow');
  assert.equal(store.get().parts.C.linkKind, 'follow');
});

test('跟随：绑定只在图纸 2D 阶段可用，3D 拒绝进入', () => {
  const state = makeState();
  state.view = '3d';
  state.workspace = 'free';
  const store = storeFrom(state);
  store.actions.selectPart('A');
  const result = store.actions.startFollowTool();
  assert.equal(result.ok, false);
  assert.equal(result.error, 'need-2d');
});

test('跟随：已是装配子件的零件不能直接改成跟随', () => {
  const state = makeState();
  addSquare(state, 'C', 20, 20, 10);
  state.parts.A.parentId = 'C';
  state.parts.C.childrenIds = ['A'];
  state.parts.A.linkKind = 'fold';
  const store = storeFrom(state);
  store.actions.selectPart('A');
  store.actions.startFollowTool();
  const result = store.actions.followSelectionTo('B');
  assert.equal(result.ok, false);
  assert.equal(result.error, 'has-fold-parent');
  assert.equal(store.get().parts.A.parentId, 'C');
});

test('跟随 → 装配：指定铰链后切回 fold 并按图纸初始关系重置', () => {
  const store = storeFrom(makeState());
  store.actions.selectPart('A');
  store.actions.startFollowTool();
  store.actions.followSelectionTo('B');
  store.actions.assignHinge('A', 's_A_1');
  const part = store.get().parts.A;
  assert.equal(part.linkKind, 'fold');
  assert.equal(part.hingeEdgeId, 's_A_1');
  assert.deepEqual(part.baseMatrix, IDENTITY);
  assert.equal(part.parentId, 'B');
});

test('跟随：Esc/取消退出模式并保留选择', () => {
  const store = storeFrom(makeState());
  store.actions.selectPart('A');
  store.actions.startFollowTool();
  assert.equal(store.get().mode, 'followTarget');
  store.actions.escapeActiveTool();
  assert.equal(store.get().mode, 'select');
  assert.equal(store.get().selectedPartId, 'A');
  assert.deepEqual(store.get().followFollowerIds, []);
});
