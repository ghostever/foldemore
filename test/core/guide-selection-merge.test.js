import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore } from '../../src/client/store.js';
import { createState } from '../../src/core/model.js';

const root = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));

/** 构造一份只含 SVG guide 顶点/线段的初始状态。 */
function makeState(vertices, segs, selected) {
  const state = createState();
  state.vertices = {};
  state.lineSegs = {};
  for (const [id, pos] of Object.entries(vertices)) {
    state.vertices[id] = { pos, guide: true };
  }
  for (const [id, [a, b]] of Object.entries(segs)) {
    state.lineSegs[id] = { a, b, guide: true };
  }
  state.selectedGuideVertexIds = selected.slice();
  state.selectedGuideEdgeIds = [];
  state.selectedEdgeIds = [];
  return state;
}

const V = {
  a: [0, 0],
  b: [40, 0],
  c: [40, 20],
  d1: [0, 20],
  d0: [0, 20.003],
  d2: [0, 19.997],
};
const SEGS = {
  s_ab: ['a', 'b'],
  s_bc: ['b', 'c'],
  s_cd: ['c', 'd1'],
  s_da: ['d1', 'a'],
  s_d1d0: ['d1', 'd0'],
  s_d1d2: ['d1', 'd2'],
};

test('选点生成零件：角上近重合顶点先合并，微边不再造成分叉', () => {
  const store = createStore({ initialState: makeState(V, SEGS, Object.keys(V)) });
  const info = store.actions.guideSelectionInfo();
  assert.equal(info.ok, true, `期望 ok，实际 error=${info.error} branch=${JSON.stringify(info.branch)}`);
  assert.equal(info.cycles.length, 1);
  assert.equal(info.branch.length, 0);
  // 合并后的闭环只有 4 个角点（d0/d1/d2 合为一个，闭合环首尾重复一次）
  assert.equal(info.cycles[0].length, 5);
  const result = store.actions.commitGuideSelection();
  assert.equal(result.ok, true);
  assert.equal(result.count, 1);
});

test('选点生成零件：真正的分叉仍然报 branch', () => {
  const vertices = {
    a: [0, 0],
    b: [40, 0],
    c: [40, 20],
    d: [0, 20],
    e: [20, 30],
  };
  const segs = {
    s_ab: ['a', 'b'],
    s_bc: ['b', 'c'],
    s_cd: ['c', 'd'],
    s_da: ['d', 'a'],
    s_ce: ['c', 'e'],
    s_ed: ['e', 'd'],
  };
  const store = createStore({ initialState: makeState(vertices, segs, Object.keys(vertices)) });
  const info = store.actions.guideSelectionInfo();
  assert.equal(info.ok, false);
  assert.notEqual(info.error, undefined);
  const result = store.actions.commitGuideSelection();
  assert.equal(result.ok, false);
});

test('相距约 0.1 的两条独立线条不会被合并成假分叉', () => {
  // 外框闭环 + 内侧 0.098 处一条平行折线：合并容差必须远小于 0.098，
  // 否则角点会被并成度数 4 的分叉。
  const vertices = {
    a: [0, 0], b: [100, 0], c: [100, 100], d: [0, 100],
    // 与角点 d 相距 0.098 的独立短线（不与外框相连）
    d2: [0.098, 100], e2: [0.098, 50],
  };
  const segs = {
    s_ab: ['a', 'b'], s_bc: ['b', 'c'], s_cd: ['c', 'd'], s_da: ['d', 'a'],
    s_d2e2: ['d2', 'e2'],
  };
  const store = createStore({ initialState: makeState(vertices, segs, Object.keys(vertices)) });
  const info = store.actions.guideSelectionInfo();
  assert.equal(info.ok, true, `期望 ok，实际 error=${info.error} branch=${JSON.stringify(info.branch)}`);
  assert.equal(info.branch.length, 0);
  assert.equal(info.mergedVertexCount, 0);
  assert.equal(info.cycles.length, 1);
});

test('0.1mm 级手绘接缝可被自动闭合（U 形 + 顶边）', async () => {
  const svg = await readFile(path.join(root, 'test/fixtures/guide-open-chain.svg'), 'utf8');
  const store = createStore({ initialState: createState() });
  assert.equal(store.actions.importSvgText(svg, 'open-chain.svg').ok, true);
  const ids = Object.values(store.get().vertices).filter((v) => v && v.guide === true).map((v) => v.id);
  store.actions.setMode('selectPoints');
  store.actions.toggleGuideVertexSelection(ids);
  const info = store.actions.guideSelectionInfo();
  assert.equal(info.ok, true, `期望 ok，实际 error=${info.error} open=${JSON.stringify(info.open)}`);
  assert.equal(info.cycles.length, 1);
  // 两端各有 0.126 的接缝，应被自动闭合而不是被判成开放链
  assert.equal(info.autoClosed.length, 2);
  const result = store.actions.commitGuideSelection();
  assert.equal(result.ok, true);
  assert.equal(result.count, 1);
});
