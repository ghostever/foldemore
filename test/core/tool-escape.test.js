import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/client/store.js';
import { createState } from '../../src/core/model.js';

const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};

const store = () => {
  const st = createStore({ initialState: createState() });
  st.actions.setView('2d');
  return st;
};

test('Esc 分层：绘图先结束链并保留草稿，第二次退出工具', () => {
  const st = store();
  st.actions.setMode('draw');
  st.actions.addDrawPoint([0, 0]);
  st.actions.addDrawPoint([10, 0]);
  st.actions.addDrawPoint([10, 10]);
  assert.equal(st.get().drawPoints.length, 3);
  st.actions.escapeActiveTool();
  assert.equal(st.get().drawPoints.length, 0);
  assert.equal(st.get().draftOpenChains.length, 1, '结束当前链并保留');
  assert.equal(st.get().mode, 'draw', '第一层不退出工具');
  st.actions.escapeActiveTool();
  assert.equal(st.get().mode, 'select', '第二层退出工具');
});

test('Esc 分层：擦除模式一步退出', () => {
  const st = store();
  st.actions.setMode('erase');
  st.actions.escapeActiveTool();
  assert.equal(st.get().mode, 'select');
});

test('Esc 分层：测量先清点、留在测量，再退出', () => {
  const st = store();
  st.actions.startMeasure();
  st.actions.addMeasurePoint([0, 0]);
  st.actions.escapeActiveTool();
  assert.equal(st.get().mode, 'measure');
  assert.equal(st.get().measurePoints.length, 0);
  st.actions.escapeActiveTool();
  assert.equal(st.get().mode, 'select');
});

test('Esc 分层：校准先清点、留在校准，再退出', () => {
  const st = store();
  st.actions.startCalibration();
  st.actions.addCalibrationPoint([0, 0]);
  st.actions.escapeActiveTool();
  assert.equal(st.get().mode, 'calibrate');
  assert.equal(st.get().calibrationPoints.length, 0);
  st.actions.escapeActiveTool();
  assert.equal(st.get().mode, 'select');
});

test('Esc 分层：参考图编辑一步退出', () => {
  const st = store();
  st.actions.setReferenceEdit(true);
  st.actions.escapeActiveTool();
  assert.equal(st.get().referenceEdit, false);
});

test('选择箭头：一次退出工具、保留绘图链/零件选中并清工具瞬态', () => {
  const st = store();
  st.actions.setMode('draw');
  st.actions.addDrawPoint([0, 0]);
  st.actions.addDrawPoint([10, 0]);
  st.actions.addDrawPoint([10, 10]);
  st.actions.setReferenceEdit(true);
  st.actions.exitToolToSelect();
  const state = st.get();
  assert.equal(state.mode, 'select');
  assert.equal(state.referenceEdit, false);
  assert.equal(state.drawPoints.length, 0);
  assert.equal(state.draftOpenChains.length, 1, '绘图链保留为开放链');
  assert.equal(state.selectedGuideVertexIds.length, 0);
  assert.equal(state.calibrationPoints.length, 0);
  assert.equal(state.measurePoints.length, 0);
});

test('Esc 分层不把纯取消写进撤销历史', () => {
  const st = store();
  st.actions.startMeasure();
  st.actions.addMeasurePoint([0, 0]);
  const before = st.getHistoryStatus().undoCount;
  st.actions.escapeActiveTool();
  assert.equal(st.getHistoryStatus().undoCount, before, '清测量点不新增撤销');
  st.actions.escapeActiveTool();
  assert.equal(st.getHistoryStatus().undoCount, before, '退出测量不新增撤销');
});
